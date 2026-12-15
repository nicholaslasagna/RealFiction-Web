import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"
import { confirmedParkourIndices } from "./parkour-receipts.ts"

const tx = {
  category: "gameplay_earn",
  externalRefType: "lobby_parkour",
  externalRefId: "course_a_completion_1",
  reason: "completion_1",
  minecraftUuid: "00000000-0000-0000-0000-000000000777",
  amountMinor: 500,
  idempotencyKey: "award-1"
}
const batch = { serverId: "lobby-1", currencyKey: "realfiction_main", transactions: [tx] }
const row = {
  source: "plugin",
  source_server_id: batch.serverId,
  currency_key: batch.currencyKey,
  category: tx.category,
  reason: tx.reason,
  minecraft_uuid: tx.minecraftUuid,
  external_ref_type: tx.externalRefType,
  external_ref_id: tx.externalRefId,
  amount_minor: tx.amountMinor,
  idempotency_key: tx.idempotencyKey
}

test("parkour matches only the committed award in a mixed or retried batch", async () => {
  const transactions = [{ ...tx, category: "shop_sell" }, { ...tx, amountMinor: 501 }, tx]
  assert.deepEqual(await confirmedParkourIndices({ ...batch, transactions }, async () => [row]), [2])
  assert.deepEqual(await confirmedParkourIndices(batch, async () => []), [])
  for (const key of Object.keys(row)) {
    const wrong = { ...row, [key]: "wrong" }
    assert.deepEqual(await confirmedParkourIndices(batch, async () => [wrong]), [], key)
  }
})

test("non-parkour traffic performs no lookup and receipt failures never confirm", async () => {
  const transactions = [{ ...tx, externalRefType: "other" }, { ...tx, amountMinor: -10 }]
  const unavailable = async () => { throw new Error("no ledger") }
  assert.deepEqual(await confirmedParkourIndices({ ...batch, transactions }, unavailable), [])
  await assert.rejects(confirmedParkourIndices(batch, unavailable), /no ledger/)
})

test("chunked reads retain the original batch positions", async () => {
  const transactions = Array.from({ length: 41 }, (_, i) => ({ ...tx, idempotencyKey: "award-" + i }))
  const sizes: number[] = []
  const confirmed = await confirmedParkourIndices({ ...batch, transactions }, async keys => {
    sizes.push(keys.length)
    return [{ ...row, idempotency_key: keys[0] }]
  })
  assert.deepEqual(sizes, [20, 20, 1])
  assert.deepEqual(confirmed, [0, 20, 40])
})

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })
mock.module("@/lib/plugin-auth", {
  namedExports: {
    parsePluginJson: JSON.parse,
    requirePluginAuth: async (request: Request) => ({ ok: true, mode: "hmac", rawBody: await request.text(), serverId: batch.serverId })
  }
})
const batchId = "e9505906-7308-44de-a42c-d7a51d9ab68b"
let rpcCalls = 0
let receiptError = false
let rpcOverride: { data: unknown; error: unknown } | undefined
mock.module("@/lib/supabase/service-role-rest", {
  namedExports: {
    callServiceRoleRpc: async (name: string) => {
      assert.equal(name, "apply_economy_batch")
      rpcCalls++
      if (rpcOverride) return rpcOverride
      return { data: [{ batch_id: batchId, submitted_count: 2, duplicate_batch: true }], error: null }
    }
  }
})
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => ({
      from: (table: string) => {
        assert.equal(table, "economy_ledger")
        const query = {
          select: () => query,
          eq: () => query,
          in: async (column: string, keys: string[]) => {
            assert.equal(column, "idempotency_key")
            assert.deepEqual(keys, [tx.idempotencyKey])
            return { data: [row], error: receiptError ? new Error("offline") : null }
          }
        }
        return query
      }
    })
  }
})
const { POST } = await import("../app/api/plugin/economy/transactions/route.ts")
function submit(minecraftUsername: string) {
  const transactions = [{ ...tx, minecraftUsername, idempotencyKey: "vault-test", category: "vault" }, tx]
  return POST(new Request("https://example.test/api/plugin/economy/transactions", {
    method: "POST",
    body: JSON.stringify({ ...batch, serverGroup: "lobby", batchId, transactions })
  }))
}

test("mixed Bedrock batch confirms a matching retry only after a successful ledger lookup", async () => {
  const response = await submit(".Bedrock_1")
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).confirmedParkourIndices, [1])

  receiptError = true
  try {
    const failed = await submit(".Bedrock_1")
    assert.equal(failed.status, 200)
    assert.deepEqual((await failed.json()).confirmedParkourIndices, [])
  } finally {
    receiptError = false
  }
  const previous = rpcCalls
  assert.equal((await submit("..invalid")).status, 400)
  assert.equal(rpcCalls, previous)
})

test("unavailable or mismatched batch confirmations are retryable and cannot claim payment", async () => {
  try {
    for (const status of [401, 403, 408, 429]) {
      rpcOverride = { data: null, error: { status } }
      assert.equal((await submit("Player")).status, 503)
    }
    for (const data of [[], null, [{ batch_id: "wrong", submitted_count: 2 }], [{ batch_id: batchId, submitted_count: 1 }]]) {
      rpcOverride = { data, error: null }
      assert.equal((await submit("Player")).status, 503)
    }
    rpcOverride = { data: null, error: { status: 400, code: "P0001" } }
    assert.equal((await submit("Player")).status, 400)
  } finally {
    rpcOverride = undefined
  }
})
