// Server-side configuration checks. A matching prefix cannot prove account
// ownership, restricted-key permissions or a working webhook destination.
import { isPayPalAllowed } from "./checkout-guard"
import { resolveStripeEnvironment, type StripeEnvironment } from "./stripe-events"

type ReadinessEnv = {
  STRIPE_SECRET_KEY?: string
  STRIPE_ENVIRONMENT?: string
  STRIPE_WEBHOOK_SECRET?: string
  PAYPAL_CLIENT_ID?: string
  PAYPAL_CLIENT_SECRET?: string
  PAYPAL_WEBHOOK_ID?: string
  PAYPAL_ENVIRONMENT?: string
  NEXT_PUBLIC_SITE_URL?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  [key: string]: string | undefined
}

// An authenticated pull can recover an existing payment during a webhook
// outage. Only the API key and its explicit mode are needed for that purpose.
export function stripeApiMode(env: ReadinessEnv): StripeEnvironment | null {
  const mode = resolveStripeEnvironment(env.STRIPE_ENVIRONMENT)
  const key = /^(?:sk|rk)_(live|test)_[a-zA-Z0-9][a-zA-Z0-9_-]*$/.exec(env.STRIPE_SECRET_KEY ?? "")
  return key?.[1] === mode ? mode : null
}

// The Checkout Session builders default to the public website when the site
// URL is absent. Test sales therefore require an explicit non-public URL.
function permitsTestCheckout(value: string | undefined): boolean {
  if (!value) return false
  try {
    const url = new URL(value)
    const hostname = url.hostname.replace(/\.+$/, "")
    return (url.protocol === "http:" || url.protocol === "https:") &&
      hostname !== "realfiction.live" && hostname !== "www.realfiction.live"
  } catch {
    return false
  }
}

export function isStripeConfigured(env: ReadinessEnv = process.env, requestUrl?: string): boolean {
  const mode = stripeApiMode(env)
  if (!mode) return false
  // Check both independently so a public request cannot use test credentials
  // even when the deployment accidentally points its return URLs at staging.
  if (mode === "test" && (!permitsTestCheckout(env.NEXT_PUBLIC_SITE_URL) ||
    (requestUrl !== undefined && !permitsTestCheckout(requestUrl)))) {
    return false
  }
  // Signing secrets do not encode their mode. Stripe signature verification
  // and the event's livemode check remain mandatory on every delivery.
  return /^whsec_[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(env.STRIPE_WEBHOOK_SECRET ?? "")
}

export function isPayPalConfigured(env: ReadinessEnv = process.env): boolean {
  return isPayPalAllowed(env) &&
    [env.PAYPAL_CLIENT_ID, env.PAYPAL_CLIENT_SECRET, env.PAYPAL_WEBHOOK_ID]
      .every(value => Boolean(value && !/\s/.test(value)))
}

export type PaymentReadiness = {
  stripe: boolean
  paypal: boolean
  hasSiteUrl: boolean
  hasSupabaseUrl: boolean
  hasServiceRole: boolean
}

/**
 * Boolean-only snapshot of payment/checkout readiness, safe to log.
 *
 * Contains presence flags only — never any secret value. Use this to confirm,
 * from server logs, that Stripe is ready even when PayPal is not configured,
 * and that the Supabase service-role / site URL needed by the checkout flow are
 * present at request time.
 */
export function paymentReadiness(env: ReadinessEnv = process.env): PaymentReadiness {
  return {
    stripe: isStripeConfigured(env),
    paypal: isPayPalConfigured(env),
    hasSiteUrl: Boolean(env.NEXT_PUBLIC_SITE_URL),
    hasSupabaseUrl: Boolean(env.SUPABASE_URL),
    hasServiceRole: Boolean(env.SUPABASE_SERVICE_ROLE_KEY)
  }
}
