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

test("one vote and one targeted store reward survive retry, claim and duplicate acknowledgement", async () => {
  sql(DB, `
    insert into public.vote_sites(slug, name, url) values ('test-site', 'Fixture', 'https://fixture.invalid');
    insert into public.reward_queue(source, reward_key, idempotency_key, minecraft_username, target_server_id)
      values ('store', 'fixture.order', 'fixture.order.1', 'TestPlayer', 'test-lobby')
  `)
  const event = { site: "test-site", minecraftUsername: "TestPlayer", voteToken: randomUUID() }
  const initial = await post(vote, "/api/vote", event, "test-velocity")
  const repeat = await post(vote, "/api/vote", event, "test-velocity")
  assert.equal(initial.rewardQueued, true)
  assert.equal(repeat.voteId, initial.voteId)
  assert.equal(repeat.duplicate, true)
  const claim = await post(poll, "/api/plugin/rewards/poll", server)
  assert.equal(claim.server.id, server.serverId)
  assert.deepEqual(claim.rewards.map((r: { source: string }) => r.source).sort(), ["store", "vote"])
  assert.deepEqual((await post(poll, "/api/plugin/rewards/poll", server)).rewards, [])
  const deliveries = claim.rewards.map((r: { id: string }) => ({ rewardId: r.id, status: "delivered" }))
  for (const duplicate of [false, true]) {
    const result = await post(ack, "/api/plugin/rewards/ack", { serverId: server.serverId, deliveries })
    assert.equal(result.accepted, true)
    assert.deepEqual(result.results.map((r: { duplicate: boolean }) => r.duplicate), [duplicate, duplicate])
  }
  assert.equal(sql(DB, "select count(*) from public.reward_queue where status='delivered' and attempts=1"), "2")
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
