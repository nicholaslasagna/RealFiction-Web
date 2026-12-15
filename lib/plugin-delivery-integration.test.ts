import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHmac, randomUUID } from "node:crypto"
import { register } from "node:module"
import { mock, test } from "node:test"

// Exercise real route handlers, signatures, receipts and migrated SQL. Only
// the PostgREST transport is replaced, using the private fixture database.
register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })
const { createPgSupabaseClient, sql } = await import("../tests/support/pg-supabase.mjs")
const DB = "rf_plugin_delivery"
execFileSync("bash", [new URL("../tests/support/build-db.sh", import.meta.url).pathname, DB], {
  encoding: "utf8", env: { ...process.env, LC_ALL: "C" }
})
const db = createPgSupabaseClient(DB)
mock.module("@/lib/supabase/service-role", {
  namedExports: { getSupabaseServiceRoleClient: () => db }
})
mock.module("@/lib/supabase/service-role-rest", {
  namedExports: {
    callServiceRoleRpc: db.rpc,
    insertPluginNonce: async (row: unknown) => db.from("plugin_request_nonces").insert(row)
  }
})
const { POST: vote } = await import("../app/api/vote/route.ts")
const { POST: poll } = await import("../app/api/plugin/rewards/poll/route.ts")
const { POST: ack } = await import("../app/api/plugin/rewards/ack/route.ts")
const { POST: economy } = await import("../app/api/plugin/economy/transactions/route.ts")
const { POST: session } = await import("../app/api/plugin/playtime/session/route.ts")
const server = { serverId: "test-lobby", serverGroup: "lobby" }
const uuid = "00000000-0000-4000-8000-000000000001"
const secret = randomUUID()
process.env.REALCORE_PLUGIN_SECRET = secret
delete process.env.REALCORE_ALLOW_SHARED_SECRET

async function post(route: (request: Request) => Promise<Response>, path: string, payload: unknown, id = server.serverId) {
  const body = JSON.stringify(payload)
  const timestamp = String(Date.now())
  const nonce = randomUUID()
  const signature = createHmac("sha256", secret).update(`${id}.${timestamp}.${nonce}.POST.${path}.${body}`).digest("hex")
  const response = await route(new Request(`https://fixture.invalid${path}`, {
    method: "POST", body, headers: {
      "content-type": "application/json",
      "x-realfiction-plugin-server-id": id,
      "x-realfiction-plugin-timestamp": timestamp,
      "x-realfiction-plugin-nonce": nonce,
      "x-realfiction-plugin-signature": signature
    }
  }))
  assert.equal(response.status, 200, path)
  return response.json()
}

test("only Lobby1 can claim votes, the five-vote bonus and its targeted store reward across retries", async () => {
  const lobby = { serverId: "lobby-1", serverGroup: "lobby" }
  const arcade = { serverId: "arcade-1", serverGroup: "arcade" }
  const claimFor = (backend: typeof lobby) => post(poll, "/api/plugin/rewards/poll", backend, backend.serverId)
  sql(DB, `
    insert into public.reward_queue(source, reward_key, idempotency_key, minecraft_username, target_server_id)
      values ('store', 'fixture.order', 'fixture.order.1', 'TestPlayer', 'lobby-1')
  `)
  const sites = ["MinecraftServers.org", "PlanetMinecraft", "Minecraft-MP", "mclist.io", "CurseForge"]
  const events = sites.map(site => ({
    site, minecraftUsername: "TestPlayer", voteToken: randomUUID(), votedAt: "2026-12-15T12:00:00Z"
  }))
  const submit = (event: (typeof events)[number]) => post(vote, "/api/vote", event, "test-velocity")
  for (const [index, event] of events.entries()) {
    const initial = await submit(event)
    assert.equal(initial.rewardQueued, true)
    assert.equal(initial.streak.monthly, index + 1)
    assert.equal(initial.milestoneQueued, index === 4)
    const repeat = await submit(event)
    assert.equal(repeat.voteId, initial.voteId)
    assert.equal(repeat.duplicate, true)
  }

  // The wrong backend can poll first, even when a milestone is due.
  assert.deepEqual((await claimFor(arcade)).rewards, [])
  const claim = await claimFor(lobby)
  assert.equal(claim.server.id, lobby.serverId)
  assert.deepEqual(claim.rewards.map((r: { source: string, rewardKey: string }) => r.source + ":" + r.rewardKey).sort(), [
    "store:fixture.order", "vote:vote.milestone.5", ...Array(5).fill("vote:vote.standard")
  ])
  assert.deepEqual((await claimFor(lobby)).rewards, [])
  const deliveries = claim.rewards.map((r: { id: string }) => ({ rewardId: r.id, status: "delivered" }))
  for (const duplicate of [false, true]) {
    const result = await post(ack, "/api/plugin/rewards/ack", { serverId: lobby.serverId, deliveries }, lobby.serverId)
    assert.equal(result.accepted, true)
    assert.deepEqual(result.results.map((r: { duplicate: boolean }) => r.duplicate), Array(7).fill(duplicate))
  }

  // A late bridge retry must leave both the vote and its paid bonus settled.
  assert.equal((await submit(events[4])).duplicate, true)
  assert.deepEqual((await claimFor(lobby)).rewards, [])
  assert.equal(sql(DB, "select count(*) from public.votes where minecraft_username='TestPlayer'"), "5")
  assert.equal(sql(DB, "select monthly_votes from public.vote_streaks where minecraft_username='TestPlayer'"), "5")
  assert.equal(sql(DB, "select count(*) from public.reward_queue where status='delivered' and attempts=1"), "7")
})

test("parkour credit and Vault write commit once through original and split batch retries", async () => {
  sql(DB, `insert into public.economy_server_policies
      (server_id, server_group, enabled, can_earn, can_be_authority, max_credit_minor, max_batch_count)
    values ('test-lobby', 'lobby', true, true, true, 50000, 500)`)
  const parkour = {
    minecraftUuid: uuid, amountMinor: 500, category: "gameplay_earn", reason: "first_completion",
    idempotencyKey: "fixture:parkour:course_1", externalRefType: "lobby_parkour", externalRefId: "course_1"
  }
  const vault = {
    minecraftUuid: uuid, minecraftUsername: ".Fixture", amountMinor: 50,
    category: "vault", reason: "deposit", idempotencyKey: "fixture:vault:1"
  }
  const batch = { ...server, batchId: randomUUID(), transactions: [vault, parkour] }
  const send = (payload: unknown) => post(economy, "/api/plugin/economy/transactions", payload)
  const first = await send(batch)
  assert.equal(first.applied, 2)
  assert.deepEqual(first.confirmedParkourIndices, [1])
  const retry = await send(batch)
  assert.equal(retry.duplicateBatch, true)
  assert.deepEqual(retry.confirmedParkourIndices, [1])
  const split = await send({ ...batch, batchId: randomUUID(), transactions: [parkour] })
  assert.equal(split.duplicates, 1)
  assert.deepEqual(split.confirmedParkourIndices, [0])
  const changed = await send({ ...batch, transactions: [vault, { ...parkour, amountMinor: 501 }] })
  assert.deepEqual(changed.confirmedParkourIndices, [])
  assert.equal(sql(DB, "select balance_minor from public.economy_balances"), "550")
  assert.equal(sql(DB, "select count(*) from public.economy_ledger"), "2")
})

test("playtime end retries preserve one session and one cumulative total per group", async () => {
  const player = { sessionId: randomUUID(), uuid, username: "TestPlayer" }
  const send = (type: string, seconds: number) => post(session, "/api/plugin/playtime/session", {
    ...server, reconcile: type === "start", events: [{ ...player, type, seconds }]
  })
  await send("start", 0)
  await send("progress", 29)
  await send("end", 58)
  await send("end", 58)
  assert.equal(sql(DB, "select count(*) from public.playtime_sessions where status='ended'"), "1")
  assert.equal(sql(DB, "select count(*) from public.playtime_totals where server_group in ('lobby','all') and total_seconds=58"), "2")
})

test("signed provider aliases keep one site, vote, cooldown and reward per event", async () => {
  const providers = [
    ["servers-minecraft", "Minerank", "MineRank.com", "www.minerank.com", "Servers-Minecraft", "servers-minecraft.net"],
    ["topg", "TopG.org", "TopG", "www.topg.org"],
    ["mcsl", "MCSL", "Minecraft-Server-List", "Minecraft-Server-List.com", "www.minecraft-server-list.com"]
  ]
  for (const [slug, ...names] of providers) {
    const event = { minecraftUsername: "AliasTester", voteToken: randomUUID(), votedAt: "2026-12-15T12:00:00Z" }
    const send = (site: string) => post(vote, "/api/vote", { site, ...event }, "test-velocity")
    const first = await send(names[0])
    assert.equal(first.rewardQueued, true)
    assert.equal(first.duplicate, undefined)
    for (const site of names.slice(1)) {
      const repeat = await send(site)
      assert.equal(repeat.duplicate, true, site)
      assert.equal(repeat.voteId, first.voteId, site)
    }
    assert.equal(sql(DB, `
      select count(*) from public.votes v
      join public.vote_sites s on s.id = v.site_id
      join public.reward_queue q on q.source_id = v.id and q.source = 'vote'
      where v.provider_event_id = '${event.voteToken}' and s.slug = '${slug}'
        and q.payload->>'vote_site' = s.slug and q.target_server_id = 'lobby-1'
    `), "1")
  }
  assert.equal(sql(DB, "select monthly_votes from public.vote_streaks where minecraft_username='AliasTester'"), "3")
})
