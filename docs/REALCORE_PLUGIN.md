# RealCore Plugin Architecture

`RealCore` connects the Purpur and Folia backends to the RealFiction platform for account linking, reward delivery and gameplay data.

## Runtime Targets

- Java 21.
- Purpur.
- Folia.
- Modern Paper APIs.
- LuckPerms API.
- Redis adapter later if queue scale requires it.

## Plugin Auth Model

All plugin routes require `REALCORE_PLUGIN_SECRET`.

Preferred production auth is HMAC:

```text
x-realfiction-plugin-server-id: lobby-1
x-realfiction-plugin-timestamp: 1779300000000
x-realfiction-plugin-nonce: unique-random-nonce
x-realfiction-plugin-signature: hex(hmac_sha256(secret, "serverId.timestamp.nonce.METHOD./path.rawBody"))
```

Replay protection:

- Timestamp must be within five minutes of the platform clock.
- Nonces are hashed and stored in `plugin_request_nonces`.
- Reused nonces are rejected.
- Expired nonces are pruned by `public.cleanup_plugin_request_nonces()`, scheduled by pg_cron every 15 minutes (migration `202607160001`). Replay safety does not depend on the prune, but **availability does**: unscheduled, the table grows without bound until nonce inserts time out and every plugin request fails with 503.

The server ID is signed, which prevents changing it without the secret. All backends
currently share that secret, so a compromised backend can sign requests for another
server ID. Keep the secret private and retain HMAC even with an IP allowlist.

Authentication headers are checked before the body is read. The website limits
`/api/plugin/*` to **4 MiB** and both signed and provider-secret `/api/vote`
requests to **16 KiB**. It counts actual streamed bytes even without a trustworthy
`Content-Length`. Normal maximum batches (500 economy/stat records and 100 reward
acknowledgments) fit. Custom metadata counts toward this total.
An oversized economy batch splits in order on later flushes. Each smaller
batch gets a new batch ID and retains each transaction's idempotency key.
A single oversized transaction fails permanently and does not block the rest.
Temporary HTTP 403, 408 and 429 responses retain the original economy and stat
batches for the next flush. Buffers are in memory. Wait for a successful flush
and check the retry queues before a planned stop or reload.

Invalid credentials and replays do not generate per-request auth
logs, while authorization-backend failures remain logged and return 503. See
[`CLOUDFLARE_RATELIMIT.md`](CLOUDFLARE_RATELIMIT.md) for edge protections and rollout.

Shared-secret auth is opt-in for staging/bootstrap only. It is rejected unless `REALCORE_ALLOW_SHARED_SECRET=true`, and must stay unset in production so HMAC is required:

```text
x-realfiction-plugin-secret: REALCORE_PLUGIN_SECRET
```

or:

```text
Authorization: Bearer REALCORE_PLUGIN_SECRET
```

## Current Website Endpoints For RealCore

### Server Heartbeat

`POST /api/plugin/server/heartbeat` claims or renews the backend's unique `server.id`.
RealCore sends on startup, then every 120 seconds after a successful response advertises
`heartbeatIntervalSeconds: 120`. The matching database ownership window is 360 seconds;
a competing instance cannot take a live ID between heartbeats. Errors, conflicts, and
older responses use the original 30-second cadence. Clean shutdown releases immediately.
After a crash or failed release, the old ownership record can block a replacement for up
to six minutes; `server.refuseOnDuplicate: true` will disable that replacement until it
is restarted after expiry. Give simultaneous backends distinct IDs.

Deploy migration `20261215021656_realcore_heartbeat_cadence.sql`, then the website, then the
new JAR on each backend. The website advertises 120 seconds only when the RPC returns the
matching capability, so other deployment orders remain safe but may retain 30-second
traffic until all three pieces are updated. Older JARs also remain compatible. For a
rollback, restore the older JARs/restart the backends before restoring the old database
timeout; never shorten the ownership window while clients still heartbeat every 120 seconds.

### Confirm Minecraft Account Link

```text
POST /api/plugin/account-link/confirm
```

Payload:

```json
{
  "serverId": "lobby-1",
  "verificationCode": "ABCD2345",
  "minecraftUuid": "player-uuid-with-or-without-dashes",
  "minecraftUsername": "PlayerName",
  "platform": "java"
}
```

Behavior:

- Expires stale pending links.
- Matches the server-stored verification code hash.
- Finalizes only pending links.
- Writes UUID, verified status, and verified timestamp.
- Clears the stored hash.
- Updates profile primary Minecraft fields.
- Returns no private account data.

### Poll Rewards

The local scheduler checks deadlines every second without sending empty requests.
HTTP polls use `pollIntervalSeconds` (30 seconds by default); valid empty queue responses
space them out to 60, then 120 seconds. Work or a failed/malformed response resets the
base cadence. Acknowledgements and their retries run even on ticks that skip polling.
This is based on the reward queue, independently
of local player count, so offline grants and refunds keep processing on the canonical
reward backend. A new reward during a quiet period may wait up to two minutes before
it is noticed, plus normal scheduling/request/processing time. Custom base intervals
above 120 seconds are preserved.

```text
POST /api/plugin/rewards/poll
```

Payload:

```json
{
  "serverId": "lobby-1",
  "serverGroup": "global",
  "limit": 25,
  "capabilities": ["luckperms", "cosmetics", "vote_rewards"]
}
```

Response:

```json
{
  "server": {
    "id": "lobby-1",
    "group": "global",
    "capabilities": ["luckperms", "cosmetics", "vote_rewards"]
  },
  "rewards": [
    {
      "id": "reward-row-uuid",
      "source": "store",
      "rewardKey": "store.realvip-monthly",
      "rewardType": "luckperms",
      "serverGroup": "global",
      "attempts": 1,
      "target": {
        "minecraftUuid": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "minecraftUsername": "PlayerName"
      },
      "entitlement": {
        "key": "product:realvip-monthly",
        "status": "active",
        "expiresAt": "2026-06-20T00:00:00.000Z"
      },
      "delivery": {
        "safeReward": true,
        "productSlug": "realvip-monthly",
        "voteSite": null,
        "quantity": 1,
        "durationDays": 30,
        "luckPerms": {
          "group": "realvip",
          "permission": null,
          "prefix": null,
          "suffix": null
        },
        "cosmetic": {
          "type": null,
          "key": "realvip-monthly",
          "lobbyOnly": false
        },
        "giftCard": {
          "valueCents": null
        }
      },
      "timing": {
        "availableAt": "2026-05-20T00:00:00.000Z",
        "processingAt": "2026-05-20T00:01:00.000Z",
        "claimedAt": "2026-05-20T00:01:00.000Z",
        "claimedByServer": "lobby-1"
      }
    }
  ]
}
```

Poll behavior:

- Returns only `pending` rows whose `available_at` has passed.
- Claims rows atomically using `for update skip locked`.
- Sets `status = processing`, `claimed_at`, `claimed_by_server`, and increments `attempts`.
- Returns minimal delivery data only. It does not expose email, user id, order id, payment id, or webhook data.

### Acknowledge Rewards

```text
POST /api/plugin/rewards/ack
```

Payload:

```json
{
  "serverId": "lobby-1",
  "deliveries": [
    {
      "rewardId": "reward-row-uuid",
      "status": "delivered"
    },
    {
      "rewardId": "failed-row-uuid",
      "status": "failed",
      "failureReason": "LuckPerms save failed"
    }
  ]
}
```

Response:

```json
{
  "accepted": true,
  "results": [
    {
      "rewardId": "reward-row-uuid",
      "accepted": true,
      "status": "delivered",
      "deliveredAt": "2026-05-20T00:02:00.000Z",
      "failedAt": null,
      "duplicate": false
    }
  ]
}
```

Ack behavior:

- Marks claimed rewards `delivered` or `failed`.
- Rejects rows claimed by another server.
- Repeated ack on already final rows is idempotent and returns `duplicate: true`.
- Failed rows keep `failure_reason` and `last_error` for support/admin review.

## Network Stat Leaderboards

RealCore caches top-N stat leaderboards from the website and exposes them through PlaceholderAPI for holograms, scoreboards, and chat. The plugin pulls the cache; it never queries Postgres directly on the placeholder hot path.

### Plugin route

```text
POST /api/plugin/stats/leaderboard
```

HMAC-signed (same model as the rewards routes). Payload:

```json
{
  "serverId": "lobby-1",
  "statKey": "playtime.total",
  "subjectType": "player",
  "limit": 10,
  "maxAgeSeconds": 60
}
```

Response:

```json
{
  "statKey": "playtime.total",
  "subjectType": "player",
  "entries": [
    { "position": 1, "subjectId": "<uuid>", "displayName": "Alex", "value": 12345 }
  ]
}
```

`value` is the raw stored number (seconds for `playtime.*`, votes count for `votes.total`, etc.).

### Public route

```text
GET /api/public/stats/leaderboard?key=playtime.total&limit=10
```

Unauthenticated, CDN-cached, allowlisted. Only stat keys starting with `playtime.` or `votes.` are accepted; everything else needs the HMAC plugin route. Used by the `/leaderboards` page.

### PlaceholderAPI

Generic stat placeholders (preferred for new screens):

```text
%realcore_stat_<key>_top_<n>_name%
%realcore_stat_<key>_top_<n>_value%
%realcore_stat_<key>_top_<n>_uuid%
%realcore_stat_<key>_top_<n>_time%      # playtime.* keys: human-formatted (1d 3h 12m)
%realcore_stat_<key>_top_<n>_seconds%   # playtime.* keys: raw seconds string
```

Examples:

```text
%realcore_stat_playtime.total_top_1_name%
%realcore_stat_playtime.total_top_1_time%
%realcore_stat_playtime.total_top_1_value%
%realcore_stat_playtime.smp_top_1_time%
%realcore_stat_votes.total_top_1_name%
```

Legacy playtime placeholders still work and are backed by the playtime leaderboard cache (separate from the generic stat cache):

```text
%realcore_playtime_total_top_1_name%
%realcore_playtime_total_top_1_time%
%realcore_playtime_total_top_1_seconds%
%realcore_playtime_<group>_top_<n>_name%   # lobby / smp / factions / anarchy / arcade
%realcore_playtime_player_total%
```

The legacy and generic caches both mirror the same authoritative `playtime_totals` and refresh on their configured schedules while players are online. Empty backends retain their cached values without fetching; the first player joining triggers an asynchronous refresh, including players already online during a reload. Playtime uploads do not trigger extra leaderboard reads. Session uploads, pending retries, rewards, and economy syncing continue independently.

### Config defaults

```yaml
modules:
  stats: true              # gate for NetworkStatService

stats:
  enabled: true
  refreshSeconds: 120      # how often the cache refreshes while players are online
  leaderboardSize: 10      # top-N exposed by placeholders
  leaderboards:
    - playtime.total
    - playtime.lobby
    - playtime.smp
    - playtime.factions
    - playtime.anarchy
    - playtime.arcade
```

Add new keys to `stats.leaderboards` as new producers land (`votes.total`, `economy.balance`, etc.). The `/rf stats` admin command shows cache size, refresh count, last-refresh age, and last error.

## Reward Delivery Model

Supported delivery families:

- LuckPerms groups: temporary and permanent parent grants.
- LuckPerms permissions: chat colors, particles, lobby flight, prefixes, suffixes.
- Cosmetic unlocks: pets, particles, profile frames, lobby effects, badges.
- Vote rewards include in-game currency, streak progress and monthly bonuses.
- Gift cards: generated store credit rewards, not raw card data.

RealCore must validate `rewardKey`, `rewardType`, and `delivery.safeReward` against an allowlist before executing anything.

Each reward carries `delivery.action`, which is `grant` or `revoke`. A `revoke`
reward (from a refund or chargeback) instructs RealCore to undo the matching
grant — remove the LuckPerms group/permission or lock the cosmetic — using the
same `productSlug` / `luckPerms` / `cosmetic` fields. Revokes are best-effort and
idempotent: removing a perk the player no longer has is a no-op.

## Entitlement Lifecycle

Payment lifecycle:

1. Checkout creates a pending local order.
2. Stripe/PayPal webhook verifies payment.
3. `fulfill_paid_order` creates entitlements and reward queue rows exactly once.
4. RealCore polls the reward.
5. RealCore applies LuckPerms/cosmetic delivery.
6. RealCore acknowledges delivered or failed.

Entitlement states:

- `active`
- `expired`
- `revoked`
- `refunded`

Refunds and chargebacks are handled by `revoke_order`: the order and its
entitlements transition to refunded/revoked, undelivered grant rewards are
cancelled, and compensating revoke rewards (`delivery.action = "revoke"`) are
queued for RealCore. Entitlement and reward history is never deleted.

## Vote Reward Lifecycle

1. Vote sites send public vote traffic to Velocity NuVotifier.
2. `RealVoteBridge` receives the NuVotifier event on Velocity and forwards it to `/api/vote` with RealCore-style HMAC auth.
3. The website maps provider names to existing site records before recording the vote. Minerank uses the original `servers-minecraft` slug, TopG uses `topg`, and Minecraft Server List uses `mcsl`. Keep the original provider event ID on retries. A rebrand must retain the existing row, cooldown history and vote IDs.
4. Vote streaks update atomically via `apply_vote_streak`.
5. The database pins pending vote rewards and monthly milestones to `lobby-1`, including manual retries. Arcade continues to poll for its own work. If Lobby1 goes offline the rewards wait for its return.
6. Lobby1 credits the global economy ledger once per reward ID. The standard amount is $250. Monthly bonuses of $500, $1,000, $1,500 and $2,500 apply at votes 5, 15, 30 and 75. The three larger bonuses require an exact claimed queue entry, vote, UUID, amount, currency and receipt key. The ordinary gameplay credit limit stays unchanged. Keep command fallback off.
7. RealCore acknowledges final status. For a failed vote, check the original queue ID in the ledger and local delivery journal before recovery. Retry only confirmed unpaid rows with their existing IDs. Never resubmit the vote, increment the streak or issue a separate manual credit to fix a receipt.

NuVotifier backend plugin-messaging forwarding is not part of the RealFiction
reward path. It can be disabled after RealVoteBridge is confirmed active, as
long as no other staff-approved backend plugin still needs forwarded vote
events. Leaving it enabled is only harmless when backend vote listeners do not
grant rewards.

## Package Layout

```text
com.realfiction.realcore
  RealCorePlugin.java
  config/
    RealCoreConfig.java
  api/
    PlatformApiClient.java
    SignedRequestFactory.java
  linking/
    LinkCommand.java
    AccountLinkService.java
  rewards/
    RewardPoller.java
    RewardExecutor.java
    RewardAckService.java
    RewardType.java
  luckperms/
    LuckPermsService.java
    RankGrant.java
  cosmetics/
    CosmeticService.java
    PetService.java
    ParticleService.java
    ChatColorService.java
    LobbyFlightService.java
  votes/
    VoteRewardService.java
    VoteStreakService.java
  profile/
    PlayerProfileSyncService.java
  scheduling/
    FoliaSchedulerAdapter.java
    PaperSchedulerAdapter.java
  audit/
    AuditEventPublisher.java
```

## Account Link Flow

1. Player signs in on the website and starts a link request.
2. Website returns `/realfiction link CODE`.
3. Player runs the command in-game.
4. Plugin resolves the command sender UUID and current username.
5. Plugin calls `/api/plugin/account-link/confirm` with the code, UUID, username, platform, and plugin auth.
6. Website finalizes the pending link if the code is valid and unexpired.

The plugin must not trust user-supplied UUIDs from chat or command arguments. It should always use the authenticated command sender.

## LuckPerms Grants

Timed RealVIP:

```text
parent addtemp realvip 30d
```

Permanent RealSupporter:

```text
parent add realsupporter
```

Chat color:

```text
permission set realfiction.chat.color.aqua
```

Lobby flight:

```text
permission set realfiction.lobby.flight
```

## Async And Folia Rules

- Network calls never run on a region thread.
- SQL calls never run on a region thread.
- Global state updates use a scheduler abstraction.
- Player inventory, teleport, velocity, and entity operations use the player scheduler.
- LuckPerms API calls should use async user loading and saving.
- Reward delivery must be idempotent and retry-safe.

## Failure Handling

- Failed reward rows keep attempt metadata.
- Retry should use `available_at` and exponential backoff in a future retry worker.
- Poisoned rows remain visible for admin/support review.
- Admin tooling should replay only rewards marked safe.
- Every grant, revoke, expiration, and failure should eventually write an audit event.

## No Pay-To-Win Enforcement

RealCore must treat website payloads as instructions from a trusted backend, but still validate that product and reward keys are from an allowlist. Store rewards are limited to supporter identity, cosmetics, pets, particles, chat colors, lobby flight, visual effects, gift cards, and profile/lobby customization.

RealCore must not implement paid combat kits, economy multipliers, claim advantages, PvP advantages, or server-balance advantages.
