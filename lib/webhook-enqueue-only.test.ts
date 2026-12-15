// THE architectural guarantee: a verified Stripe webhook enqueues a durable
// email delivery and returns 2xx WITHOUT ever calling Resend.
import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)

const { isStripeRequest, isResendRequest } = await import("../tests/support/request-host.ts")

const calls = { resendFetch: 0, stripeFetch: 0, enqueue: 0, fulfil: 0 }
let enqueuedKeys: string[] = []
let reviews: string[] = []

mock.module("server-only", { namedExports: {}, defaultExport: {} })

// Exercise the real event ledger, product classifier, payment lookups and
// outbox helpers. Only the database boundary is simulated.
let failure = ""
let cancellations = 0
const events = new Map<string, string | null>()
const revocations = new Set<string>()
const dbError = { data: null, error: { message: "sensitive database detail" } }
const order = { id: "order-1", status: "pending", payment_due_cents: 1299, currency: "USD", provider_session_id: "cs_1" }

function from(table: string) {
  const filters: Record<string, string> = {}
  let columns = ""
  let updating = false
  const query = {
    async insert(row: { provider_event_id: string }) {
      assert.equal(table, "webhook_events")
      if (events.has(row.provider_event_id)) return { error: { code: "23505" } }
      events.set(row.provider_event_id, null)
      return { error: null }
    },
    update() { updating = true; return query },
    select(fields: string) { columns = fields; return query },
    eq(column: string, value: string) { filters[column] = value; return query },
    async maybeSingle() {
      if (table === "webhook_events") {
        if (failure === "duplicate_lookup") return dbError
        return { data: { processed_at: events.get(filters.provider_event_id) } }
      }
      assert.equal(table, "orders")
      if (columns === "id") {
        if (failure === "payment_lookup") return dbError
        return { data: filters.provider === "stripe" && filters.provider_payment_id === "pi_1" ? order : null }
      }
      if (failure === "order_lookup") return dbError
      return { data: filters.id === order.id ? order : null }
    },
    then(resolve: (value: unknown) => void) {
      if (updating) {
        if (failure === "mark_processed") return resolve(dbError)
        if (failure === "missing_event") return resolve({ error: null, count: 0 })
        events.set(filters.provider_event_id, "processed")
        return resolve({ error: null, count: 1 })
      }
      assert.equal(table, "order_items")
      if (failure === "item_lookup") return resolve(dbError)
      resolve({ data: [{ id: "line-1", total_cents: 1299, products: { category: "supporter" } }] })
    }
  }
  return query
}

async function rpc(name: string, args: Record<string, string>) {
  if (name === failure) return dbError
  switch (name) {
    case "gift_card_for_order":
      return { data: null }
    case "fulfill_paid_order_with_outbox":
      calls.fulfil++
      calls.enqueue++
      enqueuedKeys.push("order_confirmation:" + args.p_order_id)
      return { data: { already_fulfilled: false, email_queued: true } }
    case "revoke_order_with_refund_outbox":
      if (args.p_refund_id) enqueuedKeys.push("refund_confirmation:" + args.p_refund_id)
      if (revocations.has(args.p_operation_key)) return { data: { claimed: false, email_queued: false } }
      revocations.add(args.p_operation_key)
      calls.enqueue++
      return { data: { claimed: true, email_queued: Boolean(args.p_refund_id) } }
    case "enqueue_partial_refund_outbox":
      calls.enqueue++
      enqueuedKeys.push("refund_confirmation:" + args.p_refund_id)
      return { data: true }
    case "record_payment_review":
      reviews.push(args.p_reason)
      return { data: "review-1" }
    case "cancel_reconciled_unpaid_order":
      cancellations++
      return { data: [{ cancelled: true, released_cents: 0 }] }
    default:
      throw new Error("Unexpected RPC " + name)
  }
}

mock.module("@/lib/supabase/service-role", {
  namedExports: { getSupabaseServiceRoleClient: () => ({ from, rpc }) }
})

// Any outbound HTTP at all is a failure of the architecture.
globalThis.fetch = (async (input: unknown) => {
  const url = String(input)
  if (isResendRequest(url)) calls.resendFetch++
  if (isStripeRequest(url)) calls.stripeFetch++
  throw new Error("no network during webhook handling")
}) as typeof fetch

process.env.STRIPE_ENVIRONMENT = "live"
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_for_signing_only"

const { POST } = await import("../app/api/webhooks/stripe/route.ts")

async function signedRequest(event: Record<string, unknown>) {
  const payload = JSON.stringify(event)
  const timestamp = Math.floor(Date.now() / 1000)
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(process.env.STRIPE_WEBHOOK_SECRET!),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`))
  const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("")

  return new Request("https://realfiction.live/api/webhooks/stripe", {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": `t=${timestamp},v1=${hex}` },
    body: payload
  })
}

function reset() {
  failure = ""
  cancellations = 0
  events.clear()
  revocations.clear()
  calls.resendFetch = 0
  calls.stripeFetch = 0
  calls.enqueue = 0
  calls.fulfil = 0
  enqueuedKeys = []
  reviews = []
}

test("a paid checkout fulfils + enqueues atomically and calls Resend ZERO times", async () => {
  reset()
  const response = await POST(
    await signedRequest({
      id: "evt_paid_1",
      type: "checkout.session.completed",
      livemode: true,
      data: {
        object: {
          id: "cs_1",
          metadata: { order_id: "order-1" },
          payment_status: "paid",
          payment_intent: "pi_1",
          amount_total: 1299,
          currency: "usd"
        }
      }
    })
  )

  assert.equal(response.status, 200, "webhook returns 2xx")
  assert.equal(calls.fulfil, 1, "order was fulfilled")
  assert.equal(calls.enqueue, 1, "delivery was enqueued")
  assert.deepEqual(enqueuedKeys, ["order_confirmation:order-1"])
  assert.equal(calls.resendFetch, 0, "the webhook must NEVER await a Resend request")
})

test("a settled full refund enqueues exactly one refund email, keyed on the refund", async () => {
  reset()
  const refundEvent = (eventId: string) => ({
    id: eventId,
    type: "refund.updated",
    livemode: true,
    data: { object: { id: "re_123", status: "succeeded", payment_intent: "pi_1", amount: 1299, currency: "usd" } }
  })

  await POST(await signedRequest(refundEvent("evt_refund_created")))
  await POST(await signedRequest(refundEvent("evt_refund_updated")))

  // Two DIFFERENT Stripe events for the same refund -> the same delivery key,
  // which the database dedupes into one email.
  assert.deepEqual(enqueuedKeys, ["refund_confirmation:re_123", "refund_confirmation:re_123"])
  assert.equal(calls.enqueue, 1)
  assert.deepEqual(reviews, ["revoked:refund"])
  assert.equal(calls.resendFetch, 0)
})

test("a PENDING refund never enqueues a successful-refund email", async () => {
  reset()
  await POST(
    await signedRequest({
      id: "evt_refund_pending",
      type: "refund.created",
      livemode: true,
      data: { object: { id: "re_pending", status: "pending", payment_intent: "pi_1", amount: 1299 } }
    })
  )
  assert.equal(calls.enqueue, 0, "a pending refund is not a refund")
  assert.equal(calls.resendFetch, 0)
})

test("a FAILED refund never enqueues a successful-refund email", async () => {
  reset()
  await POST(
    await signedRequest({
      id: "evt_refund_failed",
      type: "refund.failed",
      livemode: true,
      data: { object: { id: "re_failed", status: "failed", payment_intent: "pi_1", amount: 1299 } }
    })
  )
  assert.equal(calls.enqueue, 0)
})

test("an unpaid session neither fulfils nor enqueues", async () => {
  reset()
  await POST(
    await signedRequest({
      id: "evt_unpaid",
      type: "checkout.session.completed",
      livemode: true,
      data: { object: { metadata: { order_id: "order-1" }, payment_status: "unpaid" } }
    })
  )
  assert.equal(calls.fulfil, 0)
  assert.equal(calls.enqueue, 0)
  assert.equal(calls.resendFetch, 0)
})

test("a test-mode event in live production does no work at all", async () => {
  reset()
  const response = await POST(
    await signedRequest({
      id: "evt_testmode",
      type: "checkout.session.completed",
      livemode: false,
      data: {
        object: {
          id: "cs_1",
          metadata: { order_id: "order-1" },
          payment_status: "paid",
          amount_total: 1299,
          currency: "usd"
        }
      }
    })
  )
  assert.equal(response.status, 202)
  assert.equal(calls.fulfil, 0)
  assert.equal(calls.enqueue, 0)
  assert.equal(calls.resendFetch, 0)
})

const paid = {
  id: "evt_paid_retry", type: "checkout.session.completed", livemode: true,
  data: { object: { id: "cs_1", metadata: { order_id: "order-1" }, payment_status: "paid", payment_intent: "pi_1", amount_total: 1299, currency: "usd" } }
}
const expired = { ...paid, type: "checkout.session.expired",
  data: { object: { ...paid.data.object, payment_status: "unpaid", payment_intent: null, status: "expired" } }
}
const refund = {
  id: "evt_refund_retry", type: "refund.updated", livemode: true,
  data: { object: { id: "re_123", status: "succeeded", payment_intent: "pi_1", amount: 1299, currency: "usd" } }
}
const pending = { ...refund, data: { object: { ...refund.data.object, status: "pending" } } }

for (const [event, fault] of [
  [paid, "order_lookup"],
  [paid, "item_lookup"],
  [paid, "duplicate_lookup"],
  [refund, "payment_lookup"],
  [refund, "order_lookup"],
  [refund, "item_lookup"],
  [expired, "cancel_reconciled_unpaid_order"],
  [pending, "record_payment_review"],
  [expired, "mark_processed"],
  [expired, "missing_event"]
] as const) {
  test(event.type + " retries after " + fault + " and deduplicates a successful replay", async () => {
    reset()
    if (fault === "duplicate_lookup") events.set(event.id, null)
    failure = fault
    const first = await POST(await signedRequest(event))
    assert.equal(first.status, 500)
    assert.doesNotMatch(await first.text(), /sensitive database detail/)
    assert.equal(events.get(event.id), null)
    assert.equal(calls.enqueue, 0)
    assert.deepEqual(reviews, [])

    failure = ""
    assert.equal((await POST(await signedRequest(event))).status, 200)
    assert.equal(events.get(event.id), "processed")
    const duplicate = await POST(await signedRequest(event))
    assert.equal((await duplicate.json()).duplicate, true)
    assert.equal(calls.enqueue, event === paid || event === refund ? 1 : 0)
    if (event === pending) assert.deepEqual(reviews, ["refund_pending"])
  })
}

for (const type of ["refund.updated", "charge.dispute.created", "charge.dispute.closed"]) {
  test(type + " cannot revoke an order by metadata alone", async () => {
    reset()
    const object = { ...refund.data.object, metadata: { order_id: "order-1" }, payment_intent: "pi_unknown",
      status: type === "charge.dispute.closed" ? "lost" : "succeeded" }
    const response = await POST(await signedRequest({ ...refund, type, data: { object } }))
    assert.equal(response.status, 200)
    assert.deepEqual(reviews, ["order_not_found"])
    assert.equal(calls.enqueue, 0)
  })
}

test("retry repairs an interrupted review after revocation without issuing a second refund email", async () => {
  reset()
  failure = "record_payment_review"
  assert.equal((await POST(await signedRequest(refund))).status, 500)
  assert.equal(events.get(refund.id), null)
  assert.equal(calls.enqueue, 1)
  assert.deepEqual(reviews, [])

  failure = ""
  assert.equal((await POST(await signedRequest(refund))).status, 200)
  assert.equal(events.get(refund.id), "processed")
  assert.deepEqual(reviews, ["revoked:refund"])
  assert.equal(calls.enqueue, 1)
})

test("an incomplete or contradictory payment cannot grant anything", async () => {
  for (const change of [{ id: undefined }, { client_reference_id: "another-order" },
    { payment_intent: null }, { amount_total: "1299" }, { currency: null }, { payment_status: "no_payment_required" }]) {
    reset()
    const response = await POST(await signedRequest({ ...paid, data: { object: { ...paid.data.object, ...change } } }))
    assert.equal(response.status, 200)
    assert.equal(calls.fulfil + cancellations, 0)
    assert.equal(reviews.length, 1)
  }
})

test("only a corresponding unpaid session closes the pending order and releases credit atomically", async () => {
  for (const change of [{ id: "cs_wrong" }, { client_reference_id: "another-order" },
    { amount_total: 999 }, { currency: "eur" }, { status: "open" }, { payment_status: "paid" }]) {
    reset()
    const response = await POST(await signedRequest({ ...expired, data: { object: { ...expired.data.object, ...change } } }))
    assert.equal(response.status, 200)
    assert.equal(cancellations, 0)
    assert.deepEqual(reviews, ["unpaid_session_mismatch"])
  }
  for (const event of [expired, { ...expired, type: "checkout.session.async_payment_failed",
    data: { object: { ...expired.data.object, payment_intent: "pi_1", status: "complete" } } }]) {
    reset()
    assert.equal((await POST(await signedRequest(event))).status, 200)
    assert.equal(cancellations, 1)
    assert.equal(calls.fulfil, 0)
  }
})
