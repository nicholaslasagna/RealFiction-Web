package com.realfiction.realcore.command;

import com.realfiction.realcore.RealCorePlugin;
import com.realfiction.realcore.cosmetics.CosmeticsManager;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.doctor.DoctorCheck;
import com.realfiction.realcore.doctor.RealCoreDoctor;
import com.realfiction.realcore.rewards.ProductPermissionResolver;
import com.realfiction.realcore.rewards.RewardPollTelemetry;
import com.realfiction.realcore.rewards.RewardPoller;
import com.realfiction.realcore.lobby.LobbyManager;
import com.realfiction.realcore.lobby.seasonal.AnniversaryCelebrationService;
import com.realfiction.realcore.lobby.seasonal.SeasonalEventsService;
import com.realfiction.realcore.playtime.PlaytimeTracker;
import com.realfiction.realcore.scheduler.RealCoreScheduler;
import com.realfiction.realcore.config.StatsConfig;
import com.realfiction.realcore.config.GameplayEconomySyncConfig;
import com.realfiction.realcore.economy.EconomyShopGuiBuyProducer;
import com.realfiction.realcore.economy.EconomyShopGuiSellProducer;
import com.realfiction.realcore.economy.BufferedEconomyTransactionWriter;
import com.realfiction.realcore.economy.EconomyBalanceSnapshot;
import com.realfiction.realcore.economy.EconomyProviderService;
import com.realfiction.realcore.economy.EconomyReconciliationService;
import com.realfiction.realcore.economy.EconomyService;
import com.realfiction.realcore.economy.GameplayEconomyCategory;
import com.realfiction.realcore.economy.GameplayEconomyEvent;
import com.realfiction.realcore.economy.GenericGameplayEconomyProducerService;
import com.realfiction.realcore.economy.GameplayEconomyProducer;
import com.realfiction.realcore.economy.GameplayEconomyProducerMetrics;
import com.realfiction.realcore.economy.GameplayEconomySyncService;
import com.realfiction.realcore.economy.GameplayEconomyTransactionBuffer;
import com.realfiction.realcore.economy.GameplayEconomyWriterMetrics;
import com.realfiction.realcore.config.GameplayEconomySyncConfig;
import com.realfiction.realcore.economy.EconomyStagingTestTransaction;
import com.realfiction.realcore.economy.EconomyTransaction;
import com.realfiction.realcore.economy.GameplayEconomyPreflightService;
import com.realfiction.realcore.economy.VaultBalanceAuditService;
import com.realfiction.realcore.economy.VaultBalanceSyncService;
import com.realfiction.realcore.economy.VaultDeltaShadowService;
import com.realfiction.realcore.economy.VoteRewardLedgerShadowService;
import com.realfiction.realcore.economy.VoteRewardLedgerWriteService;
import com.realfiction.realcore.halloween.HerobrineStalkerService;
import com.realfiction.realcore.stats.BufferedNetworkStatWriter;
import com.realfiction.realcore.stats.EconomyMirrorService;
import com.realfiction.realcore.stats.NetworkStatService;
import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.bukkit.Bukkit;
import org.bukkit.ChatColor;
import org.bukkit.Location;
import org.bukkit.OfflinePlayer;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.command.TabCompleter;
import org.bukkit.entity.Player;
import org.bukkit.plugin.RegisteredServiceProvider;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

public final class RealFictionCommand implements CommandExecutor, TabCompleter {
  private final RealCorePlugin plugin;
  private AnniversaryCelebrationService anniversary;

  public RealFictionCommand(RealCorePlugin plugin) {
    this.plugin = plugin;
  }

  @Override
  public boolean onCommand(@NotNull CommandSender sender, @NotNull Command command, @NotNull String label, String[] args) {
    if ("cosmetics".equalsIgnoreCase(command.getName())) {
      return handleCosmetics(sender, args);
    }

    String sub = args.length >= 1 ? args[0].toLowerCase(java.util.Locale.ROOT) : "";

    switch (sub) {
      case "reload":
        return handleReload(sender);
      case "status":
        return handleStatus(sender);
      case "stats":
        return handleStats(sender, args);
      case "economy":
        return handleEconomy(sender, args);
      case "herobrine":
        return handleHerobrine(sender, args);
      case "rewards":
        return handleRewards(sender, args);
      case "doctor":
        return handleDoctor(sender, args);
      case "link":
        return handleLink(sender, args);
      case "menu":
        return handleOpenMenu(sender, "game-menu");
      case "lobbies":
        return handleOpenMenu(sender, "lobby-selector");
      case "cosmetics":
        return handleCosmetics(sender, args);
      case "seasonal":
        return handleSeasonal(sender, args);
      case "anniversary":
        return handleAnniversary(sender, args);
      case "spawn":
        return handleSpawn(sender);
      case "setspawn":
        return handleSetSpawn(sender);
      default:
        return handleHelp(sender, label);
    }
  }

  private boolean handleReload(CommandSender sender) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    if (plugin.reloadRealCore()) {
      send(sender, ChatColor.GREEN + "RealCore reloaded.");
    } else {
      send(sender, ChatColor.RED + "RealCore reload failed. Check the server console.");
    }
    return true;
  }

  private boolean handleAnniversary(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    if (args.length < 2) {
      send(sender, ChatColor.YELLOW + "Usage: /rf anniversary <years> [true|false]");
      send(sender, ChatColor.GRAY + "  true  = a loving couple's anniversary (default)");
      send(sender, ChatColor.GRAY + "  false = a RealFiction network anniversary");
      return true;
    }

    int years;
    try {
      years = Integer.parseInt(args[1].trim());
    } catch (NumberFormatException ex) {
      send(sender, ChatColor.RED + "The number of years must be a whole number, e.g. /rf anniversary 2");
      return true;
    }
    if (years < 1 || years > 1000) {
      send(sender, ChatColor.RED + "Pick a number of years between 1 and 1000.");
      return true;
    }

    boolean lovey = true;
    if (args.length >= 3) {
      String mode = args[2].trim().toLowerCase(Locale.ROOT);
      if (mode.equals("false") || mode.equals("network") || mode.equals("realfiction")) {
        lovey = false;
      } else if (!(mode.equals("true") || mode.equals("love") || mode.equals("lovey"))) {
        send(sender, ChatColor.RED + "Mode must be true (love) or false (RealFiction network).");
        return true;
      }
    }

    Location center;
    if (sender instanceof Player player) {
      center = player.getLocation();
    } else {
      center = consoleCelebrationCenter();
      if (center == null) {
        send(sender, ChatColor.RED
            + "No players are online to anchor the celebration. Run this in-game, or wait for someone to join.");
        return true;
      }
    }

    if (anniversary == null) {
      anniversary = new AnniversaryCelebrationService(plugin.scheduler(), plugin.getLogger());
    }
    if (anniversary.isRunning()) {
      send(sender, ChatColor.YELLOW + "A celebration is already lighting up the sky. Let this one finish first.");
      return true;
    }

    boolean started = anniversary.start(years, lovey, center);
    if (!started) {
      send(sender, ChatColor.RED + "Could not start the celebration right now. Please try again in a moment.");
      return true;
    }

    String flavour = lovey ? "a love-filled" : "a RealFiction network";
    send(sender, ChatColor.LIGHT_PURPLE.toString() + ChatColor.BOLD + "Happy " + years + " year anniversary!"
        + ChatColor.RESET + ChatColor.GRAY + " Lighting up the sky with " + flavour + " celebration.");
    return true;
  }

  /**
   * Anchor a console-launched celebration at the first online player, so the
   * fireworks have somewhere to bloom. Returns {@code null} when nobody is on.
   */
  private @Nullable Location consoleCelebrationCenter() {
    for (Player online : Bukkit.getOnlinePlayers()) {
      Location loc = online.getLocation();
      if (loc.getWorld() != null) {
        return loc;
      }
    }
    return null;
  }

  private boolean handleStatus(CommandSender sender) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    sendStatus(sender);
    return true;
  }

  private boolean handleHerobrine(CommandSender sender, String[] args) {
    if (!hasHerobrineAdmin(sender)) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    HerobrineStalkerService stalker = plugin.herobrineStalkerService();
    if (stalker == null) {
      send(sender, ChatColor.RED + "Halloween Herobrine is not loaded.");
      return true;
    }
    String action = args.length >= 2 ? args[1].toLowerCase(Locale.ROOT) : "status";
    if ("status".equals(action)) {
      sendHerobrineStatus(sender, stalker);
      return true;
    }
    if ("debug".equals(action)) {
      sendHerobrineStatus(sender, stalker);
      sendHerobrinePacketProbe(sender, stalker);
      return true;
    }
    if ("structures".equals(action)) {
      return handleHerobrineStructures(sender, args, stalker);
    }
    if (!"test".equals(action)) {
      sendHerobrineUsage(sender);
      return true;
    }
    String test = args.length >= 3 ? args[2].toLowerCase(Locale.ROOT) : "";
    switch (test) {
      case "packet-probe" -> {
        logHerobrineCommand(sender, "packet-probe", null);
        sendHerobrinePacketProbe(sender, stalker);
      }
      case "cleanup" -> {
        logHerobrineCommand(sender, "cleanup", null);
        HerobrineStalkerService.AdminCleanupResult result = stalker.adminCleanup();
        send(sender, ChatColor.GOLD + "Herobrine cleanup");
        for (String line : result.lines()) {
          send(sender, ChatColor.YELLOW + line);
        }
      }
      case "vanish" -> {
        Player target = resolveHerobrineTarget(sender, args, 3);
        if (target == null) {
          return true;
        }
        logHerobrineCommand(sender, "vanish", target);
        sendHerobrineResult(sender, stalker.adminVanish(target.getUniqueId()));
      }
      case "spawn" -> handleHerobrineSpawnTest(sender, args, stalker);
      case "locate" -> {
        Player target = resolveHerobrineTarget(sender, args, 3);
        if (target == null) {
          return true;
        }
        logHerobrineCommand(sender, "locate", target);
        send(sender, ChatColor.GOLD + "Herobrine locate");
        for (String line : stalker.adminLocate(target)) {
          send(sender, ChatColor.YELLOW + line);
        }
      }
      case "window" -> {
        Player target = resolveHerobrineTarget(sender, args, 3);
        if (target == null) {
          return true;
        }
        logHerobrineCommand(sender, "window", target);
        send(sender, ChatColor.GRAY + "Running Herobrine window stalk candidate test for " + target.getName() + "...");
        stalker.adminTestWindow(target, result -> sendHerobrineResult(sender, result));
      }
      case "omen" -> {
        Player target = resolveHerobrineTarget(sender, args, 3);
        if (target == null) {
          return true;
        }
        logHerobrineCommand(sender, "omen", target);
        send(sender, ChatColor.GRAY + "Running Herobrine distant omen particle test for " + target.getName() + "...");
        stalker.adminTestOmen(target, result -> sendHerobrineResult(sender, result));
      }
      default -> sendHerobrineUsage(sender);
    }
    return true;
  }

  private boolean handleHerobrineStructures(CommandSender sender, String[] args, HerobrineStalkerService stalker) {
    String sub = args.length >= 3 ? args[2].toLowerCase(Locale.ROOT) : "list";
    switch (sub) {
      case "list" -> {
        logHerobrineCommand(sender, "structures list", null);
        send(sender, ChatColor.GOLD + "Herobrine structures");
        for (String line : stalker.adminStructuresList()) {
          send(sender, ChatColor.YELLOW + line);
        }
      }
      case "info" -> {
        UUID id = parseStructureId(sender, args);
        if (id == null) {
          return true;
        }
        logHerobrineCommand(sender, "structures info " + id, null);
        send(sender, ChatColor.GOLD + "Herobrine structure info");
        for (String line : stalker.adminStructureInfo(id)) {
          send(sender, ChatColor.YELLOW + line);
        }
      }
      case "restore" -> {
        UUID id = parseStructureId(sender, args);
        if (id == null) {
          return true;
        }
        boolean force = args.length >= 5 && "force".equalsIgnoreCase(args[4]);
        logHerobrineCommand(sender, "structures restore " + id + (force ? " FORCE" : ""), null);
        send(sender, ChatColor.GRAY + "Restoring structure " + id + (force ? " (force)" : " (safe mode)") + "...");
        stalker.adminStructureRestore(id, force, result -> sendHerobrineResult(sender, result));
      }
      case "restore-all" -> {
        logHerobrineCommand(sender, "structures restore-all", null);
        send(sender, ChatColor.GRAY + "Restoring all active structures (safe mode)...");
        stalker.adminStructureRestoreAll(result -> sendHerobrineResult(sender, result));
      }
      case "cleanup" -> {
        logHerobrineCommand(sender, "structures cleanup", null);
        sendHerobrineResult(sender, stalker.adminStructureCleanup());
      }
      case "place-test" -> {
        Player target = resolveHerobrineTarget(sender, args, 3);
        if (target == null) {
          return true;
        }
        logHerobrineCommand(sender, "structures place-test", target);
        send(sender, ChatColor.GRAY + "Attempting guarded persistent structure placement near "
            + target.getName() + " (bypasses chance/date, never safety checks)...");
        stalker.adminStructurePlaceTest(target, result -> sendHerobrineResult(sender, result));
      }
      default -> {
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures list");
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures info <id>");
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures restore <id> [force]");
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures restore-all");
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures cleanup");
        send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures place-test [player]");
      }
    }
    return true;
  }

  private UUID parseStructureId(CommandSender sender, String[] args) {
    if (args.length < 4) {
      send(sender, ChatColor.RED + "Structure id is required.");
      return null;
    }
    try {
      return UUID.fromString(args[3]);
    } catch (IllegalArgumentException error) {
      send(sender, ChatColor.RED + "Invalid structure id: " + args[3]);
      return null;
    }
  }

  private void handleHerobrineSpawnTest(CommandSender sender, String[] args, HerobrineStalkerService stalker) {
    HerobrineStalkerService.AdminSpawnMode mode = HerobrineStalkerService.AdminSpawnMode.CONFIGURED;
    int targetIndex = 3;
    if (args.length >= 4) {
      String maybeMode = args[3].toLowerCase(Locale.ROOT);
      if ("packet-front".equals(maybeMode) || "front".equals(maybeMode)) {
        boolean particles = args.length >= 5 && "particles".equalsIgnoreCase(args[4]);
        Player target = resolveHerobrineTarget(sender, args, particles ? 5 : 4);
        if (target == null) {
          return;
        }
        logHerobrineCommand(sender, "spawn packet-front" + (particles ? " particles" : ""), target);
        send(sender, ChatColor.GRAY + "Spawning packet Herobrine directly in front of " + target.getName()
            + " (packet-only, vanish-on-look bypassed, 30s linger)...");
        stalker.adminTestSpawnFront(target, particles, result -> sendHerobrineResult(sender, result));
        return;
      }
      if ("packet".equals(maybeMode) || "packet_npc".equals(maybeMode)) {
        mode = HerobrineStalkerService.AdminSpawnMode.PACKET;
        targetIndex = 4;
      } else if ("armorstand".equals(maybeMode) || "armor_stand".equals(maybeMode)) {
        mode = HerobrineStalkerService.AdminSpawnMode.ARMOR_STAND;
        targetIndex = 4;
      }
    }
    Player target = resolveHerobrineTarget(sender, args, targetIndex);
    if (target == null) {
      return;
    }
    logHerobrineCommand(sender, "spawn " + mode.name().toLowerCase(Locale.ROOT), target);
    send(sender, ChatColor.GRAY + "Running Herobrine spawn test for " + target.getName()
        + " mode=" + mode.name().toLowerCase(Locale.ROOT) + "...");
    send(sender, ChatColor.GRAY
        + "Admin forced spawn tests bypass the Halloween date window; random sightings remain date-gated.");
    stalker.adminTestSpawn(target, mode, result -> sendHerobrineResult(sender, result));
  }

  private void sendHerobrineStatus(CommandSender sender, HerobrineStalkerService stalker) {
    send(sender, ChatColor.GOLD + "RealCore Herobrine");
    for (String line : stalker.adminStatusLines()) {
      send(sender, ChatColor.YELLOW + line);
    }
  }

  private void sendHerobrinePacketProbe(CommandSender sender, HerobrineStalkerService stalker) {
    send(sender, ChatColor.GOLD + "Herobrine packet probe");
    for (String line : stalker.adminPacketProbeLines()) {
      send(sender, ChatColor.YELLOW + line);
    }
  }

  private void sendHerobrineResult(CommandSender sender, HerobrineStalkerService.AdminCommandResult result) {
    ChatColor color = result.success() ? ChatColor.GREEN : ChatColor.RED;
    send(sender, color + result.message());
  }

  private Player resolveHerobrineTarget(CommandSender sender, String[] args, int targetIndex) {
    if (args.length > targetIndex) {
      Player target = Bukkit.getPlayerExact(args[targetIndex]);
      if (target == null) {
        send(sender, ChatColor.RED + "Target player is not online: " + args[targetIndex]);
      }
      return target;
    }
    if (sender instanceof Player player) {
      return player;
    }
    send(sender, ChatColor.RED + "Console must specify an online player target.");
    return null;
  }

  private void sendHerobrineUsage(CommandSender sender) {
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine status");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine debug");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test packet-probe");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test spawn [packet|armorstand] [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test spawn packet-front [particles] [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test locate [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test vanish [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test cleanup");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test window [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine test omen [player]");
    send(sender, ChatColor.YELLOW + "Usage: /rf herobrine structures list|info|restore|restore-all|cleanup|place-test");
  }

  private boolean hasHerobrineAdmin(CommandSender sender) {
    return sender.hasPermission("realcore.admin")
        || sender.hasPermission("realcore.herobrine.admin")
        || sender.hasPermission("realcore.herobrine.test");
  }

  private void logHerobrineCommand(CommandSender sender, String action, @Nullable Player target) {
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null || !(config.debug() || config.halloween().herobrineStalker().debug())) {
      return;
    }
    plugin.getLogger().info("[Halloween] Herobrine admin command issuer=" + sender.getName()
        + " action=" + action
        + (target == null ? "" : " target=" + target.getName() + "(" + target.getUniqueId() + ")"));
  }

  private boolean handleRewards(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    String action = args.length >= 2 ? args[1].toLowerCase(Locale.ROOT) : "status";
    return switch (action) {
      case "pending" -> {
        sendRewardPending(sender);
        yield true;
      }
      case "last" -> {
        sendRewardLast(sender);
        yield true;
      }
      case "retry" -> handleRewardRetry(sender, args);
      default -> {
        sendRewardStatus(sender);
        yield true;
      }
    };
  }

  private boolean handleDoctor(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    String section = args.length >= 2 ? args[1].toLowerCase(Locale.ROOT) : "all";
    boolean any = false;
    if ("rewards".equals(section) || "all".equals(section)) {
      send(sender, ChatColor.GOLD + "RealCore Doctor — Rewards");
      for (DoctorCheck check : RealCoreDoctor.rewards(plugin)) {
        send(sender, colorForDoctor(check.level()) + check.formatLine());
      }
      any = true;
    }
    if ("seasonal".equals(section) || "all".equals(section)) {
      send(sender, ChatColor.GOLD + "RealCore Doctor — Seasonal");
      for (DoctorCheck check : RealCoreDoctor.seasonal(plugin)) {
        send(sender, colorForDoctor(check.level()) + check.formatLine());
      }
      any = true;
    }
    if (!any) {
      send(sender, ChatColor.YELLOW + "Usage: /rf doctor [rewards|seasonal|all]");
    }
    return true;
  }

  private boolean handleSeasonal(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    LobbyManager lobby = plugin.lobbyManager();
    if (lobby == null) {
      send(sender, ChatColor.RED + "Lobby module is not loaded.");
      return true;
    }
    SeasonalEventsService seasonal = lobby.seasonalEventsService();
    String action = args.length >= 2 ? args[1].toLowerCase(Locale.ROOT) : "status";
    return switch (action) {
      case "preview" -> handleSeasonalPreview(sender, args, seasonal);
      case "stoppreview" -> {
        seasonal.stopPreview();
        send(sender, ChatColor.GREEN + "Seasonal preview stopped (show lock and scheduled tasks cleared).");
        yield true;
      }
      default -> {
        sendSeasonalStatus(sender, seasonal);
        yield true;
      }
    };
  }

  private boolean handleSeasonalPreview(CommandSender sender, String[] args, SeasonalEventsService seasonal) {
    if (args.length < 3 || args[2].isBlank()) {
      send(sender, ChatColor.YELLOW + "Usage: /rf seasonal preview <eventId>");
      send(sender, ChatColor.GRAY + "Valid ids: " + com.realfiction.realcore.lobby.seasonal.SeasonalPreviewCatalog.validIdsMessage());
      return true;
    }
    com.realfiction.realcore.lobby.seasonal.SeasonalPreviewController.PreviewStartResult result =
        seasonal.preview(args[2], sender);
    if (!result.success()) {
      send(sender, ChatColor.RED + "Could not start seasonal preview: " + result.message() + ".");
      return true;
    }
    send(sender, ChatColor.GREEN + result.message());
    return true;
  }

  private void sendSeasonalStatus(CommandSender sender, SeasonalEventsService seasonal) {
    SeasonalEventsService.SeasonalStatus status = seasonal.status();
    send(sender, ChatColor.GOLD + "RealCore Seasonal");
    send(sender, ChatColor.YELLOW + "Seasonal service loaded: " + ChatColor.WHITE + status.seasonalServiceLoaded());
    send(sender, ChatColor.YELLOW + "Calendar active event: " + ChatColor.WHITE
        + (status.calendarActiveEventId().isBlank() ? "none" : status.calendarActiveEventId()));
    send(sender, ChatColor.YELLOW + "Effective event: " + ChatColor.WHITE
        + (status.effectiveEventId().isBlank() ? "none" : status.effectiveEventId()));
    send(sender, ChatColor.YELLOW + "Preview running: " + ChatColor.WHITE + status.previewRunning());
    send(sender, ChatColor.YELLOW + "Preview id: " + ChatColor.WHITE
        + (status.previewId().isBlank() ? "none" : status.previewId()));
    send(sender, ChatColor.YELLOW + "Show lock running: " + ChatColor.WHITE + status.showLockRunning());
    send(sender, ChatColor.YELLOW + "Ambience preview override: " + ChatColor.WHITE
        + (status.ambiencePreviewEventId().isBlank() ? "none" : status.ambiencePreviewEventId()));
    send(sender, ChatColor.YELLOW + "Spawn ambience running: " + ChatColor.WHITE + status.spawnAmbienceRunning());
    send(sender, ChatColor.YELLOW + "Ambience theme: " + ChatColor.WHITE + status.ambienceTheme());
    send(sender, ChatColor.YELLOW + "Configured lobby worlds: " + ChatColor.WHITE + status.configuredLobbyWorlds());
    send(sender, ChatColor.YELLOW + "Loaded lobby worlds: " + ChatColor.WHITE + status.loadedLobbyWorlds());
    send(sender, ChatColor.YELLOW + "Available worlds: " + ChatColor.GRAY + status.availableWorlds());
    send(sender, ChatColor.YELLOW + "Resolved preview origin: " + ChatColor.WHITE + status.resolvedPreviewOrigin());
    send(sender, ChatColor.YELLOW + "Last preview start: " + ChatColor.WHITE
        + (status.lastPreviewStart().isBlank() ? "never" : status.lastPreviewStart()));
    if (status.lastPreviewFailure() != null && !status.lastPreviewFailure().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last preview failure: " + ChatColor.RED + status.lastPreviewFailure());
    }
    send(sender, ChatColor.YELLOW + "Lobby players: " + ChatColor.WHITE + status.lobbyPlayerCount());
    if (status.lastAmbienceFailure() != null && !status.lastAmbienceFailure().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last ambience issue: " + ChatColor.RED + status.lastAmbienceFailure());
    }
    send(sender, ChatColor.GRAY + "Registered events: " + status.registeredEvents());
  }

  private ChatColor colorForDoctor(com.realfiction.realcore.doctor.DoctorLevel level) {
    return switch (level) {
      case PASS -> ChatColor.GREEN;
      case WARN -> ChatColor.YELLOW;
      case FAIL -> ChatColor.RED;
    };
  }

  private void sendRewardStatus(CommandSender sender) {
    RealCoreConfig config = plugin.realCoreConfig();
    RewardPoller poller = plugin.rewardPoller();
    RewardPollTelemetry telemetry = poller == null ? null : poller.telemetry();

    send(sender, ChatColor.GOLD + "RealCore Rewards Status");
    send(sender, ChatColor.YELLOW + "Module rewards: "
        + (config != null && config.modules().rewards() ? ChatColor.GREEN + "enabled" : ChatColor.RED + "disabled"));
    send(sender, ChatColor.YELLOW + "Poller: " + statusText(plugin.rewardPollingActive()));
    send(sender, ChatColor.YELLOW + "HMAC: "
        + (config != null && config.hmacSecretConfigured() ? ChatColor.GREEN + "configured" : ChatColor.RED + "missing"));
    send(sender, ChatColor.YELLOW + "Base URL: "
        + ChatColor.WHITE + (config == null ? "unknown" : config.baseUrl()));
    send(sender, ChatColor.YELLOW + "LuckPerms: " + statusText(plugin.luckPermsAvailable()));
    send(sender, ChatColor.YELLOW + "Unsafe rewards: "
        + (config != null && config.allowUnsafeRewards() ? ChatColor.RED + "allowed" : ChatColor.GREEN + "blocked"));
    send(sender, ChatColor.YELLOW + "Product mappings: " + ChatColor.WHITE
        + (config == null ? 0 : ProductPermissionResolver.effectiveMappings(config).size()));
    send(sender, ChatColor.YELLOW + "Configured commands: " + ChatColor.WHITE + configuredRewardCommandCount(config));
    send(sender, ChatColor.YELLOW + "Delivered (ledger): " + ChatColor.WHITE + plugin.deliveredLedgerSize());
    send(sender, ChatColor.YELLOW + "Pending acks: " + ChatColor.WHITE + plugin.pendingAckCount());

    if (telemetry != null) {
      send(sender, ChatColor.YELLOW + "Last poll: " + ChatColor.WHITE
          + (telemetry.lastPollAt() == null ? "never" : telemetry.lastPollAt()));
      send(sender, ChatColor.YELLOW + "Last poll HTTP: " + ChatColor.WHITE + telemetry.lastPollHttpStatus());
      send(sender, ChatColor.YELLOW + "Delivered count: " + ChatColor.WHITE + telemetry.deliveredCount());
      send(sender, ChatColor.YELLOW + "Failed count: " + ChatColor.WHITE + telemetry.failedCount());
      if (!telemetry.lastDeliveryFailure().isBlank()) {
        send(sender, ChatColor.YELLOW + "Last failure: " + ChatColor.RED + telemetry.lastDeliveryFailure());
      }
      if (!telemetry.lastPollError().isBlank()) {
        send(sender, ChatColor.YELLOW + "Last poll error: " + ChatColor.RED + telemetry.lastPollError());
      }
    }
  }

  private void sendRewardPending(CommandSender sender) {
    send(sender, ChatColor.GOLD + "Pending reward acknowledgements (" + plugin.pendingAckCount() + ")");
    List<String> pending = plugin.pendingAckSummaries(25);
    if (pending.isEmpty()) {
      send(sender, ChatColor.GRAY + "None.");
      return;
    }
    for (String line : pending) {
      send(sender, ChatColor.GRAY + " - " + line);
    }
  }

  private void sendRewardLast(CommandSender sender) {
    RewardPoller poller = plugin.rewardPoller();
    RewardPollTelemetry telemetry = poller == null ? null : poller.telemetry();
    send(sender, ChatColor.GOLD + "Last reward activity");
    if (telemetry == null) {
      send(sender, ChatColor.GRAY + "Poller not loaded.");
      return;
    }
    send(sender, ChatColor.YELLOW + "Last reward id: " + ChatColor.WHITE + telemetry.lastDeliveredRewardId());
    send(sender, ChatColor.YELLOW + "Last failure: " + ChatColor.WHITE + telemetry.lastDeliveryFailure());
    send(sender, ChatColor.YELLOW + "Last poll error: " + ChatColor.WHITE + telemetry.lastPollError());
  }

  private boolean handleRewardRetry(CommandSender sender, String[] args) {
    if (args.length < 3) {
      send(sender, ChatColor.YELLOW + "Usage: /rf rewards retry <rewardId>");
      return true;
    }
    String rewardId = args[2];
    if (plugin.forceRetryRewardAck(rewardId)) {
      send(sender, ChatColor.GREEN + "Queued immediate retry for rewardId=" + rewardId);
    } else {
      send(sender, ChatColor.RED + "No pending acknowledgement found for rewardId=" + rewardId);
    }
    return true;
  }

  private static int configuredRewardCommandCount(RealCoreConfig config) {
    if (config == null) {
      return 0;
    }
    int count = 0;
    for (List<String> commands : config.commandsByRewardKey().values()) {
      count += commands.size();
    }
    for (List<String> commands : config.commandsByProductSlug().values()) {
      count += commands.size();
    }
    return count;
  }

  private boolean handleLink(CommandSender sender, String[] args) {
    if (args.length != 2) {
      send(sender, ChatColor.YELLOW + "Usage: /realfiction link <code>");
      return true;
    }
    if (!(sender instanceof Player player)) {
      send(sender, "Only players can link a Minecraft account.");
      return true;
    }
    if (!plugin.servicesLoaded() || plugin.accountLinkService() == null) {
      send(player, ChatColor.RED + "RealFiction linking is not ready yet. Please tell staff.");
      return true;
    }
    send(player, ChatColor.YELLOW + "Checking your RealFiction link code...");
    plugin.accountLinkService().confirm(player, args[1]);
    return true;
  }

  private boolean handleOpenMenu(CommandSender sender, String menuId) {
    if (!(sender instanceof Player player)) {
      send(sender, "Only players can open menus.");
      return true;
    }
    if (!canUsePlayerCommand(sender)) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    LobbyManager lobby = plugin.lobbyManager();
    if (lobby == null) {
      send(player, ChatColor.RED + "Lobby features are not ready yet.");
      return true;
    }
    lobby.menuService().open(player, menuId);
    return true;
  }

  private boolean handleSpawn(CommandSender sender) {
    if (!(sender instanceof Player player)) {
      send(sender, "Only players can teleport to spawn.");
      return true;
    }
    if (!canUsePlayerCommand(sender)) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    LobbyManager lobby = plugin.lobbyManager();
    if (lobby == null || lobby.spawnLocation() == null) {
      send(player, ChatColor.RED + "Lobby spawn is not set yet.");
      return true;
    }
    lobby.teleportToSpawn(player);
    send(player, ChatColor.GREEN + "Teleporting to spawn...");
    return true;
  }

  private boolean handleSetSpawn(CommandSender sender) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    if (!(sender instanceof Player player)) {
      send(sender, "Only players can set the lobby spawn.");
      return true;
    }
    LobbyManager lobby = plugin.lobbyManager();
    if (lobby == null) {
      send(player, ChatColor.RED + "Lobby features are not ready yet.");
      return true;
    }
    if (lobby.setSpawn(player)) {
      send(player, ChatColor.GREEN + "Lobby spawn set to your current location.");
    } else {
      send(player, ChatColor.RED + "Could not set lobby spawn.");
    }
    return true;
  }

  private boolean handleCosmetics(CommandSender sender, String[] args) {
    if (args.length >= 2 && "pets".equalsIgnoreCase(args[1])) {
      if (!sender.hasPermission("realcore.admin")) {
        send(sender, ChatColor.RED + "You do not have permission to do that.");
        return true;
      }
      sendPetDiagnostics(sender);
      return true;
    }
    if (!(sender instanceof Player player)) {
      send(sender, "Only players can open cosmetics.");
      return true;
    }
    if (plugin.cosmeticsManager() == null) {
      send(player, ChatColor.RED + "Cosmetics are not ready yet.");
      return true;
    }
    plugin.cosmeticsManager().open(player);
    return true;
  }

  private void sendPetDiagnostics(CommandSender sender) {
    CosmeticsManager cosmetics = plugin.cosmeticsManager();
    if (cosmetics == null) {
      send(sender, ChatColor.RED + "Cosmetics are not ready yet.");
      return;
    }
    send(sender, ChatColor.GOLD + "RealCore Cosmetic Pets");
    send(sender, ChatColor.YELLOW + "Definitions: " + ChatColor.WHITE + cosmetics.petDefinitionCount());
    send(sender, ChatColor.YELLOW + "Active pets: " + ChatColor.WHITE + cosmetics.activePetCount());
    send(sender, ChatColor.YELLOW + "Selected pets (online): " + ChatColor.WHITE + cosmetics.selectedPetCount());
    send(sender, ChatColor.YELLOW + "Move interval: " + ChatColor.WHITE + cosmetics.petMoveTickPeriod() + " ticks");
    String failure = cosmetics.lastPetSpawnFailure();
    send(sender, ChatColor.YELLOW + "Last spawn failure: " + ChatColor.WHITE
        + (failure == null || failure.isBlank() ? "none" : failure));
  }

  private boolean handleHelp(CommandSender sender, String label) {
    send(sender, ChatColor.GOLD + "RealFiction");
    send(sender, ChatColor.YELLOW + "Use " + ChatColor.WHITE + "/" + label + " link <code>" + ChatColor.YELLOW + " to link your account.");
    if (canUsePlayerCommand(sender)) {
      send(sender, ChatColor.YELLOW + "Use " + ChatColor.WHITE + "/" + label + " menu" + ChatColor.YELLOW + " for the game menu, "
          + ChatColor.WHITE + "/" + label + " lobbies" + ChatColor.YELLOW + ", or " + ChatColor.WHITE + "/" + label + " spawn" + ChatColor.YELLOW + ".");
    }
    if (sender instanceof Player) {
      send(sender, ChatColor.YELLOW + "Use " + ChatColor.WHITE + "/" + label + " cosmetics" + ChatColor.YELLOW + " to open cosmetics.");
    }
    if (sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.YELLOW + "Admin: " + ChatColor.WHITE + "/" + label
          + " status|stats|stats flush|economy|economy audit|economy balance|economy shadow|economy syncfromdb|economy flush|economy test|herobrine|rewards|reload|setspawn");
    }
    if (!sender.hasPermission("realcore.admin") && hasHerobrineAdmin(sender)) {
      send(sender, ChatColor.YELLOW + "Herobrine: " + ChatColor.WHITE + "/" + label
          + " herobrine status|debug|test");
    }
    return true;
  }

  private boolean canUsePlayerCommand(CommandSender sender) {
    if (sender.hasPermission("realcore.admin")) {
      return true;
    }
    LobbyManager lobby = plugin.lobbyManager();
    return lobby != null && lobby.config().playerCommands();
  }

  private void sendStatus(CommandSender sender) {
    RealCoreConfig config = plugin.realCoreConfig();
    send(sender, ChatColor.GOLD + "RealCore Status");
    send(sender, ChatColor.YELLOW + "Plugin: " + statusText(plugin.isEnabled() && plugin.servicesLoaded()));

    if (config == null) {
      send(sender, ChatColor.RED + "Config is not loaded. Check the server console.");
      return;
    }

    RealCoreScheduler scheduler = plugin.scheduler();
    LobbyManager lobby = plugin.lobbyManager();
    send(sender, ChatColor.YELLOW + "Server ID: " + ChatColor.WHITE + config.serverId());
    send(sender, ChatColor.YELLOW + "Base URL: " + ChatColor.WHITE + config.baseUrl());
    send(sender, ChatColor.YELLOW + "Base poll interval: " + ChatColor.WHITE + config.pollInterval().toSeconds() + "s");
    send(sender, ChatColor.YELLOW + "Scheduler: " + ChatColor.WHITE + (scheduler == null ? "not loaded" : scheduler.name()));
    send(sender, ChatColor.YELLOW + "Reward polling: " + statusText(plugin.rewardPollingActive()));
    send(sender, ChatColor.YELLOW + "Pending acks: " + ChatColor.WHITE + plugin.pendingAckCount()
        + ChatColor.GRAY + " (delivered ledger: " + plugin.deliveredLedgerSize() + ")");
    send(sender, ChatColor.YELLOW + "LuckPerms: " + statusText(plugin.luckPermsAvailable()));
    send(sender, ChatColor.YELLOW + "Website auth: " + statusText(config.hmacSecretConfigured()));
    if (lobby != null) {
      send(sender, ChatColor.YELLOW + "Lobby module: " + statusText(lobby.config().enabled()));
      send(sender, ChatColor.YELLOW + "Lobby worlds: " + ChatColor.WHITE + String.join(", ", lobby.config().worlds()));
      String menus = lobby.menuRegistry().keys().isEmpty()
          ? "none"
          : String.join(", ", lobby.menuRegistry().keys());
      send(sender, ChatColor.YELLOW + "Menus: " + ChatColor.WHITE + menus
          + ChatColor.GRAY + " (" + lobby.menuRegistry().count() + ")");
    }
    send(sender, ChatColor.YELLOW + "Cosmetics: " + statusText(plugin.cosmeticsManager() != null));
    appendCosmeticPetStatus(sender);
    appendSeasonalStatus(sender);
    appendHalloweenStatus(sender);
    appendPlaytimeStatus(sender, config);
    appendNetworkStatsStatus(sender, config);
    appendEconomyStatus(sender);
  }

  private void appendSeasonalStatus(CommandSender sender) {
    LobbyManager lobby = plugin.lobbyManager();
    if (lobby == null || !lobby.config().enabled()) {
      send(sender, ChatColor.YELLOW + "Seasonal ambience: " + ChatColor.GRAY + "lobby off");
      return;
    }
    SeasonalEventsService.SeasonalStatus status = lobby.seasonalEventsService().status();
    String active = status.previewRunning()
        ? status.previewId() + " (cinematic preview)"
        : (status.calendarActiveEventId().isBlank() ? "none" : status.calendarActiveEventId());
    send(sender, ChatColor.YELLOW + "Seasonal: " + ChatColor.WHITE + active
        + ChatColor.GRAY + ", show lock " + (status.showLockRunning() ? "on" : "off")
        + ", ambience " + (status.spawnAmbienceRunning() ? "running" : "idle")
        + ", theme " + status.ambienceTheme());
  }

  private void appendHalloweenStatus(CommandSender sender) {
    HerobrineStalkerService stalker = plugin.herobrineStalkerService();
    if (stalker == null) {
      send(sender, ChatColor.YELLOW + "Halloween Herobrine: " + ChatColor.GRAY + "not loaded");
      return;
    }
    send(sender, ChatColor.YELLOW + "Halloween Herobrine: " + ChatColor.WHITE + stalker.statusSummary());
    if (stalker.lastSkipReason() != null && !stalker.lastSkipReason().isBlank()) {
      send(sender, ChatColor.YELLOW + "Halloween last skip: " + ChatColor.GRAY + stalker.lastSkipReason());
    }
    if (stalker.lastFailure() != null && !stalker.lastFailure().isBlank()) {
      send(sender, ChatColor.YELLOW + "Halloween last issue: " + ChatColor.RED + stalker.lastFailure());
    }
  }

  private void appendCosmeticPetStatus(CommandSender sender) {
    CosmeticsManager cosmetics = plugin.cosmeticsManager();
    if (cosmetics == null) {
      send(sender, ChatColor.YELLOW + "Cosmetic pets: " + ChatColor.GRAY + "not loaded");
      return;
    }
    String failure = cosmetics.lastPetSpawnFailure();
    send(sender, ChatColor.YELLOW + "Cosmetic pets: " + ChatColor.WHITE + cosmetics.activePetCount() + " active"
        + ChatColor.GRAY + " / " + cosmetics.petDefinitionCount() + " definitions"
        + ChatColor.GRAY + ", " + cosmetics.selectedPetCount() + " selected online"
        + ChatColor.GRAY + ", move every " + cosmetics.petMoveTickPeriod() + " ticks");
    if (failure != null && !failure.isBlank()) {
      send(sender, ChatColor.YELLOW + "Last pet spawn failure: " + ChatColor.RED + failure);
    }
  }

  private void appendPlaytimeStatus(CommandSender sender, RealCoreConfig config) {
    if (!config.modules().playtime()) {
      send(sender, ChatColor.YELLOW + "Playtime: " + ChatColor.GRAY + "disabled (module off)");
      return;
    }
    PlaytimeTracker tracker = plugin.playtimeTracker();
    if (tracker == null) {
      send(sender, ChatColor.YELLOW + "Playtime: " + ChatColor.RED + "not ready");
      return;
    }
    send(sender, ChatColor.YELLOW + "Playtime: " + ChatColor.GREEN + "ready"
        + ChatColor.GRAY + " (" + tracker.activeSessionCount() + " active, "
        + tracker.pendingEventCount() + " pending)");
  }

  private void appendNetworkStatsStatus(CommandSender sender, RealCoreConfig config) {
    if (!config.modules().stats()) {
      send(sender, ChatColor.YELLOW + "Stat cache: " + ChatColor.GRAY + "disabled (module off)");
      return;
    }
    NetworkStatService stats = plugin.networkStatService();
    if (stats == null) {
      send(sender, ChatColor.YELLOW + "Stat cache: " + ChatColor.RED + "not ready");
    } else {
      long ago = stats.lastRefreshAgoSeconds();
      send(sender, ChatColor.YELLOW + "Stat cache: " + ChatColor.GREEN + stats.cachedKeyCount() + " keys"
          + ChatColor.GRAY + ", top " + stats.configuredTopN()
          + ", every " + stats.refreshIntervalSeconds() + "s");
      send(sender, ChatColor.YELLOW + "Stat refresh: " + ChatColor.WHITE + stats.refreshSuccessCount()
          + " ok / " + stats.refreshFailureCount() + " fail"
          + (ago >= 0 ? ChatColor.GRAY + ", last " + ago + "s ago" : ChatColor.GRAY + ", never refreshed"));
      String failure = stats.lastFailureMessage();
      if (failure != null && !failure.isBlank()) {
        send(sender, ChatColor.YELLOW + "Last stat error: " + ChatColor.RED + failure);
      }
      send(sender, ChatColor.YELLOW + "Stat keys: " + ChatColor.WHITE + String.join(", ", stats.configuredStatKeys()));
    }
    appendNetworkStatWriterStatus(sender);
  }

  private void appendNetworkStatWriterStatus(CommandSender sender) {
    BufferedNetworkStatWriter writer = plugin.bufferedNetworkStatWriter();
    if (writer == null) {
      send(sender, ChatColor.YELLOW + "Stat writer: " + ChatColor.RED + "not ready");
      return;
    }
    long ago = writer.lastFlushAgoSeconds();
    send(sender, ChatColor.YELLOW + "Stat writer: " + ChatColor.GREEN + writer.queuedEventCount() + " queued"
        + ChatColor.GRAY + " (working " + writer.workingEventCountSnapshot()
        + ", retry batches " + writer.pendingBatchCount() + ")"
        + ", every " + writer.flushIntervalSeconds() + "s, buffer " + writer.bufferSize());
    send(sender, ChatColor.YELLOW + "Stat flush: " + ChatColor.WHITE + writer.flushSuccessCount()
        + " ok / " + writer.flushFailureCount() + " fail"
        + ChatColor.GRAY + ", " + writer.duplicateBatchCount() + " duplicate, dropped "
        + writer.droppedBatchCount() + " batches / " + writer.droppedEventCount() + " events"
        + (ago >= 0 ? ", last " + ago + "s ago" : ", never flushed"));
    String failure = writer.lastFailureMessage();
    if (failure != null && !failure.isBlank()) {
      send(sender, ChatColor.YELLOW + "Last writer error: " + ChatColor.RED + failure);
    }
    appendStatProducerStatus(sender);
  }

  private void appendStatProducerStatus(CommandSender sender) {
    StatsConfig statsConfig = StatsConfig.from(plugin.getConfig().getConfigurationSection("stats"));
    StatsConfig.ProducerConfig producers = statsConfig.producers();
    send(sender, ChatColor.YELLOW + "Producers: "
        + ChatColor.GRAY + "kills/deaths=" + statusToggle(producers.killsDeaths())
        + ChatColor.GRAY + ", blocks_broken=" + statusToggle(producers.blocksBroken())
        + ChatColor.GRAY + ", votes=" + statusToggle(producers.votes())
        + ChatColor.GRAY + ", economy_mirror=" + statusToggle(producers.economyMirror()));
    if (producers.economyMirror()) {
      EconomyMirrorService mirror = plugin.economyMirrorService();
      if (mirror == null) {
        send(sender, ChatColor.YELLOW + "Economy mirror: " + ChatColor.RED + "not ready");
      } else {
        long ago = mirror.lastMirrorAgoSeconds();
        String availability = mirror.economyAvailable() ? ChatColor.GREEN + "vault bound" : ChatColor.GRAY + "vault dormant";
        send(sender, ChatColor.YELLOW + "Economy mirror: " + availability
            + ChatColor.GRAY + ", every " + mirror.intervalSeconds() + "s"
            + ", " + mirror.mirroredPlayerCount() + " mirrored / " + mirror.failureCount() + " failures"
            + (ago >= 0 ? ", last " + ago + "s ago" : ", never run"));
      }
    }
  }

  private String statusToggle(boolean on) {
    return on ? ChatColor.GREEN + "on" + ChatColor.GRAY : ChatColor.RED + "off" + ChatColor.GRAY;
  }

  private boolean handleStats(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    if (args.length >= 2 && "flush".equalsIgnoreCase(args[1])) {
      return handleStatsFlush(sender);
    }
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.RED + "Config is not loaded.");
      return true;
    }
    send(sender, ChatColor.GOLD + "RealCore Network Stats");
    appendPlaytimeStatus(sender, config);
    appendNetworkStatsStatus(sender, config);
    return true;
  }

  private boolean handleEconomy(CommandSender sender, String[] args) {
    if (!sender.hasPermission("realcore.admin")) {
      send(sender, ChatColor.RED + "You do not have permission to do that.");
      return true;
    }
    if (args.length >= 2 && "flush".equalsIgnoreCase(args[1])) {
      EconomyService economy = plugin.economyService();
      if (economy == null || !economy.writerRunning()) {
        send(sender, ChatColor.RED + "Global economy writer is not running.");
        return true;
      }
      int queuedBefore = economy.writer().queuedTransactionCount();
      economy.requestFlush();
      send(sender, ChatColor.GREEN + "Global economy flush requested" + ChatColor.GRAY
          + " (" + queuedBefore + " queued before; flush is async, see /rf economy for the result).");
      return true;
    }
    if (args.length >= 2 && "test".equalsIgnoreCase(args[1])) {
      return handleEconomyTest(sender, args);
    }
    if (args.length >= 2 && "audit".equalsIgnoreCase(args[1])) {
      return handleEconomyAudit(sender, args);
    }
    if (args.length >= 2 && "syncfromdb".equalsIgnoreCase(args[1])) {
      return handleEconomySyncFromDb(sender, args);
    }
    if (args.length >= 2 && "sync-vault".equalsIgnoreCase(args[1])) {
      return handleEconomyVaultSync(sender, args);
    }
    if (args.length >= 2 && "reconcile".equalsIgnoreCase(args[1])) {
      return handleEconomyReconcile(sender);
    }
    if (args.length >= 2 && "provider".equalsIgnoreCase(args[1])) {
      send(sender, ChatColor.GOLD + "RealCore Economy Provider");
      appendEconomyProviderStatus(sender);
      return true;
    }
    if (args.length >= 2 && "balance".equalsIgnoreCase(args[1])) {
      return handleEconomyBalance(sender, args);
    }
    if (args.length >= 2 && "shadow".equalsIgnoreCase(args[1])) {
      send(sender, ChatColor.GOLD + "RealCore Vault Delta Shadow");
      appendVaultDeltaShadowStatus(sender, true);
      return true;
    }
    if (args.length >= 2 && "gameplay-credit".equalsIgnoreCase(args[1])) {
      return GameplayCreditCommand.handle(plugin, sender, args);
    }
    if (args.length >= 2 && "gameplay".equalsIgnoreCase(args[1])) {
      if (args.length >= 3 && "simulate".equalsIgnoreCase(args[2])) {
        return GameplayEconomySimulateCommand.handle(plugin, sender, args);
      }
      if (args.length >= 3 && "preflight".equalsIgnoreCase(args[2])) {
        return handleEconomyGameplayPreflight(sender, args);
      }
      if (args.length >= 3 && ("earn".equalsIgnoreCase(args[2]) || "spend".equalsIgnoreCase(args[2]))) {
        return handleEconomyGameplayEarnSpend(sender, args);
      }
      send(sender, ChatColor.GOLD + "RealCore Gameplay Economy Sync");
      if (args.length >= 3 && "producers".equalsIgnoreCase(args[2])) {
        appendGameplayProducerStatus(sender);
      } else {
        appendGameplayEconomyStatus(sender, true);
      }
      return true;
    }

    send(sender, ChatColor.GOLD + "RealCore Global Economy");
    appendEconomyStatus(sender);
    send(sender, ChatColor.GRAY + "No Vault provider is registered by RealCore.");
    return true;
  }

  private void appendEconomyProviderStatus(CommandSender sender) {
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.YELLOW + "Provider: " + ChatColor.RED + "config not loaded");
      return;
    }
    var pc = config.economy().provider();
    String mode = !pc.enabled()
        ? ChatColor.GRAY + "disabled"
        : (pc.shadowMode() ? ChatColor.AQUA + "shadow (observe-only)" : ChatColor.RED + "LIVE");
    send(sender, ChatColor.YELLOW + "Provider: " + mode
        + ChatColor.GRAY + ", failClosed " + pc.failClosed()
        + ", currency " + pc.currencyNamePlural() + " (" + pc.currencySymbol() + ", " + pc.fractionalDigits() + "dp)");
    send(sender, ChatColor.YELLOW + "Provider allowlist: " + ChatColor.WHITE
        + (pc.backendAllowlist().isEmpty() ? "(none)" : String.join(", ", pc.backendAllowlist())));
    EconomyProviderService provider = plugin.economyProviderService();
    if (provider != null) {
      send(sender, ChatColor.YELLOW + "Provider activity: "
          + (provider.enabled() ? ChatColor.GREEN + "active" : ChatColor.GRAY + "inactive")
          + ChatColor.GRAY + " (" + provider.statusSummary() + ")");
    }
  }

  private boolean handleEconomyReconcile(CommandSender sender) {
    EconomyReconciliationService service = plugin.economyReconciliationService();
    if (service == null || !service.enabled()) {
      send(sender, ChatColor.RED + "Auto DB-to-Vault reconcile is disabled. Enable "
          + "economy.reconcile.enabled and add this server.id to economy.reconcile.backendAllowlist "
          + "(and economy.dbBalanceReadEnabled) first.");
      return true;
    }
    RealCoreConfig config = plugin.realCoreConfig();
    boolean dryRun = config != null && config.economy().reconcile().dryRun();
    int scanned = service.triggerOnlineReconcile();
    if (scanned < 0) {
      send(sender, ChatColor.RED + "Auto reconcile is not running.");
      return true;
    }
    String mode = dryRun
        ? ChatColor.AQUA + "DRY-RUN" + ChatColor.GRAY + " (logs only, no balance changes)"
        : ChatColor.RED + "LIVE" + ChatColor.GRAY + " (will adjust local Vault balances)";
    send(sender, ChatColor.GOLD + "Reconcile mode: " + mode);
    send(sender, ChatColor.GREEN + "Reconcile pass triggered for " + scanned + " online player(s)."
        + ChatColor.GRAY + " Pull-only; results are async — see the server log and /rf economy.");
    return true;
  }

  private boolean handleEconomyGameplayEarnSpend(CommandSender sender, String[] args) {
    // /rf economy gameplay <earn|spend> <player|uuid> <amountMinor> <source> [eventId]
    // Real gameplay capture for reward hooks (e.g. ajParkour). Goes to the DB ledger via the
    // generic producer; the reconciler then mirrors it into each server's balance.
    if (args.length < 6) {
      send(sender, ChatColor.YELLOW
          + "Usage: /rf economy gameplay <earn|spend> <player|uuid> <amountMinor> <source> [eventId]");
      return true;
    }
    GameplayEconomySyncService sync = plugin.gameplayEconomySyncService();
    GenericGameplayEconomyProducerService producer = sync == null ? null : sync.genericProducer();
    if (producer == null) {
      send(sender, ChatColor.RED + "Gameplay economy is not loaded (needs modules.economy, "
          + "economy.enabled, and economy.gameplaySync.enabled).");
      return true;
    }

    GameplayEconomyCategory category = "earn".equalsIgnoreCase(args[2])
        ? GameplayEconomyCategory.GAMEPLAY_EARN
        : GameplayEconomyCategory.GAMEPLAY_SPEND;

    long amountMinor;
    try {
      amountMinor = Long.parseLong(args[4].trim());
    } catch (NumberFormatException ex) {
      send(sender, ChatColor.RED + "amountMinor must be a whole number of minor units (10000 = $100.00).");
      return true;
    }
    if (amountMinor <= 0) {
      send(sender, ChatColor.RED + "amountMinor must be positive.");
      return true;
    }

    String source = args[5].trim();

    UUID uuid;
    String name;
    Player online = Bukkit.getPlayerExact(args[3]);
    if (online != null) {
      uuid = online.getUniqueId();
      name = online.getName();
    } else {
      try {
        uuid = UUID.fromString(args[3]);
        name = args[3];
      } catch (IllegalArgumentException ex) {
        send(sender, ChatColor.RED + "Player must be online or a valid UUID.");
        return true;
      }
    }

    // A unique eventId per call so repeated rewards each credit; dedup only catches retries of the
    // SAME explicit eventId. Pass a stable id as the 7th arg if you want idempotency.
    String eventId = args.length >= 7 ? args[6].trim() : source + ":" + uuid + ":" + System.nanoTime();

    GameplayEconomyEvent event = GameplayEconomyEvent.create(
        uuid, name, amountMinor, category, source, eventId, category.ledgerCategory().apiValue());
    GenericGameplayEconomyProducerService.SubmitResult result = producer.submit(event);

    if (result.accepted()) {
      // Instant /bal on this server: credit the local Vault now. The reconciler's HOLD branch keeps
      // this from being double-applied when the captured tx later reaches the DB.
      if (!result.dryRun()) {
        EconomyReconciliationService recon = plugin.economyReconciliationService();
        if (recon != null) {
          recon.creditLocalImmediately(uuid, amountMinor, category == GameplayEconomyCategory.GAMEPLAY_EARN);
        }
      }
      send(sender, ChatColor.GREEN + "Captured " + category.ledgerCategory().apiValue() + " " + amountMinor
          + " minor for " + name + " (source " + source + ")"
          + (result.dryRun() ? ChatColor.YELLOW + " [dry-run]" : ""));
    } else {
      send(sender, ChatColor.RED + "Rejected: " + result.rejectionReason());
    }
    return true;
  }

  private boolean handleEconomyGameplayPreflight(CommandSender sender, String[] args) {
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.RED + "RealCore config is not loaded.");
      return true;
    }

    GameplayEconomyPreflightService.Mode mode = GameplayEconomyPreflightService.parseMode(
        args.length >= 4 ? args[3] : null);
    EconomyService economy = plugin.economyService();
    GameplayEconomyTransactionBuffer buffer = plugin.gameplayEconomyTransactionBuffer();
    GameplayEconomyPreflightService service = new GameplayEconomyPreflightService();
    GameplayEconomyPreflightService.Snapshot snapshot = new GameplayEconomyPreflightService.Snapshot(
        config,
        economy,
        buffer,
        GameplayEconomyPreflightService.runtimeProbeFromPlugin(plugin)
    );

    send(sender, ChatColor.YELLOW + "Running gameplay economy preflight ("
        + GameplayEconomyPreflightService.modeDisplayName(mode) + ")...");
    GameplayEconomyPreflightService.Report report = service.run(mode, snapshot);
    sendGameplayPreflightReport(sender, report);

    if (economy == null || !config.hmacSecretConfigured()) {
      send(sender, ChatColor.GRAY + "API probe skipped: economy service or HMAC not ready.");
      send(sender, ChatColor.GOLD + "Summary: " + colorPreflightSummary(report.summaryLabel()));
      send(sender, ChatColor.GRAY + "Read-only: no transactions, Vault changes, or policy writes.");
      return true;
    }

    String balanceGuard = economy.dbBalanceReadGuardReason();
    if (!balanceGuard.isBlank()) {
      GameplayEconomyPreflightService.Report withApi = service.withApiChecks(
          report,
          GameplayEconomyPreflightService.ApiProbeResult.skipped(balanceGuard)
      );
      sendGameplayPreflightApiChecks(sender, withApi, report.checks().size());
      send(sender, ChatColor.GOLD + "Summary: " + colorPreflightSummary(withApi.summaryLabel()));
      send(sender, ChatColor.GRAY + "Read-only: no transactions, Vault changes, or policy writes.");
      return true;
    }

    send(sender, ChatColor.YELLOW + "Probing read-only economy API (balance)...");
    economy.fetchBalanceReadOnly(GameplayEconomyPreflightService.API_PROBE_UUID).whenComplete((snapshotResult, error) -> {
      GameplayEconomyPreflightService.ApiProbeResult apiResult = mapPreflightApiProbe(error);
      GameplayEconomyPreflightService.Report withApi = service.withApiChecks(report, apiResult);
      sendGameplayPreflightApiChecks(sender, withApi, report.checks().size());
      send(sender, ChatColor.GOLD + "Summary: " + colorPreflightSummary(withApi.summaryLabel()));
      send(sender, ChatColor.GRAY + "Read-only: no transactions, Vault changes, or policy writes.");
    });
    return true;
  }

  private GameplayEconomyPreflightService.ApiProbeResult mapPreflightApiProbe(Throwable error) {
    if (error == null) {
      return GameplayEconomyPreflightService.ApiProbeResult.success();
    }
    String message = rootMessage(error);
    String lower = message.toLowerCase(Locale.ROOT);
    if (lower.contains("401") || lower.contains("403") || lower.contains("hmac") || lower.contains("signature")) {
      return GameplayEconomyPreflightService.ApiProbeResult.failed(message);
    }
    if (lower.contains("policy") || lower.contains("not allowed") || lower.contains("denied")) {
      return GameplayEconomyPreflightService.ApiProbeResult.reachableButNotBalance(message);
    }
    return GameplayEconomyPreflightService.ApiProbeResult.failed(message);
  }

  private void sendGameplayPreflightReport(CommandSender sender, GameplayEconomyPreflightService.Report report) {
    for (String line : report.formatLines()) {
      sendPreflightLine(sender, line);
    }
  }

  private void sendGameplayPreflightApiChecks(
      CommandSender sender,
      GameplayEconomyPreflightService.Report report,
      int previousCheckCount
  ) {
    List<GameplayEconomyPreflightService.Check> checks = report.checks();
    for (int index = previousCheckCount; index < checks.size(); index++) {
      GameplayEconomyPreflightService.Check check = checks.get(index);
      sendPreflightLine(sender, check.status().name() + " " + check.id()
          + (check.detail().isBlank() ? "" : "=" + check.detail()));
    }
  }

  private void sendPreflightLine(CommandSender sender, String line) {
    if (line.startsWith("RealCore Gameplay Economy Preflight:")) {
      send(sender, ChatColor.GOLD + line);
      return;
    }
    if (line.startsWith("Summary:")) {
      return;
    }
    if (line.startsWith("PASS ")) {
      send(sender, ChatColor.GREEN + line);
      return;
    }
    if (line.startsWith("WARN ")) {
      send(sender, ChatColor.YELLOW + line);
      return;
    }
    if (line.startsWith("FAIL ")) {
      send(sender, ChatColor.RED + line);
    }
  }

  private String colorPreflightSummary(String summary) {
    if ("READY".equals(summary)) {
      return ChatColor.GREEN + summary;
    }
    return ChatColor.RED + summary;
  }

  private boolean handleEconomyAudit(CommandSender sender, String[] args) {
    VaultBalanceAuditService.Mode mode;
    int limit = VaultBalanceAuditService.DEFAULT_ALL_LIMIT;
    try {
      mode = args.length >= 3 ? VaultBalanceAuditService.Mode.parse(args[2]) : VaultBalanceAuditService.Mode.ONLINE;
      if (args.length >= 4) {
        limit = Integer.parseInt(args[3]);
      }
    } catch (IllegalArgumentException error) {
      send(sender, ChatColor.YELLOW + "Usage: /rf economy audit [online|all] [limit]");
      send(sender, ChatColor.GRAY + "This is read-only and exports local Vault balances for staff review.");
      return true;
    }

    VaultBalanceAuditService service = new VaultBalanceAuditService(plugin, plugin.realCoreConfig());
    send(sender, ChatColor.YELLOW + "Starting local Vault balance audit..."
        + ChatColor.GRAY + " This is read-only and exports a CSV.");
    RealCoreScheduler scheduler = plugin.scheduler();
    VaultBalanceAuditService.Mode auditMode = mode;
    int auditLimit = limit;
    Runnable auditTask = () -> sendEconomyAuditReport(sender, service.audit(auditMode, auditLimit));
    if (scheduler != null) {
      scheduler.runAsync(auditTask);
    } else {
      auditTask.run();
    }
    return true;
  }

  private void sendEconomyAuditReport(CommandSender sender, VaultBalanceAuditService.AuditReport report) {
    if (!report.providerAvailable()) {
      send(sender, ChatColor.RED + report.error());
      send(sender, ChatColor.GRAY + "No balances were read or exported.");
      return;
    }

    send(sender, ChatColor.GOLD + "Local Vault Balance Audit");
    send(sender, ChatColor.YELLOW + "Mode: " + ChatColor.WHITE + report.mode().name().toLowerCase(java.util.Locale.ROOT)
        + ChatColor.GRAY + " (read-only)");
    RealCoreConfig config = plugin.realCoreConfig();
    if (config != null) {
      send(sender, ChatColor.YELLOW + "Server: " + ChatColor.WHITE + config.serverId()
          + ChatColor.GRAY + " (" + config.serverGroup() + ")");
    }
    send(sender, ChatColor.YELLOW + "Provider: " + ChatColor.WHITE + report.providerName());
    send(sender, ChatColor.YELLOW + "Rows: " + ChatColor.WHITE + report.entries().size()
        + ChatColor.GRAY + " exported, " + report.scanned() + " scanned, " + report.failureCount() + " failed");
    if (report.exportPath() != null) {
      send(sender, ChatColor.YELLOW + "CSV: " + ChatColor.WHITE + report.exportPath());
    }
    if (report.error() != null && !report.error().isBlank()) {
      send(sender, ChatColor.YELLOW + "Export warning: " + ChatColor.RED + report.error());
    }
    if (report.entries().isEmpty()) {
      send(sender, ChatColor.GRAY + "No local balances found for this audit mode.");
      return;
    }
    int shown = Math.min(8, report.entries().size());
    for (int i = 0; i < shown; i++) {
      VaultBalanceAuditService.AuditEntry entry = report.entries().get(i);
      send(sender, ChatColor.GRAY + " - " + entry.username() + " "
          + ChatColor.DARK_GRAY + "(" + entry.minecraftUuid() + ") "
          + ChatColor.WHITE + "$" + entry.localVaultBalance());
    }
    if (report.entries().size() > shown) {
      send(sender, ChatColor.GRAY + "And " + (report.entries().size() - shown) + " more in the CSV.");
    }
    send(sender, ChatColor.GRAY + "Audit only: no Vault, EssentialsX, website, or global economy writes were made.");
  }

  private boolean handleEconomyBalance(CommandSender sender, String[] args) {
    if (args.length != 3) {
      send(sender, ChatColor.YELLOW + "Usage: /rf economy balance <online-player|uuid>");
      send(sender, ChatColor.GRAY + "Read-only: shows cached DB economy balance and local Vault delta when available.");
      return true;
    }

    EconomyService economy = plugin.economyService();
    if (economy == null) {
      send(sender, ChatColor.RED + "Global economy is not loaded.");
      return true;
    }
    String guard = economy.dbBalanceReadGuardReason();
    if (!guard.isBlank()) {
      send(sender, ChatColor.RED + "DB balance reads are disabled: " + guard);
      return true;
    }

    Player online = Bukkit.getPlayerExact(args[2]);
    UUID uuid;
    String displayName;
    if (online != null) {
      uuid = online.getUniqueId();
      displayName = online.getName();
    } else {
      try {
        uuid = UUID.fromString(args[2]);
        displayName = args[2];
      } catch (IllegalArgumentException error) {
        send(sender, ChatColor.RED + "Use an online player name or a valid player UUID.");
        return true;
      }
    }

    EconomyBalanceSnapshot cached = economy.cachedBalance(uuid);
    if (cached != null) {
      send(sender, ChatColor.YELLOW + "Cached DB balance for " + displayName + ": "
          + ChatColor.WHITE + cached.formattedDollars()
          + ChatColor.GRAY + " (" + cached.balanceMinor() + " minor, age " + cacheAgeSeconds(cached) + "s)");
    }

    send(sender, ChatColor.YELLOW + "Loading DB balance for " + displayName + "...");
    economy.fetchBalanceReadOnly(uuid).thenCompose(snapshot ->
        readVaultBalance(uuid, snapshot.scale()).thenApply(vault -> new BalanceView(snapshot, vault))
    ).whenComplete((view, error) -> {
      if (error != null) {
        send(sender, ChatColor.RED + "DB balance read failed: " + rootMessage(error));
        return;
      }
      send(sender, ChatColor.GREEN + "DB balance: " + ChatColor.WHITE + view.snapshot().formattedDollars()
          + ChatColor.GRAY + " (" + view.snapshot().balanceMinor() + " minor)");
      if (view.vault().available()) {
        long delta = view.vault().balanceMinor() - view.snapshot().balanceMinor();
        send(sender, ChatColor.YELLOW + "Vault balance: " + ChatColor.WHITE + view.vault().formatted()
            + ChatColor.GRAY + " (deltaMinor=" + delta + ", provider=" + view.vault().providerName() + ")");
      } else {
        send(sender, ChatColor.GRAY + "Vault balance: unavailable (" + view.vault().reason() + ")");
      }
      send(sender, ChatColor.GRAY + "Read-only: no DB, Vault, reward, or ledger writes were made.");
    });
    return true;
  }

  private boolean handleEconomyVaultSync(CommandSender sender, String[] args) {
    send(sender, ChatColor.YELLOW + "Use /rf economy syncfromdb <player> --dry-run or --apply.");
    send(sender, ChatColor.GRAY + "The old sync-vault command is disabled so DB-to-Vault alignment uses the stricter Phase 4 gates.");
    return true;
  }

  private boolean handleEconomySyncFromDb(CommandSender sender, String[] args) {
    EconomyService economy = plugin.economyService();
    RealCoreConfig config = plugin.realCoreConfig();
    if (economy == null || config == null) {
      send(sender, ChatColor.RED + "Global economy is not loaded.");
      return true;
    }
    String guard = VaultBalanceSyncService.guardReason(config, economy);
    if (!guard.isBlank()) {
      send(sender, ChatColor.RED + "DB-to-Vault sync is disabled: " + guard);
      return true;
    }

    SyncMode mode;
    try {
      mode = parseSyncMode(args, config.economy().syncVaultFromDbDryRunDefault());
    } catch (IllegalArgumentException error) {
      sendSyncFromDbUsage(sender, error.getMessage());
      return true;
    }

    List<VaultBalanceSyncService.Target> targets = resolveSyncFromDbTargets(sender, args, config);
    if (targets.isEmpty()) {
      return true;
    }

    send(sender, ChatColor.YELLOW + "Starting DB-to-Vault alignment "
        + (mode.dryRun() ? ChatColor.GRAY + "(dry-run)" : ChatColor.RED + "(apply)")
        + ChatColor.GRAY + " for " + targets.size() + " requested player(s).");
    VaultBalanceSyncService service = new VaultBalanceSyncService(plugin, config, economy);
    service.syncTargets(targets, mode.dryRun(), sender.getName()).whenComplete((report, error) -> {
      if (error != null) {
        send(sender, ChatColor.RED + "DB-to-Vault sync failed: " + rootMessage(error));
        return;
      }
      sendSyncFromDbReport(sender, report);
    });
    return true;
  }

  private void sendSyncFromDbUsage(CommandSender sender, String reason) {
    if (reason != null && !reason.isBlank()) {
      send(sender, ChatColor.RED + reason);
    }
    send(sender, ChatColor.YELLOW + "Usage: /rf economy syncfromdb <player|uuid> [--dry-run|--apply]");
    send(sender, ChatColor.YELLOW + "Usage: /rf economy syncfromdb --online [--dry-run|--apply]");
    send(sender, ChatColor.GRAY + "Manual only: reads DB balance, then optionally aligns local Vault. No DB writes.");
  }

  private SyncMode parseSyncMode(String[] args, boolean dryRunDefault) {
    boolean dryRun = false;
    boolean apply = false;
    for (String arg : args) {
      if ("--dry-run".equalsIgnoreCase(arg)) {
        dryRun = true;
      } else if ("--apply".equalsIgnoreCase(arg)) {
        apply = true;
      }
    }
    if (dryRun && apply) {
      throw new IllegalArgumentException("Choose either --dry-run or --apply, not both.");
    }
    return new SyncMode(!apply && (dryRun || dryRunDefault));
  }

  private List<VaultBalanceSyncService.Target> resolveSyncFromDbTargets(
      CommandSender sender,
      String[] args,
      RealCoreConfig config
  ) {
    if (args.length < 3) {
      sendSyncFromDbUsage(sender, "");
      return List.of();
    }
    if ("--online".equalsIgnoreCase(args[2])) {
      List<VaultBalanceSyncService.Target> targets = Bukkit.getOnlinePlayers().stream()
          .map(player -> new VaultBalanceSyncService.Target(player.getUniqueId(), player.getName(), true))
          .toList();
      if (targets.isEmpty()) {
        send(sender, ChatColor.YELLOW + "No online players are available to scan.");
      } else if (targets.size() > config.economy().syncVaultFromDbMaxPlayersPerRun()) {
        send(sender, ChatColor.YELLOW + "Online scan will be limited to "
            + config.economy().syncVaultFromDbMaxPlayersPerRun()
            + ChatColor.GRAY + " player(s) by economy.syncVaultFromDbMaxPlayersPerRun.");
      }
      return targets;
    }

    Player online = Bukkit.getPlayerExact(args[2]);
    if (online != null) {
      return List.of(new VaultBalanceSyncService.Target(online.getUniqueId(), online.getName(), true));
    }
    if (config.economy().syncVaultFromDbRequireOnline()) {
      send(sender, ChatColor.RED + "Player must be online because economy.syncVaultFromDbRequireOnline=true.");
      return List.of();
    }
    try {
      UUID uuid = UUID.fromString(args[2]);
      return List.of(new VaultBalanceSyncService.Target(uuid, args[2], false));
    } catch (IllegalArgumentException error) {
      send(sender, ChatColor.RED + "Use an online player name or a valid player UUID.");
      return List.of();
    }
  }

  private void sendSyncFromDbReport(CommandSender sender, VaultBalanceSyncService.SyncReport report) {
    send(sender, ChatColor.GOLD + "DB-to-Vault alignment summary");
    send(sender, ChatColor.YELLOW + "Mode: "
        + (report.dryRun() ? ChatColor.GRAY + "dry-run" : ChatColor.RED + "apply")
        + ChatColor.GRAY + " (DB remains canonical; no DB writes were made)");
    send(sender, ChatColor.YELLOW + "Scanned: " + ChatColor.WHITE + report.scanned()
        + ChatColor.GRAY + ", would update " + report.wouldUpdate()
        + ", applied " + report.applied()
        + ", skipped " + report.skipped()
        + ", failed " + report.failed());
    send(sender, ChatColor.YELLOW + "Deltas: " + ChatColor.WHITE
        + "largest=" + report.largestDeltaMinor()
        + ChatColor.GRAY + ", positive=" + report.totalPositiveDeltaMinor()
        + ", negative=" + report.totalNegativeDeltaMinor());
    if (report.notScannedDueToLimit() > 0) {
      send(sender, ChatColor.YELLOW + "Not scanned due to run limit: " + ChatColor.WHITE + report.notScannedDueToLimit());
    }
    int shown = Math.min(8, report.results().size());
    for (int i = 0; i < shown; i++) {
      VaultBalanceSyncService.SyncResult result = report.results().get(i);
      send(sender, ChatColor.GRAY + " - " + result.username()
          + " " + result.action().name().toLowerCase(java.util.Locale.ROOT)
          + " db=" + result.targetMinor()
          + " vault=" + result.beforeMinor()
          + " delta=" + result.deltaMinor()
          + (result.reason().isBlank() ? "" : " reason=" + result.reason()));
    }
    if (report.results().size() > shown) {
      send(sender, ChatColor.GRAY + "And " + (report.results().size() - shown)
          + " more result(s) in the local audit log.");
    }
    send(sender, ChatColor.GRAY + "Audit log written locally under plugins/RealCore/audits.");
  }

  private boolean handleEconomyTest(CommandSender sender, String[] args) {
    if (args.length != 6) {
      send(sender, ChatColor.YELLOW + "Usage: /rf economy test <uuid> <username> <amountMinor> <testId>");
      send(sender, ChatColor.GRAY + "Example: /rf economy test 00000000-0000-0000-0000-000000000123 Alex 100 smoke-test-1");
      send(sender, ChatColor.RED + "Warning: this command uses the global economy writer, NOT gameplay producer dry-run.");
      send(sender, ChatColor.GRAY + "Do not use during SMP Gates B/C dry-run soak. Use /rf economy gameplay simulate for generic dry-run.");
      return true;
    }

    EconomyService economy = plugin.economyService();
    RealCoreConfig config = plugin.realCoreConfig();
    if (economy == null || config == null) {
      send(sender, ChatColor.RED + "Global economy is not loaded.");
      return true;
    }
    if (!economy.configuredEnabled()) {
      send(sender, ChatColor.RED + "Global economy is disabled by economy.enabled=false.");
      return true;
    }
    if (!config.modules().economy()) {
      send(sender, ChatColor.RED + "Global economy is disabled by modules.economy=false.");
      return true;
    }
    if (!economy.mutationsAllowed()) {
      send(sender, ChatColor.RED + "This server is read-only for the global economy.");
      return true;
    }
    if (!economy.writerRunning()) {
      send(sender, ChatColor.RED + "Global economy writer is not running: " + economy.disabledReason());
      return true;
    }

    UUID uuid;
    long amountMinor;
    try {
      uuid = UUID.fromString(args[2]);
      amountMinor = Long.parseLong(args[4]);
    } catch (IllegalArgumentException error) {
      send(sender, ChatColor.RED + "Use a valid player UUID and whole-number minor amount.");
      return true;
    }

    try {
      EconomyTransaction transaction = EconomyStagingTestTransaction.create(config, uuid, args[3], amountMinor, args[5]);
      if (!economy.enqueue(transaction)) {
        send(sender, ChatColor.RED + "Could not queue the staging economy test. Check /rf economy.");
        return true;
      }
      send(sender, ChatColor.GREEN + "Queued staging economy test for " + args[3] + "."
          + ChatColor.GRAY + " amountMinor=" + amountMinor
          + ", idempotency=" + transaction.idempotencyKey().substring(0, Math.min(24, transaction.idempotencyKey().length())) + "...");
      send(sender, ChatColor.RED + "This bypasses gameplay sync dry-run. Not for SMP shop dry-run soak.");
      send(sender, ChatColor.GRAY + "It will send on the next writer flush, or use /rf economy flush.");
    } catch (IllegalArgumentException | IllegalStateException error) {
      send(sender, ChatColor.RED + error.getMessage());
    }
    return true;
  }

  private void appendEconomyStatus(CommandSender sender) {
    EconomyService economy = plugin.economyService();
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.YELLOW + "Global economy: " + ChatColor.RED + "config not loaded");
      return;
    }
    if (economy == null) {
      send(sender, ChatColor.YELLOW + "Global economy: " + ChatColor.RED + "not loaded");
      return;
    }
    if (!economy.configuredEnabled()) {
      send(sender, ChatColor.YELLOW + "Global economy: " + ChatColor.GRAY + "disabled (economy.enabled=false)");
      send(sender, ChatColor.YELLOW + "Economy currency: " + ChatColor.WHITE + economy.currencyKey());
      appendDbBalanceReadStatus(sender, economy);
      appendVoteRewardLedgerShadowStatus(sender);
      appendVoteRewardLedgerWriteStatus(sender);
      appendVaultDeltaShadowStatus(sender, false);
      appendGameplayEconomyStatus(sender, false);
      return;
    }
    String state = economy.writerRunning() ? ChatColor.GREEN + "ready" : ChatColor.RED + "not ready";
    if (!economy.mutationsAllowed()) {
      state = ChatColor.GRAY + "read-only";
    }
    send(sender, ChatColor.YELLOW + "Global economy: " + state
        + ChatColor.GRAY + (economy.disabledReason().isBlank() ? "" : " (" + economy.disabledReason() + ")"));
    send(sender, ChatColor.YELLOW + "Economy currency: " + ChatColor.WHITE + economy.currencyKey()
        + ChatColor.GRAY + " ($1.00 = 100)");
    send(sender, ChatColor.YELLOW + "Economy flush: " + ChatColor.WHITE + economy.flushIntervalSeconds()
        + "s" + ChatColor.GRAY + ", max batch " + economy.maxBatchSize()
        + ", buffer " + economy.bufferSize());
    send(sender, ChatColor.YELLOW + "Staging test max: " + ChatColor.WHITE
        + economy.stagingTestMaxCreditMinor() + ChatColor.GRAY + " minor units");
    send(sender, ChatColor.YELLOW + "Vault sync after DB: "
        + (economy.syncVaultAfterDb() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", max delta " + economy.syncVaultMaxDeltaMinor() + " minor units");
    send(sender, ChatColor.YELLOW + "Manual DB-to-Vault sync: "
        + (economy.syncVaultFromDbEnabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", dry-run default " + economy.syncVaultFromDbDryRunDefault()
        + ", max players " + economy.syncVaultFromDbMaxPlayersPerRun()
        + ", max delta " + economy.syncVaultFromDbMaxDeltaMinor()
        + ", require online " + economy.syncVaultFromDbRequireOnline());
    send(sender, ChatColor.YELLOW + "Manual DB-to-Vault allowlist: " + ChatColor.WHITE
        + economy.syncVaultFromDbAllowlistSummary());
    appendReconcileStatus(sender, config);
    appendEconomyProviderStatus(sender);
    appendDbBalanceReadStatus(sender, economy);
    appendVoteRewardLedgerShadowStatus(sender);
    appendVoteRewardLedgerWriteStatus(sender);
    appendVaultDeltaShadowStatus(sender, false);
    appendGameplayEconomyStatus(sender, false);
    sendEconomyWriterStatus(sender, economy.writer());
  }

  private void appendReconcileStatus(CommandSender sender, RealCoreConfig config) {
    var rc = config.economy().reconcile();
    send(sender, ChatColor.YELLOW + "Auto DB-to-Vault reconcile: "
        + (rc.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", on-join " + rc.onJoin()
        + ", periodic " + rc.periodicSeconds() + "s"
        + ", max players " + rc.maxPlayersPerRun()
        + ", max delta " + rc.maxDeltaMinor() + " minor"
        + ", dry-run " + rc.dryRun());
    send(sender, ChatColor.YELLOW + "Reconcile allowlist: " + ChatColor.WHITE
        + (rc.backendAllowlist().isEmpty() ? "(none)" : String.join(", ", rc.backendAllowlist())));
    EconomyReconciliationService service = plugin.economyReconciliationService();
    if (service != null) {
      send(sender, ChatColor.YELLOW + "Reconcile activity: "
          + (service.enabled() ? ChatColor.GREEN + "active" : ChatColor.GRAY + "inactive")
          + ChatColor.GRAY + " (" + service.statusSummary() + ")");
    }
  }

  private void appendGameplayEconomyStatus(CommandSender sender, boolean detailed) {
    RealCoreConfig config = plugin.realCoreConfig();
    GameplayEconomyTransactionBuffer buffer = plugin.gameplayEconomyTransactionBuffer();
    if (config == null) {
      send(sender, ChatColor.YELLOW + "Gameplay sync: " + ChatColor.RED + "config not loaded");
      return;
    }
    GameplayEconomySyncConfig gameplay = config.economy().gameplaySync();
    if (buffer == null) {
      send(sender, ChatColor.YELLOW + "Gameplay sync: " + ChatColor.RED + "not loaded");
      return;
    }
    String enabled = gameplay.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled";
    String dryRun = gameplay.dryRun() ? ChatColor.YELLOW + "dry-run" : ChatColor.GREEN + "live enqueue";
    send(sender, ChatColor.YELLOW + "Gameplay sync: " + enabled
        + ChatColor.GRAY + ", " + dryRun
        + ChatColor.GRAY + ", allowlist " + String.join(", ", gameplay.backendAllowlist()));
    send(sender, ChatColor.YELLOW + "Gameplay categories: "
        + ChatColor.WHITE + categoryToggle("earn", gameplay.gameplayEarn())
        + ChatColor.GRAY + ", "
        + ChatColor.WHITE + categoryToggle("spend", gameplay.gameplaySpend())
        + ChatColor.GRAY + ", "
        + ChatColor.WHITE + categoryToggle("shop_sell", gameplay.shopSell())
        + ChatColor.GRAY + ", "
        + ChatColor.WHITE + categoryToggle("shop_buy", gameplay.shopBuy()));
    send(sender, ChatColor.YELLOW + "Gameplay caps: " + ChatColor.WHITE
        + "credit " + gameplay.maxCreditMinorPerTx()
        + ChatColor.GRAY + " / "
        + ChatColor.WHITE + "debit " + gameplay.maxDebitMinorPerTx()
        + ChatColor.GRAY + " minor, batch " + gameplay.maxBatchSize()
        + ChatColor.GRAY + ", buffer " + gameplay.bufferSize()
        + ChatColor.GRAY + ", flush " + gameplay.flushInterval().toSeconds() + "s");
    send(sender, ChatColor.YELLOW + "Gameplay buffer: " + ChatColor.WHITE + buffer.acceptedCount()
        + " accepted" + ChatColor.GRAY + ", " + buffer.dryRunCount() + " dry-run, "
        + buffer.rejectedCount() + " rejected"
        + ChatColor.GRAY + ", gameplay queue " + buffer.gameplayQueueDepth()
        + ", writer queued " + buffer.writerQueuedCount());
    long oldestQueued = buffer.oldestQueuedAgeSeconds();
    if (oldestQueued >= 0) {
      send(sender, ChatColor.YELLOW + "Oldest gameplay queue entry: " + ChatColor.WHITE + oldestQueued + "s");
    }
    appendGameplayWriterMetrics(sender, buffer);
    if (!buffer.lastAcceptedMessage().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last accepted: " + ChatColor.GRAY + buffer.lastAcceptedMessage());
    }
    if (!buffer.lastRejectedMessage().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last rejected: " + ChatColor.RED + buffer.lastRejectedMessage());
    }
    if (detailed) {
      appendGameplayProducerStatus(sender);
      EconomyService economy = plugin.economyService();
      if (economy == null) {
        send(sender, ChatColor.YELLOW + "Global writer: " + ChatColor.RED + "not loaded");
      } else if (!economy.writerRunning()) {
        send(sender, ChatColor.YELLOW + "Global writer: " + ChatColor.RED + "not running"
            + ChatColor.GRAY + (economy.disabledReason().isBlank() ? "" : " (" + economy.disabledReason() + ")"));
      } else {
        sendEconomyWriterStatus(sender, economy.writer());
        sendGameplayWriterDiagnostics(sender, economy.writer(), gameplay);
      }
    } else {
      send(sender, ChatColor.GRAY + "Use /rf economy gameplay producers for producer-only status.");
    }
  }

  private void appendGameplayProducerStatus(CommandSender sender) {
    GameplayEconomySyncService sync = plugin.gameplayEconomySyncService();
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.YELLOW + "Gameplay producers: " + ChatColor.RED + "config not loaded");
      return;
    }
    if (sync == null) {
      send(sender, ChatColor.YELLOW + "Gameplay producers: " + ChatColor.RED + "not loaded");
      return;
    }
    var producerConfig = config.economy().gameplaySync().producers().economyShopGuiSell();
    send(sender, ChatColor.YELLOW + "Producer economyShopGuiSell: "
        + (producerConfig.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", category " + producerConfig.category().ledgerCategory().apiValue()
        + ", producer dry-run " + statusToggle(producerConfig.dryRun())
        + ", maxEventsPerFlush " + producerConfig.maxEventsPerFlush());
    GameplayEconomyProducer producer = sync.producer(com.realfiction.realcore.economy.EconomyShopGuiSellProducer.ID);
    if (producer != null) {
      send(sender, ChatColor.YELLOW + "Hook: " + ChatColor.WHITE + producer.statusSummary()
          + ChatColor.GRAY + ", running=" + producer.running());
      appendProducerMetricsLine(sender, EconomyShopGuiSellProducer.ID, producer.metrics());
    }
    var buyProducerConfig = config.economy().gameplaySync().producers().economyShopGuiBuy();
    send(sender, ChatColor.YELLOW + "Producer economyShopGuiBuy: "
        + (buyProducerConfig.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", category " + buyProducerConfig.category().ledgerCategory().apiValue()
        + ", producer dry-run " + statusToggle(buyProducerConfig.dryRun())
        + ", maxEventsPerFlush " + buyProducerConfig.maxEventsPerFlush());
    GameplayEconomyProducer buyProducer = sync.producer(com.realfiction.realcore.economy.EconomyShopGuiBuyProducer.ID);
    if (buyProducer != null) {
      send(sender, ChatColor.YELLOW + "Hook: " + ChatColor.WHITE + buyProducer.statusSummary()
          + ChatColor.GRAY + ", running=" + buyProducer.running());
      appendProducerMetricsLine(sender, EconomyShopGuiBuyProducer.ID, buyProducer.metrics());
    }
    GameplayEconomyProducerMetrics aggregate = sync.metrics();
    long captured = aggregate.captured();
    send(sender, ChatColor.YELLOW + "Producer metrics (aggregate): " + ChatColor.WHITE + captured
        + " captured" + ChatColor.GRAY + ", " + aggregate.dryRunCaptured() + " dry-run, "
        + aggregate.queued() + " queued, dup " + aggregate.duplicateRejected()
        + ", invalid " + aggregate.invalidRejected() + ", over-cap " + aggregate.overCapRejected()
        + ", disabled " + aggregate.producerDisabledRejected());
    if (captured > 0) {
      double dryRunRate = aggregate.dryRunCaptured() * 100.0 / captured;
      double queueRate = aggregate.queued() * 100.0 / captured;
      send(sender, ChatColor.YELLOW + "Capture rates (aggregate): " + ChatColor.WHITE
          + String.format(java.util.Locale.US, "%.1f", dryRunRate) + "% dry-run"
          + ChatColor.GRAY + ", "
          + String.format(java.util.Locale.US, "%.1f", queueRate) + "% queued");
    }
    send(sender, ChatColor.YELLOW + "Dedup cache: " + ChatColor.WHITE + sync.dedupCacheSize()
        + "/" + sync.dedupCacheMaxEntries() + " keys"
        + ChatColor.GRAY + " (TTL " + config.economy().gameplaySync().producers().dedupCacheTtl().toSeconds() + "s)");
    GameplayEconomyTransactionBuffer buffer = plugin.gameplayEconomyTransactionBuffer();
    if (buffer != null) {
      appendGameplayWriterMetrics(sender, buffer);
      send(sender, ChatColor.YELLOW + "Gameplay queue: " + ChatColor.WHITE + buffer.gameplayQueueDepth()
          + ChatColor.GRAY + " / " + config.economy().gameplaySync().observability().maxQueueEntries()
          + ", retry depth " + buffer.writerRetryDepth()
          + " (" + buffer.writerRetryBatches() + " batches)");
    }
    EconomyService economy = plugin.economyService();
    if (economy != null && economy.writerRunning()) {
      sendGameplayWriterDiagnostics(sender, economy.writer(), config.economy().gameplaySync());
    }
    appendGenericGameplayProducerStatus(sender, sync);
    if (!aggregate.lastEventSummary().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last event: " + ChatColor.GRAY + aggregate.lastEventSummary());
    }
  }

  private void appendProducerMetricsLine(CommandSender sender, String producerId, GameplayEconomyProducerMetrics metrics) {
    send(sender, ChatColor.YELLOW + "Metrics " + producerId + ": " + ChatColor.WHITE + metrics.captured()
        + " captured" + ChatColor.GRAY + ", " + metrics.dryRunCaptured() + " dry-run, "
        + metrics.queued() + " queued, dup " + metrics.duplicateRejected()
        + ", invalid " + metrics.invalidRejected() + ", over-cap " + metrics.overCapRejected()
        + ", disabled " + metrics.producerDisabledRejected());
    if (!metrics.lastEventSummary().isBlank()) {
      send(sender, ChatColor.GRAY + "Last " + producerId + ": " + metrics.lastEventSummary());
    }
  }

  private void appendGenericGameplayProducerStatus(CommandSender sender, GameplayEconomySyncService sync) {
    GenericGameplayEconomyProducerService generic = sync.genericProducer();
    if (generic == null) {
      return;
    }
    var genericConfig = generic.genericConfig();
    GameplayEconomyProducerMetrics genericMetrics = generic.metrics();
    send(sender, ChatColor.YELLOW + "Producer genericGameplay: "
        + (genericConfig.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", dry-run " + statusToggle(genericConfig.dryRun())
        + ", allowed sources " + genericConfig.allowedSources().size()
        + ", allowEarn " + genericConfig.allowGameplayEarn()
        + ", allowSpend " + genericConfig.allowGameplaySpend());
    send(sender, ChatColor.YELLOW + "Hook (genericGameplay): " + ChatColor.WHITE + generic.statusSummary());
    send(sender, ChatColor.YELLOW + "Metrics (genericGameplay): " + ChatColor.WHITE + genericMetrics.captured()
        + " captured" + ChatColor.GRAY + ", " + genericMetrics.dryRunCaptured() + " dry-run, "
        + genericMetrics.queued() + " queued, rejected " + genericMetrics.rejected()
        + ", dup " + genericMetrics.duplicateRejected()
        + ", invalid " + genericMetrics.invalidRejected()
        + ", over-cap " + genericMetrics.overCapRejected()
        + ", disabled " + genericMetrics.producerDisabledRejected());
    if (!genericMetrics.lastRejectionReason().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last rejection (generic): " + ChatColor.GRAY + genericMetrics.lastRejectionReason());
    }
    if (!genericMetrics.lastEventSummary().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last event (generic): " + ChatColor.GRAY + genericMetrics.lastEventSummary());
    }
    send(sender, ChatColor.GRAY + "Simulator: /rf economy gameplay simulate <earn|spend> <player|uuid> <amountMinor> <source> <eventId>");
  }

  private void appendGameplayWriterMetrics(CommandSender sender, GameplayEconomyTransactionBuffer buffer) {
    GameplayEconomyWriterMetrics gameplay = buffer.gameplayMetrics();
    if (gameplay == null) {
      return;
    }
    send(sender, ChatColor.YELLOW + "Gameplay writer (isolated): " + ChatColor.WHITE + gameplay.gameplayQueued()
        + " queued" + ChatColor.GRAY + ", " + gameplay.gameplaySucceeded() + " ok, "
        + gameplay.gameplayDuplicates() + " dup, " + gameplay.gameplayFailures() + " fail, "
        + gameplay.gameplayDropped() + " dropped");
    if (buffer.configuredDryRun()) {
      send(sender, ChatColor.YELLOW + "Dry-run simulation: " + ChatColor.WHITE
          + gameplay.dryRunSimulatedTransactions() + " txs"
          + ChatColor.GRAY + ", " + gameplay.dryRunSimulatedBatches() + " batches, volume "
          + gameplay.dryRunEstimatedVolumeMinor() + " minor");
      send(sender, ChatColor.YELLOW + "Dry-run estimates: " + ChatColor.WHITE
          + String.format(java.util.Locale.US, "%.2f", gameplay.dryRunEstimatedTransactionsPerMinute()) + " tx/min"
          + ChatColor.GRAY + ", ~"
          + String.format(java.util.Locale.US, "%.2f", gameplay.dryRunEstimatedRequestsPerMinute(
              (int) buffer.gameplayConfig().flushInterval().toSeconds())) + " req/min");
    }
  }

  private void sendGameplayWriterDiagnostics(CommandSender sender, BufferedEconomyTransactionWriter writer,
                                             GameplayEconomySyncConfig gameplay) {
    send(sender, ChatColor.YELLOW + "Writer queue: " + ChatColor.WHITE + writer.workingTransactionCount()
        + " working" + ChatColor.GRAY + ", " + writer.pendingTransactionCount() + " retry txs ("
        + writer.pendingBatchCount() + " batches)");
    send(sender, ChatColor.YELLOW + "Batch telemetry: " + ChatColor.WHITE + writer.batchesCreated()
        + " created" + ChatColor.GRAY + ", " + writer.batchesSent() + " sent, "
        + writer.batchesSucceeded() + " ok, " + writer.batchesFailed() + " failed, "
        + writer.batchesRetried() + " retried");
    send(sender, ChatColor.YELLOW + "Transaction telemetry: " + ChatColor.WHITE + writer.transactionsQueued()
        + " queued" + ChatColor.GRAY + ", " + writer.transactionsSucceeded() + " ok, "
        + writer.transactionsFailed() + " failed, dup " + writer.duplicateTransactions()
        + ", permanent " + writer.permanentRejectTransactions()
        + ", transient " + writer.transientFailureTransactions()
        + ", overflow " + writer.queueOverflowDrops());
    send(sender, ChatColor.YELLOW + "Batch sizes: " + ChatColor.WHITE + "avg " + writer.averageBatchSizeMetric()
        + ChatColor.GRAY + ", max " + writer.largestBatchSize());
    long flushMs = writer.lastFlushDurationMillis();
    long httpMs = writer.lastHttpMillis();
    long serializeMs = writer.lastSerializationMillis();
    if (flushMs > 0 || httpMs > 0 || serializeMs > 0) {
      send(sender, ChatColor.YELLOW + "Last flush timing: " + ChatColor.WHITE + flushMs + "ms total"
          + ChatColor.GRAY + ", HTTP " + httpMs + "ms, serialize " + serializeMs + "ms");
    }
    send(sender, ChatColor.YELLOW + "Last batch: " + ChatColor.WHITE + writer.lastBatchStatus()
        + ChatColor.GRAY + ", HTTP " + writer.lastHttpStatus()
        + ", ~" + String.format(java.util.Locale.US, "%.2f", writer.batchesPerMinuteEstimate()) + " batches/min");
    long successAgo = writer.lastFlushAgoSeconds();
    if (successAgo >= 0) {
      send(sender, ChatColor.YELLOW + "Last successful flush: " + ChatColor.WHITE + successAgo + "s ago");
    }
    long failureAt = writer.lastFailureAtMillis();
    if (failureAt > 0) {
      long failureAgo = Math.max(0, (System.currentTimeMillis() - failureAt) / 1000);
      send(sender, ChatColor.YELLOW + "Last failure: " + ChatColor.RED + writer.lastFailureReason()
          + ChatColor.GRAY + " (" + failureAgo + "s ago)");
    }
    if (gameplay.dryRun()) {
      send(sender, ChatColor.GRAY + "Dry-run active: HTTP sends disabled for gameplay path.");
    }
  }

  private String categoryToggle(String label, boolean on) {
    return label + "=" + (on ? "on" : "off");
  }

  private void appendDbBalanceReadStatus(CommandSender sender, EconomyService economy) {
    String guard = economy.dbBalanceReadGuardReason();
    long ago = economy.lastBalanceReadAgoSeconds();
    send(sender, ChatColor.YELLOW + "DB balance reads: "
        + (guard.isBlank() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + (guard.isBlank() ? "" : " (" + guard + ")"));
    send(sender, ChatColor.YELLOW + "DB read cache: " + ChatColor.WHITE + economy.cachedBalanceCount()
        + " cached" + ChatColor.GRAY + ", ttl " + economy.dbBalanceReadCacheSeconds()
        + "s, max players/batch " + economy.dbBalanceReadMaxPlayersPerBatch());
    send(sender, ChatColor.YELLOW + "DB read results: " + ChatColor.WHITE + economy.balanceReadSuccessCount()
        + " ok / " + economy.balanceReadFailureCount() + " failed"
        + ChatColor.GRAY + ", avg " + economy.averageBalanceReadLatencyMillis()
        + "ms, last latency " + economy.lastBalanceReadLatencyMillis() + "ms"
        + (ago >= 0 ? ", last " + ago + "s ago" : ", never read"));
    send(sender, ChatColor.YELLOW + "DB read allowlist: " + ChatColor.WHITE + economy.dbBalanceReadAllowlistSummary());
  }

  private void appendVaultDeltaShadowStatus(CommandSender sender, boolean detailed) {
    VaultDeltaShadowService shadow = plugin.vaultDeltaShadowService();
    RealCoreConfig config = plugin.realCoreConfig();
    if (config == null) {
      send(sender, ChatColor.YELLOW + "Vault delta shadow: " + ChatColor.RED + "config not loaded");
      return;
    }
    String guard = VaultDeltaShadowService.guardReason(config);
    if (shadow == null) {
      send(sender, ChatColor.YELLOW + "Vault delta shadow: " + ChatColor.GRAY + "disabled"
          + ChatColor.GRAY + (guard.isBlank() ? "" : " (" + guard + ")"));
      send(sender, ChatColor.YELLOW + "Shadow allowlist: " + ChatColor.WHITE
          + String.join(", ", config.economy().vaultDeltaShadowBackendAllowlist()));
      return;
    }
    long ago = shadow.lastRunAgoSeconds();
    send(sender, ChatColor.YELLOW + "Vault delta shadow: "
        + (shadow.running() ? ChatColor.GREEN + "running" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", sampled " + shadow.sampledCount()
        + ", matched " + shadow.matchedCount()
        + ", deltas " + shadow.deltaCount()
        + ", severe " + shadow.severeDeltaCount()
        + ", skipped " + shadow.skippedCount()
        + ", failures " + shadow.failureCount()
        + (ago >= 0 ? ", last " + ago + "s ago" : ", never run"));
    send(sender, ChatColor.YELLOW + "Shadow health: " + ChatColor.WHITE + shadow.estimatedSyncHealth()
        + ChatColor.GRAY + ", avg abs delta " + shadow.averageAbsDeltaMinor()
        + ", largest abs " + shadow.largestAbsDeltaMinor());
    if (shadow.lastFailure() != null && !shadow.lastFailure().isBlank()) {
      send(sender, ChatColor.YELLOW + "Last shadow error: " + ChatColor.RED + shadow.lastFailure());
    }
    if (!detailed) {
      return;
    }
    send(sender, ChatColor.YELLOW + "Shadow allowlist: " + ChatColor.WHITE
        + String.join(", ", config.economy().vaultDeltaShadowBackendAllowlist()));
    send(sender, ChatColor.YELLOW + "Delta counts: " + ChatColor.WHITE + shadow.exactMatchCount()
        + " exact" + ChatColor.GRAY + ", " + shadow.positiveDeltaCount() + " positive, "
        + shadow.negativeDeltaCount() + " negative, " + shadow.ignoredDeltaCount() + " ignored, "
        + shadow.cappedDeltaCount() + " capped");
    send(sender, ChatColor.YELLOW + "Latency: " + ChatColor.WHITE + shadow.averageDbReadLatencyMillis()
        + "ms avg DB" + ChatColor.GRAY + " (last " + shadow.lastDbReadLatencyMillis() + "ms), "
        + shadow.averageVaultReadLatencyMillis() + "ms avg Vault"
        + " (last " + shadow.lastVaultReadLatencyMillis() + "ms)");
    send(sender, ChatColor.YELLOW + "Last run duration: " + ChatColor.WHITE
        + shadow.lastRunDurationMillis() + "ms" + ChatColor.GRAY
        + ", recent observations " + shadow.recentObservationCount());
    send(sender, ChatColor.YELLOW + "Repeated offender threshold: " + ChatColor.WHITE
        + config.economy().shadow().repeatedOffenderThreshold() + ChatColor.GRAY + " divergent samples");
    List<VaultDeltaShadowService.OffenderSummary> offenders = shadow.topOffenders(5);
    if (offenders.isEmpty()) {
      send(sender, ChatColor.GRAY + "Top offenders: none");
      return;
    }
    send(sender, ChatColor.YELLOW + "Top offenders:");
    for (VaultDeltaShadowService.OffenderSummary offender : offenders) {
      send(sender, ChatColor.GRAY + " - " + offender.username() + " "
          + ChatColor.DARK_GRAY + "(" + offender.uuid() + ") "
          + ChatColor.WHITE + offender.count() + " divergent samples");
    }
  }

  private void appendVoteRewardLedgerShadowStatus(CommandSender sender) {
    VoteRewardLedgerShadowService shadow = plugin.voteRewardLedgerShadowService();
    if (shadow == null) {
      send(sender, ChatColor.YELLOW + "Vote reward ledger shadow: " + ChatColor.RED + "not loaded");
      return;
    }
    send(sender, ChatColor.YELLOW + "Vote reward ledger shadow: "
        + (shadow.enabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", dry-run " + statusToggle(shadow.configuredDryRun())
        + ", mappings " + shadow.mappingCount()
        + ", observed " + shadow.observedCount());
    if (shadow.configuredLedgerWrites()) {
      send(sender, ChatColor.GRAY + "Shadow observation is on; real writes use economy.voteRewardsLedgerWritesEnabled.");
    }
  }

  private void appendVoteRewardLedgerWriteStatus(CommandSender sender) {
    VoteRewardLedgerWriteService writer = plugin.voteRewardLedgerWriteService();
    if (writer == null) {
      send(sender, ChatColor.YELLOW + "Vote reward ledger writes: " + ChatColor.RED + "not loaded");
      return;
    }
    send(sender, ChatColor.YELLOW + "Vote reward ledger writes: "
        + (writer.writesEnabled() ? ChatColor.GREEN + "enabled" : ChatColor.GRAY + "disabled")
        + ChatColor.GRAY + ", fallback commands " + statusToggle(writer.fallbackCommandsEnabled())
        + ", mappings " + writer.mappingCount());
    send(sender, ChatColor.YELLOW + "Vote ledger results: " + ChatColor.WHITE + writer.successCount()
        + " success / " + writer.duplicateSuccessCount() + " duplicate"
        + ChatColor.GRAY + ", " + writer.failureCount() + " fail, " + writer.fallbackCount() + " fallback");
  }

  private void sendEconomyWriterStatus(CommandSender sender, BufferedEconomyTransactionWriter writer) {
    long ago = writer.lastFlushAgoSeconds();
    send(sender, ChatColor.YELLOW + "Economy writer: " + ChatColor.WHITE + writer.queuedTransactionCount()
        + " queued" + ChatColor.GRAY + " (working " + writer.workingTransactionCount()
        + ", pending " + writer.pendingTransactionCount()
        + ", retry batches " + writer.pendingBatchCount() + ")");
    send(sender, ChatColor.YELLOW + "Economy batches: " + ChatColor.WHITE + writer.batchesSucceeded()
        + " ok / " + writer.batchesFailed() + " failed"
        + ChatColor.GRAY + ", " + writer.appliedTransactionCount() + " applied tx, "
        + writer.duplicateBatchCount() + " duplicate batches, "
        + writer.duplicateTransactionCount() + " duplicate tx, dropped "
        + writer.droppedBatchCount() + " batches / " + writer.droppedTransactionCount() + " tx"
        + (ago >= 0 ? ", last success " + ago + "s ago" : ", never flushed"));
    String failure = writer.lastFailureMessage();
    if (failure != null && !failure.isBlank()) {
      send(sender, ChatColor.YELLOW + "Last economy error: " + ChatColor.RED + failure);
    }
  }

  private boolean handleStatsFlush(CommandSender sender) {
    BufferedNetworkStatWriter writer = plugin.bufferedNetworkStatWriter();
    if (writer == null || !writer.running()) {
      send(sender, ChatColor.RED + "Stat writer is not running.");
      return true;
    }
    int queuedBefore = writer.queuedEventCount();
    writer.requestFlush();
    send(sender, ChatColor.GREEN + "Stat writer flush requested" + ChatColor.GRAY
        + " (" + queuedBefore + " queued before; flush is async, see /rf stats for the result).");
    return true;
  }

  private CompletableFuture<VaultReadResult> readVaultBalance(UUID uuid, int scale) {
    CompletableFuture<VaultReadResult> future = new CompletableFuture<>();
    Runnable task = () -> {
      try {
        future.complete(readVaultBalanceOnServerThread(uuid, scale));
      } catch (Throwable error) {
        future.complete(new VaultReadResult(false, 0, "", "", rootMessage(error)));
      }
    };
    RealCoreScheduler scheduler = plugin.scheduler();
    if (scheduler == null) {
      task.run();
    } else {
      scheduler.runGlobal(task);
    }
    return future;
  }

  private VaultReadResult readVaultBalanceOnServerThread(UUID uuid, int scale) throws Exception {
    Class<?> economyClass;
    try {
      economyClass = Class.forName("net.milkbowl.vault.economy.Economy");
    } catch (ClassNotFoundException missing) {
      return new VaultReadResult(false, 0, "", "", "Vault is not installed");
    }
    RegisteredServiceProvider<?> registration = Bukkit.getServicesManager().getRegistration(economyClass);
    if (registration == null || registration.getProvider() == null) {
      return new VaultReadResult(false, 0, "", "", "Vault Economy provider is not registered");
    }
    Object provider = registration.getProvider();
    Method getBalance = provider.getClass().getMethod("getBalance", OfflinePlayer.class);
    OfflinePlayer player = Bukkit.getOfflinePlayer(uuid);
    Object result = getBalance.invoke(provider, player);
    if (!(result instanceof Number number) || !Double.isFinite(number.doubleValue())) {
      return new VaultReadResult(false, 0, "", providerName(provider), "Vault provider returned a non-numeric balance");
    }
    long minor = toMinorUnits(number.doubleValue(), scale);
    return new VaultReadResult(true, minor, formatMinor(minor, scale), providerName(provider), "");
  }

  private String providerName(Object provider) {
    try {
      Method getName = provider.getClass().getMethod("getName");
      Object name = getName.invoke(provider);
      if (name instanceof String string && !string.isBlank()) {
        return string;
      }
    } catch (Throwable ignored) {
      // Provider class name is enough for staff-only read diagnostics.
    }
    return provider.getClass().getName();
  }

  private static long toMinorUnits(double vaultBalance, int scale) {
    return BigDecimal.valueOf(vaultBalance)
        .multiply(BigDecimal.valueOf(Math.max(1, scale)))
        .setScale(0, RoundingMode.HALF_UP)
        .longValue();
  }

  private static String formatMinor(long amountMinor, int scale) {
    int safeScale = Math.max(1, scale);
    long absolute = Math.abs(amountMinor);
    long whole = absolute / safeScale;
    long fractional = absolute % safeScale;
    return "$" + (amountMinor < 0 ? "-" : "") + whole + "." + String.format("%02d", fractional);
  }

  private static long cacheAgeSeconds(EconomyBalanceSnapshot snapshot) {
    return Math.max(0, (System.currentTimeMillis() - snapshot.cachedAt().toEpochMilli()) / 1000);
  }

  private String statusText(boolean ok) {
    return (ok ? ChatColor.GREEN + "ready" : ChatColor.RED + "not ready");
  }

  private String rootMessage(Throwable error) {
    Throwable current = error;
    while (current.getCause() != null) {
      current = current.getCause();
    }
    String message = current.getMessage();
    return message == null || message.isBlank() ? current.getClass().getSimpleName() : message;
  }

  private void send(CommandSender sender, String message) {
    RealCoreScheduler scheduler = plugin.scheduler();
    if (scheduler != null) {
      scheduler.send(sender, message);
      return;
    }
    if (sender instanceof Player) {
      return;
    }
    sender.sendMessage(message);
  }

  private record BalanceView(EconomyBalanceSnapshot snapshot, VaultReadResult vault) {}

  private record SyncMode(boolean dryRun) {}

  private record VaultReadResult(boolean available, long balanceMinor, String formatted, String providerName, String reason) {}

  @Override
  public @Nullable List<String> onTabComplete(@NotNull CommandSender sender, @NotNull Command command, @NotNull String label, String[] args) {
    if (args.length == 1) {
      List<String> options = new ArrayList<>();
      options.add("link");
      if (canUsePlayerCommand(sender)) {
        options.add("menu");
        options.add("lobbies");
        options.add("spawn");
      }
      if (sender instanceof Player) {
        options.add("cosmetics");
      }
      if (sender.hasPermission("realcore.admin")) {
        options.add("status");
        options.add("stats");
        options.add("economy");
        options.add("rewards");
        options.add("seasonal");
        options.add("anniversary");
        options.add("doctor");
        options.add("reload");
        options.add("setspawn");
      }
      if (hasHerobrineAdmin(sender)) {
        options.add("herobrine");
      }
      return options;
    }
    if (args.length == 2 && "stats".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("flush");
    }
    if (args.length == 2 && "rewards".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("status", "pending", "last", "retry");
    }
    if (args.length == 2 && "herobrine".equalsIgnoreCase(args[0]) && hasHerobrineAdmin(sender)) {
      return List.of("status", "debug", "test", "structures");
    }
    if (args.length == 3 && "herobrine".equalsIgnoreCase(args[0])
        && "structures".equalsIgnoreCase(args[1])
        && hasHerobrineAdmin(sender)) {
      return List.of("list", "info", "restore", "restore-all", "cleanup", "place-test");
    }
    if (args.length == 3 && "herobrine".equalsIgnoreCase(args[0])
        && "test".equalsIgnoreCase(args[1])
        && hasHerobrineAdmin(sender)) {
      return List.of("spawn", "locate", "vanish", "cleanup", "window", "omen", "packet-probe");
    }
    if (args.length == 4 && "herobrine".equalsIgnoreCase(args[0])
        && "test".equalsIgnoreCase(args[1])
        && "spawn".equalsIgnoreCase(args[2])
        && hasHerobrineAdmin(sender)) {
      return List.of("packet", "packet-front", "armorstand");
    }
    if (args.length == 5 && "herobrine".equalsIgnoreCase(args[0])
        && "test".equalsIgnoreCase(args[1])
        && "spawn".equalsIgnoreCase(args[2])
        && "packet-front".equalsIgnoreCase(args[3])
        && hasHerobrineAdmin(sender)) {
      return List.of("particles");
    }
    if (args.length == 2 && "doctor".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("rewards", "seasonal", "all");
    }
    if (args.length == 2 && "seasonal".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("status", "preview", "stoppreview");
    }
    if (args.length == 3 && "seasonal".equalsIgnoreCase(args[0])
        && "preview".equalsIgnoreCase(args[1])
        && sender.hasPermission("realcore.admin")) {
      LobbyManager lobby = plugin.lobbyManager();
      if (lobby == null) {
        return List.of();
      }
      return com.realfiction.realcore.lobby.seasonal.SeasonalPreviewCatalog.validIds();
    }
    if (args.length == 2 && "anniversary".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("1", "2", "3", "5", "10", "25");
    }
    if (args.length == 3 && "anniversary".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("true", "false");
    }
    if (args.length == 2 && "cosmetics".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("pets");
    }
    if (args.length == 2 && "economy".equalsIgnoreCase(args[0]) && sender.hasPermission("realcore.admin")) {
      return List.of("audit", "balance", "flush", "gameplay", "gameplay-credit", "provider", "reconcile", "shadow", "syncfromdb", "test");
    }
    if (args.length == 3 && "economy".equalsIgnoreCase(args[0])
        && "gameplay".equalsIgnoreCase(args[1])
        && sender.hasPermission("realcore.admin")) {
      return List.of("preflight", "producers", "simulate");
    }
    if (args.length == 4 && "economy".equalsIgnoreCase(args[0])
        && "gameplay".equalsIgnoreCase(args[1])
        && "simulate".equalsIgnoreCase(args[2])
        && sender.hasPermission("realcore.admin")) {
      return List.of("earn", "spend");
    }
    if (args.length == 4 && "economy".equalsIgnoreCase(args[0])
        && "gameplay".equalsIgnoreCase(args[1])
        && "preflight".equalsIgnoreCase(args[2])
        && sender.hasPermission("realcore.admin")) {
      return List.of("dryrun", "dryrun-sell", "dryrun-buy", "live");
    }
    if (args.length == 3 && "economy".equalsIgnoreCase(args[0])
        && "syncfromdb".equalsIgnoreCase(args[1])
        && sender.hasPermission("realcore.admin")) {
      return List.of("--online");
    }
    if (args.length >= 3 && "economy".equalsIgnoreCase(args[0])
        && "syncfromdb".equalsIgnoreCase(args[1])
        && sender.hasPermission("realcore.admin")) {
      return List.of("--dry-run", "--apply");
    }
    if (args.length == 3 && "economy".equalsIgnoreCase(args[0])
        && "audit".equalsIgnoreCase(args[1])
        && sender.hasPermission("realcore.admin")) {
      return List.of("online", "all");
    }
    return List.of();
  }
}
