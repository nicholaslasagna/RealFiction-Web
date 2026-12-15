# RealRankDisplay

The same project builds a Velocity listener and a Folia/Purpur listener. The proxy entry point is version 1.0.2 and the unchanged backend entry point is 1.0.0. The display never grants permissions, alters groups, writes to a database or makes HTTP requests.

## What players see

- Active RealVIP and RealSupporter terms add colored tags beside the sender in regular public chat and Java TAB. Both can coexist with the original staff name, server gradient and public faction tag.
- The native Bedrock player list receives compact `[VIP]`, `[SUP]` and `[VIP+SUP]` prefixes on supported Geyser builds. Devices can clip a long line or choose to show a platform gamertag. Use `/ranklist` or `/ranklist 2` for a private text list of the currently visible rank tags. The command copies only entries already listed for the requester with a matching, current display label. It never looks up a hidden name or sends the result to others.
- Private, faction-only and custom game channels that send their own messages keep their own formatting and recipients. No overhead nametags, sorting, nickname, player skin or gameplay privileges are changed.

## Runtime

Lobby1 RealCore saves a direct, global, expiring LuckPerms parent and asks the configured messaging service to push a user update. Leave the dedicated groups marker-only. The proxy reads its local LuckPerms user cache on connect and recalculation. Permanent, inherited, negative and server-scoped grants, wildcard permissions and staff groups do not qualify. A direct temporary grant by an administrator has the same display as a paid one.

Velocity owns the `realfiction:rank_display` channel. Keep backends behind authenticated forwarding. The proxy consumes the channel in both directions, accepts a request only from the player's current server connection and derives the UUID from that connection. Only a backend session nonce is requested. The response includes that nonce, an increasing serial and two absolute deadlines. The backend ignores mismatched, stale and malformed replies. Clocks must be synchronized. Hints are cosmetic, never authorization.

The proxy renews cached ranks every 40 seconds only for online holders. A backend hint expires after at most 100 seconds, or at the paid deadline if earlier. A session makes at most four join attempts and stops after a response. No database or Worker polls are added. If shared LuckPerms messaging fails, an early removal may need a LuckPerms sync or reconnect. The actual term end is still enforced locally.

## Bedrock integration

The proxy reads the Geyser plugin version before loading any optional classes. On the tested build it subscribes to session initialization, join and disconnect events. The session handler decorates existing Bedrock list entries immediately before encoding. It maps the viewer's own Bedrock UUID to the Java UUID only for rank lookup. The original entry stays intact. A skin refresh replaces the cached original. A removal or disconnect discards it. No new identity, hidden row, unlist cycle, client download or command is needed.

A rank change can resend one ADD for an already listed entry, after checking the requesting viewer's current Velocity list. The entry keeps the original UUID, actor ID, Xbox identity, platform fields, skin and flags. Each primary session tracks at most 1,024 entries by reference. The handler skips split-screen subclients and already encoded buffers. Real device rendering, including the local player's own row, may vary. The fallback is `/ranklist`.

Recheck the exact version and SHA-256 before any Geyser update. The integration uses internal packet classes. Unknown builds leave stock names in place. Run the codec tests and a two-player Geyser session before updating the version check. Verify skin changes, removal, rank changes, transfers and a native client in the real device UI. On boot check for `Native Bedrock player list hooks registered` as well as the normal SQL and command messages.

## Build and deploy

Use JDK 25 and Maven. Supply absolute paths to the production proxy, Geyser and Velocitab JARs. They are compile-time dependencies only.

```sh
mvn -Dvelocity.jar=/absolute/path/to/velocity.jar \
  -Dgeyser.jar=/absolute/path/to/Geyser-Velocity.jar \
  -Dvelocitab.jar=/absolute/path/to/Velocitab-1.7.11-c82e52b.jar package
```

| Input | Tested SHA-256 |
| --- | --- |
| Velocity 4.4.0 | `4a0961a649e969fb900b34402d4433dc8dc6e76b17f3b0b8e6c6f984e421c7ea` |
| Geyser 2.12.2-b1336 (git-master-418025b) | `2627f361bad28da3f8cc6e6c8a96afc11be979c9ce3898714ec8c48bc5261a64` |
| Velocitab 1.7.11-c82e52b | `92ab2475f9bd21442f6e914955e00b704a7309b5f39f3ee06e7b62fe57c279f9` |

1. Verify the tests and the release hashes. Restart the empty proxy first with LuckPerms, Velocitab and one copy of `target/RealRankDisplay.jar`. Look for the command registration and SQL messaging readiness.
2. For this native list update, leave the 1.0.0 backend plugin in place. For a new installation, stop each empty backend cleanly before deploying the plugin to Lobby1, Arcade, SMP, Factions and Anarchy. Keep each backend's own RealCore version. Lobby1 needs the timed rank notification change. Arcade on Purpur 26.3 needs SystemChat 1.14.0 for compatible login and chat packet handling. Never hot reload.
3. Check public chat readiness and Factions integration on the Factions server. With two synthetic clients on an isolated stack check grant, dual ranks, individual removal, expiry, list visibility, server change, faction privacy and nickname preservation. Check Java and Bedrock connectivity, signed server heartbeats, reward acknowledgments and the economy queue. Repeat these checks when updating Velocitab because its display cache API is version-specific.

## Rollback

For a Bedrock list regression, restore the 1.0.1 proxy JAR during an empty graceful restart. Java display and `/ranklist` remain available. For a command-only issue restore the 1.0.0 proxy JAR. For a full rollback stop empty backends one at a time, move only RealRankDisplay out of plugins and restart. Remove the proxy JAR last. Revert the website promises together with the feature. Keep the Arcade login fix. The Lobby1 messaging change is independent and can remain. If necessary restore the previous ranks.1 Lobby1 RealCore JAR with the matching configuration. Do not change the rank groups, orders, permissions, player data or delivery ledger.
