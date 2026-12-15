package com.realfiction.realcore.playtime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.realfiction.realcore.api.dto.PlaytimeLeaderboardRequest;
import com.realfiction.realcore.api.dto.PlaytimeLeaderboardResponse;
import com.realfiction.realcore.api.dto.PlaytimeSyncRequest;
import com.realfiction.realcore.api.dto.PlaytimeSyncResponse;
import com.realfiction.realcore.config.PlaytimeConfig;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.support.ManualScheduler;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

final class PlaytimeTrackerTest {
  private final UUID alex = UUID.randomUUID();
  private final UUID jordan = UUID.randomUUID();
  private final ManualScheduler scheduler = new ManualScheduler();
  private final List<PlaytimeSyncRequest> uploads = new ArrayList<>();
  private final List<PlaytimeLeaderboardRequest> reads = new ArrayList<>();
  private PlaytimeTracker tracker;
  private boolean failNextUpload;
  private int failAtUpload = -1;

  @BeforeEach
  void setUp() throws Exception {
    YamlConfiguration yaml = new YamlConfiguration();
    yaml.loadFromString("""
        baseUrl: "https://realfiction.test"
        hmacSecret: "test-secret"
        """);
    tracker = new PlaytimeTracker(RealCoreConfig.from(yaml), PlaytimeConfig.defaults(), scheduler, request -> {
      uploads.add(request);
      if (failNextUpload || uploads.size() == failAtUpload) {
        failNextUpload = false;
        return CompletableFuture.failedFuture(new IllegalStateException("temporarily unavailable"));
      }
      PlaytimeSyncResponse response = new PlaytimeSyncResponse();
      response.ok = true;
      return CompletableFuture.completedFuture(response);
    }, request -> {
      reads.add(request);
      PlaytimeLeaderboardResponse.Entry entry = new PlaytimeLeaderboardResponse.Entry();
      entry.rank = 1;
      entry.uuid = alex.toString();
      entry.username = "Alex";
      entry.seconds = 120;
      PlaytimeLeaderboardResponse response = new PlaytimeLeaderboardResponse();
      response.entries = List.of(entry);
      return CompletableFuture.completedFuture(response);
    }, Logger.getLogger("test"));
    tracker.start();
  }

  @Test
  void reconnectBurstPreservesEvent501AndRetriesInOrder() {
    for (int i = 0; i < 251; i++) {
      tracker.onJoin(alex, "Alex");
      tracker.onQuit(alex, "Alex");
    }
    failNextUpload = true;
    scheduler.tick(60);
    assertEquals(502, tracker.pendingEventCount());
    scheduler.tick(60);
    assertEquals(uploads.getFirst().events, uploads.get(1).events);
    assertEquals(2, tracker.pendingEventCount());
    scheduler.tick(60);
    assertEquals(0, tracker.pendingEventCount());
    var remaining = uploads.getLast();
    assertFalse(remaining.reconcile);
    assertEquals(List.of("start", "end"), remaining.events.stream().map(event -> event.type).toList());
    assertEquals(remaining.events.getFirst().sessionId, remaining.events.getLast().sessionId);
  }

  @Test
  void burstProgressChunksRespectRouteLimitAndNeverRepeatSuccessfulReconciliation() {
    for (int i = 0; i < 501; i++) {
      tracker.onJoin(UUID.randomUUID(), "Player");
    }
    failAtUpload = 2;
    scheduler.tick(60);
    assertEquals(2, uploads.size(), "stop the chain after the failed progress chunk");
    assertEquals(1, tracker.pendingEventCount());
    scheduler.tick(60);
    assertEquals(List.of(500, 500, 500, 2), uploads.stream().map(request -> request.events.size()).toList());
    assertEquals(1, uploads.stream().filter(request -> request.reconcile).count());
    assertEquals(501, uploads.stream().skip(2).flatMap(request -> request.events.stream())
        .filter(event -> event.type.equals("progress")).map(event -> event.uuid).distinct().count());
    assertEquals(0, tracker.pendingEventCount());
  }

  @Test
  void emptyStartupStillReconcilesSessionsWithoutReadingLeaderboards() {
    scheduler.tick(300);
    scheduler.tick(60);
    scheduler.tick(60);

    assertTrue(reads.isEmpty());
    assertEquals(1, uploads.size());
    assertTrue(uploads.getFirst().reconcile);
    assertTrue(uploads.getFirst().events.isEmpty());
  }

  @Test
  void failedStartupReconciliationRetriesWhileEmpty() {
    failNextUpload = true;
    scheduler.tick(60);
    scheduler.tick(60);
    scheduler.tick(60);

    assertEquals(2, uploads.size());
    assertTrue(uploads.get(0).reconcile);
    assertTrue(uploads.get(1).reconcile);
    assertTrue(reads.isEmpty());
  }

  @Test
  void firstJoinWakesReadCacheAndDuplicateJoinKeepsOriginalSession() {
    tracker.onJoin(alex, "Alex");
    tracker.onJoin(alex, "Alex");
    tracker.onJoin(jordan, "Jordan");

    assertTrue(reads.isEmpty(), "join handlers only schedule the network work");
    assertEquals(1, scheduler.queuedCount());
    assertEquals(2, tracker.activeSessionCount());
    assertEquals(2, tracker.pendingEventCount());
    scheduler.runQueued();
    assertEquals(6, reads.size());
    assertEquals(100, reads.stream().filter(request -> request.group.equals("all")).findFirst().orElseThrow().limit);

    scheduler.tick(60);
    PlaytimeSyncRequest first = uploads.getFirst();
    assertEquals(2, first.events.stream().filter(event -> event.type.equals("start")).count());
    assertEquals(2, first.events.stream().filter(event -> event.type.equals("progress")).count());
    String sessionId = first.events.stream().filter(event -> event.uuid.equals(alex.toString())).findFirst().orElseThrow().sessionId;

    tracker.onJoin(alex, "Alex");
    scheduler.runQueued();
    scheduler.tick(60);
    assertEquals(6, reads.size(), "playtime uploads must not trigger leaderboard reads");
    assertEquals(2, uploads.size(), "progress uploads continue while occupied");
    assertFalse(uploads.get(1).reconcile);
    assertTrue(uploads.get(1).events.stream().allMatch(event -> event.type.equals("progress")));
    assertEquals(sessionId, uploads.get(1).events.stream().filter(event -> event.uuid.equals(alex.toString()))
        .findFirst().orElseThrow().sessionId);
  }

  @Test
  void finalQuitUploadsAndRetriesEvenThoughLeaderboardReadsAreIdle() {
    tracker.onJoin(alex, "Alex");
    scheduler.runQueued();
    scheduler.tick(60);
    tracker.onQuit(alex, "Alex");
    failNextUpload = true;
    scheduler.tick(300);
    scheduler.tick(60);

    assertEquals(0, tracker.activeSessionCount());
    assertEquals(1, tracker.pendingEventCount());
    PlaytimeSyncRequest.Event failedEnd = uploads.get(1).events.getFirst();
    assertEquals("end", failedEnd.type);
    assertEquals(alex.toString(), failedEnd.uuid);
    assertEquals(6, reads.size());

    scheduler.tick(60);
    PlaytimeSyncRequest.Event retriedEnd = uploads.get(2).events.getFirst();
    assertEquals(failedEnd.sessionId, retriedEnd.sessionId);
    assertEquals(failedEnd.seconds, retriedEnd.seconds);
    assertEquals("end", retriedEnd.type);
    assertEquals(0, tracker.pendingEventCount());
    scheduler.tick(60);
    scheduler.tick(300);
    assertEquals(3, uploads.size());
    assertEquals(6, reads.size());
  }

  @Test
  void queuedWakeSkipsDepartedPlayerButRetainsStartAndEndEvents() {
    tracker.onJoin(alex, "Alex");
    tracker.onQuit(alex, "Alex");
    scheduler.runQueued();
    scheduler.tick(60);

    assertTrue(reads.isEmpty());
    assertEquals(List.of("start", "end"), uploads.getFirst().events.stream().map(event -> event.type).toList());
  }

  @Test
  void cacheSurvivesIdleAndRefreshesOnNextArrival() {
    tracker.onJoin(alex, "Alex");
    tracker.onJoin(jordan, "Jordan");
    scheduler.runQueued();
    tracker.onQuit(alex, "Alex");
    scheduler.tick(300);
    assertEquals(12, reads.size());
    List<PlaytimeLeaderboardResponse.Entry> cached = tracker.topPlaytime("all");

    tracker.onQuit(jordan, "Jordan");
    scheduler.tick(300);
    assertEquals(12, reads.size());
    assertEquals(cached, tracker.topPlaytime("all"));

    tracker.onJoin(alex, "Alex");
    scheduler.runQueued();
    assertEquals(18, reads.size());
  }

  @Test
  void stoppedQueuedAndScheduledCallbacksDoNotCallPlatform() {
    Runnable scheduledRead = scheduler.callback(300);
    Runnable scheduledUpload = scheduler.callback(60);
    tracker.onJoin(alex, "Alex");
    tracker.stop();
    scheduler.runQueued();
    scheduledRead.run();
    scheduledUpload.run();
    tracker.onJoin(jordan, "Jordan");
    scheduler.runQueued();

    assertTrue(reads.isEmpty());
    assertTrue(uploads.isEmpty());
    assertEquals(0, tracker.activeSessionCount());
  }
}
