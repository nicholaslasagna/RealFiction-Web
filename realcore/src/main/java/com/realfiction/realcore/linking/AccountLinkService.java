package com.realfiction.realcore.linking;

import com.realfiction.realcore.RealCorePlugin;
import com.realfiction.realcore.api.PlatformApiClient;
import com.realfiction.realcore.api.dto.LinkConfirmRequest;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.scheduler.RealCoreScheduler;
import org.bukkit.ChatColor;
import org.bukkit.entity.Player;
import org.bukkit.plugin.Plugin;

public final class AccountLinkService {
  private final RealCorePlugin plugin;
  private final RealCoreConfig config;
  private final RealCoreScheduler scheduler;
  private final PlatformApiClient apiClient;

  public AccountLinkService(RealCorePlugin plugin, RealCoreConfig config, RealCoreScheduler scheduler, PlatformApiClient apiClient) {
    this.plugin = plugin;
    this.config = config;
    this.scheduler = scheduler;
    this.apiClient = apiClient;
  }

  public void confirm(Player player, String code) {
    if (!config.hmacSecretConfigured()) {
      scheduler.runForPlayer(player, () -> player.sendMessage(ChatColor.RED + "RealFiction linking is not ready yet. Please tell staff."));
      return;
    }

    String playerName = player.getName();
    LinkConfirmRequest request;
    try {
      Plugin floodgate = plugin.getServer().getPluginManager().getPlugin("floodgate");
      if (floodgate != null && !floodgate.isEnabled()) {
        throw new IllegalStateException("Floodgate is disabled");
      }
      // Use the installed plugin's own API, without bundling a second copy.
      Class<?> api = floodgate == null ? null : floodgate.getClass().getClassLoader()
          .loadClass("org.geysermc.floodgate.api.FloodgateApi");
      request = LinkIdentity.request(config.serverId(), code, player.getUniqueId(), playerName, config.linkPlatform(), api);
    } catch (ReflectiveOperationException | LinkageError | RuntimeException error) {
      // A broken integration is different from a single-edition server. Do not
      // confirm a link under the fallback edition when detection is unavailable.
      plugin.getLogger().warning("Could not determine Minecraft edition for linking (" + error.getClass().getSimpleName() + ").");
      scheduler.runForPlayer(player, () -> player.sendMessage(ChatColor.RED + "We could not verify your Minecraft edition. Please tell staff."));
      return;
    }

    apiClient.confirmLink(request).whenComplete((response, error) -> {
      if (error != null) {
        plugin.getLogger().warning("Account link failed for player=" + playerName + ": " + error.getMessage());
        scheduler.runForPlayer(player, () -> player.sendMessage(ChatColor.RED + "That link code did not work. Try again or ask staff for help."));
        return;
      }

      if (response != null && response.confirmed) {
        plugin.getLogger().info("Linked RealFiction account for player=" + playerName);
        scheduler.runForPlayer(player, () -> player.sendMessage(ChatColor.GREEN + "Your Minecraft account is linked to RealFiction."));
        return;
      }

      scheduler.runForPlayer(player, () -> player.sendMessage(ChatColor.RED + "That link code is invalid or expired."));
    });
  }
}
