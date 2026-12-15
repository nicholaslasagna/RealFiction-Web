"use client"

import { Check, Copy } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

const servers = [
  { edition: "Java", address: "realfiction.live" },
  { edition: "Bedrock", address: "bedrock.realfiction.live", port: 19132 }
] as const

function Address({ server }: { server: (typeof servers)[number] }) {
  const { edition, address } = server
  const [status, setStatus] = useState<"ready" | "copied" | "manual">("ready")
  const input = useRef<HTMLInputElement>(null)
  const attempt = useRef(0)
  const reset = useRef<number | undefined>(undefined)
  const hint = useId()

  useEffect(() => () => {
    attempt.current++
    window.clearTimeout(reset.current)
  }, [])

  async function copy() {
    const current = ++attempt.current
    window.clearTimeout(reset.current)
    try {
      // Bedrock has a separate port field. Never append :19132 here.
      await navigator.clipboard.writeText(address)
      if (current !== attempt.current) return
      setStatus("copied")
      reset.current = window.setTimeout(() => setStatus("ready"), 2000)
    } catch {
      if (current !== attempt.current) return
      setStatus("manual")
      input.current?.focus()
      input.current?.select()
    }
  }

  return (
    <div className="server-row">
      <label>
        <span>{edition} Edition{"port" in server && <span id={hint + "-port"} className="server-port">Port {server.port}</span>}</span>
        <input
          ref={input}
          aria-label={edition + " Edition server address"}
          aria-describedby={"port" in server ? hint + "-port " + hint : hint}
          readOnly
          value={address}
          onFocus={event => event.currentTarget.select()}
          onClick={event => event.currentTarget.select()}
        />
      </label>
      <button
        type="button"
        onClick={copy}
        className="copy-address"
        aria-label={"Copy " + edition + " IP"}
      >
        {status === "copied" ? <Check aria-hidden size={17} /> : <Copy aria-hidden size={17} />}
        <span>{status === "copied" ? "Copied" : "Copy"}</span>
      </button>
      <span id={hint} role="status" className={status === "manual" ? "manual-copy" : "sr-only"}>
        {status === "copied" && edition + " address copied."}
        {status === "manual" && "Select the address and use your device’s Copy command."}
      </span>
    </div>
  )
}

export function ServerAddresses() {
  return (
    <div className="server-addresses" role="group" aria-label="Minecraft server addresses">
      {servers.map(server => <Address key={server.edition} server={server} />)}
    </div>
  )
}
