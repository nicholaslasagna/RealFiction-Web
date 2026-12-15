import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })

let authenticatedBody: string | undefined
let lookups = 0
const site = { id: "df2b98a8-9a27-4eae-b130-0448e5ce11bc", slug: "planetminecraft" }
const seededSites = [
  site,
  { id: "52000000-0000-4000-8000-000000000001", slug: "servers-minecraft" },
  { id: "52000000-0000-4000-8000-000000000002", slug: "mcsl" },
  { id: "52000000-0000-4000-8000-000000000003", slug: "topg" }
]
const committed = {
  accepted: true,
  voteId: "2677274e-e097-4fc3-8a18-d244637bb705",
  rewardQueued: true,
  milestoneQueued: true,
  streak: { current: 5, longest: 5, monthly: 5 }
}
const calls: { name: string, args: Record<string, unknown> }[] = []
let transaction: { data: unknown, error: { code: string, message: string } | null }

mock.module("@/lib/plugin-auth", {
  namedExports: {
    readPluginBody: async (request: Request) => request.text(),
    requirePluginAuth: async (request: Request, scope: string) => {
      assert.equal(scope, "vote")
      authenticatedBody = await request.text()
      return { ok: true, mode: "hmac", serverId: "test-bridge", rawBody: authenticatedBody }
    }
  }
})
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => ({
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args })
        return transaction
      },
      from: (table: string) => {
        assert.equal(table, "vote_sites", "only a site lookup belongs outside the transaction")
        let match: typeof site | undefined
        lookups++
        const query = {
          select: () => query,
          eq: (field: string, value: unknown) => {
            if (field === "slug") match = seededSites.find((row) => row.slug === value)
            return query
          },
          maybeSingle: async () => ({ data: match ?? null, error: null })
        }
        return query
      }
    })
  }
})

const { POST } = await import("../app/api/vote/route.ts")
const url = "https://example.test/api/vote"

test("a vote reaches HMAC verification with its exact original JSON serialization", async () => {
  const body = '{ "site": "test-site", "minecraftUsername": "PlayerOne", "voteToken": "test-token" }'
  const response = await POST(new Request(url, {
    method: "POST",
    headers: { "x-realfiction-plugin-signature": "test-signature" },
    body
  }))
  assert.equal(authenticatedBody, body)
  assert.equal(lookups, 2)
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: "Unknown vote site." })
})

test("a request without credentials does not reach database lookups", async () => {
  const previousLookups = lookups
  const response = await POST(new Request(url, { method: "POST", body: "{}" }))
  assert.equal(response.status, 401)
  assert.equal(lookups, previousLookups)
})

function postVote(minecraftUsername = "Player_One") {
  return POST(new Request(url, {
    method: "POST",
    headers: { "x-realfiction-plugin-signature": "test-signature" },
    body: JSON.stringify({
      site: "PlanetMinecraft.com",
      minecraftUsername,
      voteToken: "test-event-01",
      address: "192.0.2.1",
      votedAt: "2026-06-01T00:00:00Z"
    })
  }))
}

test("an alias resolves to one transaction with an exact username and hashed address", async () => {
  transaction = { data: { ...committed, internal: "hidden" }, error: null }
  calls.length = 0
  const previousLookups = lookups
  const response = await postVote(".Bedrock_User")
  assert.equal(lookups - previousLookups, 1, "known providers use one active-site lookup")
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), committed)
  assert.deepEqual(calls, [{
    name: "record_vote_with_rewards",
    args: {
      p_site_id: site.id,
      p_minecraft_username: ".Bedrock_User",
      p_provider_event_id: "test-event-01",
      p_idempotency_key: createHash("sha256").update("PlanetMinecraft.com:test-event-01").digest("hex"),
      p_ip_hash: createHash("sha256").update("192.0.2.1").digest("hex"),
      p_voted_at: "2026-06-01T00:00:00.000Z"
    }
  }])
})

test("test and lookalike provider names cannot use a real vote alias", async () => {
  calls.length = 0
  for (const site of ["MCSL-Test", "Minerank.org", "TopG.org.fake"]) {
    const response = await POST(new Request(url, {
      method: "POST",
      headers: { "x-realfiction-plugin-signature": "test-signature" },
      body: JSON.stringify({ site, minecraftUsername: "AliasTester", voteToken: "fixture-only" })
    }))
    assert.equal(response.status, 404, site)
  }
  assert.equal(calls.length, 0)
})

test("a committed retry returns duplicate success without another write", async () => {
  const duplicate = { accepted: true, voteId: committed.voteId, duplicate: true, rewardQueued: true }
  transaction = { data: duplicate, error: null }
  calls.length = 0
  const response = await postVote()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), duplicate)
  assert.equal(calls.length, 1)
})

test("missing RPC, rejected targets and historical gaps never become accepted votes", async () => {
  for (const [code, status] of [["PGRST202", 503], ["RF001", 422], ["RF002", 409]] as const) {
    transaction = { data: null, error: { code, message: "internal database detail" } }
    calls.length = 0
    const response = await postVote()
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /internal database detail|accepted/)
    assert.equal(calls.length, 1)
  }
})

test("an incomplete success receipt cannot claim a payout", async () => {
  transaction = { data: { ...committed, rewardQueued: false }, error: null }
  const response = await postVote()
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: "Vote could not be processed." })
})
