package com.realfiction.realcore.stats;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.realfiction.realcore.api.dto.StatLeaderboardRequest;
import com.realfiction.realcore.api.dto.StatLeaderboardResponse;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.config.StatsConfig;
import com.realfiction.realcore.support.ManualScheduler;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;
import java.util.stream.IntStream;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

final class NetworkStatServiceTest {
  private final UUID alex = UUID.randomUUID();
  private final UUID jordan = UUID.randomUUID();
  private final ManualScheduler scheduler = new ManualScheduler();
  private final List<StatLeaderboardRequest> requests = new ArrayList<>();
  private final StatsConfig statsConfig = StatsConfig.defaults();
  private NetworkStatService service;

  @BeforeEach
  void setUp() throws Exception {
    YamlConfiguration yaml = new YamlConfiguration();
    yaml.loadFromString("""
        baseUrl: "https://realfiction.test"
        hmacSecret: "test-secret"
        modules:
          playtime: false
          stats: true
        """);
    RealCoreConfig config = RealCoreConfig.from(yaml);
    assertFalse(config.modules().playtime());
    service = new NetworkStatService(config, statsConfig, scheduler, request -> {
      requests.add(request);
      StatLeaderboardResponse.Entry entry = new StatLeaderboardResponse.Entry();
      entry.position = 1;
      entry.subjectId = alex.toString();
      entry.displayName = "Alex";
      entry.value = 120;
      StatLeaderboardResponse response = new StatLeaderboardResponse();
      response.entries = List.of(entry);
      return CompletableFuture.completedFuture(response);
    }, Logger.getLogger("test"));
    service.start();
  }

  @Test
  void emptyBackendDoesNotFetchLeaderboards() {
    scheduler.tick(120);
    scheduler.tick(120);

    assertTrue(requests.isEmpty());
    assertEquals(0, service.cachedKeyCount());
  }

  @Test
  void firstJoinRefreshesAsynchronouslyWithoutPlaytimeModule() {
    service.onJoin(alex);
    service.onJoin(alex);
    service.onJoin(jordan);

    assertTrue(requests.isEmpty(), "join handlers must not fetch on the player thread");
    assertEquals(1, scheduler.queuedCount());
    scheduler.runQueued();

    assertEquals(statsConfig.leaderboardKeys(), requests.stream().map(request -> request.statKey).toList());
    assertEquals(6, service.cachedKeyCount());
    service.onJoin(jordan);
    scheduler.runQueued();
    assertEquals(6, requests.size());
  }

  @Test
  void refreshesWhileOccupiedAndRetainsCacheWhileEmpty() {
    service.onJoin(alex);
    service.onJoin(jordan);
    scheduler.runQueued();
    service.onQuit(alex);
    scheduler.tick(120);
    assertEquals(12, requests.size(), "another online player still needs the cache");

    List<StatLeaderboardResponse.Entry> cached = service.top("playtime.total");
    service.onQuit(jordan);
    scheduler.tick(120);
    assertEquals(12, requests.size());
    assertEquals(cached, service.top("playtime.total"));

    service.onJoin(alex);
    scheduler.runQueued();
    assertEquals(18, requests.size(), "returning from idle refreshes immediately");
  }

  @Test
  void queuedWakeDoesNothingIfPlayerLeavesBeforeItRuns() {
    service.onJoin(alex);
    service.onQuit(alex);
    scheduler.runQueued();

    assertTrue(requests.isEmpty());
  }

  @Test
  void queuedAndScheduledCallbacksDoNothingAfterStop() {
    Runnable scheduled = scheduler.callback(120);
    service.onJoin(alex);
    service.stop();
    scheduler.runQueued();
    scheduled.run();
    service.onJoin(jordan);
    scheduler.runQueued();

    assertTrue(requests.isEmpty());
  }

  @Test
  void concurrentJoinsQueueOneWake() {
    CompletableFuture<?>[] joins = IntStream.range(0, 20)
        .mapToObj(index -> CompletableFuture.runAsync(() -> service.onJoin(UUID.randomUUID())))
        .toArray(CompletableFuture[]::new);
    CompletableFuture.allOf(joins).join();

    assertEquals(1, scheduler.queuedCount());
    scheduler.runQueued();
    assertEquals(6, requests.size());
  }
}
