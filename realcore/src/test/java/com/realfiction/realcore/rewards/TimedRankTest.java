package com.realfiction.realcore.rewards;

import static org.junit.jupiter.api.Assertions.*;

import com.realfiction.realcore.api.dto.RewardPayload;
import com.realfiction.realcore.config.RealCoreConfig;
import com.realfiction.realcore.luckperms.LuckPermsService;
import com.realfiction.realcore.luckperms.TimedRank;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

final class TimedRankTest {
  private final UUID player = UUID.randomUUID();
  private final Instant expiry = Instant.now().plusSeconds(3600);
  private final List<TimedRank> applied = new ArrayList<>();
  private final LuckPermsService lp = (LuckPermsService) Proxy.newProxyInstance(
      getClass().getClassLoader(), new Class<?>[]{LuckPermsService.class}, (proxy, method, args) -> {
        assertEquals("applyRank", method.getName(), "Unexpected generic permission operation");
        applied.add((TimedRank) args[0]);
        return CompletableFuture.completedFuture(true);
      });

  private RewardDispatcher dispatcher(String server, LuckPermsService service) {
    YamlConfiguration yaml = new YamlConfiguration();
    yaml.set("server.id", server);
    return new RewardDispatcher(Logger.getAnonymousLogger(), RealCoreConfig.from(yaml), null, service, null, null, null);
  }

  private RewardPayload reward(String product, int months, int days) {
    RewardPayload r = new RewardPayload();
    String sku = product + "-" + months + "m";
    r.id = UUID.randomUUID().toString();
    r.target = new RewardPayload.Target();
    r.target.minecraftUuid = player.toString();
    r.source = "store";
    r.rewardKey = "store." + sku;
    r.delivery = new RewardPayload.Delivery();
    r.delivery.safeReward = true;
    r.delivery.action = "grant";
    r.delivery.productSlug = sku;
    r.delivery.durationDays = days;
    r.delivery.luckPerms = new RewardPayload.LuckPermsPayload();
    r.delivery.luckPerms.group = product.replace("-", "");
    r.entitlement = new RewardPayload.Entitlement();
    r.entitlement.key = "product:" + sku;
    r.entitlement.status = "active";
    r.entitlement.expiresAt = expiry.toString();
    return r;
  }

  @Test
  void allEightProductsAndRelinksUseOnlyTheOriginalAbsoluteExpiry() {
    RewardDispatcher dispatcher = dispatcher("lobby-1", lp);
    for (String product : List.of("realvip", "real-supporter")) {
      Map.of(1, 30, 3, 90, 6, 180, 12, 365).forEach((months, days) -> {
        RewardPayload r = reward(product, months, days);
        String group = product.replace("-", "");
        assertTrue(dispatcher.dispatch(r).join().delivered());
        r.source = "subscription";
        r.delivery.durationDays = null;
        assertTrue(dispatcher.dispatch(r).join().delivered());
        r.source = "admin";
        r.delivery.action = "revoke";
        r.rewardKey = "revoke." + r.delivery.productSlug;
        r.entitlement.status = "revoked";
        assertTrue(dispatcher.dispatch(r).join().delivered());
        assertEquals(List.of(new TimedRank(player, group, expiry, false), new TimedRank(player, group, expiry, false),
            new TimedRank(player, group, expiry, true)), applied);
        r.entitlement.expiresAt = null;
        assertFalse(dispatcher.dispatch(r).join().delivered());
        assertEquals(3, applied.size());
        applied.clear();
      });
    }
  }

  @Test
  void rejectConflictingFieldsWithoutExecutingGenericRewards() {
    RewardDispatcher dispatcher = dispatcher("lobby-1", lp);
    List<Consumer<RewardPayload>> invalid = List.of(
        r -> r.source = "vote", r -> r.rewardKey = "store.particle-vault", r -> r.delivery.productSlug = "realvip-2m",
        r -> r.delivery.safeReward = false, r -> r.delivery.quantity = 2, r -> r.delivery.action = "revoke",
        r -> r.delivery.luckPerms.group = "vip", r -> r.delivery.luckPerms.group = "realsupporter",
        r -> r.delivery.luckPerms.permission = "*", r -> r.delivery.luckPerms.prefix = "staff",
        r -> r.delivery.durationDays = null, r -> r.delivery.durationDays = 365,
        r -> r.target.minecraftUuid = "1-1-1-1-1", r -> r.entitlement.key = "product:realvip-3m",
        r -> r.entitlement.status = "revoked", r -> r.entitlement.expiresAt = "not a date",
        r -> r.entitlement.expiresAt = null, r -> r.entitlement.expiresAt = expiry.plusSeconds(86400L * 31).toString());
    for (Consumer<RewardPayload> mutation : invalid) {
      RewardPayload r = reward("realvip", 1, 30);
      mutation.accept(r);
      assertFalse(dispatcher.dispatch(r).join().delivered());
    }
    assertTrue(applied.isEmpty());
  }

  @Test
  void expiredGrantSettlesButWrongServerOrMissingLuckPermsFails() {
    RewardPayload r = reward("realvip", 1, 30);
    assertFalse(dispatcher("smp", lp).dispatch(r).join().delivered());
    LuckPermsService offline = new com.realfiction.realcore.luckperms.LuckPermsApiService(null);
    assertFalse(dispatcher("lobby-1", offline).dispatch(r).join().delivered());
    r.entitlement.expiresAt = Instant.EPOCH.toString();
    r.entitlement.status = "expired";
    assertTrue(dispatcher("lobby-1", lp).dispatch(r).join().delivered());
    assertTrue(applied.isEmpty());
  }
}
