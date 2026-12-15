package com.realfiction.realcore.api;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.realfiction.realcore.api.dto.AckRewardsRequest;
import com.realfiction.realcore.api.dto.AckRewardsResponse;
import com.realfiction.realcore.api.dto.EconomyBalanceRequest;
import com.realfiction.realcore.api.dto.EconomyBalanceResponse;
import com.realfiction.realcore.api.dto.EconomyTransactionsRequest;
import com.realfiction.realcore.api.dto.EconomyTransactionsResponse;
import com.realfiction.realcore.api.dto.HeartbeatRequest;
import com.realfiction.realcore.api.dto.HeartbeatResponse;
import com.realfiction.realcore.api.dto.LinkConfirmRequest;
import com.realfiction.realcore.api.dto.LinkConfirmResponse;
import com.realfiction.realcore.api.dto.PlaytimeLeaderboardRequest;
import com.realfiction.realcore.api.dto.PlaytimeLeaderboardResponse;
import com.realfiction.realcore.api.dto.PlaytimeSyncRequest;
import com.realfiction.realcore.api.dto.PlaytimeSyncResponse;
import com.realfiction.realcore.api.dto.PollRewardsRequest;
import com.realfiction.realcore.api.dto.PollRewardsResponse;
import com.realfiction.realcore.api.dto.StatEventsRequest;
import com.realfiction.realcore.api.dto.StatEventsResponse;
import com.realfiction.realcore.api.dto.StatLeaderboardRequest;
import com.realfiction.realcore.api.dto.StatLeaderboardResponse;
import com.realfiction.realcore.config.RealCoreConfig;
import java.io.Closeable;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;

public final class PlatformApiClient implements Closeable {
  // Matches MAX_PLUGIN_BODY_BYTES on the website. Use encoded bytes, not UTF-16 length.
  private static final long MAX_PLUGIN_BODY_BYTES = 4L * 1024 * 1024;
  private final RealCoreConfig config;
  private final Logger logger;
  private final Gson gson = new Gson();
  private final HttpClient httpClient;

  public PlatformApiClient(RealCoreConfig config, Logger logger) {
    this.config = config;
    this.logger = logger;
    this.httpClient = HttpClient.newBuilder()
        .connectTimeout(config.requestTimeout())
        .build();
  }

  public CompletableFuture<LinkConfirmResponse> confirmLink(LinkConfirmRequest request) {
    return post("/api/plugin/account-link/confirm", request, LinkConfirmResponse.class);
  }

  public CompletableFuture<PollRewardsResponse> pollRewards(PollRewardsRequest request) {
    return post("/api/plugin/rewards/poll", request, PollRewardsResponse.class);
  }

  public CompletableFuture<AckRewardsResponse> ackRewards(AckRewardsRequest request) {
    return post("/api/plugin/rewards/ack", request, AckRewardsResponse.class);
  }

  public CompletableFuture<HeartbeatResponse> heartbeat(HeartbeatRequest request) {
    return post("/api/plugin/server/heartbeat", request, HeartbeatResponse.class);
  }

  public CompletableFuture<PlaytimeSyncResponse> syncPlaytime(PlaytimeSyncRequest request) {
    return post("/api/plugin/playtime/session", request, PlaytimeSyncResponse.class);
  }

  public CompletableFuture<PlaytimeLeaderboardResponse> fetchPlaytimeLeaderboard(PlaytimeLeaderboardRequest request) {
    return post("/api/plugin/playtime/leaderboard", request, PlaytimeLeaderboardResponse.class);
  }

  public CompletableFuture<StatLeaderboardResponse> fetchStatLeaderboard(StatLeaderboardRequest request) {
    return post("/api/plugin/stats/leaderboard", request, StatLeaderboardResponse.class);
  }

  public CompletableFuture<StatEventsResponse> postStatEvents(StatEventsRequest request) {
    return post("/api/plugin/stats/events", request, StatEventsResponse.class);
  }

  public CompletableFuture<EconomyTransactionsResponse> postEconomyTransactions(EconomyTransactionsRequest request) {
    return post("/api/plugin/economy/transactions", request, EconomyTransactionsResponse.class);
  }

  public CompletableFuture<EconomyBalanceResponse> fetchEconomyBalance(EconomyBalanceRequest request) {
    return post("/api/plugin/economy/balance", request, EconomyBalanceResponse.class);
  }

  private <T> CompletableFuture<T> post(String path, Object payload, Class<T> responseType) {
    String rawBody = gson.toJson(payload);
    HttpRequest.BodyPublisher body = HttpRequest.BodyPublishers.ofString(rawBody);
    if (body.contentLength() > MAX_PLUGIN_BODY_BYTES) {
      return CompletableFuture.failedFuture(new PlatformApiException("Plugin request exceeds 4 MiB", 413));
    }
    URI uri = config.baseUrl().resolve(path);
    long timestamp = System.currentTimeMillis();
    String nonce = HmacSigner.nonce();
    String signedMessage = HmacSigner.signedMessage(config.serverId(), timestamp, nonce, "POST", path, rawBody);
    String signature = HmacSigner.sign(config.hmacSecret(), signedMessage);

    HttpRequest request = HttpRequest.newBuilder(uri)
        .timeout(config.requestTimeout().plus(Duration.ofSeconds(2)))
        .header("content-type", "application/json")
        .header("accept", "application/json")
        .header("x-realfiction-plugin-server-id", config.serverId())
        .header("x-realfiction-plugin-timestamp", Long.toString(timestamp))
        .header("x-realfiction-plugin-nonce", nonce)
        .header("x-realfiction-plugin-signature", signature)
        .POST(body)
        .build();

    return httpClient.sendAsync(request, HttpResponse.BodyHandlers.ofString())
        .thenApply(response -> {
          // Payloads may include reward commands, player names or balances.
          if (logger != null && (config.debug() || response.statusCode() >= 400)) {
            logger.info("API " + path + " -> HTTP " + response.statusCode());
          }
          return parseResponse(response, responseType);
        });
  }

  private <T> T parseResponse(HttpResponse<String> response, Class<T> responseType) {
    if (response.statusCode() >= 200 && response.statusCode() < 300) {
      return gson.fromJson(response.body(), responseType);
    }

    String message = "RealFiction API returned HTTP " + response.statusCode();
    try {
      JsonObject json = gson.fromJson(response.body(), JsonObject.class);
      if (json != null && json.has("error")) {
        message = json.get("error").getAsString();
      }
    } catch (RuntimeException ignored) {
      // Keep the generic HTTP message.
    }
    throw new PlatformApiException(message, response.statusCode());
  }

  @Override
  public void close() {
    // HttpClient manages its own async resources.
  }
}
