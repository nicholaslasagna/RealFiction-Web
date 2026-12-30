import assert from "node:assert/strict"
import { test } from "node:test"
import { createBrowserClient } from "@supabase/ssr"
import { completeAccountMail, requestAccountMail } from "./auth-mail.ts"

const origin = "https://realfiction.live"
const address = "player@example.test"
const reset = "/account/reset-password"

// Exercise the installed SSR client's PKCE and cookie handling. No real users,
// messages, or Supabase endpoints are involved.
function fixture() {
  const jar = new Map<string, string>()
  const calls: { path: string; body: any; redirect: string | null }[] = []
  const client = () => createBrowserClient("https://local.example.test", "test-key", {
    isSingleton: false,
    cookies: {
      getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
      setAll: entries => entries.forEach(({ name, value }) => value ? jar.set(name, value) : jar.delete(name))
    },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const path = url.pathname.replace("/auth/v1", "")
        const body = JSON.parse(String(init?.body ?? "{}"))
        calls.push({ path, body, redirect: url.searchParams.get("redirect_to") })
        if (body.auth_code === "expired" || body.gotrue_meta_security?.captcha_token === "invalid") {
          return Response.json({ message: "rejected" }, { status: 400 })
        }
        const user = { id: "player", email: address }
        if (path === "/token") {
          return Response.json({
            access_token: body.auth_code || "other",
            refresh_token: "fixture", expires_in: 3600, token_type: "bearer", user
          })
        }
        if (path === "/user" || path === "/signup") return Response.json(user)
        return Response.json({})
      }
    }
  })
  const complete = async (callback: string) => {
    let cleared = ""
    const result = await completeAccountMail(new URL(origin + callback), path => { cleared = path }, () => {
      assert.ok(cleared, "strip the code before the client is initialized")
      return client()
    })
    return { result, cleared }
  }
  return { client, calls, complete }
}

test("confirmation and recovery retries forward a fresh CAPTCHA and the right redirect", async () => {
  const { client, calls } = fixture()
  const { auth } = client()
  for (const kind of ["confirm", "reset"] as const) {
    const mail = { kind, email: address }
    assert.equal(await requestAccountMail(auth, mail, origin, "invalid"), false)
    assert.equal(await requestAccountMail(auth, mail, origin, "fresh"), true)
    const sent = calls.at(-1)!
    assert.equal(sent.path, kind === "reset" ? "/recover" : "/resend")
    assert.equal(sent.body.email, address)
    assert.equal(sent.body.gotrue_meta_security.captcha_token, "fresh")
    assert.equal(sent.redirect, origin + (kind === "reset" ? reset : "/account"))
    if (kind === "confirm") assert.equal(sent.body.type, "signup")
  }
})

test("a signup callback signs in once, ignores next, and never unlocks a password change", async () => {
  const { client, complete, calls } = fixture()
  await client().auth.signUp({ email: address, password: "fixture-pass" })
  const callback = "/account?code=signup&next=https://invalid.example"
  assert.deepEqual(await complete(callback), { result: "confirmed", cleared: "/account" })
  assert.equal((await complete(callback)).result, "invalid")
  assert.equal(calls.filter(call => call.path === "/token").length, 1)
  await client().auth.signUp({ email: address, password: "fixture-pass" })
  assert.equal((await complete(reset + "?code=signup")).result, "invalid")
})

test("a valid recovery callback changes the password using the matching session", async () => {
  const { client, complete, calls } = fixture()
  await client().auth.resetPasswordForEmail(address)
  const { result, cleared } = await complete(reset + "?code=valid")
  assert.equal(cleared, reset)
  assert.ok(typeof result === "object")
  assert.equal(await result.save("fixture-new"), "done")
  assert.equal(calls.at(-1)?.path, "/user")
  assert.equal(calls.at(-1)?.body.password, "fixture-new")
})

test("unrelated sessions and malformed, expired, replayed or cross-browser links do not allow updates", async () => {
  const { client, complete, calls } = fixture()
  await client().auth.resetPasswordForEmail(address)
  const { result } = await complete(reset + "?code=valid")
  assert.ok(typeof result === "object")
  await client().auth.signInWithPassword({ email: "other@example.test", password: "fixture-other" })
  assert.equal(await result.save("fixture-new"), "invalid")
  assert.equal((await complete(reset)).result, "none")
  assert.equal((await complete(reset + "?code=valid")).result, "invalid")
  assert.equal((await complete(reset + "?code=a&code=b")).result, "invalid")
  assert.equal((await complete(reset + "#error=expired")).result, "invalid")
  await client().auth.resetPasswordForEmail(address)
  assert.equal((await complete(reset + "?code=expired")).result, "invalid")
  assert.equal(calls.some(call => call.path === "/user"), false)
})

test("ordinary account visits and rejected links never start a session exchange", async () => {
  const { calls, complete } = fixture()
  assert.deepEqual(await complete("/account?checkout=success&order_id=example"), { result: "none", cleared: "" })
  for (const bad of ["?code=", "?error=expired&code=valid", "?code=valid#error_code=otp_expired"]) {
    assert.deepEqual(await complete(reset + bad), { result: "invalid", cleared: reset })
  }
  assert.equal(calls.length, 0)
})

test("an unavailable email service never reports a successful resend", async () => {
  const unavailable = async (): Promise<never> => { throw new Error("offline") }
  for (const kind of ["confirm", "reset"] as const) {
    const auth = { resend: unavailable, resetPasswordForEmail: unavailable }
    assert.equal(await requestAccountMail(auth, { kind, email: address }, origin), false)
  }
})
