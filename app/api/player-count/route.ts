type McSrvStatResponse = {
  online?: boolean
  players?: { online?: number; max?: number }
}

const unavailable = () => Response.json(
  { online: null, playersOnline: null },
  { status: 503, headers: { "Cache-Control": "no-store" } }
)

export async function GET() {
  const server = process.env.NEXT_PUBLIC_MINECRAFT_SERVER ?? "realfiction.live"

  try {
    const response = await fetch(`https://api.mcsrvstat.us/3/${server}`, {
      headers: { "User-Agent": "RealFiction-Platform/2.0" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store"
    })
    if (!response.ok) return unavailable()

    const data = (await response.json()) as McSrvStatResponse
    if (data.online === false) return Response.json({ online: false, playersOnline: 0 })

    const count = data.players?.online
    if (data.online !== true || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      return unavailable()
    }
    return Response.json({ online: true, playersOnline: count, playersMax: data.players?.max })
  } catch {
    return unavailable()
  }
}
