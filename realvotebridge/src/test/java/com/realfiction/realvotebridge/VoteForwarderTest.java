package com.realfiction.realvotebridge;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLHandshakeException;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

final class VoteForwarderTest {
  private static final VotePayload VOTE =
      new VotePayload("test-site", "PlayerOne", Instant.parse("2026-06-01T00:00:00Z"), null);

  private record Attempt(String body, String nonce, long timestamp, String signature) {}

  @Test
  void onlyTransientFailuresCanRetry() {
    assertTrue(VoteForwarder.retryable(0, new CompletionException(new HttpTimeoutException("timeout"))));
    assertFalse(VoteForwarder.retryable(0, new SSLHandshakeException("invalid certificate")));
    for (int status : new int[] {200, 400, 401, 403, 409, 422, 429, 501}) {
      assertFalse(VoteForwarder.retryable(status, null));
    }
    for (int status : new int[] {408, 500, 502, 503, 504}) {
      assertTrue(VoteForwarder.retryable(status, null));
    }
  }

  @Test
  void repeatsTheSameEventWithFreshSignaturesAndStopsAtSuccess() throws Exception {
    List<Attempt> attempts = simulate(503, 200);
    assertEquals(2, attempts.size());
    assertNotEquals(attempts.get(0).nonce(), attempts.get(1).nonce());
    for (Attempt attempt : attempts) {
      assertEquals(VOTE.toJson(), attempt.body());
      String message = HmacSigner.signedMessage("test-bridge", attempt.timestamp(), attempt.nonce(),
          "POST", "/api/vote", attempt.body());
      assertEquals(HmacSigner.sign("test-only-key", message), attempt.signature());
    }
  }

  @Test
  void givesUpAfterThreeAttemptsAndDoesNotRetryConflicts() throws Exception {
    assertEquals(3, simulate(503).size());
    assertEquals(1, simulate(409).size());
  }

  private static List<Attempt> simulate(int... statuses) throws Exception {
    // Bind the fixture to loopback only. No proxy or external website involved.
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    List<Attempt> attempts = new ArrayList<>();
    server.createContext("/api/vote", exchange -> {
      try (exchange) {
        var headers = exchange.getRequestHeaders();
        int status = statuses[Math.min(attempts.size(), statuses.length - 1)];
        attempts.add(new Attempt(
            new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8),
            headers.getFirst("x-realfiction-plugin-nonce"),
            Long.parseLong(headers.getFirst("x-realfiction-plugin-timestamp")),
            headers.getFirst("x-realfiction-plugin-signature")
        ));
        exchange.sendResponseHeaders(status, -1);
      }
    });
    server.start();
    BridgeConfig config = new BridgeConfig(true, URI.create("http://127.0.0.1:" + server.getAddress().getPort()),
        "test-bridge", "test-only-key", Duration.ofSeconds(5), false);
    try (VoteForwarder bridge = new VoteForwarder(config, LoggerFactory.getLogger(VoteForwarderTest.class))) {
      bridge.forward(VOTE).get(30, TimeUnit.SECONDS);
      assertThrows(CompletionException.class, () -> {
        bridge.close();
        bridge.forward(VOTE).join();
      });
      return List.copyOf(attempts);
    } finally {
      server.stop(0);
    }
  }
}
