import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })

let authenticatedBody: string | undefined
let lookups = 0
mock.module("@/lib/plugin-auth", {
  namedExports: {
    requirePluginAuth: async (_request: Request, rawBody: string, scope: string) => {
      assert.equal(scope, "vote")
      authenticatedBody = rawBody
      return { ok: true, mode: "hmac", serverId: "test-bridge" }
    }
  }
})
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => ({
      from: () => {
        lookups++
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: null, error: null })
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
