package com.realfiction.realcore.luckperms;

import com.realfiction.realcore.api.dto.RewardPayload;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A validated, absolute-term lobby membership. Never route one through generic LP commands. */
public record TimedRank(UUID player, String group, Instant expiry, boolean revoke) {
  private static final Pattern SKU = Pattern.compile("(realvip|real-supporter)-(1|3|6|12)m");

  public TimedRank {
    if (player == null || player.equals(new UUID(0, 0)) || expiry == null ||
        !("realvip".equals(group) || "realsupporter".equals(group))) {
      throw new IllegalArgumentException("Invalid rank membership.");
    }
    // LuckPerms persists epoch seconds. Compare that same precision on replay and refund.
    expiry = Instant.ofEpochSecond(expiry.getEpochSecond());
  }

  public String marker() {
    return "realfiction.rank." + group;
  }

  private static boolean rankKey(String text) {
    if (text == null) return false;
    String key = text.trim().toLowerCase(Locale.ROOT);
    return key.startsWith("realvip") || key.startsWith("real-supporter") || key.startsWith("realsupporter");
  }

  public static boolean reservedPermission(String permission) {
    if (permission == null) return false;
    String key = permission.trim().toLowerCase(Locale.ROOT);
    return key.equals("group.realvip") || key.equals("group.realsupporter")
        || key.equals("realfiction.rank.realvip") || key.equals("realfiction.rank.realsupporter");
  }

  public static boolean matches(RewardPayload reward) {
    if (reward.delivery == null) return false;
    RewardPayload.LuckPermsPayload lp = reward.delivery.luckPerms;
    String key = reward.rewardKey;
    String entitlement = reward.entitlement == null ? null : reward.entitlement.key;
    return rankKey(reward.delivery.productSlug)
        || key != null && rankKey(key.substring(key.indexOf('.') + 1))
        || entitlement != null && rankKey(entitlement.substring(entitlement.indexOf(':') + 1))
        || reservedPermission(entitlement)
        || lp != null && (rankKey(lp.group) || reservedPermission(lp.permission));
  }

  public static TimedRank parse(RewardPayload reward, Instant now) {
    RewardPayload.Delivery delivery = reward.delivery;
    RewardPayload.LuckPermsPayload lp = delivery.luckPerms;
    String slug = delivery.productSlug;
    Matcher sku = SKU.matcher(slug == null ? "" : slug);
    if (!sku.matches() || !delivery.safeReward || delivery.quantity != 1 || lp == null
        || lp.permission != null || lp.prefix != null || lp.suffix != null
        || delivery.voteSite != null || (delivery.giftCard != null && delivery.giftCard.valueCents != null)
        || reward.entitlement == null || !("product:" + slug).equals(reward.entitlement.key)
        || reward.entitlement.expiresAt == null) {
      throw new IllegalArgumentException("Invalid rank delivery fields.");
    }
    String group = sku.group(1).replace("-", "");
    boolean revoke = "revoke".equals(delivery.action);
    if (!group.equals(lp.group) || !((revoke ? "revoke." : "store.") + slug).equals(reward.rewardKey)
        || !(revoke ? "admin".equals(reward.source)
            : "grant".equals(delivery.action) && ("store".equals(reward.source) || "subscription".equals(reward.source)))) {
      throw new IllegalArgumentException("Rank delivery does not match its order.");
    }
    int days = switch (sku.group(2)) {
      case "1" -> 30;
      case "3" -> 90;
      case "6" -> 180;
      case "12" -> 365;
      default -> throw new IllegalArgumentException("Unknown rank term.");
    };
    Instant expiry = Instant.parse(reward.entitlement.expiresAt);
    Integer duration = delivery.durationDays;
    if (!revoke && (expiry.isAfter(now.plus(Duration.ofDays(days)).plusSeconds(300))
        || ("store".equals(reward.source) && !Integer.valueOf(days).equals(duration))
        || (duration != null && (duration <= 0 || duration > days))
        || (expiry.isAfter(now) && !"active".equals(reward.entitlement.status)))) {
      throw new IllegalArgumentException("Invalid rank duration or entitlement.");
    }
    String id = reward.minecraftUuid();
    if (id == null || !id.matches("(?i)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})")) {
      throw new IllegalArgumentException("Invalid rank target.");
    }
    if (id.length() == 32) {
      id = id.replaceFirst("(.{8})(.{4})(.{4})(.{4})(.{12})", "$1-$2-$3-$4-$5");
    }
    return new TimedRank(UUID.fromString(id), group, expiry, revoke);
  }
}
