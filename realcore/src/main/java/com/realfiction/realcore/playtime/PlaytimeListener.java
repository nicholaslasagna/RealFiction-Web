package com.realfiction.realcore.playtime;

import com.realfiction.realcore.RealCorePlugin;
import com.realfiction.realcore.stats.NetworkStatService;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;

/**
 * Captures join/quit for playtime and leaderboard activity independently.
 * Late-binds both services through the plugin so a reload can swap them safely.
 */
public final class PlaytimeListener implements Listener {
  private final RealCorePlugin plugin;

  public PlaytimeListener(RealCorePlugin plugin) {
    this.plugin = plugin;
  }

  @EventHandler
  public void onJoin(PlayerJoinEvent event) {
    Player player = event.getPlayer();
    PlaytimeTracker tracker = plugin.playtimeTracker();
    if (tracker != null) {
      tracker.onJoin(player.getUniqueId(), player.getName());
    }
    NetworkStatService stats = plugin.networkStatService();
    if (stats != null) {
      stats.onJoin(player.getUniqueId());
    }
  }

  @EventHandler
  public void onQuit(PlayerQuitEvent event) {
    Player player = event.getPlayer();
    PlaytimeTracker tracker = plugin.playtimeTracker();
    if (tracker != null) {
      tracker.onQuit(player.getUniqueId(), player.getName());
    }
    NetworkStatService stats = plugin.networkStatService();
    if (stats != null) {
      stats.onQuit(player.getUniqueId());
    }
  }
}
