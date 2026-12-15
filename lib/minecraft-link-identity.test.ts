import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })
mock.module("@/lib/auth/same-origin", { namedExports: { checkSameOrigin: () => ({ ok: true }) } })
mock.module("@/lib/store-server", { namedExports: { ensureProfileForUser: async () => {} } })
mock.module("@/lib/supabase/server", { namedExports: { getAuthenticatedUser: async () => ({ id: "user" }) } })
mock.module("@/lib/plugin-auth", {
  namedExports: {
    requirePluginAuth: async (request: Request) => ({ ok: true, mode: "hmac", rawBody: await request.text(), serverId: "lobby-1" }),
    parsePluginJson: JSON.parse
  }
})

// Keep the real start, confirmation, code hashing and identity filters in the test.
// Only the external database and authentication providers are simulated.
type Row = Record<string, unknown>
let current: Row | null = null
function from(table: string) {
  const filters: Row = {}
  let change: Row | undefined
  const query = {
    select: () => query,
    eq(key: string, value: unknown) { filters[key] = value; return query },
    lt: () => query,
    gt: () => query,
    update(row: Row) { change = row; return query },
    upsert(row: Row) { current = { ...row, id: "link" }; return query },
    single: async () => ({ data: current }),
    async maybeSingle() {
      assert.equal(table, "minecraft_account_links")
      if (!current || !Object.entries(filters).every(([key, value]) => current?.[key] === value)) {
        return { data: null }
      }
      if (change) Object.assign(current, change)
      return { data: current }
    }
  }
  return query
}

mock.module("@/lib/supabase/service-role", {
  namedExports: { getSupabaseServiceRoleClient: () => ({ from, rpc: async () => ({ error: null }) }) }
})

const { POST: start } = await import("../app/api/account/link/start/route.ts")
const { POST: confirm } = await import("../app/api/plugin/account-link/confirm/route.ts")
const uuid = "00000000-0000-0000-0000-000000000123"

function request(body: Row) {
  return new Request("https://example.test/", { method: "POST", body: JSON.stringify(body) })
}

async function startCode(identity: Row) {
  current = null
  const response = await start(request(identity))
  assert.equal(response.status, 200)
  return (await response.json()).linkRequest.verificationCode
}

function useCode(verificationCode: string, identity: Row) {
  return confirm(request({ ...identity, verificationCode, minecraftUuid: uuid, serverId: "lobby-1" }))
}

test("a 16-character Bedrock name plus its prefix survives the full linking path", async () => {
  const identity = { minecraftUsername: ".AB_def1234567890", platform: "bedrock" }
  const code = await startCode(identity)
  assert.equal((await useCode(code, { ...identity, minecraftUsername: identity.minecraftUsername.slice(1) })).status, 404)
  const response = await useCode(code, identity)
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).link, { ...identity, minecraftUuid: uuid })
  assert.equal((await useCode(code, identity)).status, 404)
})

test("the same username in a different edition cannot consume the code", async () => {
  const identity = { minecraftUsername: "SameName", platform: "bedrock" }
  const code = await startCode(identity)
  assert.equal((await useCode(code, { ...identity, platform: "java" })).status, 404)
  assert.equal((await useCode(code, identity)).status, 200)
})

test("legacy clients omitting edition still link as Java", async () => {
  const identity = { minecraftUsername: "Player_1" }
  const response = await useCode(await startCode(identity), identity)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).link.platform, "java")
})

test("both routes enforce the same edition-specific server name rules", async () => {
  for (const identity of [
    { minecraftUsername: ".NotJava", platform: "java" },
    { minecraftUsername: "AB" },
    { minecraftUsername: "AB_def12345678901", platform: "java" },
    { minecraftUsername: ".AB_def12345678901", platform: "bedrock" },
    { minecraftUsername: "..Dots", platform: "bedrock" },
    { minecraftUsername: "Two Names", platform: "bedrock" },
    { minecraftUsername: ".Test;", platform: "bedrock" },
    { minecraftUsername: "Player", platform: "invalid" }
  ]) {
    assert.equal((await start(request(identity))).status, 400)
    assert.equal((await useCode("ABC123", identity)).status, 400)
  }
})
