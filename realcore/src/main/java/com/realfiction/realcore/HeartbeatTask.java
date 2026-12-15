package com.realfiction.realcore;

import com.realfiction.realcore.api.dto.HeartbeatResponse;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/** Per-start heartbeat state; older websites keep the original 30-second cadence. */
final class HeartbeatTask implements Runnable {
  private final Supplier<CompletableFuture<HeartbeatResponse>> send;
  private final BiConsumer<HeartbeatResponse, Throwable> completion;
  private final LongSupplier nanoTime;
  private boolean running = true;
  private boolean inFlight;
  private boolean attempted;
  private long startedAtNanos;
  private long intervalNanos = TimeUnit.SECONDS.toNanos(30);
  private CompletableFuture<Void> settled = CompletableFuture.completedFuture(null);

  HeartbeatTask(Supplier<CompletableFuture<HeartbeatResponse>> send,
                BiConsumer<HeartbeatResponse, Throwable> completion) {
    this(send, completion, System::nanoTime);
  }

  HeartbeatTask(Supplier<CompletableFuture<HeartbeatResponse>> send,
                BiConsumer<HeartbeatResponse, Throwable> completion, LongSupplier nanoTime) {
    this.send = send;
    this.completion = completion;
    this.nanoTime = nanoTime;
  }

  @Override
  public synchronized void run() {
    long now = nanoTime.getAsLong();
    if (!running || inFlight || (attempted && now - startedAtNanos < intervalNanos)) {
      return;
    }
    attempted = true;
    inFlight = true;
    startedAtNanos = now;
    settled = new CompletableFuture<>();
    try {
      send.get().whenComplete(this::complete);
    } catch (RuntimeException error) {
      complete(null, error);
    }
  }

  private synchronized void complete(HeartbeatResponse response, Throwable error) {
    inFlight = false;
    CompletableFuture<Void> finished = settled;
    try {
      if (!running) {
        return;
      }
      // Only the updated database may authorize a delay beyond its old 60-second lease.
      boolean slower = error == null && response != null && response.ok && !response.conflict
          && response.heartbeatIntervalSeconds == 120;
      intervalNanos = TimeUnit.SECONDS.toNanos(slower ? 120 : 30);
      completion.accept(response, error);
    } finally {
      finished.complete(null);
    }
  }

  synchronized CompletableFuture<Void> stop() {
    running = false;
    return settled;
  }
}
