// Custom OpenNext worker entry.
//
// wrangler.toml points `main` at worker/index.ts, so this file is the deployed
// entry point: it must forward fetch to the generated OpenNext handler, expose
// scheduled(), re-export every Durable Object OpenNext generates, and track its
// processing with ctx.waitUntil.
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { withCheckoutCountry } from "../worker/checkout-country.ts"
import { withCustomerRedirect } from "./customer-redirect.ts"

const repoRoot = path.resolve(import.meta.dirname, "..")
const workerSource = readFileSync(path.join(repoRoot, "worker", "index.ts"), "utf8")
const wrangler = readFileSync(path.join(repoRoot, "wrangler.toml"), "utf8")

test("wrangler points at the custom entry and schedules the drain", () => {
  assert.match(wrangler, /^main\s*=\s*"worker\/index\.ts"$/m)
  assert.match(wrangler, /\[triggers\]/)
  assert.match(wrangler, /crons\s*=\s*\["\*\/5 \* \* \* \*"\]/)
})

test("the entry forwards fetch to the generated OpenNext handler", () => {
  assert.match(workerSource, /import openNextWorker from "\.\.\/\.open-next\/worker\.js"/)
  assert.match(workerSource, /import \{ withCustomerRedirect \} from "\.\.\/lib\/customer-redirect"/)
  assert.match(workerSource, /fetch:\s*withCustomerRedirect\(withCheckoutCountry\(openNextWorker\.fetch\)\)/)
})

test("the entry exposes scheduled() and passes runtime env explicitly", () => {
  assert.match(workerSource, /async scheduled\(/)
  // process.env is not populated in a scheduled invocation, so env must flow in.
  assert.match(workerSource, /runScheduledJobs\(controller, env, ctx/)
})

// The waitUntil registration and failure isolation are EXECUTED in
// lib/worker-scheduled.test.ts.

// The generated worker is BUILD OUTPUT, absent in a fresh checkout. These two
// assertions are only meaningful once `npm run build:cloudflare` has run, so
// they skip explicitly rather than failing a clean `npm ci && npm test`.
const generatedWorker = path.join(repoRoot, ".open-next", "worker.js")
const built = existsSync(generatedWorker)
const skipUnbuilt = built ? false : "requires `npm run build:cloudflare` output"

test("every Durable Object OpenNext generates is re-exported", { skip: skipUnbuilt }, () => {
  // Missing one silently breaks the deployment's cache/queue bindings.
  const generated = readFileSync(generatedWorker, "utf8")
  const exported = [...generated.matchAll(/export\s*\{\s*(\w+)\s*\}/g)].map((match) => match[1])

  assert.ok(exported.length > 0, "expected the generated worker to export Durable Objects")
  for (const name of exported) {
    assert.match(
      workerSource,
      new RegExp(`\\b${name}\\b`),
      `worker/index.ts must re-export ${name}`
    )
  }
})

test("the build output contains the custom worker entry's dependencies", { skip: skipUnbuilt }, () => {
  // The generated worker must exist for the custom entry to import it.
  assert.ok(readFileSync(generatedWorker, "utf8").length > 0)
})

const www = "https://www.realfiction.live"
const apex = "https://realfiction.live"

test("www customer GET and HEAD land on the trusted origin with the original query", async () => {
  const fetch = withCustomerRedirect(async () => assert.fail("customer request reached OpenNext"))
  const query = "?checkout=success&item=1&item=2&space=a%20b+%2B&next=//other.example"
  for (const method of ["GET", "HEAD"]) {
    for (const page of ["/", "/store", "/store/", "/account", "/account/settings", "/updates/event-1", "/gift-cards/claim"]) {
      const request = new Request(www + page + query, {
        method,
        headers: { host: "other.example", "x-forwarded-host": "other.example" }
      })
      const response = await fetch(request, {}, {})
      assert.equal(response.status, 307)
      assert.equal(response.headers.get("location"), apex + page + query)
      assert.match(response.headers.get("cache-control")!, /no-store/)
      assert.equal(response.headers.get("referrer-policy"), "no-referrer")
      assert.equal(response.body, null)
      assert.equal(request.url, www + page + query)
    }
  }
  const insecure = await fetch(new Request("http://www.realfiction.live/store"), {}, {})
  assert.equal(insecure.headers.get("location"), apex + "/store")
})

test("www leaves callbacks, APIs, private routes and non-page requests to OpenNext unchanged", async () => {
  const env = {}
  const ctx = {}
  const forwarded = new Response("OpenNext")
  const requests = [
    ...["POST", "PUT", "PATCH", "DELETE", "OPTIONS"].map(method =>
      new Request(www + "/store", { method, body: "untouched" })
    ),
    ...[
      "/api/store/checkout", "/api/webhooks/stripe", "/api/auth/callback?code=test",
      "/auth/callback", "/account/reset-password", "/account/?code=test",
      "/account?%63ode=test", "/account?token_hash=test&type=signup", "/?error=expired",
      "/account?error_description=test", "/account?access_token=test", "/account?state=test",
      "/admin/announcements", "/dev/preview/store", "/_next/static/main.js",
      "//other.example", "/store//other.example", "/store%2F..%2Fapi", "/unknown"
    ].map(page => new Request(www + page)),
    new Request(www + "/api/webhooks/stripe", { method: "POST", body: "signed payload" }),
    new Request(www + "/account/reset-password?code=test", { method: "HEAD" }),
    ...[apex, www + ".example", www + ":8443", "https://shop.realfiction.live"].map(origin =>
      new Request(origin + "/store", { headers: { host: "www.realfiction.live", "x-forwarded-host": "www.realfiction.live" } })
    )
  ]

  for (const request of requests) {
    const fetch = withCustomerRedirect(async (received, runtimeEnv, context) => {
      assert.equal(received, request)
      assert.equal(received.bodyUsed, false)
      assert.equal(runtimeEnv, env)
      assert.equal(context, ctx)
      return forwarded
    })
    assert.equal(await fetch(request, env, ctx), forwarded, request.url)
  }
})

function checkoutRequest(pathname: string, country?: string | null) {
  const request = new Request("https://example.invalid" + pathname, {
    method: "POST",
    headers: [
      ["host", "example.invalid"],
      ["content-type", "application/json"],
      ["X-Rf-Checkout-Country", "US"],
      ["x-rf-checkout-country", "CA"],
      ["cf-ipcountry", "US"],
      ["x-vercel-ip-country", "US"],
      ["x-middleware-request-x-rf-checkout-country", "US"]
    ],
    body: "{}"
  })
  if (country !== undefined) Object.defineProperty(request, "cf", { value: { country } })
  return request
}

test("OpenNext receives a single runtime-only checkout country independently of URL normalization", async () => {
  const env = {}
  const ctx = {}
  for (const country of ["US", "CA", "us", "T1", "XX", "", null, undefined]) {
    const fetch = withCustomerRedirect(withCheckoutCountry(async (received, runtimeEnv, context) => {
      assert.equal(received.headers.get("x-rf-checkout-country"), country === "US" ? "US" : "XX")
      assert.equal(received.headers.has("x-middleware-request-x-rf-checkout-country"), false)
      assert.equal(runtimeEnv, env)
      assert.equal(context, ctx)
      assert.equal(received.method, "POST")
      assert.equal(received.bodyUsed, false)
      assert.equal(await received.text(), "{}")
      return new Response(null, { status: 204 })
    }))
    for (const route of ["/api/store/checkout", "/api/store/gift-cards/checkout/", "/api//store/checkout", "/api/other/../store/checkout?country=US", "/api/store/%63heckout"]) {
      assert.equal((await fetch(checkoutRequest(route, country), env, ctx)).status, 204)
    }
  }
})

test("country tagging passes through signed bytes and non-payment requests outside the US", async () => {
  const bytes = new Uint8Array([0, 13, 10, 0xc3, 0xa9, 0xff, 10])
  for (const route of ["/api/webhooks/stripe", "/api/plugin/rewards/poll", "/api/gift-cards/claim"]) {
    const request = new Request(apex + route, {
      method: "POST", headers: { "stripe-signature": "signed", "content-type": "application/octet-stream" }, body: bytes
    })
    const fetch = withCheckoutCountry(async received => {
      assert.equal(received.url, request.url)
      assert.equal(received.headers.get("x-rf-checkout-country"), "XX")
      assert.equal(received.headers.get("stripe-signature"), "signed")
      assert.equal(received.bodyUsed, false)
      assert.deepEqual(new Uint8Array(await received.arrayBuffer()), bytes)
      return new Response(null, { status: 204 })
    })
    assert.equal((await fetch(request, {}, {})).status, 204)
  }
})

// Exercise the generated adapter through the NextRequest boundary only.
// The generated runtime installs global shims, so keep this last in this test file.
test("OpenNext middleware preserves the trusted country for both Next.js checkout routes", { skip: skipUnbuilt }, async () => {
  const { handler } = await import("../.open-next/middleware/handler.mjs")
  const { runWithCloudflareRequestContext } = await import("../.open-next/cloudflare/init.js")
  const { NextRequest } = await import("next/server.js")
  const ctx = { waitUntil() {} }
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => assert.fail("unexpected network access")
    for (const country of ["US", "GB", undefined]) {
      const fetch = withCheckoutCountry(async (request, env, context) => {
        const routed = await runWithCloudflareRequestContext(request, env, context, () => handler(request, env, context))
        assert.ok(routed instanceof Request)
        const next = new NextRequest(routed)
        assert.equal(next.headers.get("x-rf-checkout-country"), country === "US" ? "US" : "XX")
        assert.equal(await next.text(), "{}")
        return new Response(null, { status: 204 })
      })
      for (const route of ["/api/store/checkout", "/api/store/gift-cards/checkout"]) {
        assert.equal((await fetch(checkoutRequest(route, country), {}, ctx)).status, 204)
      }
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})
