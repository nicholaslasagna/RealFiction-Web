// Fail-closed proof for the checkout route.
//
// Loads the REAL route handler with its data layer and Stripe transport mocked,
// then makes the attempt-claim guard throw. The assertion is not just "503" —
// it is that no order was created, no Stripe call was made, and no store credit
// was reserved. Duplicate-payment protection must never silently degrade.
import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"
import { paidCheckoutHeaders, refusedCheckoutHeaders } from "../tests/support/checkout-headers.ts"

// Teach Node the "@/..." alias so the real route module can be imported.
register("./test-alias-hook.mjs", import.meta.url)

const { isStripeRequest, isResendRequest } = await import("../tests/support/request-host.ts")

// Effects we must prove did NOT happen.
let alreadyOwned: string[] = []
let upgradeQuote: Record<string, unknown> | null = {
  eligible: false,
  reason: "no_eligible_purchase",
  targetPriceCents: 3499,
  creditCents: 0,
  upgradePriceCents: 3499,
  sourceOrderItemId: null,
  sourceOrderId: null,
  fromSlug: null
}
let upgradeCreditClaimable = true

const calls = {
  claimAttempt: 0,
  reserveUpgradeCredit: 0,
  releaseUpgradeCredit: 0,
  createPendingOrder: 0,
  reserveStoreCredit: 0,
  stripeFetch: 0,
  attachAttempt: 0,
  completeStoreCredit: 0,
  enqueueConfirmation: 0
}

let claimShouldThrow = true
let drift: Record<string, unknown> = {}
let createError = ""
let failAt: "attach_attempt" | "session_rpc_error" | "session_response_lost" | null = null
let providerResponds = false
const cleanup: string[] = []
let freeLines = false
let creditBalanceCents = 0
let creditCompletionOk = true
let claimResult: Record<string, unknown> = {
  claimId: "claim-1",
  existingOrderId: null,
  storedFingerprint: null,
  status: "new",
  attemptExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  sessionId: null,
  sessionUrl: null,
  sessionExpiresAt: null
}

class FakeGuardError extends Error {
  readonly guard: string
  constructor(guard: string) {
    super(`Checkout guard unavailable: ${guard}`)
    this.name = "CheckoutGuardUnavailableError"
    this.guard = guard
  }
}

// `server-only` throws by design when loaded outside a Server Component. The
// route legitimately depends on it; stub it so the handler can be exercised.
mock.module("server-only", { namedExports: {}, defaultExport: {} })

mock.module("@/lib/store-server", {
  namedExports: {
    CheckoutGuardUnavailableError: FakeGuardError,
    claimCheckoutAttempt: async () => {
      calls.claimAttempt++
      if (claimShouldThrow) {
        throw new FakeGuardError("claim_checkout_attempt")
      }
      return claimResult
    },
    closeCheckoutAttempt: async (id: string) => { cleanup.push(`close:${id}`) },
    // Upgrade surface. Defaults are the "no upgrade" path; individual tests
    // override via the mutable holders below.
    findAlreadyOwned: async () => alreadyOwned,
    getUpgradeQuote: async () => upgradeQuote,
    reserveUpgradeCredit: async () => {
      calls.reserveUpgradeCredit++
      return upgradeCreditClaimable
        ? { reserved: true, reason: "ok", reservationId: "r1", creditCents: 1299, upgradePriceCents: 2200 }
        : { reserved: false, reason: "upgrade_credit_already_reserved", reservationId: null, creditCents: 0, upgradePriceCents: 3499 }
    },
    releaseUpgradeCredit: async () => {
      calls.releaseUpgradeCredit++
    },
    attachCheckoutSession: async () => {
      if (failAt === "session_rpc_error") throw new FakeGuardError("attach_checkout_session")
      if (failAt === "session_response_lost") throw new Error("Lost session response")
      return true
    },
    countRecentCheckoutAttempts: async () => 0,
    attachCheckoutAttemptOrder: async () => {
      calls.attachAttempt++
      if (failAt === "attach_attempt") throw new FakeGuardError("attach_checkout_attempt_order")
    },
    createPendingOrder: async () => {
      calls.createPendingOrder++
      if (createError) throw new Error(createError)
      return "order-should-not-exist"
    },
    reserveStoreCredit: async () => {
      calls.reserveStoreCredit++
      return true
    },
    // Returns one line per requested item so cart-shape guards (single line,
    // quantity one) are actually exercised rather than bypassed.
    resolveCheckoutLines: async (input: { items: Array<{ productId: string; quantity: number }> }) =>
      input.items.map((item) => ({
        product: freeLines
          ? {
              id: `p-${item.productId}`,
              slug: item.productId,
              category: "supporter",
              name: "Free",
              description: "d",
              price_cents: 0,
              currency: "USD",
              fulfillment_type: "subscription",
              duration_days: 30,
              metadata: {},
              active: true
            }
          : {
              id: `p-${item.productId}`,
              slug: item.productId,
              category: "identity",
              name: item.productId,
              description: "d",
              price_cents: 499,
              currency: "USD",
              fulfillment_type: "subscription",
              duration_days: 90,
              metadata: { safe_reward: true, duration_months: 3, luckperms_permission: "realfiction.username.colors" },
              active: true,
              ...drift
            },
        quantity: item.quantity,
        lineTotalCents: (freeLines ? 0 : 499) * item.quantity
      })),
    getStoreCreditBalanceCents: async () => creditBalanceCents,
    getVerifiedMinecraftLink: async () => ({
      username: "Tester",
      uuid: "00000000-0000-4000-8000-0000000000aa"
    }),
    getOrderStatus: async () => "pending",
    attachProviderSession: async () => {},
    cancelOrder: async (id: string) => { cleanup.push(`cancel:${id}`) },
    completeStoreCreditOnlyOrder: async () => {
      calls.completeStoreCredit++
      return creditCompletionOk
    },
    releaseStoreCredit: async (id: string) => { cleanup.push(`release:${id}`) }
  }
})

mock.module("@/lib/email-delivery", {
  namedExports: {
    enqueueOrderConfirmation: async () => {
      calls.enqueueConfirmation++
      return "queued"
    },
    enqueueRefundConfirmation: async () => "queued",
    storeStripePaymentRefs: async () => {}
  }
})

mock.module("@/lib/supabase/server", {
  namedExports: {
    getAuthenticatedUser: async () => ({
      id: "user-1",
      email: "t@example.test",
      // Checkout now requires a verified address before any order exists.
      email_confirmed_at: "2026-01-01T00:00:00Z"
    })
  }
})

// Any Stripe traffic would go through global fetch; count and fail loudly.
globalThis.fetch = (async (input: unknown) => {
  if (isStripeRequest(input)) {
    calls.stripeFetch++
    if (providerResponds) {
      return Response.json({
        id: "cs_live_fixture", url: "https://checkout.stripe.com/fixture",
        expires_at: Math.floor(Date.now() / 1000) + 3600
      })
    }
  }
  throw new Error("no network in tests")
}) as typeof fetch

process.env.PAYPAL_ENVIRONMENT = "sandbox"
process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000"
process.env.STRIPE_ENVIRONMENT = "live"
process.env.STRIPE_SECRET_KEY = "sk_live_fixture"
process.env.STRIPE_WEBHOOK_SECRET = "whsec_fixture"

const { POST } = await import("../app/api/store/checkout/route.ts")

function checkoutRequest(body: Record<string, unknown>, headers: Record<string, string> = paidCheckoutHeaders) {
  return new Request("https://realfiction.live/api/store/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  })
}

const VALID_BODY = {
  provider: "stripe",
  checkoutAttemptId: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  isGift: false,
  applyStoreCredit: false,
  items: [{ productId: "username-colors-3m", quantity: 1 }]
}

test("incomplete Stripe configuration stops a mixed payment before claiming an attempt or reserving credit", async () => {
  creditBalanceCents = 150
  const before = { ...calls }
  try {
    for (const change of [
      { STRIPE_SECRET_KEY: "sk_test_fixture" },
      { STRIPE_WEBHOOK_SECRET: "" },
      { STRIPE_SECRET_KEY: "rk_test_fixture", STRIPE_ENVIRONMENT: "test", STRIPE_WEBHOOK_SECRET: "whsec_fixture" }
    ]) {
      process.env.STRIPE_SECRET_KEY = "sk_live_fixture"
      Object.assign(process.env, change)
      const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))
      assert.equal(response.status, 503)
      assert.deepEqual(calls, before)
    }
  } finally {
    process.env.STRIPE_SECRET_KEY = "sk_live_fixture"
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_fixture"
    process.env.STRIPE_ENVIRONMENT = "live"
    creditBalanceCents = 0
  }
})

test("guard failure fails CLOSED: 503, no order, no Stripe call, no credit reserved", async () => {
  claimShouldThrow = true
  calls.createPendingOrder = 0
  calls.reserveStoreCredit = 0
  calls.stripeFetch = 0

  const response = await POST(checkoutRequest(VALID_BODY))

  assert.equal(response.status, 503, "must return 503 on guard failure")
  assert.equal(response.headers.get("Retry-After"), "30")

  const body = (await response.json()) as { error?: string }
  assert.match(body.error ?? "", /temporarily unavailable/i)
  // The safe error must not leak internals.
  assert.doesNotMatch(body.error ?? "", /claim_checkout_attempt|supabase|postgres/i)

  assert.equal(calls.createPendingOrder, 0, "zero internal orders created")
  assert.equal(calls.stripeFetch, 0, "zero Stripe calls")
  assert.equal(calls.reserveStoreCredit, 0, "zero store-credit reservations")
})

test("a missing checkoutAttemptId is rejected before any work", async () => {
  calls.createPendingOrder = 0
  calls.stripeFetch = 0

  const { checkoutAttemptId, ...withoutAttempt } = VALID_BODY
  void checkoutAttemptId
  const response = await POST(checkoutRequest(withoutAttempt))

  assert.equal(response.status, 400)
  assert.equal(calls.createPendingOrder, 0)
  assert.equal(calls.stripeFetch, 0)
})

test("a non-UUID checkoutAttemptId is rejected before any work", async () => {
  calls.createPendingOrder = 0
  calls.stripeFetch = 0

  const response = await POST(checkoutRequest({ ...VALID_BODY, checkoutAttemptId: "1; drop table orders" }))

  assert.equal(response.status, 400)
  assert.equal(calls.createPendingOrder, 0)
  assert.equal(calls.stripeFetch, 0)
})

test("provider=paypal is refused server-side with no order and no provider call", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0

  const response = await POST(checkoutRequest({ ...VALID_BODY, provider: "paypal" }))

  assert.equal(response.status, 400)
  assert.equal(calls.createPendingOrder, 0, "PayPal must not create an order")
  assert.equal(calls.stripeFetch, 0)
})

// -- Stripe idempotency-key retention edge (route level) ---------------------

const ACTIVE = () => new Date(Date.now() + 3_600_000).toISOString()
const EXPIRED = () => new Date(Date.now() - 60_000).toISOString()
const LONG_EXPIRED = () => new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()

test("retry inside the window reuses the stored Session and calls Stripe zero times", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-1",
    existingOrderId: "order-1",
    storedFingerprint: null,
    status: "resumed",
    attemptExpiresAt: ACTIVE(),
    sessionId: "cs_live_ORIGINAL",
    sessionUrl: "https://checkout.stripe.com/original",
    sessionExpiresAt: ACTIVE()
  }

  const response = await POST(checkoutRequest(VALID_BODY))
  const body = (await response.json()) as { checkoutUrl?: string; reused?: boolean }

  assert.equal(response.status, 200)
  assert.equal(body.checkoutUrl, "https://checkout.stripe.com/original", "same Session, not a new one")
  assert.equal(body.reused, true)
  assert.equal(calls.stripeFetch, 0, "no Stripe call needed to resume")
  assert.equal(calls.createPendingOrder, 0, "no second order")
})

test("retry AFTER the attempt expired calls Stripe zero times and returns 409", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-1",
    existingOrderId: "order-1",
    storedFingerprint: null,
    status: "resumed",
    attemptExpiresAt: EXPIRED(),
    sessionId: "cs_live_ORIGINAL",
    sessionUrl: "https://checkout.stripe.com/original",
    sessionExpiresAt: EXPIRED()
  }

  const response = await POST(checkoutRequest(VALID_BODY))
  const body = (await response.json()) as { code?: string }

  assert.equal(response.status, 409)
  assert.equal(body.code, "checkout_attempt_expired")
  assert.equal(calls.stripeFetch, 0, "must NOT call Stripe with a possibly-pruned key")
  assert.equal(calls.createPendingOrder, 0)
})

test("retry after MORE than 24h calls Stripe zero times for the old attempt", async () => {
  claimShouldThrow = false
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-1",
    existingOrderId: "order-1",
    storedFingerprint: null,
    status: "resumed",
    attemptExpiresAt: LONG_EXPIRED(),
    sessionId: "cs_live_ANCIENT",
    sessionUrl: "https://checkout.stripe.com/ancient",
    sessionExpiresAt: LONG_EXPIRED()
  }

  const response = await POST(checkoutRequest(VALID_BODY))

  assert.equal(response.status, 409)
  assert.equal(calls.stripeFetch, 0, "a pruned idempotency key is never reused")
})

test("a closed attempt cannot be revived and calls Stripe zero times", async () => {
  claimShouldThrow = false
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-1",
    existingOrderId: "order-1",
    storedFingerprint: null,
    status: "closed",
    attemptExpiresAt: ACTIVE(),
    sessionId: null,
    sessionUrl: null,
    sessionExpiresAt: null
  }

  const response = await POST(checkoutRequest(VALID_BODY))
  assert.equal(response.status, 409)
  assert.equal(calls.stripeFetch, 0)
})

test("two tabs: a second attempt reuses the first tab's live Session", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-other",
    existingOrderId: "order-first-tab",
    storedFingerprint: null,
    status: "active_elsewhere",
    attemptExpiresAt: ACTIVE(),
    sessionId: "cs_live_FIRSTTAB",
    sessionUrl: "https://checkout.stripe.com/firsttab",
    sessionExpiresAt: ACTIVE()
  }

  const response = await POST(checkoutRequest({ ...VALID_BODY, checkoutAttemptId: "9f8e7d6c-5b4a-4938-a271-0e02b2c3d479" }))
  const body = (await response.json()) as { checkoutUrl?: string; reused?: boolean }

  assert.equal(response.status, 200)
  assert.equal(body.checkoutUrl, "https://checkout.stripe.com/firsttab", "second tab gets the FIRST tab's session")
  assert.equal(body.reused, true)
  assert.equal(calls.createPendingOrder, 0, "no second order")
  assert.equal(calls.stripeFetch, 0, "no second Stripe Session")
})

test("two tabs with no reusable session get a clear 409, never a second Session", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0
  claimResult = {
    claimId: "claim-other",
    existingOrderId: "order-first-tab",
    storedFingerprint: null,
    status: "active_elsewhere",
    attemptExpiresAt: ACTIVE(),
    sessionId: null,
    sessionUrl: null,
    sessionExpiresAt: null
  }

  const response = await POST(checkoutRequest({ ...VALID_BODY, checkoutAttemptId: "9f8e7d6c-5b4a-4938-a271-0e02b2c3d479" }))
  const body = (await response.json()) as { code?: string }

  assert.equal(response.status, 409)
  assert.equal(body.code, "checkout_already_in_progress")
  assert.equal(calls.createPendingOrder, 0)
  assert.equal(calls.stripeFetch, 0)
})

// -- Empty / zero-value cart --------------------------------------------------

test("a zero-value cart creates no order and no Stripe Session", async () => {
  claimShouldThrow = false
  calls.createPendingOrder = 0
  calls.stripeFetch = 0

  // resolveCheckoutLines is mocked to return a free line for this case.
  freeLines = true
  const response = await POST(checkoutRequest(VALID_BODY))
  freeLines = false

  assert.equal(response.status, 400)
  assert.equal(calls.createPendingOrder, 0, "no order for a zero-value cart")
  assert.equal(calls.stripeFetch, 0, "no Stripe Session for a zero-value cart")
})

test("an empty items array is rejected by the schema before any work", async () => {
  calls.createPendingOrder = 0
  calls.stripeFetch = 0

  const response = await POST(checkoutRequest({ ...VALID_BODY, items: [] }))

  assert.equal(response.status, 400)
  assert.equal(calls.createPendingOrder, 0)
  assert.equal(calls.stripeFetch, 0)
})

// -- Store credit vs an actually-empty cart ----------------------------------
//
// The zero-value guard must key on the MERCHANDISE subtotal, not the post-credit
// amount. A $12.99 cart fully covered by credit is a real purchase; a $0 cart is
// not, and the two must never be conflated.

function reset() {
  claimShouldThrow = false
  createError = ""
  failAt = null
  providerResponds = false
  cleanup.length = 0
  // Earlier tests mutate the shared claim result to exercise attempt states;
  // restore a fresh attempt so these start from a clean checkout.
  claimResult = {
    claimId: "claim-1",
    existingOrderId: null,
    storedFingerprint: null,
    status: "new",
    attemptExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    sessionId: null,
    sessionUrl: null,
    sessionExpiresAt: null
  }
  freeLines = false
  creditBalanceCents = 0
  creditCompletionOk = true
  calls.createPendingOrder = 0
  calls.reserveStoreCredit = 0
  calls.stripeFetch = 0
  calls.completeStoreCredit = 0
  calls.enqueueConfirmation = 0
}

for (const [reason, headers] of refusedCheckoutHeaders) {
  test(`ordinary and mixed checkouts refuse ${reason} before claiming an attempt or reserving money`, async () => {
    for (const applyStoreCredit of [false, true]) {
      reset()
      creditBalanceCents = 200 // leaves a Stripe charge when applied to the $4.99 cart
      const before = { ...calls }
      const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit }, headers))
      assert.equal(response.status, 403)
      assert.deepEqual(calls, before)
    }
  })
}

test("a PARTIALLY credit-funded cart still creates one Stripe Session", async () => {
  reset()
  creditBalanceCents = 500 // covers part of the 499? no — cart is 499, so use less
  creditBalanceCents = 200

  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))

  assert.equal(calls.createPendingOrder, 1)
  assert.equal(calls.reserveStoreCredit, 1, "the applied credit is reserved")
  assert.equal(calls.completeStoreCredit, 0, "not a credit-only order")
  // The Stripe call is attempted (the stub throws, which the route reports as
  // a 500/502) — what matters is that exactly one Session was attempted.
  assert.equal(calls.stripeFetch, 1, "exactly one Stripe Session for the remainder")
  void response
})

test("a FULLY credit-funded valid cart fulfils once without country or confirmation headers", async () => {
  reset()
  creditBalanceCents = 10_000 // more than the 499 cart

  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }, {}))
  const body = (await response.json()) as { completed?: boolean; orderId?: string }

  assert.equal(response.status, 200)
  assert.equal(body.completed, true)
  assert.equal(calls.stripeFetch, 0, "ZERO Stripe API calls for a credit-only order")
  assert.equal(calls.completeStoreCredit, 1, "credit consumed exactly once")
  assert.equal(calls.reserveStoreCredit, 0, "no separate reservation — it is consumed atomically")
})

test("the credit path does NOT enqueue separately — the outbox row is transactional", async () => {
  reset()
  creditBalanceCents = 10_000

  await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))

  // complete_store_credit_only_order writes the outbox row in the SAME
  // transaction as the credit spend and fulfilment. A separate best-effort
  // enqueue here would be exactly the durability hole we removed: if it failed
  // after fulfilment committed, the confirmation would be lost with nothing to
  // retry from. (Atomicity is proven in email_outbox_atomicity.test.sql.)
  assert.equal(calls.completeStoreCredit, 1, "one atomic fulfilment call")
  assert.equal(calls.enqueueConfirmation, 0, "no separate, losable enqueue")
  assert.equal(calls.stripeFetch, 0, "and no Stripe receipt promised")
})

test("insufficient credit can never produce a free order", async () => {
  reset()
  creditBalanceCents = 100 // far below the 499 cart

  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))

  // Not credit-only: a balance remains, so it must go to Stripe, never complete free.
  assert.equal(calls.completeStoreCredit, 0)
  assert.equal(calls.stripeFetch, 1, "the remainder is charged")
  void response
})

test("a failure consuming credit fails closed with no fulfilment", async () => {
  reset()
  creditBalanceCents = 10_000
  creditCompletionOk = false

  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))

  assert.equal(response.status, 409)
  assert.equal(calls.enqueueConfirmation, 0, "no confirmation for an unfulfilled order")
  assert.equal(calls.stripeFetch, 0)
})

test("a zero-value cart is rejected even when the buyer has credit", async () => {
  reset()
  creditBalanceCents = 10_000
  freeLines = true

  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))
  freeLines = false

  assert.equal(response.status, 400, "a $0 cart is not a purchase")
  assert.equal(calls.createPendingOrder, 0)
  assert.equal(calls.completeStoreCredit, 0)
  assert.equal(calls.stripeFetch, 0)
})


test("unverified rank mappings, duplicate terms and stale delivery metadata cannot reserve money", async () => {
  reset()
  const before = { ...calls }
  try {
    for (const items of [
      [{ productId: "realvip-3m", quantity: 1 }],
      [{ productId: "real-supporter-1m", quantity: 1 }],
      [...VALID_BODY.items, ...VALID_BODY.items],
      [{ productId: "username-colors-3m", quantity: 2 }]
    ]) {
      assert.ok([400, 409].includes((await POST(checkoutRequest({ ...VALID_BODY, items }))).status))
    }
    for (drift of [
      { price_cents: 500 }, { currency: "EUR" }, { duration_days: 91 },
      { metadata: { safe_reward: true, duration_months: 3, luckperms_permission: "realfiction.pets.pack" } },
      { metadata: { safe_reward: true, duration_months: 3, luckperms_permission: "realfiction.username.colors", luckperms_group: "other" } }
    ]) {
      assert.equal((await POST(checkoutRequest(VALID_BODY))).status, 409)
    }
    assert.deepEqual(calls, before)
  } finally {
    drift = {}
  }
})

test("a valid rank needs the exact dedicated group and only that grant", async () => {
  const body = { ...VALID_BODY, items: [{ productId: "realvip-1m", quantity: 1 }] }
  const metadata = { safe_reward: true, cosmetic_only: true, duration_months: 1, luckperms_group: "realvip" }
  const row = { category: "supporter", duration_days: 30 }
  try {
    reset()
    const before = { ...calls }
    for (const unsafe of [
      { luckperms_group: "vip" }, { luckperms_group: "realsupporter" },
      { luckperms_permission: "realfiction.lobby.flight" }, { luckperms_prefix: "legacy" },
      { cosmetic_only: false }, { duration_months: 12 }, { extra_grant: true }
    ]) {
      drift = { ...row, metadata: { ...metadata, ...unsafe } }
      assert.equal((await POST(checkoutRequest(body))).status, 409)
    }
    assert.deepEqual(calls, before)
    drift = { ...row, metadata }
    // The fixture rejects all outbound requests. A valid, credit-funded
    // purchase must complete through the same server-side delivery check.
    creditBalanceCents = 499
    assert.equal((await POST(checkoutRequest({ ...body, applyStoreCredit: true }))).status, 200)
    assert.equal(calls.createPendingOrder, 1)
    assert.equal(calls.completeStoreCredit, 1)
    assert.equal(calls.stripeFetch, 0)
  } finally {
    drift = {}
  }
})

test("an in-flight order cannot start a second payment using its already reserved credit", async () => {
  reset()
  claimResult = { ...claimResult, status: "resumed", existingOrderId: "order-1" }
  const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, "checkout_already_in_progress")
  assert.equal(calls.createPendingOrder + calls.stripeFetch + calls.reserveStoreCredit, 0)
})

test("a database access or identity conflict stops checkout before reserving credit", async () => {
  reset()
  creditBalanceCents = 150
  try {
    for (createError of ["store_access_overlap", "store_delivery_identity"]) {
      const response = await POST(checkoutRequest({ ...VALID_BODY, applyStoreCredit: true }))
      assert.equal(response.status, 409)
      assert.doesNotMatch((await response.json()).error, /store_/)
      assert.deepEqual(cleanup.splice(0), ["close:claim-1"])
    }
    assert.equal(calls.stripeFetch + calls.reserveStoreCredit, 0)
  } finally {
    createError = ""
  }
})

test("a concurrent ordinary attempt without its order yet cannot become a second creator", async () => {
  reset()
  claimResult = { ...claimResult, status: "resumed" }
  const response = await POST(checkoutRequest(VALID_BODY))
  assert.equal(response.status, 409)
  assert.equal(calls.createPendingOrder + calls.stripeFetch + calls.reserveStoreCredit, 0)
  assert.deepEqual(cleanup, [])
})

for (const stage of ["create_order", "attach_attempt"] as const) {
  test(`a failed ${stage} releases only this checkout and a fresh retry starts payment once`, async () => {
    reset()
    creditBalanceCents = 150
    providerResponds = true
    if (stage === "create_order") createError = "private database error"
    else failAt = "attach_attempt"
    const body = { ...VALID_BODY, applyStoreCredit: true }
    const response = await POST(checkoutRequest(body))
    assert.equal(response.status, 503)
    const json = await response.json()
    assert.equal(json.code, "checkout_not_started")
    assert.doesNotMatch(json.error, /private|database|attach_checkout/)
    assert.deepEqual(cleanup, stage === "create_order"
      ? ["close:claim-1"]
      : ["cancel:order-should-not-exist", "close:claim-1"])
    assert.equal(calls.reserveStoreCredit + calls.stripeFetch + calls.completeStoreCredit, 0)

    createError = ""
    failAt = null
    claimResult = { ...claimResult, claimId: "claim-2" }
    const retry = await POST(checkoutRequest({ ...body, checkoutAttemptId: crypto.randomUUID() }))
    assert.equal(retry.status, 200)
    assert.equal((await retry.json()).checkoutUrl, "https://checkout.stripe.com/fixture")
    assert.equal(calls.stripeFetch, 1)
    assert.equal(calls.reserveStoreCredit, 1)
  })
}

for (const stage of ["session_rpc_error", "session_response_lost"] as const) {
  test(`an ambiguous ${stage} preserves the session, hold and attempt on a concurrent retry`, async () => {
    reset()
    creditBalanceCents = 150
    providerResponds = true
    failAt = stage
    const body = { ...VALID_BODY, applyStoreCredit: true }
    const response = await POST(checkoutRequest(body))
    assert.ok(response.status >= 500)
    assert.notEqual((await response.json()).code, "checkout_not_started")
    claimResult = { ...claimResult, status: "active_elsewhere", existingOrderId: "order-should-not-exist" }
    const concurrent = await POST(checkoutRequest({ ...body, checkoutAttemptId: crypto.randomUUID() }))
    assert.equal(concurrent.status, 409)
    assert.equal((await concurrent.json()).code, "checkout_already_in_progress")
    assert.equal(calls.createPendingOrder, 1)
    assert.equal(calls.stripeFetch, 1)
    assert.equal(calls.reserveStoreCredit, 1)
    assert.deepEqual(cleanup, [])
  })
}
