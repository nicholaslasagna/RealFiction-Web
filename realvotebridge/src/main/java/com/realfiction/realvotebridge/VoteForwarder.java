package com.realfiction.realvotebridge;

import java.io.Closeable;
import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLException;
import org.slf4j.Logger;

public final class VoteForwarder implements Closeable {
  private static final String VOTE_PATH = "/api/vote";

  private static final int MAX_ATTEMPTS = 3;
  private final BridgeConfig config;
  private final Logger logger;
  private final HttpClient httpClient;
  private volatile boolean closed;

  public VoteForwarder(BridgeConfig config, Logger logger) {
    this.config = config;
    this.logger = logger;
    this.httpClient = HttpClient.newBuilder()
        .connectTimeout(config.requestTimeout())
        .build();
  }

  public CompletableFuture<Void> forward(VotePayload payload) {
    // Freeze the event and token. Each HTTP attempt signs exactly those bytes
    // with a new timestamp and nonce, even after a lost successful response.
    return send(payload, payload.toJson(), 1);
  }

  private CompletableFuture<Void> send(VotePayload payload, String rawBody, int attempt) {
    if (closed) {
      return CompletableFuture.failedFuture(new IllegalStateException("Vote bridge is closed"));
    }
    long timestamp = System.currentTimeMillis();
    String nonce = HmacSigner.nonce();
    String message = HmacSigner.signedMessage(config.serverId(), timestamp, nonce, "POST", VOTE_PATH, rawBody);
    String signature = HmacSigner.sign(config.hmacSecret(), message);

    if (config.debug()) {
      // Safe diagnostic: no secret or signature is logged, only the signed shape.
      logger.info(
          "Vote signing: serverId={} method=POST path={} timestamp={} nonceLength={} bodyLength={}",
          config.serverId(),
          VOTE_PATH,
          timestamp,
          nonce.length(),
          rawBody.length());
    }

    HttpRequest request = HttpRequest.newBuilder(config.resolve(VOTE_PATH))
        .timeout(config.requestTimeout().plus(Duration.ofSeconds(2)))
        .header("content-type", "application/json")
        .header("accept", "application/json")
        .header("x-realfiction-plugin-server-id", config.serverId())
        .header("x-realfiction-plugin-timestamp", Long.toString(timestamp))
        .header("x-realfiction-plugin-nonce", nonce)
        .header("x-realfiction-plugin-signature", signature)
        .POST(HttpRequest.BodyPublishers.ofString(rawBody))
        .build();

    return httpClient.sendAsync(request, HttpResponse.BodyHandlers.ofString())
        .<CompletableFuture<Void>>handle((response, error) -> {
          if (!closed && attempt < MAX_ATTEMPTS && retryable(response == null ? 0 : response.statusCode(), error)) {
            logger.warn("Transient vote failure: site={} attempt={}/{}; retrying",
                payload.site(), attempt, MAX_ATTEMPTS);
            return CompletableFuture.completedFuture(null).thenComposeAsync(
                ignored -> send(payload, rawBody, attempt + 1),
                CompletableFuture.delayedExecutor(attempt == 1 ? 1 : 3, TimeUnit.SECONDS)
            );
          }
          if (error != null) {
            return CompletableFuture.failedFuture(error);
          }
          handleResponse(payload, response);
          return CompletableFuture.completedFuture(null);
        }).thenCompose(result -> result);
  }

  static boolean retryable(int status, Throwable error) {
    if (error != null) {
      Throwable cause = error instanceof CompletionException ? error.getCause() : error;
      return cause instanceof IOException && !(cause instanceof SSLException);
    }
    return switch (status) {
      case 408, 500, 502, 503, 504 -> true;
      default -> false;
    };
  }

  private void handleResponse(VotePayload payload, HttpResponse<String> response) {
    if (response.statusCode() >= 200 && response.statusCode() < 300) {
      logger.info(
          "Vote forwarded: player={} site={} rewardQueued={}",
          payload.minecraftUsername(),
          payload.site(),
          response.body() != null && response.body().contains("\"rewardQueued\":true")
      );
      return;
    }

    logger.warn(
        "Vote forward failed: player={} site={} http={} body={}",
        payload.minecraftUsername(),
        payload.site(),
        response.statusCode(),
        truncate(response.body())
    );
  }

  private String truncate(String value) {
    if (value == null || value.isBlank()) {
      return "";
    }
    return value.length() > 220 ? value.substring(0, 220) : value;
  }

  @Override
  public void close() {
    closed = true;
    httpClient.shutdownNow();
  }
}
