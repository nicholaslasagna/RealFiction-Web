import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)
mock.module("server-only", { namedExports: {}, defaultExport: {} })

let databaseCalls = 0
let storedMessage: string | undefined
let notifiedMessage: string | undefined

mock.module("@/lib/supabase/server", {
  namedExports: { getAuthenticatedUser: async () => null }
})
mock.module("@/lib/supabase/service-role", {
  namedExports: {
    getSupabaseServiceRoleClient: () => {
      databaseCalls++
      return {
        from: (table: string) => {
          assert.equal(table, "support_tickets")
          return {
            select: () => ({
              eq: () => ({ gte: async () => ({ count: 0, error: null }) })
            }),
            insert: (ticket: { message: string }) => {
              storedMessage = ticket.message
              return {
                select: () => ({
                  single: async () => ({ data: { id: "sample-ticket" }, error: null })
                })
              }
            }
          }
        }
      }
    }
  }
})
mock.module("@/lib/contact-notify", {
  namedExports: {
    notifyContactWebhook: async ({ message }: { message: string }) => {
      notifiedMessage = message
      return { delivered: true }
    }
  }
})

const { POST } = await import("../app/api/contact/route.ts")
const url = "https://realfiction.live/api/contact"
const form = { name: "Sample User", email: "user@example.test", topic: "Support", message: "A sample support request." }
const request = (body: string) => new Request(url, {
  method: "POST", headers: { "content-type": "application/json" }, body
})

test("a full-length Unicode message still persists and notifies without modification", async () => {
  const message = "界".repeat(4000)
  const response = await POST(request(JSON.stringify({ ...form, message })))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).ticketId, "sample-ticket")
  assert.equal(storedMessage, message)
  assert.equal(notifiedMessage, message)
})

test("contact accepts the byte budget boundary and reports forms above it before database work", async () => {
  const budget = 32 * 1024
  const serialized = JSON.stringify({ ...form, website: "sample" })
  const padded = serialized.padEnd(budget)
  assert.equal(Buffer.byteLength(padded), budget)
  const calls = databaseCalls
  assert.equal((await POST(request(padded))).status, 200)
  const response = await POST(request(padded + " "))
  assert.equal(response.status, 413)
  assert.equal(typeof (await response.json()).error, "string")
  assert.equal(databaseCalls, calls)
})

test("malformed form JSON retains the generic validation response", async () => {
  const calls = databaseCalls
  const response = await POST(request("{"))
  assert.equal(response.status, 400)
  assert.equal(databaseCalls, calls)
})
