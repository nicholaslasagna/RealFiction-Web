// Provider readiness checks use synthetic values only.
import assert from "node:assert/strict"
import { register } from "node:module"
import { test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
const { isPayPalConfigured, isStripeConfigured, paymentReadiness, stripeApiMode } = await import("./payment-readiness.ts")

const stripe = {
  STRIPE_ENVIRONMENT: "live",
  STRIPE_SECRET_KEY: "sk_live_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_fixture"
}
const paypal = {
  PAYPAL_ENVIRONMENT: "live",
  PAYPAL_CLIENT_ID: "paypal-client-id",
  PAYPAL_CLIENT_SECRET: "paypal-client-secret",
  PAYPAL_WEBHOOK_ID: "paypal-webhook-id"
}

test("a server key must match an explicit Stripe mode", () => {
  for (const mode of ["live", "test"]) {
    for (const kind of ["sk", "rk"]) {
      const env = { ...stripe, NEXT_PUBLIC_SITE_URL: "http://localhost:3000", STRIPE_SECRET_KEY: [kind, mode, "fixture"].join("_"), STRIPE_ENVIRONMENT: mode }
      assert.equal(stripeApiMode(env), mode)
      assert.equal(isStripeConfigured(env), true)
      assert.equal(isStripeConfigured({ ...env, STRIPE_ENVIRONMENT: mode.toUpperCase() + " " }), true)
      for (const other of ["", "production", undefined, mode === "live" ? "test" : "live"]) {
        const broken = { ...env, STRIPE_ENVIRONMENT: other }
        assert.equal(isStripeConfigured(broken), false)
        assert.equal(stripeApiMode(broken), null)
      }
    }
  }
})

test("production site and request hosts each prevent new test sessions, without changing recovery mode", () => {
  const local = "http://localhost:3000"
  const sandbox = { ...stripe, STRIPE_ENVIRONMENT: "test", STRIPE_SECRET_KEY: "rk_test_fixture", NEXT_PUBLIC_SITE_URL: local }
  assert.equal(isStripeConfigured(sandbox, local + "/api/store/checkout"), true)
  for (const url of ["https://realfiction.live", "https://www.realfiction.live/checkout", "https://REALFICTION.live.:443/"]) {
    const env = { ...sandbox, NEXT_PUBLIC_SITE_URL: url }
    assert.equal(isStripeConfigured(env), false)
    assert.equal(isStripeConfigured(env, local), false)
    assert.equal(isStripeConfigured(sandbox, url), false)
    assert.equal(isStripeConfigured({ ...stripe, NEXT_PUBLIC_SITE_URL: url }, url), true)
    assert.equal(stripeApiMode(env), "test")
  }
  for (const url of [undefined, "", "not a URL", "file:///tmp"]) {
    assert.equal(isStripeConfigured({ ...sandbox, NEXT_PUBLIC_SITE_URL: url }), false)
  }
})

test("reject missing, incomplete, public and malformed API keys", () => {
  for (const key of [undefined, "", " ", "sk_live_", "rk_live_", "pk_live_fixture", "whsec_x", "sk_live_a b", " sk_live_x", "sk_live_x\n"]) {
    assert.equal(isStripeConfigured({ ...stripe, STRIPE_SECRET_KEY: key }), false)
  }
})

test("missing or malformed signing secret blocks sales while authenticated recovery remains available", () => {
  for (const secret of [undefined, " ", "whsec_", "whsec_x ", "whsec_bad value", stripe.STRIPE_SECRET_KEY]) {
    const env = { ...stripe, STRIPE_WEBHOOK_SECRET: secret }
    assert.equal(isStripeConfigured(env), false)
    assert.equal(stripeApiMode(env), "live")
  }
})

test("PayPal requires its existing live opt-in, both client credentials and webhook ID", () => {
  assert.equal(isPayPalConfigured(paypal), true)
  for (const key of Object.keys(paypal)) {
    for (const invalid of [undefined, "", " ", "bad value"]) {
      assert.equal(isPayPalConfigured({ ...paypal, [key]: invalid }), false)
    }
  }
  assert.equal(isPayPalConfigured({ ...paypal, PAYPAL_ENVIRONMENT: "sandbox" }), false)
})

test("one incomplete provider leaves the other available", () => {
  assert.equal(isStripeConfigured(paypal), false)
  assert.equal(isPayPalConfigured(stripe), false)
  assert.equal(isStripeConfigured({ ...stripe, PAYPAL_ENVIRONMENT: "sandbox" }), true)
  assert.equal(isPayPalConfigured({ ...paypal, STRIPE_SECRET_KEY: "bad" }), true)
})

test("nothing configured -> both providers not ready", () => {
  const readiness = paymentReadiness({})
  assert.equal(readiness.stripe, false)
  assert.equal(readiness.paypal, false)
})

test("readiness snapshot is booleans only and never leaks secret values", () => {
  const env = {
    ...stripe,
    ...paypal,
    NEXT_PUBLIC_SITE_URL: "https://realfiction.live",
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-value"
  }
  const readiness = paymentReadiness(env)

  for (const value of Object.values(readiness)) {
    assert.equal(typeof value, "boolean")
  }
  assert.deepEqual(readiness, {
    stripe: true,
    paypal: true,
    hasSiteUrl: true,
    hasSupabaseUrl: true,
    hasServiceRole: true
  })

  const serialized = JSON.stringify(readiness)
  assert.equal(serialized.includes(stripe.STRIPE_SECRET_KEY), false)
  assert.equal(serialized.includes(stripe.STRIPE_WEBHOOK_SECRET), false)
  assert.equal(serialized.includes("service-role-secret-value"), false)
  assert.equal(serialized.includes("paypal-client-secret"), false)
})
