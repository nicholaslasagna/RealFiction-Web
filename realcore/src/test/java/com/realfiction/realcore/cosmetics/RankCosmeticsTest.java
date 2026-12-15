package com.realfiction.realcore.cosmetics;

import static org.junit.jupiter.api.Assertions.*;

import java.lang.reflect.Proxy;
import java.util.List;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.permissions.Permissible;
import org.junit.jupiter.api.Test;

final class RankCosmeticsTest {
  @Test
  void aRankOnlyUnlocksItsOwnOptionsAndTheCorrespondingBrowserEntries() {
    String marker = "realfiction.rank.realvip";
    Permissible vip = (Permissible) Proxy.newProxyInstance(getClass().getClassLoader(),
        new Class<?>[]{Permissible.class}, (proxy, method, args) -> marker.equals(args[0]));
    for (CosmeticCategory category : List.of(CosmeticCategory.PARTICLES, CosmeticCategory.TRAILS)) {
      YamlConfiguration yaml = new YamlConfiguration();
      String path = "cosmetics.options." + category.id() + ".";
      yaml.set(path + "supporter.permission", "realfiction.rank.realsupporter");
      assertFalse(CosmeticsPermissions.hasUnlockedOptions(vip, category, CosmeticsConfig.from(yaml)));
      yaml.set(path + "vip.permission", marker);
      CosmeticsConfig config = CosmeticsConfig.from(yaml);
      assertTrue(CosmeticsPermissions.hasUnlockedOptions(vip, category, config));
      assertFalse(CosmeticsPermissions.canUseStoredSelection(vip, config, category, "supporter"));
      assertTrue(CosmeticsPermissions.canUseStoredSelection(vip, config, category, "vip"));
      yaml.set(path + "vip.placeholder", true);
      assertFalse(CosmeticsPermissions.hasUnlockedOptions(vip, category, CosmeticsConfig.from(yaml)));
    }
  }
}
