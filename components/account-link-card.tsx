"use client"

import { Check, Copy, Eye, EyeOff, RefreshCw, Unlink } from "lucide-react"
import { FormEvent, useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isMinecraftLinkIdentity, type MinecraftEdition } from "@/lib/minecraft-link-identity"
import { cn } from "@/lib/utils"

/**
 * Minecraft-style pixel "chain link" icon used for the account link
 * status. Replaces the generic shield+check / link-chain lucide icons
 * with something that fits the in-game aesthetic.
 */
function PixelChainIcon({ size = 24, color = "#f2c66d" }: { size?: number; color?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden
    >
      {/* Top link */}
      <rect x="3" y="2" width="4" height="1" fill={color} />
      <rect x="2" y="3" width="1" height="3" fill={color} />
      <rect x="7" y="3" width="1" height="3" fill={color} />
      <rect x="3" y="6" width="4" height="1" fill={color} />
      {/* Bottom link */}
      <rect x="9" y="9" width="4" height="1" fill={color} />
      <rect x="8" y="10" width="1" height="3" fill={color} />
      <rect x="13" y="10" width="1" height="3" fill={color} />
      <rect x="9" y="13" width="4" height="1" fill={color} />
      {/* Connector */}
      <rect x="6" y="6" width="1" height="2" fill={color} />
      <rect x="7" y="7" width="2" height="1" fill={color} />
      <rect x="9" y="8" width="1" height="1" fill={color} />
    </svg>
  )
}

// Enable only after the mixed lobby can authenticate Floodgate players.
const bedrockAvailable = process.env.NEXT_PUBLIC_BEDROCK_LINKING_ENABLED === "true"

type AccountLinkCardProps = {
  linked: boolean
  minecraftUsername?: string | null
  minecraftUuid?: string | null
  pendingUsername?: string | null
  pendingPlatform?: string | null
}

type LinkStartResponse = {
  linkRequest?: {
    verificationCode?: string
    command?: string
    expiresAt?: string
  }
  error?: string
}

/** A UUID with every hex digit replaced, keeping the dash positions. */
function maskUuid(uuid: string): string {
  return uuid.replace(/[0-9a-f]/gi, "\u2022")
}

/**
 * The player's Minecraft UUID, masked by default.
 *
 * WHY MASKED
 * ==========
 * The account page is the one people screenshot for support and share on
 * stream. A UUID is not a secret — it is public in most Minecraft APIs — but it
 * is a durable identifier that links this person across servers, so showing it
 * unprompted is a privacy default nobody asked for.
 *
 * WHAT MASKING DOES AND DOES NOT DO
 * =================================
 * This defends against SHOULDER-SURFING: screenshots, screen shares, someone
 * glancing over. It is NOT a secrecy boundary. The value is a prop on a client
 * component, so it is present in the RSC payload and readable in view-source
 * whether or not it is revealed. Hiding it from the payload would mean fetching
 * it from an endpoint on reveal, which is a lot of machinery for an identifier
 * the player can also read off their own profile.
 *
 * The state is NOT persisted: there is no existing preference store to put it
 * in, and defaulting to masked on every load is the safer behaviour anyway.
 */
function PlayerId({ uuid }: { uuid: string }) {
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState(false)

  async function copyId() {
    try {
      await navigator.clipboard.writeText(uuid)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard denied or unavailable. The id is on screen to copy by hand.
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-sm text-muted-foreground">Player ID:</span>

      {/* `tabular-nums` + the mask keeping dash positions means the string is
          the same width either way, so nothing on the card moves when toggled. */}
      <code
        data-testid="player-id"
        data-revealed={revealed}
        className="break-all font-mono text-sm tabular-nums text-slate-200"
      >
        {revealed ? uuid : maskUuid(uuid)}
      </code>

      <button
        type="button"
        onClick={() => setRevealed((value) => !value)}
        aria-pressed={revealed}
        aria-label={revealed ? "Hide Player ID" : "Show Player ID"}
        data-testid="player-id-toggle"
        className="inline-flex h-7 w-7 items-center justify-center rounded border border-white/12 text-muted-foreground transition hover:border-amber-200/40 hover:text-amber-100"
      >
        {revealed ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
      </button>

      {/* Copy is offered only while revealed: a button that silently copies
          something the player cannot see is a worse experience than no button. */}
      {revealed ? (
        <button
          type="button"
          onClick={copyId}
          aria-label="Copy Player ID"
          data-testid="player-id-copy"
          className="inline-flex h-7 w-7 items-center justify-center rounded border border-white/12 text-muted-foreground transition hover:border-amber-200/40 hover:text-amber-100"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      ) : null}

      {/* Announced politely so a screen-reader user learns the copy worked. */}
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Player ID copied to clipboard" : ""}
      </span>
    </div>
  )
}

export function AccountLinkCard({
  linked,
  minecraftUsername,
  minecraftUuid,
  pendingUsername,
  pendingPlatform
}: AccountLinkCardProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [minecraftName, setMinecraftName] = useState(pendingPlatform === "bedrock" && !bedrockAvailable ? "" : pendingUsername ?? minecraftUsername ?? "")
  const [platform, setPlatform] = useState<MinecraftEdition>(bedrockAvailable && pendingPlatform === "bedrock" ? "bedrock" : "java")
  const [code, setCode] = useState<string | null>(null)
  const [command, setCommand] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [unlinkConfirm, setUnlinkConfirm] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkMessage, setUnlinkMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!code || linked) {
      return
    }

    const timer = window.setInterval(() => {
      startTransition(() => router.refresh())
    }, 5000)

    return () => window.clearInterval(timer)
  }, [code, linked, router, startTransition])

  useEffect(() => {
    if (!code || !expiresAt || linked) {
      setSecondsLeft(null)
      return
    }

    const target = new Date(expiresAt).getTime()
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((target - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (remaining <= 0) {
        setCode(null)
        setCommand(null)
        setExpiresAt(null)
        setMessage("That code expired. Tap Link Account for a fresh one.")
      }
    }

    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [code, expiresAt, linked])

  async function unlinkAccount() {
    setUnlinking(true)
    setUnlinkMessage(null)

    try {
      const response = await fetch("/api/account/link/unlink", { method: "POST" })

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setUnlinkMessage(data.error ?? "We could not unlink right now. Try again in a moment.")
        return
      }

      setUnlinkConfirm(false)
      resetCode()
      startTransition(() => router.refresh())
    } catch {
      setUnlinkMessage("We could not unlink right now. Try again in a moment.")
    } finally {
      setUnlinking(false)
    }
  }

  function resetCode() {
    setCode(null)
    setCommand(null)
    setExpiresAt(null)
    setMessage(null)
    setCopied(false)
  }

  async function startLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const identity = { minecraftUsername: minecraftName.trim(), platform }
    if (!isMinecraftLinkIdentity(identity)) {
      setMessage(platform === "bedrock"
        ? "Use your exact in-game name, including any server prefix and underscores."
        : "Enter a Java username with 3 to 16 letters, numbers or underscores.")
      return
    }
    setBusy(true)
    setMessage(null)
    setCopied(false)

    try {
      const response = await fetch("/api/account/link/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(identity)
      })
      const data = (await response.json()) as LinkStartResponse
      const linkRequest = data.linkRequest

      if (!response.ok || !linkRequest?.verificationCode || !linkRequest?.command) {
        setMessage(data.error ?? "We could not make a link code yet. Try again in a moment.")
        return
      }

      setCode(linkRequest.verificationCode)
      setCommand(linkRequest.command)
      setExpiresAt(linkRequest.expiresAt ?? null)
      setMessage("Jump in-game and run the command below.")
    } catch {
      setMessage("We could not make a link code yet. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  async function copyCommand() {
    if (!command) {
      return
    }

    await navigator.clipboard.writeText(command)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  if (linked) {
    return (
      <div className="minecraft-card rounded-lg p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 items-center justify-center border-2 border-[#00060e] bg-gradient-to-b from-[#1a2638] to-[#0a1424] shadow-[inset_0_2px_0_rgba(255,255,255,0.08),inset_0_-2px_0_rgba(0,0,0,0.3)]">
            <PixelChainIcon size={24} color="#3eb336" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-200">Minecraft linked</p>
            <h2 className="display-font mt-2 text-3xl font-semibold text-white">{minecraftUsername}</h2>
            {minecraftUuid ? <PlayerId uuid={minecraftUuid} /> : null}
            <p className="mt-4 text-sm leading-6 text-muted-foreground">
              Your rewards and cosmetics can now find you in-game.
            </p>

            <div className="mt-5 border-t border-white/10 pt-4">
              {unlinkConfirm ? (
                <div className="rounded-lg border border-rose-300/20 bg-rose-300/5 p-4">
                  <p className="text-sm leading-6 text-rose-100">
                    Unlink {minecraftUsername}? Your in-game perks come off this account right away. You keep
                    everything you bought — link any account later to use them again.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      className="bg-rose-500/90 text-white hover:bg-rose-500"
                      disabled={unlinking}
                      onClick={unlinkAccount}
                      type="button"
                    >
                      <Unlink className="h-4 w-4" />
                      {unlinking ? "Unlinking..." : "Yes, unlink"}
                    </Button>
                    <Button disabled={unlinking} onClick={() => setUnlinkConfirm(false)} type="button" variant="ghost">
                      Keep linked
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  className="text-muted-foreground hover:text-rose-100"
                  onClick={() => {
                    setUnlinkMessage(null)
                    setUnlinkConfirm(true)
                  }}
                  type="button"
                  variant="ghost"
                >
                  <Unlink className="h-4 w-4" />
                  Unlink this account
                </Button>
              )}

              {unlinkMessage ? (
                <p className="mt-3 rounded-md border border-rose-300/18 bg-rose-300/10 p-3 text-sm text-rose-100">
                  {unlinkMessage}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="minecraft-card rounded-lg p-6">
      <div className="flex items-start gap-4">
        <div className="flex h-12 w-12 items-center justify-center border-2 border-[#00060e] bg-gradient-to-b from-[#1a2638] to-[#0a1424] shadow-[inset_0_2px_0_rgba(255,255,255,0.08),inset_0_-2px_0_rgba(0,0,0,0.3)]">
          <PixelChainIcon size={24} color="#f2c66d" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold uppercase tracking-[0.18em] text-amber-200">Link Minecraft</p>
          <h2 className="display-font mt-2 text-3xl font-semibold text-white">Connect your player</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Get a short code, then run it in Lobby1 to connect your account.
            {!bedrockAvailable && " Linking is currently available for Java Edition."}
          </p>
        </div>
      </div>

      <form method="post" className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto]" onSubmit={startLink}>
        {bedrockAvailable && (
          <fieldset className="sm:col-span-2" disabled={busy}>
            <legend className="mb-2 text-sm font-semibold text-slate-200">Minecraft edition</legend>
            <div className="flex gap-5">
              {(["java", "bedrock"] as const).map((edition) => (
                <label key={edition} className="flex cursor-pointer items-center gap-2 text-sm text-white">
                  <input
                    type="radio"
                    className="h-4 w-4 accent-amber-300"
                    name="minecraft-edition"
                    value={edition}
                    checked={platform === edition}
                    onChange={() => {
                      resetCode()
                      setPlatform(edition)
                    }}
                  />
                  {edition === "java" ? "Java" : "Bedrock"}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {platform === "bedrock" ? (
          <p id="bedrock-name-help" className="text-sm text-muted-foreground sm:col-span-2">
            Enter your name exactly as it appears in the server player list.
            Include the prefix and any underscores, as in <code>.Alex_42</code>.
          </p>
        ) : null}
        <Input
          aria-label="Minecraft username"
          aria-describedby={platform === "bedrock" ? "bedrock-name-help" : undefined}
          autoCapitalize="none"
          autoComplete="username"
          autoCorrect="off"
          className="h-12 border-white/10 bg-white/[0.035]"
          disabled={busy}
          maxLength={platform === "bedrock" ? 17 : 16}
          minLength={platform === "bedrock" ? 1 : 3}
          onChange={(event) => {
            resetCode()
            setMinecraftName(event.target.value)
          }}
          placeholder="Minecraft username"
          required
          value={minecraftName}
        />
        <Button className="h-12" disabled={busy || !minecraftName.trim()} type="submit">
          {busy ? "Making code..." : "Link Account"}
        </Button>
      </form>

      {command ? (
        <div className="mt-5 rounded-lg border border-amber-200/16 bg-black/28 p-4">
          <p className="text-sm font-bold text-amber-100">Run this in-game:</p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-white/10 bg-[#050914] px-3 py-3 text-sm font-bold text-white">
              {command}
            </code>
            <Button className="shrink-0" onClick={copyCommand} type="button" variant="outline">
              <Copy className="h-4 w-4" />
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            {secondsLeft !== null ? (
              <span className={cn("font-bold", secondsLeft <= 10 ? "text-rose-200" : "text-amber-100")}>
                Expires in {secondsLeft}s — run it before it disappears.{" "}
              </span>
            ) : null}
            This page checks for your link automatically.
          </p>
        </div>
      ) : null}

      {message ? (
        <p
          className={cn(
            "mt-4 rounded-md border p-3 text-sm",
            code
              ? "border-emerald-300/18 bg-emerald-300/10 text-emerald-100"
              : "border-amber-300/18 bg-amber-300/10 text-amber-100"
          )}
        >
          {message}
        </p>
      ) : null}

      <Button
        className="mt-4"
        disabled={isPending}
        onClick={() => startTransition(() => router.refresh())}
        type="button"
        variant="ghost"
      >
        <RefreshCw className={cn("h-4 w-4", isPending ? "animate-spin" : null)} />
        Check link status
      </Button>
    </div>
  )
}
