// Generic recovery for pending Stripe Checkout orders whose success webhook
// was permanently lost.
//
// WHAT MAKES THIS SAFE TO RUN
// ===========================
// It never decides that money moved. It asks Stripe, reduces the answer to the
// SAME verified-payment facts the webhook produces, puts them through the SAME
// gate, and on success calls the SAME fulfilment dispatch. There is no
// reconciliation-only fulfilment path and no product-specific branch here: an
// ordinary order, a mixed store-credit order, and a gift card differ only in
// what `fulfilVerifiedPayment` does with them.
//
// The bias when anything is uncertain is always the same: HOLD. Fulfilling
// twice and releasing a paid customer's reservation are both worse than waiting.
//
// Runs from the existing scheduled Worker alongside the email queue — no second
// Cron. Like the email processor it takes an EXPLICIT env, because `process.env`
// is not populated inside `scheduled()`.

import { createClient, type SupabaseClient } from "@supabase/supabase-js"

import { stripeApiMode } from "../payment-readiness"
import { sessionBoundOrderId, sessionToFacts, verifyPaymentFacts } from "./payment-facts"

export type ReconcileEnv = {
  SUPABASE_URL?: string
  NEXT_PUBLIC_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  STRIPE_SECRET_KEY?: string
  STRIPE_ENVIRONMENT?: string
}

/**
 * Proposed operational defaults, mirroring `reconciliation_defaults()` in SQL.
 * Values, not hidden constants — an owner can change them in one place.
 */
export const RECONCILE_DEFAULTS = {
  batchSize: 10,
  maxBatch: 100,
  leaseSeconds: 120,
  requestTimeoutMs: 8_000,
  minAgeSeconds: 120,
  maxAttempts: 10
} as const

/** Outcome categories. Safe to log; never carry provider payloads or amounts. */
export type ReconcileOutcome =
  | "paid_fulfilled"
  | "already_fulfilled"
  | "async_pending"
  | "open_unpaid"
  | "expired_unpaid_cancelled"
  | "payment_failed_cancelled"
  | "provider_unavailable"
  | "mismatch_review"
  | "malformed_review"

export type ReconcileResult = {
  selected: number
  fulfilled: number
  retried: number
  cancelled: number
  review: number
  failed: number
}

type SessionShape = {
  id?: string
  status?: string
  payment_status?: string
  currency?: string
  amount_total?: number
  livemode?: boolean
  expires_at?: number
  client_reference_id?: string
  metadata?: Record<string, string>
  payment_intent?: string | { id?: string; status?: string; latest_charge?: unknown }
}

type ClaimRow = {
  order_id: string
  provider_session_id: string
  expected_amount_cents: number
  expected_currency: string
  attempts: number
}

/**
 * Whether a Checkout Session id belongs to the mode we are configured for.
 *
 * Stripe namespaces object ids by mode: `cs_test_...` in test, `cs_live_...` in
 * live. A test-mode id can NEVER be retrieved with a live key, and vice versa —
 * the request is guaranteed to return `resource_missing` before it leaves
 * Stripe's router.
 *
 * That guarantee is why this is worth checking locally. Without it a stale
 * `cs_test_` row in a live database costs ten outbound requests and ten
 * `resource_missing` errors in Workbench, because a 404 is indistinguishable
 * from a timeout to the caller and is therefore retried on a backoff.
 *
 * Ids with neither prefix return true: an unrecognised shape is not evidence of
 * a mismatch, and refusing to look it up would be worse than asking Stripe.
 */
export function sessionMatchesMode(sessionId: string, liveMode: boolean): boolean {
  if (sessionId.startsWith("cs_test_")) {
    return !liveMode
  }
  if (sessionId.startsWith("cs_live_")) {
    return liveMode
  }
  return true
}

/**
 * Classifies a retrieved session, AFTER proving it belongs to this order.
 *
 * Pure and exported so every branch is unit-testable with no network. A
 * binding, environment, currency, or amount disagreement is never a reason to
 * release anything — it returns `mismatch_review`, which preserves the
 * reservation and asks a human.
 */
export function classifyPendingSession(
  session: SessionShape | null,
  expected: { orderId: string; sessionId: string; amountCents: number; currency: string; liveMode: boolean }
): ReconcileOutcome {
  if (!session || typeof session.id !== "string") {
    // A 404, a timeout, a 500, malformed JSON — indistinguishable here, and all
    // of them mean "we do not know", not "it went unpaid".
    return "provider_unavailable"
  }

  // The session must be the one we stored AND must name this order. A session
  // belonging to somebody else must never drive this order.
  if (
    !session.id.trim() || session.id !== expected.sessionId ||
    !expected.orderId || sessionBoundOrderId(session) !== expected.orderId ||
    typeof session.livemode !== "boolean" || session.livemode !== expected.liveMode ||
    typeof session.currency !== "string" || !/^[a-z]{3}$/i.test(session.currency) ||
    typeof expected.currency !== "string" || session.currency.toLowerCase() !== expected.currency.toLowerCase() ||
    !Number.isSafeInteger(expected.amountCents) || expected.amountCents <= 0 ||
    session.amount_total !== expected.amountCents
  ) {
    return "mismatch_review"
  }

  // Only a positive payment can settle these Stripe orders. The shared facts
  // gate below also verifies the intent id and amount against the current order.
  const intent = session.payment_intent
  const expanded = intent && typeof intent === "object" ? intent : null
  if (session.payment_status === "paid") {
    if (session.status !== "complete" || (expanded && expanded.status !== "succeeded")) {
      return "mismatch_review"
    }
    return "paid_fulfilled"
  }
  if (session.payment_status !== "unpaid") {
    return "provider_unavailable"
  }

  // An open Checkout can still accept another payment attempt. Never release
  // its reservation based on the status of an earlier attempt.
  if (session.status === "open") return "open_unpaid"
  if (session.status !== "expired" && session.status !== "complete") return "provider_unavailable"

  // Stripe may never create an intent for abandoned checkouts. Missing/null
  // is expected there. A present but unexpanded, malformed or unknown intent
  // is inconclusive, as is a payment whose session has not caught up yet.
  if (intent != null) {
    if (!expanded || typeof expanded.id !== "string" || !expanded.id.trim()) return "provider_unavailable"
    if (expanded.status === "canceled") return "payment_failed_cancelled"
    return "async_pending"
  }
  if (session.status === "expired") return "expired_unpaid_cancelled"
  return "async_pending"
}

function supabaseFor(env: ReconcileEnv): SupabaseClient | null {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? ""
  return url && key
    ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    : null
}

/** Retrieves the session with the PaymentIntent expanded, under a hard timeout. */
async function retrieveSession(
  fetchImpl: typeof fetch,
  stripeKey: string,
  sessionId: string,
  timeoutMs: number
): Promise<SessionShape | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent`,
      { headers: { Authorization: `Bearer ${stripeKey}` }, signal: controller.signal }
    )
    if (!response.ok) {
      // 404, 429, 500 alike. A missing session is NOT proof it went unpaid.
      return null
    }
    return (await response.json()) as SessionShape
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reconciles one bounded, claimed batch.
 *
 * Never throws: a reconciliation problem must not surface near payment state,
 * and must not take the email queue down with it. One bad order does not abort
 * the batch.
 *
 * `fulfil` is injected so this module stays free of `server-only` and the
 * Worker can supply the real shared dispatch.
 */
export async function reconcilePendingStripeOrders(
  env: ReconcileEnv,
  options: {
    batchSize?: number
    requestTimeoutMs?: number
    workerId?: string
    fetchImpl?: typeof fetch
    fulfil: (
      orderId: string,
      facts: { paymentIntentId: string | null; chargeId: string | null; receiptUrl: string | null }
    ) => Promise<unknown>
  }
): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    selected: 0,
    fulfilled: 0,
    retried: 0,
    cancelled: 0,
    review: 0,
    failed: 0
  }

  const supabase = supabaseFor(env)
  const stripeKey = env.STRIPE_SECRET_KEY
  const mode = stripeApiMode(env)

  // FAIL CLOSED. An unconfigured Worker is not evidence about any payment, so
  // it claims nothing rather than claiming and then failing every row.
  if (!supabase || !stripeKey || !mode) {
    return result
  }

  const liveMode = mode === "live"
  const workerId = options.workerId ?? `reconcile-${Date.now()}`
  const timeoutMs = Math.max(1_000, options.requestTimeoutMs ?? RECONCILE_DEFAULTS.requestTimeoutMs)
  const batchSize = Math.max(
    1,
    Math.min(options.batchSize ?? RECONCILE_DEFAULTS.batchSize, RECONCILE_DEFAULTS.maxBatch)
  )
  const fetchImpl = options.fetchImpl ?? fetch

  let rows: ClaimRow[] = []
  try {
    const { data, error } = await supabase.rpc("claim_pending_reconciliations", {
      p_worker: workerId,
      p_limit: batchSize,
      p_lease_seconds: RECONCILE_DEFAULTS.leaseSeconds,
      p_min_age_seconds: RECONCILE_DEFAULTS.minAgeSeconds
    })
    if (error || !Array.isArray(data)) throw new Error("claim failed")
    rows = data as ClaimRow[]
  } catch {
    result.failed++
    console.error("reconciliation_claim_failed")
    return result
  }

  result.selected = rows.length
  if (rows.length > 0) {
    console.info("reconciliation_batch", { selected: rows.length })
  }

  for (const row of rows) {
    let outcome: ReconcileOutcome = "provider_unavailable"
    let disposition: "resolved" | "retry" | "review" = "retry"
    let providerStatus = ""
    let failed = false

    try {
      // MODE GUARD, before any network call.
      //
      // A `cs_test_` id under a live key (or the reverse) cannot resolve: the
      // request is a guaranteed `resource_missing`. Skipping it costs nothing
      // and avoids ten outbound failures per row, because a 404 is
      // indistinguishable from a timeout here and is therefore retried.
      //
      // Classified as `mismatch_review` — the SAME outcome a session belonging
      // to another order gets — so it flows through the existing review
      // disposition below. Review, not a silent skip: a live order pointing at
      // a test-mode session is a real data anomaly a human should see, and it
      // stops the retries after ONE attempt instead of ten.
      const modeOk = sessionMatchesMode(row.provider_session_id, liveMode)
      if (!modeOk) {
        console.warn("reconciliation_session_mode_mismatch", {
          order_id: row.order_id,
          live_mode: liveMode
        })
      }

      const session = modeOk
        ? await retrieveSession(fetchImpl, stripeKey, row.provider_session_id, timeoutMs)
        : null
      providerStatus = typeof session?.status === "string" ? session.status : ""

      outcome = !modeOk
        ? "mismatch_review"
        : classifyPendingSession(session, {
        orderId: row.order_id,
        sessionId: row.provider_session_id,
        amountCents: row.expected_amount_cents,
        currency: row.expected_currency,
        liveMode
      })

      if (outcome === "paid_fulfilled" && session) {
        // Re-read OUR order. Every expected amount comes from here, never Stripe.
        const { data: order, error: orderError } = await supabase
          .from("orders")
          .select("id,status,payment_due_cents,total_cents,currency,provider_session_id")
          .eq("id", row.order_id)
          .maybeSingle()

        if (orderError) throw new Error("order read failed")
        const due = order?.payment_due_cents
        const facts = sessionToFacts(session, row.order_id, new Date().toISOString())

        if (!order || !facts || !Number.isSafeInteger(due) || typeof order.currency !== "string") {
          outcome = "malformed_review"
          disposition = "review"
        } else {
          const gate = verifyPaymentFacts(facts, {
            orderId: String(order.id),
            sessionId: order.provider_session_id ?? null,
            paymentDueCents: due,
            currency: order.currency,
            liveMode,
            status: String(order.status)
          })

          if (!gate.ok && gate.reason === "order_not_fulfillable:fulfilled") {
            // The webhook won the race. Nothing to do, and nothing wrong.
            outcome = "already_fulfilled"
            disposition = "resolved"
          } else if (!gate.ok) {
            outcome = "mismatch_review"
            disposition = "review"
          } else {
            // THE RECOVERY. Same shared dispatch the webhook uses.
            await options.fulfil(row.order_id, {
              paymentIntentId: facts.paymentIntentId,
              chargeId: facts.chargeId,
              receiptUrl: null
            })
            outcome = "paid_fulfilled"
            disposition = "resolved"
            result.fulfilled++
          }
        }
      } else if (outcome === "expired_unpaid_cancelled" || outcome === "payment_failed_cancelled") {
        // The ONLY branch that cancels, and only on the provider's word that no
        // money was collected. Releases the exact reservation, idempotently.
        const { data, error } = await supabase.rpc("cancel_reconciled_unpaid_order", {
          p_order_id: row.order_id,
          p_reason: `reconciled_${outcome}`
        })
        // The RPC also returns false when another transaction won the race.
        // Never claim a release without a single positive acknowledgement.
        if (error || !Array.isArray(data) || data.length !== 1 || data[0]?.cancelled !== true) {
          throw new Error("cancellation unconfirmed")
        }
        disposition = "resolved"
        result.cancelled++
      } else if (outcome === "mismatch_review") {
        disposition = "review"
      } else {
        // async_pending, open_unpaid, provider_unavailable: hold and retry.
        disposition = "retry"
      }
    } catch {
      // An RPC failure can leave the final state unknown. Retry idempotently.
      outcome = "provider_unavailable"
      disposition = "retry"
      failed = true
      result.failed++
    }

    try {
      const { data, error } = await supabase.rpc("finish_pending_reconciliation", {
        p_order_id: row.order_id,
        p_disposition: disposition,
        p_outcome: outcome,
        p_provider_status: providerStatus,
        p_diagnostic: outcome,
        p_max_attempts: RECONCILE_DEFAULTS.maxAttempts
      })
      const finished = Array.isArray(data) && data.length === 1 ? data[0] : null
      if (error || !finished || (finished.disposition !== disposition &&
        !(disposition === "retry" && finished.disposition === "review"))) {
        throw new Error("finish unconfirmed")
      }
      disposition = finished.disposition
      if (disposition === "review") {
        result.review++
      } else if (disposition === "retry") {
        result.retried++
      }
    } catch {
      // The lease expires on its own. Do not log an unconfirmed disposition.
      if (!failed) result.failed++
      console.error("reconciliation_finish_failed")
      continue
    }

    // Safe summary only: an order id, a category, and the retry/review status.
    console.info("reconciliation_order", {
      order: row.order_id,
      outcome,
      disposition
    })
  }

  if (result.selected > 0) {
    console.info("reconciliation_batch_done", result)
  }

  return result
}
