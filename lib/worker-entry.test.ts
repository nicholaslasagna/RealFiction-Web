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
  assert.match(workerSource, /fetch:\s*withCustomerRedirect\(openNextWorker\.fetch\)/)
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
