package com.realfiction.realcore.linking;

import com.realfiction.realcore.api.dto.LinkConfirmRequest;
import java.util.Locale;
import java.util.UUID;

final class LinkIdentity {
  private LinkIdentity() {}

  static LinkConfirmRequest request(String serverId, String code, UUID playerId, String serverName,
                                    String fallback, Class<?> floodgateApi) throws ReflectiveOperationException {
    String platform = fallback;
    if (floodgateApi != null) {
      Object api = floodgateApi.getMethod("getInstance").invoke(null);
      boolean bedrock = (boolean) floodgateApi.getMethod("isFloodgatePlayer", UUID.class).invoke(api, playerId);
      platform = bedrock ? "bedrock" : "java";
    }
    if (!"java".equals(platform) && !"bedrock".equals(platform)) {
      throw new IllegalArgumentException("Invalid linking.platform");
    }

    // Preserve the authenticated Bukkit identity, including the prefix or any
    // linked Java name. The website checks the name and edition independently.
    return new LinkConfirmRequest(serverId, code.trim().toUpperCase(Locale.ROOT),
        playerId.toString(), serverName, platform);
  }
}
