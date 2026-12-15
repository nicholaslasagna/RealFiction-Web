package com.realfiction.realcore.rewards;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.Gson;
import com.realfiction.realcore.api.dto.AckRewardsRequest;
import com.realfiction.realcore.api.dto.AckRewardsResponse;
import com.realfiction.realcore.api.dto.PollRewardsResponse;
import com.realfiction.realcore.api.dto.RewardPayload;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.support.ManualScheduler;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Queue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Logger;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

final class RewardPollerTest {
  @TempDir Path temp;
  private final ManualScheduler scheduler = new ManualScheduler();
  private final AtomicLong now = new AtomicLong();
  private final List<Long> pollTimes = new ArrayList<>();
  private final List<AckRewardsRequest> acknowledgements = new ArrayList<>();
  private final List<String> deliveries = new ArrayList<>();
  private final List<String> observed = new ArrayList<>();
  private final Queue<CompletableFuture<PollRewardsResponse>> responses = new ArrayDeque<>();
  private RewardPoller poller;
  private int failedAcks;
  private boolean throwNextPoll;

  @BeforeEach
  void setUp() throws Exception {
    poller = createPoller(30);
    poller.start();
  }

  @Test
  void oneIdleHourIncludesRampUpThenThirtyPollsPerHour() {
    for (int second = 0; second < 3600; second++) {
      tickAt(second);
    }
    assertEquals(31, pollTimes.size());
    for (int second = 3600; second < 7200; second++) {
      tickAt(second);
    }
    assertEquals(30, pollTimes.size() - 31);
    assertTrue(acknowledgements.isEmpty());
  }

  @Test
  void emptyQueueBacksOffToTwoMinutesWithoutStoppingPolls() {
    tickAt(0);
    tickAt(30);
    assertEquals(List.of(0L), pollTimes);
    tickAt(60);
    tickAt(90);
    tickAt(120);
    tickAt(150);
    assertEquals(List.of(0L, 60L), pollTimes);
    tickAt(180);
    tickAt(210);
    tickAt(240);
    tickAt(270);
    tickAt(300);

    assertEquals(List.of(0L, 60L, 180L, 300L), pollTimes);
    assertEquals(4, poller.telemetry().pollSuccessCount());
    assertTrue(acknowledgements.isEmpty());
  }

  @Test
  void findingWorkResetsToBaseCadenceAndDeliversImmediately() {
    reachIdleCap();
    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    tickAt(180);
    assertEquals(List.of("reward-1"), deliveries);
    assertEquals(1, acknowledgements.size());
    assertEquals(0, poller.pendingAckCount());

    responses.add(CompletableFuture.completedFuture(withReward("reward-2")));
    tickAt(210);
    tickAt(240);
    assertEquals(List.of(0L, 60L, 180L, 210L, 240L), pollTimes);
    assertEquals(List.of("reward-1", "reward-2"), deliveries);
  }

  @Test
  void acknowledgementRetriesRunWhileQueuePollingIsBackedOff() throws Exception {
    failedAcks = 2;
    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    tickAt(0);
    assertEquals(1, poller.pendingAckCount());
    for (int second = 1; second < 30; second++) {
      tickAt(second);
    }
    assertEquals(1, acknowledgements.size(), "local timer checks must respect the ack deadline");
    tickAt(30);
    assertEquals(1, poller.pendingAckCount());
    assertEquals(2, acknowledgements.size());
    for (int second = 31; second < 60; second++) {
      tickAt(second);
    }
    assertEquals(2, acknowledgements.size());

    tickAt(60);
    assertEquals(List.of(0L, 30L), pollTimes, "this tick only retries the ack");
    assertEquals(3, acknowledgements.size());
    assertEquals(0, poller.pendingAckCount());
    assertEquals(List.of("reward-1"), deliveries);
    assertTrue(Files.readString(temp.resolve("delivered-rewards.log")).contains("reward-1,"));

    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    tickAt(90);
    assertEquals(List.of("reward-1"), deliveries, "a reclaimed reward must only be re-acked");
    assertEquals(List.of("reward-1"), observed, "vote/economy observers must not double-count");
    assertEquals(4, acknowledgements.size());
  }

  @Test
  void failedPollReturnsToBaseCadence() {
    reachIdleCap();
    responses.add(CompletableFuture.failedFuture(new IllegalStateException("network down")));
    tickAt(180);
    assertEquals(1, poller.telemetry().pollFailureCount());
    tickAt(210);
    assertEquals(List.of(0L, 60L, 180L, 210L), pollTimes);
  }

  @Test
  void oneSecondTimerDoesNotBurstPollAfterWorkOrAnError() {
    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    responses.add(CompletableFuture.failedFuture(new IllegalStateException("network down")));
    for (int second = 0; second <= 60; second++) {
      tickAt(second);
    }
    assertEquals(List.of(0L, 30L, 60L), pollTimes);
    assertEquals(1, acknowledgements.size());
    assertEquals(List.of("reward-1"), deliveries);
  }

  @Test
  void timerOneMillisecondEarlyAddsAtMostOneSecondToIdleDeadline() {
    reachIdleCap();
    now.set(179_999L);
    scheduler.tick(1);
    assertEquals(List.of(0L, 60L), pollTimes);
    now.set(180_999L);
    scheduler.tick(1);
    assertEquals(List.of(0L, 60L, 180L), pollTimes);
    now.set(300_998L);
    scheduler.tick(1);
    assertEquals(3, pollTimes.size());
    now.set(301_998L);
    scheduler.tick(1);
    assertEquals(4, pollTimes.size());
  }

  @Test
  void synchronousTransportFailureDoesNotStopPollingOrAcknowledgements() {
    failedAcks = 1;
    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    tickAt(0);
    throwNextPoll = true;
    tickAt(30);
    assertEquals(0, poller.pendingAckCount());
    assertEquals(2, acknowledgements.size());
    assertEquals(1, poller.telemetry().pollFailureCount());
    tickAt(60);
    assertEquals(List.of(0L, 30L, 60L), pollTimes);
  }

  @ParameterizedTest
  @ValueSource(strings = {"null", "missing-server", "wrong-server", "missing-rewards", "error"})
  void malformedResponsesDoNotCountAsAnEmptyQueue(String kind) {
    reachIdleCap();
    PollRewardsResponse malformed = empty();
    switch (kind) {
      case "null" -> malformed = null;
      case "missing-server" -> malformed.server = null;
      case "wrong-server" -> malformed.server.id = "another-backend";
      case "missing-rewards" -> malformed.rewards = null;
      case "error" -> malformed.error = "unavailable";
      default -> throw new AssertionError(kind);
    }
    responses.add(CompletableFuture.completedFuture(malformed));
    tickAt(180);
    tickAt(210);
    assertEquals(List.of(0L, 60L, 180L, 210L), pollTimes);
    assertEquals(1, poller.telemetry().pollFailureCount());
  }

  @Test
  void missingRewardsJsonDoesNotBackOffButExplicitEmptyArrayDoes() {
    Gson gson = new Gson();
    responses.add(CompletableFuture.completedFuture(
        gson.fromJson("{\"server\":{\"id\":\"lobby-1\"}}", PollRewardsResponse.class)));
    tickAt(0);
    responses.add(CompletableFuture.completedFuture(
        gson.fromJson("{\"server\":{\"id\":\"lobby-1\"},\"rewards\":[]}", PollRewardsResponse.class)));
    tickAt(30);
    tickAt(60);
    assertEquals(List.of(0L, 30L), pollTimes);
    assertEquals(1, poller.telemetry().pollFailureCount());
    tickAt(90);
    assertEquals(List.of(0L, 30L, 90L), pollTimes);
  }

  @Test
  void negativeMonotonicClockOriginStillPollsAndAcknowledgesImmediately() {
    failedAcks = 1;
    responses.add(CompletableFuture.completedFuture(withReward("reward-1")));
    tickAt(-100);
    assertEquals(List.of(-100L), pollTimes);
    assertEquals(1, acknowledgements.size());
    assertTrue(poller.forceRetryAck("reward-1"));
    assertTrue(poller.pendingAckSummaries(1).getFirst().endsWith("nextRetry=0s"));
    tickAt(-90);
    assertEquals(List.of(-100L), pollTimes);
    assertEquals(2, acknowledgements.size());
    assertEquals(0, poller.pendingAckCount());
  }

  @Test
  void inFlightPollDoesNotOverlapAndUsesRequestStartForNextDeadline() {
    CompletableFuture<PollRewardsResponse> pending = new CompletableFuture<>();
    responses.add(pending);
    tickAt(0);
    tickAt(30);
    assertEquals(List.of(0L), pollTimes);
    now.set(35_000L);
    pending.complete(empty());
    tickAt(60);
    assertEquals(List.of(0L, 60L), pollTimes);
  }

  @Test
  void stoppedCallbackDoesNothingAndRestartPollsImmediately() {
    reachIdleCap();
    Runnable callback = scheduler.callback(1);
    poller.stop();
    now.set(90_000L);
    callback.run();
    assertFalse(poller.running());
    assertEquals(List.of(0L, 60L), pollTimes);
    poller.start();
    tickAt(90);
    assertEquals(List.of(0L, 60L, 90L), pollTimes);
  }

  @Test
  void customBaseIntervalBacksOffToTwoMinutes() throws Exception {
    poller.stop();
    poller = createPoller(45);
    poller.start();
    for (int second = 0; second < 90; second++) {
      tickAt(second);
    }
    assertEquals(List.of(0L), pollTimes);
    tickAt(90);
    for (int second = 91; second < 210; second++) {
      tickAt(second);
    }
    assertEquals(List.of(0L, 90L), pollTimes);
    tickAt(210);
    assertEquals(List.of(0L, 90L, 210L), pollTimes);
  }

  @Test
  void explicitlyConfiguredBaseAboveTheCapIsPreserved() throws Exception {
    poller.stop();
    poller = createPoller(300);
    poller.start();
    for (int second = 0; second <= 300; second++) {
      tickAt(second);
    }
    assertEquals(List.of(0L, 300L), pollTimes);
  }

  private RewardPoller createPoller(int intervalSeconds) throws Exception {
    YamlConfiguration yaml = new YamlConfiguration();
    yaml.loadFromString("""
        baseUrl: "https://realfiction.test"
        hmacSecret: "test-secret"
        server:
          id: lobby-1
          group: lobby
        pollIntervalSeconds: %d
        """.formatted(intervalSeconds));
    Logger logger = Logger.getLogger("test");
    RewardPoller result = new RewardPoller(RealCoreConfig.from(yaml), scheduler, request -> {
      pollTimes.add(now.get() / 1000);
      if (throwNextPoll) {
        throwNextPoll = false;
        throw new IllegalStateException("transport unavailable");
      }
      return responses.isEmpty() ? CompletableFuture.completedFuture(empty()) : responses.remove();
    }, request -> {
      acknowledgements.add(request);
      if (failedAcks > 0) {
        failedAcks--;
        return CompletableFuture.failedFuture(new IllegalStateException("ack unavailable"));
      }
      AckRewardsResponse response = new AckRewardsResponse();
      response.accepted = true;
      for (AckRewardsRequest.Delivery delivery : request.deliveries) {
        AckRewardsResponse.Result accepted = new AckRewardsResponse.Result();
        accepted.rewardId = delivery.rewardId;
        accepted.accepted = true;
        accepted.status = delivery.status;
        response.results.add(accepted);
      }
      return CompletableFuture.completedFuture(response);
    }, reward -> {
      deliveries.add(reward.id);
      return CompletableFuture.completedFuture(RewardDeliveryResult.delivered(reward.id));
    }, new RewardLedger(temp.resolve("delivered-rewards.log"), logger), logger, now::get);
    result.setDeliveryObserver(reward -> observed.add(reward.id));
    return result;
  }

  private void tickAt(long seconds) {
    now.set(seconds * 1000);
    scheduler.tick(1);
  }

  private void reachIdleCap() {
    tickAt(0);
    tickAt(60);
  }

  private static PollRewardsResponse empty() {
    PollRewardsResponse response = new PollRewardsResponse();
    response.rewards = new ArrayList<>();
    response.server = new PollRewardsResponse.ServerInfo();
    response.server.id = "lobby-1";
    return response;
  }

  private static PollRewardsResponse withReward(String id) {
    PollRewardsResponse response = empty();
    RewardPayload reward = new RewardPayload();
    reward.id = id;
    reward.rewardKey = "vote.standard";
    reward.serverGroup = "global";
    response.rewards.add(reward);
    return response;
  }
}
