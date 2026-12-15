"use client"

import { useEffect, useState } from "react"

type Status = "checking" | "unavailable" | "offline" | number

export function LivePlayerCount() {
  const [status, setStatus] = useState<Status>("checking")

  useEffect(() => {
    let cancelled = false

    let loading = false
    async function load() {
      if (document.hidden || loading) return
      loading = true
      try {
        const response = await fetch("/api/player-count", { cache: "no-store", signal: AbortSignal.timeout(10000) })
        const data = response.ok ? await response.json() : null
        if (cancelled) return
        if (data?.online === false) setStatus("offline")
        else if (data?.online === true && Number.isSafeInteger(data.playersOnline) && data.playersOnline >= 0) {
          setStatus(data.playersOnline)
        } else setStatus("unavailable")
      } catch {
        if (!cancelled) setStatus("unavailable")
      } finally {
        loading = false
      }
    }

    load()
    document.addEventListener("visibilitychange", load)
    const timer = window.setInterval(load, 45000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", load)
    }
  }, [])

  return (
    <div className="playercount" role="status">
      {status === "checking" && <>Checking players<span className="num">…</span></>}
      {status === "offline" && "RealFiction is offline"}
      {status === "unavailable" && "Player count unavailable"}
      {typeof status === "number" && (
        <><span className="num">{status}</span> {status === 1 ? "player" : "players"} online on RealFiction</>
      )}
    </div>
  )
}
