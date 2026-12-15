import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"
import { paidCheckoutHeaders } from "../tests/support/checkout-headers.ts"

register("./test-alias-hook.mjs", import.meta.url)

const { resolveDeliveryTarget } = await import("./store-delivery.ts")
const java = {
  minecraft_username: "LinkedPlayer",
  minecraft_uuid: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  platform: "java" as const
}
const bedrock = {
  minecraft_username: ".AB_def1234567890",
  minecraft_uuid: "00000000-0000-0000-0000-000000000123",
  platform: "bedrock" as const
}

test("Java and Floodgate retain the verified name and exact UUID text", () => {
  for (const row of [java, bedrock]) {
    for (const uuid of [row.minecraft_uuid, row.minecraft_uuid.replaceAll("-", "").toUpperCase()]) {
      assert.deepEqual(resolveDeliveryTarget([{ ...row, minecraft_uuid: uuid }]), {
        username: row.minecraft_username, uuid
      })
    }
  }
})

test("a name alone or a malformed or nil UUID cannot receive a purchase", () => {
  for (const uuid of [
    null, "", "00000000000000000000000000000000", "00000000-0000-0000-0000-000000000000",
    "f47ac10b58cc-4372-a567-0e02b2c3d479", "g".repeat(32), java.minecraft_uuid + " "
  ]) {
    assert.equal(resolveDeliveryTarget([{ ...java, minecraft_uuid: uuid }]), null)
  }
})

test("delivery requires a single link with a valid name for the verified edition", () => {
  assert.equal(resolveDeliveryTarget([]), null)
  assert.equal(resolveDeliveryTarget(null), null)
  assert.equal(resolveDeliveryTarget([java, bedrock]), null)
  assert.equal(resolveDeliveryTarget([{ ...bedrock, platform: "java" }]), null)
  assert.equal(resolveDeliveryTarget([{ ...java, minecraft_username: "" }]), null)
})

// Exercise the real ordinary checkout, including its service-role lookup. The
// only permitted database work before eligibility is reading this buyer's links.
mock.module("server-only", { namedExports: {}, defaultExport: {} })
mock.module("@/lib/supabase/server", {
  namedExports: {
    getAuthenticatedUser: async () => ({
      id: "buyer", email: "buyer@example.test", email_confirmed_at: "2026-01-01T00:00:00Z"
    })
  }
})
let links: Record<string, unknown>[] = []
let dbFailed = false
let calls: string[] = []
const filters: Record<string, string> = {}
const query = {
  select() { return query },
  eq(key: string, value: string) { filters[key] = value; return query },
  async limit(n: number) {
    return { data: links.slice(0, n), error: dbFailed ? { message: "private failure" } : null }
  }
}
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => ({
      from(table: string) { calls.push(table); return query },
      rpc(name: string) {
        calls.push(name)
        // Reach the rate limiter in the positive control, then stop there.
        return { data: 10, error: null }
      }
    })
  }
})
globalThis.fetch = (async () => {
  calls.push("network")
  throw new Error("No external requests allowed")
}) as typeof fetch

const { POST } = await import("../app/api/store/checkout/route.ts")

function checkout(extra: Record<string, unknown> = {}) {
  calls = []
  for (const key of Object.keys(filters)) delete filters[key]
  return POST(new Request("https://example.test/api/store/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...paidCheckoutHeaders },
    body: JSON.stringify({
      provider: "stripe", checkoutAttemptId: "fb4246bc-9c6d-4714-b8db-109741ef4198",
      items: [{ productId: "realvip-3m", quantity: 1 }],
      ...extra
    })
  }))
}

test("merchandise gifts never look up recipients, claim attempts, spend credit or call a provider", async () => {
  links = [java]
  for (const provider of ["stripe", "paypal"]) {
    for (const gift of [{ isGift: true }, { isGift: true, giftRecipient: "Friend" }, { giftRecipient: "Friend" }]) {
      const response = await checkout({ provider, applyStoreCredit: true, ...gift })
      assert.equal(response.status, 400)
      assert.match((await response.json()).error, /Gifting game items is unavailable/)
      assert.deepEqual(calls, [])
    }
  }
})

test("an absent, ambiguous or unusable verified link blocks even credit checkout before mutations", async () => {
  for (const rows of [[], [java, bedrock], [{ ...java, minecraft_uuid: null }], [{ ...java, minecraft_uuid: "bad" }]]) {
    links = rows
    const response = await checkout({
      applyStoreCredit: true, minecraftUuid: java.minecraft_uuid, minecraftUsername: java.minecraft_username
    })
    assert.equal(response.status, 409)
    assert.deepEqual(filters, { user_id: "buyer", status: "verified" })
    assert.deepEqual(calls, ["minecraft_account_links"])
  }
})

test("link database failures pause checkout without sharing account details", async () => {
  links = [java]
  dbFailed = true
  try {
    const response = await checkout()
    assert.equal(response.status, 503)
    assert.doesNotMatch(await response.text(), /LinkedPlayer|private failure|f47ac10b/)
    assert.deepEqual(calls, ["minecraft_account_links"])
  } finally {
    dbFailed = false
  }
})

test("personal orders for both editions proceed to the next checkout guard", async () => {
  for (const row of [java, bedrock]) {
    links = [row]
    const response = await checkout()
    assert.equal(response.status, 429)
    assert.deepEqual(filters, { user_id: "buyer", status: "verified" })
    assert.deepEqual(calls, ["minecraft_account_links", "count_recent_checkout_attempts"])
  }
})
