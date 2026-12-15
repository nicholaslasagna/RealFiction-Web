// POST /api/store/gift-cards/checkout
//
// The only way to start a gift-card purchase.
//
// DELIBERATELY NOT PART OF ORDINARY CHECKOUT
// ==========================================
// `/api/store/checkout` resolves a cart of Minecraft products, may apply store
// credit, delivers to a verified Minecraft account, and lets Stripe offer whatever
// payment methods the account has enabled. Every one of those is wrong for
// stored value:
//
//   * store credit buying stored value is a laundering loop;
//   * a gift card has no Minecraft recipient, it has an EMAIL recipient;
//   * several dynamic payment methods prohibit prepaid stored value outright.
//
// Sharing the route would mean each of those rules living as a conditional
// inside a flow whose default is the opposite. So this is its own entry point,
// and `rejectUnsellableProducts` keeps gift-card slugs out of the ordinary one.
//
// Only the creator can release its claim before a link exists. After Stripe
// returns a session, uncertain writes leave the pending order intact.

import { getAuthenticatedUser } from "@/lib/supabase/server"
import { CHECKOUT_ATTEMPT_TTL_SECONDS, isAttemptActive, isSessionReusable } from "@/lib/checkout-guard"
import { paidCheckoutError } from "@/lib/store/purchase-eligibility"
import { safeJsonError } from "@/lib/security"
import { checkSameOrigin } from "@/lib/auth/same-origin"
import {
  attachCheckoutAttemptOrder,
  attachCheckoutSession,
  attachProviderSession,
  cancelOrder,
  claimCheckoutAttempt,
  closeCheckoutAttempt,
  createPendingOrder,
  CheckoutGuardUnavailableError,
  resolveCheckoutLines
} from "@/lib/store-server"
import { isGiftCardCryptoConfigured } from "@/lib/gift-card/crypto"
import { isStripeConfigured } from "@/lib/payment-readiness"
import {
  GIFT_CARD_UNAVAILABLE,
  evaluateGiftCardAvailability,
  parseGiftCardCheckout
} from "@/lib/gift-card/checkout-policy"
import { createGiftCardCheckoutSession } from "@/lib/gift-card/stripe-request"
import {
  ABUSE_BLOCKED_MESSAGE,
  ABUSE_UNAVAILABLE_MESSAGE,
  AbuseControlsUnavailableError,
  evaluateGiftCardPurchase,
  resolveSubjects
} from "@/lib/abuse/guard"

export const dynamic = "force-dynamic"

function siteUrl() {
  return process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://realfiction.live"
}

function conflict(code: string, error: string) {
  return Response.json({ code, error }, { status: 409 })
}

function validStripeLink(value: string | null) {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.origin === "https://checkout.stripe.com" && !url.username && !url.password
  } catch {
    return false
  }
}

export async function POST(request: Request) {
  // Same-origin boundary for a browser-session mutation. SameSite=Lax
  // already blocks CSRF today, but that is a library default this
  // application does not control. See lib/auth/same-origin.ts.
  const sameOrigin = checkSameOrigin(request)
  if (!sameOrigin.ok) {
    console.warn("cross_origin_mutation_rejected", { route: "store/gift-cards/checkout", reason: sameOrigin.reason })
    return safeJsonError("Something in your request does not look right.", 403)
  }

  // ---- Gate first. Nothing below runs if gift cards are not fully ready. ----
  const availability = evaluateGiftCardAvailability(process.env, {
    stripeConfigured: isStripeConfigured(process.env, request.url),
    cryptoConfigured: isGiftCardCryptoConfigured(process.env)
  })

  if (!availability.available) {
    // The REASON goes to the server log for the operator; the customer gets one
    // flat message. "GIFT_CARD_CLAIM_PEPPER is unset" helps an attacker and
    // helps no customer.
    console.warn("gift_card_checkout_unavailable", { reason: availability.reason })
    return safeJsonError(GIFT_CARD_UNAVAILABLE.message, GIFT_CARD_UNAVAILABLE.status)
  }

  const user = await getAuthenticatedUser().catch(() => null)
  if (!user) {
    return safeJsonError("Please sign in to buy a gift card.", 401)
  }

  const verifiedAt =
    (user as { email_confirmed_at?: string | null }).email_confirmed_at ??
    (user as { confirmed_at?: string | null }).confirmed_at ??
    null

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return safeJsonError("Something in your request does not look right.", 400)
  }

  // All input validation, in one pure function. The result carries the face
  // value read from OUR denomination table — the request never names a price.
  const parsed = parseGiftCardCheckout(payload as Record<string, unknown>, {
    verifiedEmail: verifiedAt && user.email ? user.email : null
  })

  if (!parsed.ok) {
    return safeJsonError(parsed.rejection.message, parsed.rejection.status)
  }

  const eligibilityError = paidCheckoutError(request)
  if (eligibilityError) return safeJsonError(eligibilityError, 403)

  const intent = parsed.intent

  // Reject the ordinary-checkout shapes outright rather than ignoring them. A
  // client sending `applyStoreCredit` or `giftRecipient` has misunderstood what
  // this endpoint is, and silently dropping the field would hide that.
  const raw = payload as Record<string, unknown>
  for (const forbidden of ["applyStoreCredit", "giftRecipient", "items", "provider", "couponCode", "quantity"]) {
    if (raw[forbidden] !== undefined) {
      return safeJsonError("Something in your request does not look right.", 400)
    }
  }

  // ---- Velocity. Before the order, the reservation, and Stripe. -----------
  // A refusal here leaves nothing to clean up, and the attempt is still counted,
  // so hammering the endpoint makes the next decision stricter rather than
  // resetting anything.
  //
  // FAILS CLOSED. If the controls cannot decide — unconfigured pepper, database
  // down, unrecognised answer — this returns 503 and stops. Selling stored value
  // with the velocity limits, the value ceilings, and the recipient checks all
  // silently off is not an acceptable degraded mode.
  let velocity: { decision: string; rule: string | null }
  try {
    const subjects = await resolveSubjects({
      actor: user.id,
      request,
      email: user.email,
      recipientEmail: intent.recipientEmail
    })
    velocity = await evaluateGiftCardPurchase(subjects, intent.faceValueCents)
  } catch (error) {
    if (error instanceof AbuseControlsUnavailableError) {
      // Nothing exists yet: no order, no attempt claim, no Stripe session.
      console.error("gift_card_checkout_controls_unavailable", { reason: error.reason })
      return safeJsonError(ABUSE_UNAVAILABLE_MESSAGE, 503)
    }
    throw error
  }

  if (velocity.decision === "block") {
    // One flat message. Naming the rule, the count, or the window would hand
    // over the thresholds, and a 429 with a Retry-After would leak the window
    // just as effectively.
    console.warn("gift_card_checkout_blocked", { rule: velocity.rule, actor: user.id })
    return safeJsonError(ABUSE_BLOCKED_MESSAGE, 403)
  }
  // `review` proceeds: the customer buys, and a human looks afterwards. Blocking
  // a real customer over a soft signal is the worse error.

  let attemptClaimId: string | null = null
  let orderId: string | null = null
  let sessionCreated = false

  try {
    // ---- The authoritative product row. -----------------------------------
    // Resolved from the database, not from the catalog constant: if the row is
    // inactive (which it is until an operator enables gift cards) this throws
    // and nothing has been created.
    const lines = await resolveCheckoutLines({ items: [{ productId: intent.slug, quantity: 1 }] } as never)

    if (lines.length !== 1 || lines[0].quantity !== 1) {
      return safeJsonError("Gift cards are bought one at a time.", 400)
    }

    const product = lines[0].product
    if (product.category !== "gift_cards") {
      // The slug passed our denomination table but resolved to something else.
      return safeJsonError("Something in your request does not look right.", 400)
    }

    // The price the customer pays comes from the PRODUCT ROW, and must agree
    // with our table. A disagreement means the database and the code have
    // drifted, which is a stop-everything condition, not a rounding question.
    if (product.price_cents !== intent.faceValueCents) {
      console.error("gift_card_price_drift", {
        slug: intent.slug,
        product_cents: product.price_cents,
        catalog_cents: intent.faceValueCents
      })
      return safeJsonError(GIFT_CARD_UNAVAILABLE.message, 503)
    }

    // ---- Bounded attempt, so a double-click cannot become two orders. ------
    // Include all normalized delivery details without copying private email
    // addresses or messages to the attempt table. JSON keeps fields unambiguous.
    const bytes = new TextEncoder().encode(JSON.stringify([
      user.id, user.email, intent.slug, intent.faceValueCents, intent.recipientEmail,
      intent.sendToSelf, intent.senderName, intent.message
    ]))
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
    const fingerprint = "giftcard:" + Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")

    // Keep the lock slightly longer than the one-hour Stripe session so a
    // second tab cannot create a new checkout while the first is still payable.
    const attempt = await claimCheckoutAttempt(
      user.id, intent.checkoutAttemptId, fingerprint, CHECKOUT_ATTEMPT_TTL_SECONDS + 300
    )
    const expired = () => conflict("checkout_attempt_expired", "This checkout has ended. Check your orders before starting again.")
    if (attempt.storedFingerprint !== fingerprint) {
      return conflict("attempt_cart_mismatch", "Your gift card details changed. Please start again.")
    }
    if (!attempt.existingOrderId && !isAttemptActive(attempt, Date.now())) return expired()

    // Only the transaction that inserted the claim can start an order. A
    // resumed row with no order yet is a concurrent creator, not a free slot.
    if (attempt.status !== "new") {
      const pending = () => conflict("checkout_already_in_progress", "Checkout is already starting. Please try again shortly.")
      if (!["resumed", "active_elsewhere", "closed"].includes(attempt.status)) return pending()
      if (!attempt.existingOrderId) return pending()

      const { getSupabaseServiceRoleClient } = await import("@/lib/supabase/service-role")
      const { data: order, error } = await getSupabaseServiceRoleClient()
        .from("orders")
        .select("status,user_id,provider,provider_session_id,payment_due_cents,currency")
        .eq("id", attempt.existingOrderId)
        .maybeSingle()
      if (error || !order || order.user_id !== user.id || order.provider !== "stripe" ||
          order.payment_due_cents !== intent.faceValueCents || order.currency !== "USD") {
        throw new CheckoutGuardUnavailableError("gift_card_order_binding")
      }
      if (order.status === "paid" || order.status === "fulfilled") {
        return conflict("checkout_completed", "This gift card was already purchased. Check your orders.")
      }
      if (order.status !== "pending" || !isAttemptActive(attempt, Date.now())) return expired()
      const session = { id: attempt.sessionId, url: attempt.sessionUrl, expiresAt: attempt.sessionExpiresAt }
      if (session.expiresAt && Date.parse(session.expiresAt) <= Date.now()) {
        return expired()
      }
      if (!isSessionReusable(session, Date.now()) || !validStripeLink(session.url) ||
          session.id !== order.provider_session_id) return pending()

      return Response.json({ checkoutUrl: session.url, orderId: attempt.existingOrderId, reused: true })
    }
    if (attempt.existingOrderId || attempt.sessionId || attempt.sessionUrl || attempt.sessionExpiresAt) {
      throw new CheckoutGuardUnavailableError("gift_card_claim_state")
    }
    attemptClaimId = attempt.claimId

    // ---- The new claim owns order creation. --------------------------------
    orderId = await createPendingOrder(
      { items: [{ productId: intent.slug, quantity: 1 }] } as never,
      lines,
      user,
      {
        // A gift card has no Minecraft delivery target: RealCore never sees it.
        minecraftUsername: null,
        minecraftUuid: null,
        giftRecipient: null,
        isGift: false,
        source: "gift_card_checkout",
        provider: "stripe",
        // Stored value is never bought with stored value.
        storeCreditCents: 0,
        paymentDueCents: intent.faceValueCents,
        discountCents: 0,
        buyerEmail: user.email as string
      }
    )

    await attachCheckoutAttemptOrder(attempt.claimId, orderId)

    // The recipient, sender name, and message are snapshotted on the ORDER, so
    // issuance reads them from our own record rather than from anything the
    // client sends later.
    await persistGiftDetails(orderId, intent)

    // ---- Stripe. -----------------------------------------------------------
    const session = await createGiftCardCheckoutSession(
      {
        orderId,
        slug: intent.slug,
        faceValueCents: intent.faceValueCents,
        buyerEmail: user.email as string,
        publicRefHint: orderId.slice(0, 8)
      },
      siteUrl()
    )

    sessionCreated = true
    if (!session.providerSessionId || !validStripeLink(session.checkoutUrl) ||
        !isSessionReusable({ id: session.providerSessionId, url: session.checkoutUrl, expiresAt: session.sessionExpiresAt }, Date.now())) {
      throw new CheckoutGuardUnavailableError("gift_card_session_invalid")
    }

    // Bind the order for reconciliation before publishing a link to retries.
    // Once Stripe has issued a session, an ambiguous write must never cancel
    // an order another request could already be paying.
    await attachProviderSession(orderId, session.providerSessionId)
    const attached = await attachCheckoutSession({
      claimId: attempt.claimId,
      sessionId: session.providerSessionId,
      sessionUrl: session.checkoutUrl,
      sessionExpiresAt: session.sessionExpiresAt
    })
    if (!attached) throw new CheckoutGuardUnavailableError("gift_card_session_conflict")

    console.info("gift_card_checkout_created", { order_id: orderId, slug: intent.slug })

    return Response.json({ checkoutUrl: session.checkoutUrl, orderId })
  } catch (error) {
    // Never close another caller’s claim, or one with a possibly published link.
    if (!sessionCreated && orderId) {
      await cancelOrder(orderId).catch(() => undefined)
    }
    if (!sessionCreated && attemptClaimId) {
      await closeCheckoutAttempt(attemptClaimId, "gift_card_checkout_failed").catch(() => undefined)
    }

    if (sessionCreated) {
      console.error("gift_card_checkout_attachment_unconfirmed")
      return safeJsonError("We could not confirm checkout. Check your orders and retry shortly.", 503)
    }

    if (error instanceof CheckoutGuardUnavailableError) {
      console.error("gift_card_checkout_guard_unavailable", { guard: error.guard })
      return safeJsonError("Checkout is temporarily unavailable. Nothing has been charged.", 503)
    }

    // The message is never surfaced: it can carry a Stripe error shape.
    console.error("gift_card_checkout_failed")
    return safeJsonError("We could not start that checkout. Nothing has been charged.", 502)
  }
}

/**
 * Snapshots the gift details onto the order.
 *
 * Kept out of `createPendingOrder` so the ordinary checkout path is untouched.
 * Issuance reads these back — never a later client request — so a customer
 * cannot redirect somebody else's paid card by replaying a webhook.
 */
async function persistGiftDetails(
  orderId: string,
  intent: { recipientEmail: string; senderName: string; message: string; sendToSelf: boolean }
) {
  const { getSupabaseServiceRoleClient } = await import("@/lib/supabase/service-role")
  const supabase = getSupabaseServiceRoleClient()

  const { data: existing, error: readError } = await supabase
    .from("orders")
    .select("metadata")
    .eq("id", orderId)
    .maybeSingle()

  if (readError) throw new Error("Could not read the order.")

  const metadata = {
    ...((existing?.metadata as Record<string, unknown>) ?? {}),
    order_kind: "gift_card",
    gift_recipient_email: intent.recipientEmail,
    gift_sender_name: intent.senderName,
    gift_message: intent.message,
    gift_sent_to_self: intent.sendToSelf
  }

  const { error } = await supabase.from("orders").update({ metadata }).eq("id", orderId)
  if (error) {
    // Without the recipient, issuance cannot deliver the card. Fail the whole
    // checkout rather than take money for something undeliverable.
    throw new Error("Could not record gift card details.")
  }
}
