# RealCore

RealCore is the RealFiction Minecraft plugin for account linking and reward delivery.

This first phase is a buildable skeleton for staging tests. It is not production-ready until it has been tested on the RealFiction staging server with the live website endpoints.

## What It Does

- Signs every website request with RealFiction HMAC headers.
- Adds `/realfiction link <code>` for players.
- Polls pending rewards from the website.
- Delivers supported rewards once.
- Acknowledges each reward as `delivered` or `failed`.
- Logs reward ids, reward keys, action type, and status without printing secrets.

## Supported Reward Delivery

- LuckPerms group grants and revokes.
- LuckPerms permission grants and revokes.
- LuckPerms prefix and suffix grants and revokes.
- Console command rewards from `config.yml`.
- Vote economy commands from `config.yml`.
- Cosmetic product permissions from `config.yml`.

Gift card rewards currently fail safely with a clear reason because the website reward payload exposes value only, not a generated redeem code.

## Build

Requirements:

- Java 21
- Maven 3.9+

```bash
cd realcore
mvn clean package
```

The plugin jar is written to:

```text
realcore/target/RealCore.jar
```

For first staging deployment, follow:

```text
realcore/STAGING_DEPLOYMENT.md
```

## Install

1. Build the jar.
2. Stop the Minecraft backend server.
3. Place the jar in the backend server `plugins/` folder.
4. Start the server once so `plugins/RealCore/config.yml` is created.
5. Stop the server.
6. Edit `config.yml`.
7. Start the server again.

RealCore belongs on backend servers such as Lobby1, Arcade, SMP, and Anarchy. Velocity does not run this Bukkit/Paper plugin.

RealCore supports Paper/Purpur and Folia. On Folia it uses the async scheduler for polling/API work, the global region scheduler for server-wide console command dispatch, and player schedulers for player messages.

## Config

Minimum required values:

```yaml
baseUrl: "https://realfiction.live"
serverId: "lobby-1"
serverGroup: "global"
hmacSecret: "paste-secret-here"
pollIntervalSeconds: 30
requestTimeoutSeconds: 10
debug: false
```

Never share `hmacSecret`. RealCore never logs it.

Use a unique `serverId` per backend server:

- `lobby-1`
- `arcade-1`
- `smp-1`
- `anarchy-1`

Use `serverGroup` to control which rewards a server may claim. The website currently sends most rewards to `global`.

## Account Linking Test

For mixed Java and Bedrock lobbies, install [Floodgate](https://geysermc.org/wiki/floodgate/api/)
on the backend running RealCore. With Velocity, enable Floodgate data forwarding
and use the same Floodgate key on the proxy and backend. Keep the key private.
The plugin checks each connected UUID via Floodgate. Without a local Floodgate
installation, `linking.platform` selects the single edition for that backend
(`java` by default, or `bedrock`). A disabled or incompatible Floodgate installation
pauses new links until detection works again.

After verifying backend detection, build the website with
`NEXT_PUBLIC_BEDROCK_LINKING_ENABLED=true` to expose the edition selector.
The default keeps the Java form available while the backend is being upgraded.
Check both editions on staging before enabling the selector in production.

1. Sign in on the RealFiction website.
2. On the account page, choose your edition and enter the exact server username.
   Preserve capitalization and any prefix or underscores, such as `.Alex_42`.
   A linked Floodgate player should enter the name the server actually uses.
   Bedrock names support 1–16 letters, digits or underscores with an optional
   single `.`, `*`, `!`, `+` or `-` prefix. Java names keep the 3–16 character rule.
3. Copy the generated command.
4. In game, run:

```text
/realfiction link CODE
```

Expected:

- Player sees a friendly success message.
- Website account shows the Minecraft name as linked.
- Invalid or expired codes show a friendly failure message.
- Repeat from Java and Bedrock on the same lobby. Check that a code for the wrong
  edition or a different name fails, even when names differ only by a prefix.

## Reward Test

1. Configure `hmacSecret`.
2. Ensure LuckPerms is installed.
3. Queue a staging reward from the website.
4. Watch server logs.

Expected log shape:

```text
Delivering rewardId=<uuid> action=grant rewardKey=store.realvip-monthly
Acknowledged rewardId=<uuid> status=delivered duplicate=false
```

If delivery fails, RealCore acknowledges it as failed with a reason. If the website is down, RealCore retries on the next poll.

With the default 30-second base interval, successful empty polls back off to 60 and then
120 seconds. New work or errors restore the base cadence; acknowledgement retries keep
running independently. This also applies when the reward backend is empty, so purchases,
votes, and revocations remain deliverable. Quiet-period delivery can take up to two minutes.

Heartbeats use 120 seconds only after the website and database advertise support; otherwise
they retain 30 seconds. Deploy `supabase/migrations/20261215014205_realcore_heartbeat_cadence.sql`,
the website, and this JAR to enable the reduction. Clean shutdown releases the server ID;
after a crash, its ownership record may last six minutes. See `docs/REALCORE_PLUGIN.md`
for deployment and rollback order. No economy or playtime write cadence changes are required.

## Leaderboard Placeholders

RealCore caches network stat leaderboards (playtime today; votes/economy/etc. as new producers land) and exposes them through PlaceholderAPI.

Generic stat placeholders:

```text
%realcore_stat_playtime.total_top_1_name%
%realcore_stat_playtime.total_top_1_time%      # 1d 3h 12m
%realcore_stat_playtime.total_top_1_value%     # raw seconds
%realcore_stat_playtime.smp_top_1_time%
%realcore_stat_votes.total_top_1_name%
```

Legacy playtime placeholders (still supported):

```text
%realcore_playtime_total_top_1_name%
%realcore_playtime_total_top_1_time%
%realcore_playtime_player_total%
```

The cache refresh interval and which keys to cache are set in `config.yml` under `stats.refreshSeconds` and `stats.leaderboards`. Disable the whole subsystem with `modules.stats: false`. See `docs/REALCORE_PLUGIN.md` for the full placeholder reference and API contract.

Both leaderboard caches pause website reads when the backend is empty and refresh asynchronously when its first player joins. Playtime uploads no longer trigger extra leaderboard reads. Tracking, buffered writes, reward delivery, and pending retries continue independently.

### Operations in 0.1.1

Playtime uploads contain up to 500 events per request. A reconnect burst keeps its
ordered start and end events, including any deferred to the next flush. Progress
uses the same session ID and cumulative seconds on retry.

The client measures the UTF-8 body against the website's 4 MiB plugin limit.
Oversized economy batches split in order on later flushes. Each new batch keeps
its transaction keys and waits for its own parkour receipts. An individually
oversized transaction is permanently rejected and logged. Avoid large custom
metadata. Temporary 403, 408 and 429 errors retain the original economy and stat
batch IDs for the next configured flush. Drain the in-memory queues before a
planned stop or reload. A prolonged outage can exhaust the configured buffers.

`/rf stats` (admin) shows current cache size, configured keys, refresh counts, and the last fetch error.

## Staff Commands

```text
/realfiction status
/rf status
/realcore status
/realfiction reload
```

`/realfiction`, `/rf`, and `/realcore` are all registered as root commands and share the same command handler. `status` shows whether RealCore is enabled, the server id, base URL, poll interval, reward polling state, LuckPerms hook state, and whether website auth is configured. It never prints the HMAC secret.
It also shows which scheduler mode RealCore detected: `Paper/Purpur` or `Folia`.

`reload` reloads `config.yml`, restarts the HTTP client and reward poller, and reports failure if the config cannot be loaded safely.

## Gameplay Credit Bridge

```text
/rf economy gameplay-credit <player> <amountMinor> <source> <reason> [eventId]
```

The console command queues a gameplay credit for an online player. Player
senders need `realcore.economy.gameplay_credit` (default false). Use safe
source and reason tokens, and a stable event ID for any retry. Omitting
the ID creates a new event on every invocation. Command acceptance alone
cannot establish that the ledger posted the credit.

### RealParkour receipts

Deploy the website first, RealCore second, and RealParkour last. The plugin
calls `parkourBackendId()` and `creditParkour(UUID, String, long, String,
String, String)` using the player's UUID and display name, amount in minor
units, reason, event ID and original backend ID. The source is fixed to
`lobby_parkour` and the currency to `realfiction_main`. A Bedrock name with
a dot prefix may be omitted from the wire payload. UUID remains authoritative.

The existing generic producer, policy checks, buffered writer and ledger
remain in use. Before a staging trial check the following on Lobby1.

- `modules.economy`, `economy.enabled`, `economy.gameplaySync.enabled`
  and `economy.gameplaySync.generic.enabled` are required.
- Check the backend allowlist, `categories.gameplayEarn`,
  `generic.allowedSources`, `generic.allowGameplayEarn`, transaction caps
  and database policy. Anarchy remains excluded.
- Keep both dry-run switches on for simulation. A simulation must leave
  the award unconfirmed. Use a separate staging event for a live-write trial.

The website returns `confirmedParkourIndices` for matching rows in
`economy_ledger`. A duplicate counts only after the same checks. Missing
receipts, rejected writes, simulation, shutdown or a 120-second timeout
return false. A timeout can occur after a commit. Inspect the ledger and
retry only the original intent on its original backend, preserving the
event ID and amount. The local deduplication cache may temporarily reject
a repeat (default five minutes). Never substitute a fresh ID for a retry.

## Command Rewards

Commands are configured in `config.yml`:

```yaml
rewards:
  commands:
    byRewardKey:
      vote.standard:
        - "eco give {player} 250"
    byProductSlug:
      cosmetic-atelier:
        - "lp user {player} permission set realfiction.cosmetics.atelier true"
```

Placeholders:

- `{player}`
- `{username}`
- `{uuid}`
- `{rewardKey}`
- `{rewardId}`
- `{quantity}`
- `{serverId}`
- `{productSlug}`
- `{voteSite}`

Vote reward player messages are also configured in `config.yml` under
`rewards.messages`. Broadcasts are disabled by default and can be enabled only
when staff want public vote announcements.

Keep command rewards fair. Do not add paid kits, combat boosts, economy multipliers for store purchases, claim advantages, PvP advantages, or server-balance perks.

## Staging Checklist

- `mvn clean package` succeeds.
- Server starts without printing the HMAC secret.
- `/realfiction link <code>` succeeds with a valid code.
- Invalid link code fails cleanly.
- Poll route rejects bad secrets.
- Poll route accepts HMAC-signed RealCore calls.
- LuckPerms group grant works.
- LuckPerms group revoke works.
- LuckPerms permission grant works.
- Vote command reward works.
- Ack marks rewards delivered.
- Failed delivery marks rewards failed.
- Restarting RealCore does not double-grant an already delivered reward.
