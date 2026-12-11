// Like Request.text(), decode as UTF-8, but stop as soon as the byte
// budget is exceeded. The actual stream, not Content-Length, sets the limit.
export async function readBoundedRequestText(
  request: Request,
  maxBytes: number
): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return ""

  const decoder = new TextDecoder()
  let bytes = 0
  let text = ""

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return text + decoder.decode()

      bytes += value.byteLength
      if (bytes > maxBytes) {
        // A canceled branch can wait for another consumer of a cloned body.
        void reader.cancel().catch(() => {})
        return null
      }

      text += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}
