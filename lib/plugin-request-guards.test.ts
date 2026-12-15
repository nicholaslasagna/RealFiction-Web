import assert from "node:assert/strict"
import { createHmac, randomBytes } from "node:crypto"
import { register } from "node:module"
import { beforeEach, mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })

const SECRET = "test-only-plugin-secret"
const PATH = "/api/plugin/server/heartbeat"
const seenNonces = new Set<string>()
const nonceCalls: unknown[] = []
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
const voteWrites: Record<string, unknown>[] = []
let nonceFailure: { code?: string; status: number; message: string } | null = null
let throwNonce = false

mock.module("@/lib/supabase/service-role-rest", {
  namedExports: {
    insertPluginNonce: async (row: { nonce_hash: string }) => {
      nonceCalls.push(row)
      if (throwNonce) throw new Error("test database unavailable")
      if (nonceFailure) return { error: nonceFailure }
      if (seenNonces.has(row.nonce_hash)) return { error: { code: "23505", status: 409 } }
      seenNonces.add(row.nonce_hash)
      return { error: null }
    },
    callServiceRoleRpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args })
      if (name === "heartbeat_plugin_server") {
        return { data: [{ conflict: false, heartbeat_interval_seconds: 120 }], error: null }
      }
      if (name === "apply_economy_batch") {
        return { data: [{ batch_id: args.p_batch_id, submitted_count: (args.p_transactions as unknown[]).length }], error: null }
      }
      return { data: [], error: null }
    }
  }
})
mock.module("@/lib/account-link-server", {
  namedExports: { confirmMinecraftAccountLink: async (payload: unknown) => payload }
})
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => ({
      from(table: string) {
        assert.equal(table, "vote_sites")
        const query = {
          select() { return query }, eq() { return query },
          maybeSingle: async () => ({ data: { id: "site-1", slug: "planetminecraft" }, error: null })
        }
        return query
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        assert.equal(name, "record_vote_with_rewards")
        voteWrites.push(args)
        return { data: { accepted: true, voteId: UUID, rewardQueued: true, duplicate: true }, error: null }
      }
    })
  }
})

const { requirePluginAuth, MAX_PLUGIN_BODY_BYTES } = await import("./plugin-auth.ts")
const { POST: economy } = await import("../app/api/plugin/economy/transactions/route.ts")
const { POST: stats } = await import("../app/api/plugin/stats/events/route.ts")
const { POST: playtime } = await import("../app/api/plugin/playtime/session/route.ts")
const { POST: ack } = await import("../app/api/plugin/rewards/ack/route.ts")
const { POST: poll } = await import("../app/api/plugin/rewards/poll/route.ts")
const { POST: heartbeat } = await import("../app/api/plugin/server/heartbeat/route.ts")
const { POST: balance } = await import("../app/api/plugin/economy/balance/route.ts")
const { POST: statBoard } = await import("../app/api/plugin/stats/leaderboard/route.ts")
const { POST: playtimeBoard } = await import("../app/api/plugin/playtime/leaderboard/route.ts")
const { POST: link } = await import("../app/api/plugin/account-link/confirm/route.ts")
const { POST: vote } = await import("../app/api/vote/route.ts")

beforeEach(() => {
  process.env.REALCORE_PLUGIN_SECRET = SECRET
  delete process.env.REALCORE_ALLOW_SHARED_SECRET
  process.env.VOTE_WEBHOOK_SECRET = "test-only-vote-secret"
  seenNonces.clear()
  nonceCalls.length = 0
  rpcCalls.length = 0
  voteWrites.length = 0
  nonceFailure = null
  throwNonce = false
})

function signedHeaders(rawBody: string, path = PATH, serverId = "lobby-1") {
  const timestamp = String(Date.now())
  const nonce = randomBytes(24).toString("hex")
  const signature = createHmac("sha256", SECRET)
    .update(`${serverId}.${timestamp}.${nonce}.POST.${path}.${rawBody}`).digest("hex")
  return new Headers({
    "x-realfiction-plugin-server-id": serverId,
    "x-realfiction-plugin-timestamp": timestamp,
    "x-realfiction-plugin-nonce": nonce,
    "x-realfiction-plugin-signature": signature
  })
}

function signedRequest(rawBody: string, path = PATH, headers = signedHeaders(rawBody, path)) {
  return new Request(`https://realfiction.live${path}`, { method: "POST", headers, body: rawBody })
}

function streamed(chunks: Uint8Array[], headers: Headers, path = PATH) {
  const state = { pulls: 0, cancelled: false }
  let index = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulls++
      if (index < chunks.length) controller.enqueue(chunks[index++])
      else controller.close()
    },
    cancel() { state.cancelled = true }
  }, { highWaterMark: 0 })
  const request = new Request(`https://realfiction.live${path}`, {
    method: "POST", headers, body, duplex: "half"
  } as RequestInit)
  return { request, state }
}

async function status(request: Request) {
  const result = await requirePluginAuth(request, "server.heartbeat")
  assert.equal(result.ok, false)
  return result.ok ? 200 : result.response.status
}

test("valid signed raw UTF-8 is preserved across chunk boundaries", async () => {
  const raw = ' { "serverId": "lobby-1", "label": "é🌙" }\n'
  const encoded = new TextEncoder().encode(raw)
  const chunks = Array.from(encoded, byte => new Uint8Array([byte]))
  const { request } = streamed(chunks, signedHeaders(raw))
  const result = await requirePluginAuth(request, "server.heartbeat")
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.rawBody, raw)
  assert.equal(nonceCalls.length, 1)
})

test("missing or malformed credentials are rejected before reading the body", async () => {
  const cases = [
    new Headers(),
    ["x-realfiction-plugin-server-id", "s"],
    ["x-realfiction-plugin-server-id", "s".repeat(81)],
    ["x-realfiction-plugin-timestamp", "not-a-timestamp"],
    ["x-realfiction-plugin-timestamp", "9007199254740992"],
    ["x-realfiction-plugin-timestamp", String(Date.now() - 600_000)],
    ["x-realfiction-plugin-nonce", "short"],
    ["x-realfiction-plugin-nonce", "n".repeat(129)],
    ["x-realfiction-plugin-signature", "f".repeat(63)],
    ["x-realfiction-plugin-signature", "z".repeat(64)]
  ]
  for (const value of cases) {
    const headers = value instanceof Headers ? value : signedHeaders("body")
    if (!(value instanceof Headers)) headers.set(value[0], value[1])
    const { request, state } = streamed([new Uint8Array(MAX_PLUGIN_BODY_BYTES + 1)], headers)
    assert.equal(await status(request), 401)
    assert.equal(state.pulls, 0)
  }
  assert.equal(nonceCalls.length, 0)
})

test("bad signatures never reach nonce storage or produce per-request auth logs", async () => {
  const warn = mock.method(console, "warn", () => {})
  const info = mock.method(console, "info", () => {})
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const headers = signedHeaders("body")
      headers.set("x-realfiction-plugin-signature", "0".repeat(64))
      assert.equal(await status(signedRequest("body", PATH, headers)), 401)
    }
    const headers = signedHeaders("body")
    assert.equal((await requirePluginAuth(signedRequest("body", PATH, headers), "server.heartbeat")).ok, true)
    assert.equal(await status(signedRequest("body", PATH, headers)), 401)
    assert.equal(nonceCalls.length, 2, "only the valid signature and its replay reached the DB")
    assert.equal(warn.mock.callCount(), 0)
    assert.equal(info.mock.callCount(), 0)
  } finally {
    warn.mock.restore()
    info.mock.restore()
  }
})

test("declared oversized bodies are rejected without being read", async () => {
  const headers = signedHeaders("body")
  headers.set("content-length", String(MAX_PLUGIN_BODY_BYTES + 1))
  const { request, state } = streamed([], headers)
  assert.equal(await status(request), 413)
  assert.equal(state.pulls, 0)
  assert.equal(nonceCalls.length, 0)
})

test("chunked and falsely declared small bodies are cancelled at the actual byte limit", async () => {
  for (const declaredLength of [null, "1"]) {
    const headers = signedHeaders("body")
    if (declaredLength) headers.set("content-length", declaredLength)
    const chunk = new Uint8Array(MAX_PLUGIN_BODY_BYTES / 2)
    const { request, state } = streamed([chunk, chunk, new Uint8Array([1]), chunk], headers)
    assert.equal(await status(request), 413)
    assert.equal(state.cancelled, true)
    assert.equal(state.pulls, 3)
  }
  assert.equal(nonceCalls.length, 0)
})

test("the exact byte boundary is accepted, including multibyte characters", async () => {
  const raw = "é".repeat(MAX_PLUGIN_BODY_BYTES / 2)
  assert.equal(Buffer.byteLength(raw), MAX_PLUGIN_BODY_BYTES)
  const result = await requirePluginAuth(signedRequest(raw), "server.heartbeat")
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.rawBody, raw)
  assert.equal(await status(signedRequest(raw + "é")), 413)
  assert.equal(nonceCalls.length, 1)
})

test("unreadable bodies and invalid declared lengths return 400 without DB work", async () => {
  for (const length of ["-1", "abc", "1.5", "9007199254740992"]) {
    const headers = signedHeaders("body")
    headers.set("content-length", length)
    assert.equal(await status(signedRequest("body", PATH, headers)), 400)
  }
  const body = new ReadableStream({ pull() { throw new Error("stream interrupted") } }, { highWaterMark: 0 })
  const request = new Request(`https://realfiction.live${PATH}`, {
    method: "POST", headers: signedHeaders("body"), body, duplex: "half"
  } as RequestInit)
  assert.equal(await status(request), 400)
  assert.equal(nonceCalls.length, 0)
})

test("nonce backend errors and missing configuration remain 503", async () => {
  nonceFailure = { status: 503, message: "temporarily unavailable" }
  assert.equal(await status(signedRequest("body")), 503)
  nonceFailure = null
  throwNonce = true
  assert.equal(await status(signedRequest("body")), 503)
  delete process.env.REALCORE_PLUGIN_SECRET
  assert.equal(await status(signedRequest("body")), 503)
})

test("shared-secret remains opt-in, bounded, and cannot bypass a complete bad HMAC", async () => {
  const headers = new Headers({ "x-realfiction-plugin-secret": SECRET })
  const denied = streamed([], headers)
  assert.equal(await status(denied.request), 401)
  assert.equal(denied.state.pulls, 0)
  process.env.REALCORE_ALLOW_SHARED_SECRET = "true"
  const result = await requirePluginAuth(signedRequest("body", PATH, headers), "server.heartbeat")
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.mode, "shared-secret")
  const badHmac = signedHeaders("body")
  badHmac.set("x-realfiction-plugin-signature", "0".repeat(64))
  badHmac.set("x-realfiction-plugin-secret", SECRET)
  assert.equal(await status(signedRequest("body", PATH, badHmac)), 401)
  assert.equal(await status(signedRequest("x".repeat(MAX_PLUGIN_BODY_BYTES + 1), PATH, headers)), 413)
  assert.equal(nonceCalls.length, 0)
})

const routes = [economy, stats, playtime, ack, poll, heartbeat, balance, statBoard, playtimeBoard, link]
test("all ten plugin routes reject unsigned bodies before reading or business work", async () => {
  for (const route of routes) {
    const { request, state } = streamed([new Uint8Array(MAX_PLUGIN_BODY_BYTES + 1)], new Headers())
    assert.equal((await route(request)).status, 401)
    assert.equal(state.pulls, 0)
  }
  assert.equal(nonceCalls.length, 0)
  assert.deepEqual(rpcCalls, [])
})

const UUID = "11111111-1111-4111-8111-111111111111"
const server = { serverId: "lobby-1", serverGroup: "lobby" }
const post = (route: typeof heartbeat, path: string, payload: unknown) => route(signedRequest(JSON.stringify(payload), path))

test("maximum 500-transaction economy batches retain metadata and idempotency fields", async () => {
  const transaction = {
    minecraftUuid: UUID, minecraftUsername: "Player", amountMinor: 1000, category: "gameplay_earn",
    reason: "\0".repeat(180), idempotencyKey: "i".repeat(180), externalRefType: "t".repeat(180),
    externalRefId: "e".repeat(180), metadata: { source: "gameplay_sync_buffer", note: "m".repeat(4096) }
  }
  const payload = { ...server, currencyKey: "realfiction_main", batchId: UUID, transactions: Array(500).fill(transaction) }
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) > 1024 * 1024, "fixture must exceed a too-small 1MiB cap")
  assert.equal((await post(economy, "/api/plugin/economy/transactions", payload)).status, 200)
  assert.equal(rpcCalls[0].name, "apply_economy_batch")
  assert.deepEqual(rpcCalls[0].args.p_transactions, payload.transactions)
})

test("maximum stat and playtime batches remain accepted", async () => {
  const stat = { statKey: "kills.total", subjectType: "player", subjectId: UUID, displayName: "\0".repeat(64), value: 1, mode: "increment" }
  const statsPayload = { serverId: server.serverId, batchId: UUID, events: Array(500).fill(stat) }
  assert.equal((await post(stats, "/api/plugin/stats/events", statsPayload)).status, 200)
  assert.deepEqual(rpcCalls[0].args.p_events, statsPayload.events)
  const session = { type: "end", sessionId: UUID, uuid: UUID, username: "Player", seconds: 2_000_000 }
  const sessionPayload = { ...server, reconcile: true, events: Array(500).fill(session) }
  assert.equal((await post(playtime, "/api/plugin/playtime/session", sessionPayload)).status, 200)
  assert.equal(rpcCalls[1].name, "apply_playtime_events")
  assert.deepEqual(rpcCalls[1].args.p_events, sessionPayload.events)
})

test("all 100 reward acknowledgments and maximum failure reasons reach the existing RPC", async () => {
  const delivery = { rewardId: UUID, status: "failed", failureReason: "\0".repeat(500) }
  const response = await post(ack, "/api/plugin/rewards/ack", { serverId: server.serverId, deliveries: Array(100).fill(delivery) })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).accepted, true)
  assert.equal(rpcCalls.length, 100)
  assert.ok(rpcCalls.every(call => call.name === "ack_reward_delivery" && call.args.p_failure_reason === delivery.failureReason))
})

test("signed heartbeat, reward reads, balances, leaderboards and account linking remain accepted", async () => {
  const cases: Array<[typeof heartbeat, string, unknown]> = [
    [heartbeat, PATH, { ...server, instanceId: UUID }],
    [poll, "/api/plugin/rewards/poll", { ...server, limit: 100, capabilities: Array(50).fill("c".repeat(80)) }],
    [balance, "/api/plugin/economy/balance", { ...server, minecraftUuid: UUID }],
    [statBoard, "/api/plugin/stats/leaderboard", { ...server, statKey: "playtime.total" }],
    [playtimeBoard, "/api/plugin/playtime/leaderboard", { ...server, group: "all" }],
    [link, "/api/plugin/account-link/confirm", { ...server, verificationCode: "ABC123", minecraftUuid: UUID, minecraftUsername: "Player", platform: "java" }]
  ]
  for (const [route, path, payload] of cases) assert.equal((await post(route, path, payload)).status, 200, path)
  assert.equal(nonceCalls.length, cases.length)
})

test("HMAC-forwarded votes and provider-secret votes still queue rewards", async () => {
  const raw = JSON.stringify({ site: "planetminecraft", minecraftUsername: "Player", voteToken: "provider-event-123" })
  const hmacResponse = await vote(signedRequest(raw, "/api/vote"))
  assert.equal(hmacResponse.status, 200)
  assert.equal((await hmacResponse.json()).rewardQueued, true)
  const headers = new Headers({ "x-realfiction-vote-secret": "test-only-vote-secret" })
  const providerResponse = await vote(signedRequest(raw, "/api/vote", headers))
  assert.equal(providerResponse.status, 200)
  assert.equal((await providerResponse.json()).rewardQueued, true)
  assert.equal(nonceCalls.length, 1, "provider authentication remains independent of plugin auth")
  assert.equal(voteWrites.length, 2)
  assert.deepEqual(voteWrites.map(row => row.p_provider_event_id), ["provider-event-123", "provider-event-123"])
  assert.equal(voteWrites[0].p_idempotency_key, voteWrites[1].p_idempotency_key)
})

test("both vote auth modes retain the smaller 16 KiB vote limit before any database work", async () => {
  const raw = "x".repeat(16 * 1024 + 1)
  for (const headers of [
    signedHeaders(raw, "/api/vote"),
    new Headers({ "x-realfiction-vote-secret": "test-only-vote-secret" })
  ]) {
    assert.equal((await vote(signedRequest(raw, "/api/vote", headers))).status, 413)
  }
  assert.equal(nonceCalls.length, 0)
  assert.equal(voteWrites.length, 0)
})

test("unsigned provider votes reject without body reads or reward writes", async () => {
  const { request, state } = streamed([new Uint8Array(MAX_PLUGIN_BODY_BYTES + 1)], new Headers(), "/api/vote")
  assert.equal((await vote(request)).status, 401)
  assert.equal(state.pulls, 0)
  assert.equal(voteWrites.length, 0)
})
