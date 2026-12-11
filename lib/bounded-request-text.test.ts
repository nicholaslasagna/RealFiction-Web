import assert from "node:assert/strict"
import { test } from "node:test"
import { readBoundedRequestText } from "./bounded-request-text.ts"

function requestFromChunks(chunks: Uint8Array[], cancel?: () => void) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      if (!cancel) controller.close()
    },
    cancel
  })

  return new Request("https://example.test", {
    method: "POST",
    body,
    duplex: "half"
  } as RequestInit)
}

test("stream decoding preserves the original signed text across chunk boundaries", async () => {
  const text = '{"address":"café"}'
  const bytes = new TextEncoder().encode(text)
  const split = bytes.indexOf(0xc3) + 1
  const request = requestFromChunks([bytes.subarray(0, split), bytes.subarray(split)])
  assert.equal(await readBoundedRequestText(request, bytes.length), text)
})

test("the reader counts bytes, stops at the limit, and cancels the stream", async () => {
  let canceled = false
  const bytes = new TextEncoder().encode("éé")
  const request = requestFromChunks([bytes.subarray(0, 2), bytes.subarray(2)], () => {
    canceled = true
  })
  assert.equal(await readBoundedRequestText(request, 3), null)
  assert.equal(canceled, true)
  assert.equal(request.body?.locked, false)
})

test("an empty request matches Request.text()", async () => {
  const request = new Request("https://example.test", { method: "POST" })
  assert.equal(await readBoundedRequestText(request, 1), "")
})
