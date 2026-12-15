# RealVoteBridge

Velocity-side vote bridge for RealFiction.

## What It Does

RealVoteBridge listens for NuVotifier vote events on the Velocity proxy and forwards each vote to:

```text
https://realfiction.live/api/vote
```

It does not reward players directly. Rewards stay in the normal RealFiction path:

```text
Vote site -> Velocity NuVotifier -> RealVoteBridge -> RealFiction website -> reward queue -> RealCore -> in-game delivery
```

## Delivery and retries

Deploy the `20261215000356_atomic_vote_rewards.sql` migration before the website
handler, then update the bridge. The website records each vote, advances its
streak and queues its rewards in one transaction.

On transient I/O failures or HTTP 408, 500, 502, 503 or 504, the bridge retries
after 1 second and then 3 seconds. It reuses the original event and vote token
and signs each request separately. Retries are in memory and stop on shutdown.
After the last failure, review the bridge log. HTTP 409 means an older event
needs review before any payout. HTTP 422 indicates a missing or ambiguous
link for the target. Check [vote reward gaps](../supabase/diagnostics/vote_reward_gaps.sql)
before considering any historical corrections.

## Build

```bash
mvn -q -f realvotebridge/pom.xml clean package
```

Jar:

```text
realvotebridge/target/RealVoteBridge-0.1.0-SNAPSHOT.jar
```

## Install

1. Copy the jar to the Velocity proxy `plugins/` folder.
2. Restart the proxy once so `plugins/realvotebridge/config.yml` is created.
3. Edit the config:

```yaml
enabled: true
baseUrl: "https://realfiction.live"
serverId: "velocity"
hmacSecret: "same value as REALCORE_PLUGIN_SECRET"
requestTimeoutSeconds: 10
debug: false
```

4. Restart Velocity.

## Notes

- NuVotifier is optional. If it is missing, RealVoteBridge starts but stays idle.
- Never paste `hmacSecret` into chat, logs, screenshots, or public files.
- VotingPlugin rewards must stay disabled. RealCore is the only in-game reward delivery system.
- Velocity NuVotifier should be the only public vote receiver. Backend
  plugin-messaging forwarding is not needed for RealFiction rewards once
  RealVoteBridge is active. It is harmless only if no backend plugin consumes
  forwarded votes or gives rewards, but disabling it is cleaner and avoids
  noisy legacy vote paths.
