package com.realfiction.realcore;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.realfiction.realcore.api.dto.HeartbeatResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

final class HeartbeatTaskTest {
  private final AtomicLong clock = new AtomicLong();
  private final List<CompletableFuture<HeartbeatResponse>> requests = new ArrayList<>();
  private final AtomicInteger completions = new AtomicInteger();
  private final HeartbeatTask task = new HeartbeatTask(() -> {
    CompletableFuture<HeartbeatResponse> request = new CompletableFuture<>();
    requests.add(request);
    return request;
  }, (response, error) -> completions.incrementAndGet(), clock::get);

  @Test
  void oneHourOfLocalTicksRenews120LegacyOr30NegotiatedHeartbeats() {
    for (int seconds : List.of(30, 120)) {
      AtomicInteger sent = new AtomicInteger();
      HeartbeatTask loop = new HeartbeatTask(() -> {
        sent.incrementAndGet();
        return CompletableFuture.completedFuture(response(true, false, seconds));
      }, (value, failure) -> assertEquals(null, failure), clock::get);
      for (int tick = 0; tick < 3600; tick++) {
        clock.set(TimeUnit.SECONDS.toNanos(tick));
        loop.run();
      }
      assertEquals(3600 / seconds, sent.get());
    }
  }

  @Test
  void firstTickSendsImmediatelyAndLegacyResponsesKeepThirtySeconds() {
    task.run();
    assertEquals(1, requests.size());
    requests.getLast().complete(new Gson().fromJson("{\"ok\":true,\"conflict\":false}", HeartbeatResponse.class));

    tickAt(29);
    assertEquals(1, requests.size());
    tickAt(30);
    assertEquals(2, requests.size());
  }

  @Test
  void slightlyEarlyLocalTickRetriesOneSecondLaterForLegacyLease() {
    task.run();
    requests.getLast().complete(response(true, false, 30));

    clock.set(TimeUnit.SECONDS.toNanos(30) - TimeUnit.MILLISECONDS.toNanos(1));
    task.run();
    assertEquals(1, requests.size());
    clock.addAndGet(TimeUnit.SECONDS.toNanos(1));
    task.run();
    assertEquals(2, requests.size(), "local checks must not add another 30 seconds to a legacy renewal");
  }

  @Test
  void negotiatedDelayStartsAtDispatchAndDoesNotAddResponseLatency() {
    task.run();
    clock.set(TimeUnit.SECONDS.toNanos(2));
    requests.getLast().complete(response(true, false, 120));

    tickAt(30);
    tickAt(60);
    tickAt(90);
    assertEquals(1, requests.size());
    tickAt(120);
    assertEquals(2, requests.size());
  }

  @Test
  void failedNegotiatedHeartbeatResumesNormalRetryCadence() {
    task.run();
    requests.getLast().complete(response(true, false, 120));
    tickAt(120);
    requests.getLast().completeExceptionally(new IllegalStateException("temporarily unavailable"));

    tickAt(149);
    assertEquals(2, requests.size());
    tickAt(150);
    assertEquals(3, requests.size());
  }

  @Test
  void missingConflictingAndUnrecognizedResponsesNeverSlowPolling() {
    List<HeartbeatResponse> responses = new ArrayList<>();
    responses.add(null);
    responses.add(response(true, true, 120));
    responses.add(response(false, false, 120));
    for (int interval : new int[] {-1, 0, 30, 60, 121, Integer.MAX_VALUE}) {
      responses.add(response(true, false, interval));
    }

    task.run();
    long seconds = 0;
    int count = 1;
    for (HeartbeatResponse response : responses) {
      requests.getLast().complete(response);
      tickAt(seconds + 29);
      assertEquals(count, requests.size());
      seconds += 30;
      tickAt(seconds);
      assertEquals(++count, requests.size());
    }
  }

  @Test
  void concurrentTicksNeverOverlapAnOutstandingRequest() {
    CompletableFuture<?>[] ticks = IntStream.range(0, 20)
        .mapToObj(index -> CompletableFuture.runAsync(task))
        .toArray(CompletableFuture[]::new);
    CompletableFuture.allOf(ticks).join();
    tickAt(300);
    assertEquals(1, requests.size());

    requests.getLast().complete(response(true, false, 120));
    task.run();
    assertEquals(2, requests.size());
  }

  @Test
  void stopSuppressesLateResponsesAndDoesNotDelayANewLifecycle() {
    task.run();
    task.stop();
    requests.getLast().complete(response(true, true, 120));
    tickAt(300);
    assertEquals(1, requests.size());
    assertEquals(0, completions.get(), "stale conflicts must not disable the reloaded plugin");

    HeartbeatTask restarted = new HeartbeatTask(() -> {
      requests.add(new CompletableFuture<>());
      return requests.getLast();
    }, (response, error) -> completions.incrementAndGet(), clock::get);
    restarted.run();
    assertEquals(2, requests.size());
  }

  @Test
  void releaseWaitsForPendingRenewalToSucceedAndThenRunsOnce() {
    verifyReleaseOrder(false);
  }

  @Test
  void releaseWaitsForPendingRenewalToFailAndThenRunsOnce() {
    verifyReleaseOrder(true);
  }

  private void verifyReleaseOrder(boolean failRenewal) {
    task.run();
    AtomicInteger releases = new AtomicInteger();
    CompletableFuture<Void> release = task.stop().thenCompose(ignored -> {
      releases.incrementAndGet();
      return CompletableFuture.completedFuture(null);
    });
    tickAt(300);
    assertFalse(release.isDone());
    assertEquals(0, releases.get());
    assertEquals(1, requests.size());

    if (failRenewal) {
      requests.getLast().completeExceptionally(new IllegalStateException("renewal failed"));
    } else {
      requests.getLast().complete(response(true, false, 120));
    }
    assertTrue(release.isDone());
    assertEquals(1, releases.get());
    assertEquals(0, completions.get());
    tickAt(600);
    task.stop();
    assertEquals(1, requests.size());
    assertEquals(1, releases.get());
  }

  @Test
  void synchronousTransportFailureDoesNotLeaveTheTaskInFlight() {
    AtomicInteger attempts = new AtomicInteger();
    HeartbeatTask failing = new HeartbeatTask(() -> {
      attempts.incrementAndGet();
      throw new IllegalStateException("client closed");
    }, (response, error) -> completions.incrementAndGet(), clock::get);
    failing.run();
    clock.set(TimeUnit.SECONDS.toNanos(30));
    failing.run();

    assertEquals(2, attempts.get());
    assertEquals(2, completions.get());
  }

  private void tickAt(long seconds) {
    clock.set(TimeUnit.SECONDS.toNanos(seconds));
    task.run();
  }

  private static HeartbeatResponse response(boolean ok, boolean conflict, int interval) {
    HeartbeatResponse response = new HeartbeatResponse();
    response.ok = ok;
    response.conflict = conflict;
    response.heartbeatIntervalSeconds = interval;
    return response;
  }
}
