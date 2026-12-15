import assert from "node:assert/strict"
import { test } from "node:test"
import { GET } from "../app/api/player-count/route.ts"

test("a known zero, one player and an offline server stay distinct", async (t) => {
  for (const online of [true, false]) {
    for (const n of [0, 1]) {
      const fake = t.mock.method(globalThis, "fetch", async () => Response.json({ online, players: { online: n } }))
      const response = await GET()
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { online, playersOnline: online ? n : 0 })
      fake.mock.restore()
    }
  }
})

test("a status provider failure never becomes zero players or a definite outage", async (t) => {
  for (const reply of [
    () => { throw new Error("timeout") },
    () => new Response(null, { status: 502 }),
    () => new Response("<html>"),
    () => Response.json({ online: true }),
    () => Response.json({ online: true, players: { online: -1 } }),
    () => Response.json({ online: "false" })
  ]) {
    const fake = t.mock.method(globalThis, "fetch", async () => reply())
    const response = await GET()
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { online: null, playersOnline: null })
    fake.mock.restore()
  }
})
