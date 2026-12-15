# RealFiction server checks

Collect a dated snapshot before changing a deployment. Use existing operator access. Keep the completed inventory private. Omit addresses, tokens, player identifiers, raw configs and raw logs.

## Reconcile the roster

Compare Velocity's registered destinations with running game processes in Crafty and any other hosting panels. Match by local process and panel instance. Count each live backend once, even if multiple routes or aliases reach it. List offline registrations, staging instances, the Velocity proxy and archived worlds separately.

The five playtime groups can each contain multiple instances. To check a reported total of seven backends, copy this row once per running game process. Record any discrepancy instead of filling empty rows with the proxy or an archive.

| Host label | Panel instance | Velocity name | RealCore ID / group | Game build / JVM | Loaded plugin versions | Last successful poll |
| --- | --- | --- | --- | --- | --- | --- |
| … | … | … | … | … | … | … |

- Read Java and the Paper, Purpur or Folia build from each process's latest startup log. The panel's default Java may differ from the running process.
- On each RealCore backend, use `/rf status` to check its ID, scheduler and enabled modules. Compare the group in its active config. Resolve duplicate IDs before relying on delivery attribution. RealCore only warns by default. Velocity runs RealVoteBridge separately.
- Use `/rf rewards status` twice on each reward-enabled backend. Allow at least 125 seconds for a quiet queue on 0.1.1, or longer for custom base intervals above two minutes. Check that the last poll advances, HTTP succeeds and pending acknowledgements drain. Record only the counters and timestamps.
- Check versions against the actual role. The [Lobby1 migration](https://github.com/nicholaslasagna/RealFiction-Web/pull/150) used Java 25 and Folia 26.1.2. The [ConnectorPlugin](https://github.com/nicholaslasagna/ConnectorPlugin-Folia/blob/master/docs/FOLIA.md) and [Vault](https://github.com/nicholaslasagna/Vault-Folia/blob/master/docs/FOLIA.md) migration builds target Java 25. [RealCore](../realcore/pom.xml) targets Java 21. [RealFactions](https://github.com/nicholaslasagna/RealFactions/blob/1.6.x/factions-shared/src/main/resources/plugin.yml) requires Vault. Confirm the provider loaded where economy features use it.

## Check the lobby and Arcade artifacts

Compare the installed game menu with [the bundled menu](../realcore/src/main/resources/config.yml). The default direct transfers target SMP, Factions and Anarchy. Eight minigame buttons share ConnectorPlugin transfers to Arcade's `Lobby_Games`. Verify the destination, loaded world and connector on both ends. The parkour button uses `ajparkour start`. The updated RealCore checks command ownership and falls back to `realparkour menu` when only RealParkour is available. Older installations may still require an explicit menu change. Check both installed versions before replacing plugins.

The [MurderMystery build](https://github.com/nicholaslasagna/MurderMystery-Folia/blob/master/pom.xml) shades MiniGamesBox into the game jar. The original 2.1.2-Folia build requested MiniGamesBox Classic 1.4.0. A separate library jar or a matching version label cannot prove which timer code is running. On Linux, inspect a copy of the installed artifact, substituting its actual path.

```sh
game_jar='./MurderMystery.jar'
sha256sum "$game_jar"
unzip -Z1 "$game_jar" | grep -E 'minigamesbox/classic/user/User[.]class$|MiniGamesBox-Classic/pom[.]properties$'
```

Compare the hash with the tested release artifact. Missing Maven metadata is inconclusive. Check the release's staging evidence for a timed ten-second cooldown and a single particle task after each arena reset. Record unknown builds as unverified.

## Inspect queue and cleanup health

Run [the health query](../supabase/diagnostics/realfiction_server_health.sql) with full queue visibility. Its counts stop at 1,001. If `rls_may_filter` is true, treat counts as potentially incomplete. Recheck after a polling interval and after the next cleanup cycle.

- **Heartbeat** — Compare `ids_seen_last_150s` with the expected number of distinct RealCore IDs. This allows 30 seconds of scheduling and network delay on a 120-second interval. A lower `ids_seen_last_60s` is normal after the [heartbeat migration](../supabase/migrations/20261215014205_realcore_heartbeat_cadence.sql). For backends still using 30-second intervals, the 60-second count remains useful. A higher `ids_seen_last_360s` than `ids_seen_last_150s` indicates delayed or missed updates. A crashed backend may retain its ID for six minutes. Confirm actual availability in the panel.
- **Stalled claims** — Under the [multi-server migration](../supabase/migrations/202605200012_realcore_multiserver.sql), pollers can reclaim a processing row older than five minutes only below 25 attempts. `stalled_in_sample` flags older claims at that cap and missing processing timestamps.
- **Queue** — Future rewards are excluded. Investigate a growing due backlog or a claim that persists across multiple polls. The claim timestamp is the oldest in the sampled rows. The failure count covers currently failed rewards due in the last day, regardless of when they failed. Use [the vote gap query](../supabase/diagnostics/vote_reward_gaps.sql) to investigate votes with no matching payout. Never infer that a retry is safe from queue status alone.
- **Cleanup** — Confirm the batched function exists. When both cron flags are true, run the commented job query separately. Look for one active matching job on `*/15 * * * *` with recent successful runs. If history is hidden or absent, check job-owner visibility and run logging. Without pg_cron, verify the external scheduler's last successful run. Compare the oldest expired nonce across cycles. Some expired rows between runs are expected. A timestamp that never advances while the backlog grows warrants investigation. See [the migration](../supabase/migrations/202607160001_plugin_nonce_prune_schedule.sql).
- **Parkour** — The gameplay ledger is separate from the vote queue. For a reported missing credit, privately match its milestone event to the RealCore result and a posted ledger transaction. A console dispatch, simulation or queued submission alone does not demonstrate payment.

This check does not issue credits, replay deliveries, enable features or restart services.
