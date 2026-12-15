package com.realfiction.realcore.economy;

import com.realfiction.realcore.api.dto.EconomyTransactionsResponse;
import com.realfiction.realcore.config.RealCoreConfig;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.logging.Logger;
import java.util.regex.Pattern;

/**
 * Receipts for RealParkour. All writes still pass through the ordinary producer
 * and buffered writer. No console dispatch, direct balance mutation or polling.
 * An unresolved award can be retried with its original backend and event ID.
 */
public final class ParkourCredits {
  private static final String SOURCE = "lobby_parkour";
  private static final String CURRENCY = "realfiction_main";
  private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_.:-]{2,80}");
  private static final Pattern PLAYER = Pattern.compile("[A-Za-z0-9_.]{1,32}");
  private final RealCoreConfig config;
  private final GenericGameplayEconomyProducerService producer;
  private final Logger logger;
  private final ConcurrentHashMap<String, Pending> pending = new ConcurrentHashMap<>();
  private volatile boolean closed;

  private record Pending(UUID playerId, long amount, String reason, String eventId,
                         CompletableFuture<Boolean> result) {
    boolean matches(EconomyTransaction tx) {
      return tx.category() == EconomyCategory.GAMEPLAY_EARN && SOURCE.equals(tx.externalRefType())
          && playerId.equals(tx.minecraftUuid()) && amount == tx.amountMinor()
          && reason.equals(tx.reason()) && eventId.equals(tx.externalRefId());
    }
  }

  ParkourCredits(RealCoreConfig config, GenericGameplayEconomyProducerService producer, Logger logger) {
    this.config = config;
    this.producer = producer;
    this.logger = logger;
  }

  public CompletionStage<Boolean> credit(UUID playerId, String playerName, long amountMinor,
                                         String reason, String eventId, String backendId) {
    if (closed || backendId == null || !backendId.equals(config.serverId())
        || !CURRENCY.equals(config.economy().currencyKey())
        || playerId == null || playerName == null || !PLAYER.matcher(playerName).matches()
        || amountMinor <= 0 || amountMinor > config.economy().gameplaySync().maxCreditMinorPerTx()
        || reason == null || !TOKEN.matcher(reason).matches()
        || eventId == null || !TOKEN.matcher(eventId).matches()) {
      return CompletableFuture.completedFuture(false);
    }
    String key = GameplayEconomyIdempotencyKeys.build(backendId, GameplayEconomyCategory.GAMEPLAY_EARN,
        SOURCE, playerId, eventId);
    if (key.length() > 180 || !key.matches("[A-Za-z0-9_.:-]+")) {
      return CompletableFuture.completedFuture(false);
    }

    // Register before enqueue: another region may already be flushing.
    CompletableFuture<Boolean> receipt = new CompletableFuture<>();
    Pending entry = new Pending(playerId, amountMinor, reason, eventId, receipt);
    if (pending.putIfAbsent(key, entry) != null) {
      return CompletableFuture.completedFuture(false);
    }
    receipt.completeOnTimeout(false, 120, TimeUnit.SECONDS)
        .whenComplete((paid, error) -> pending.remove(key, entry));
    try {
      if (closed) {
        receipt.complete(false);
      } else {
        // UUID is authoritative. Omit the optional Floodgate display name so a
        // rolling deployment with an older username validator cannot reject the batch.
        String username = playerName.indexOf('.') < 0 ? playerName : null;
        var result = producer.submit(GameplayEconomyEvent.create(playerId, username, amountMinor,
            GameplayEconomyCategory.GAMEPLAY_EARN, SOURCE, eventId, reason));
        if (!result.accepted() || result.dryRun()) {
          receipt.complete(false);
          logger.warning("[GameplayCredit] parkour unconfirmed key=" + key + " reason="
              + (result.dryRun() ? "dry-run" : result.rejectionReason()));
        }
      }
    } catch (RuntimeException error) {
      receipt.complete(false);
      logger.warning("[GameplayCredit] parkour submission failed key=" + key);
    }
    return receipt.minimalCompletionStage();
  }

  void settle(String batchId, List<EconomyTransaction> transactions, EconomyTransactionsResponse response) {
    if (pending.isEmpty()) {
      return;
    }
    boolean verified = !closed && response != null && response.ok && batchId.equals(response.batchId)
        && CURRENCY.equals(response.currencyKey) && response.submitted == transactions.size()
        && response.confirmedParkourIndices != null;
    for (int i = 0; i < transactions.size(); i++) {
      EconomyTransaction tx = transactions.get(i);
      Pending entry = pending.get(tx.idempotencyKey());
      if (entry != null && entry.matches(tx)) {
        boolean paid = verified && response.confirmedParkourIndices.contains(i);
        if (entry.result().complete(paid)) {
          logger.info("[GameplayCredit] parkour confirmed=" + paid + " key=" + tx.idempotencyKey());
        }
      }
    }
  }

  void close() {
    closed = true;
    pending.values().forEach(entry -> entry.result().complete(false));
  }
}
