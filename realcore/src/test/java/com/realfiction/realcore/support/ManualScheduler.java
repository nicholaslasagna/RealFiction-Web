package com.realfiction.realcore.support;

import com.realfiction.realcore.scheduler.RealCoreScheduler;
import com.realfiction.realcore.scheduler.ScheduledTaskHandle;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Queue;
import java.util.concurrent.CompletableFuture;
import org.bukkit.entity.Player;

public final class ManualScheduler implements RealCoreScheduler {
  private final Queue<Runnable> queued = new ArrayDeque<>();
  private final List<RepeatingTask> repeating = new ArrayList<>();

  @Override public String name() { return "manual"; }
  @Override public boolean folia() { return true; }
  @Override public void runAsync(Runnable task) { queued.add(task); }

  @Override
  public ScheduledTaskHandle runAsyncRepeating(Runnable task, long initialDelaySeconds, long periodSeconds) {
    RepeatingTask scheduled = new RepeatingTask(task, periodSeconds);
    repeating.add(scheduled);
    return () -> scheduled.cancelled = true;
  }

  public int queuedCount() { return queued.size(); }

  public void runQueued() {
    Runnable task;
    while ((task = queued.poll()) != null) {
      task.run();
    }
  }

  public void tick(long periodSeconds) {
    for (RepeatingTask task : repeating) {
      if (!task.cancelled && task.periodSeconds == periodSeconds) {
        task.action.run();
      }
    }
  }

  public Runnable callback(long periodSeconds) {
    return repeating.stream().filter(task -> task.periodSeconds == periodSeconds)
        .findFirst().orElseThrow().action;
  }

  @Override public void runGlobal(Runnable task) { throw new AssertionError("Unexpected global task"); }
  @Override public ScheduledTaskHandle runGlobalRepeating(Runnable task, long delay, long period) {
    throw new AssertionError("Unexpected global task");
  }
  @Override public void runForPlayer(Player player, Runnable task) { throw new AssertionError("Unexpected player task"); }
  @Override public void runForPlayerLater(Player player, Runnable task, long delay) {
    throw new AssertionError("Unexpected player task");
  }
  @Override public CompletableFuture<Void> dispatchConsoleCommand(String command) {
    throw new AssertionError("Unexpected console command");
  }
  @Override public void close() { }

  private static final class RepeatingTask {
    final Runnable action;
    final long periodSeconds;
    boolean cancelled;

    RepeatingTask(Runnable action, long periodSeconds) {
      this.action = action;
      this.periodSeconds = periodSeconds;
    }
  }
}
