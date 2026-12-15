"use client"

import { useCallback, useLayoutEffect, useRef, useState } from "react"

import { ServerAddresses } from "@/components/server-addresses"

/**
 * Choose Your Adventure grid — click a card to open a short description
 * window instead of navigating away. The mockup-styled newsbox image
 * cards stay the same visually; we just intercept the click and pop a
 * modal with the longer copy.
 *
 * Esc + backdrop click both close it. Focus is restored after close.
 */

export type Adventure = {
  name: string
  tag: string
  bg: string
  body: string
  long?: string
}

export function HomeAdventureGrid({ adventures }: { adventures: Adventure[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)

  const close = useCallback(() => setOpenIndex(null), [])

  const active = openIndex !== null ? adventures[openIndex] : null

  return (
    <>
      <div className="newsbox-grid">
        {adventures.map((a, i) => (
          <button
            key={a.name}
            type="button"
            className="newsbox"
            style={{ backgroundImage: `url(${a.bg})`, cursor: "pointer", border: 0, padding: 0, textAlign: "left", fontFamily: "inherit" }}
            onClick={() => setOpenIndex(i)}
            aria-haspopup="dialog"
            aria-label={`About ${a.name}`}
          >
            <div className="newsbox-overlay" />
            <div className="newsbox-text">
              <div className="newsbox-tag">{a.tag}</div>
              <div className="newsbox-title">{a.name}</div>
              <div className="newsbox-body">{a.body}</div>
            </div>
          </button>
        ))}
      </div>

      {active ? (
        <AdventureModal adventure={active} onClose={close} />
      ) : null}
    </>
  )
}

function AdventureModal({
  adventure,
  onClose
}: {
  adventure: Adventure
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    const previousOverflow = document.body.style.overflow
    const trigger = document.activeElement
    node.showModal()
    node.querySelector("button")?.focus({ preventScroll: true })
    document.body.style.overflow = "hidden"
    return () => {
      node.close()
      document.body.style.overflow = previousOverflow
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      aria-labelledby="adventure-modal-title"
      onCancel={onClose}
      onClick={onClose}
      className="m-auto max-h-none max-w-none border-0 bg-transparent p-0 text-white backdrop:bg-black/75"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="minecraft-panel"
        style={{
          width: "min(560px, 100vw - 24px)",
          maxHeight: "calc(100dvh - 24px)",
          overflowY: "auto",
          padding: 0,
          animation: "rfFadeUp 220ms ease",
          background: "var(--navy-card)",
          border: "1px solid rgba(242, 198, 109, 0.25)",
          boxShadow: "0 22px 60px rgba(0,0,0,0.55)"
        }}
      >
        <div
          style={{
            position: "relative",
            height: "min(43vw, 29dvh, 290px)",
            minHeight: 80,
            backgroundImage: `url(${adventure.bg})`,
            backgroundSize: "cover",
            backgroundPosition: "center"
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "linear-gradient(180deg, rgba(2,20,41,0.05) 50%, rgba(2,20,41,0.85) 100%)"
            }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="mc-button mc-button--ghost mc-button--sm"
            style={{
              position: "absolute",
              top: 12,
              right: 12,
              padding: "10px 14px",
              backgroundColor: "var(--navy-deep)"
            }}
          >
            Close
          </button>
        </div>

        <div style={{ padding: "18px clamp(8px, 3vw, 24px) 22px" }}>
          <div
            className="newsbox-tag"
            style={{ marginBottom: 6 }}
          >
            {adventure.tag}
          </div>
          <h3
            id="adventure-modal-title"
            style={{
              fontFamily: "rf-h1, sans-serif",
              fontSize: 28,
              color: "white",
              margin: 0,
              lineHeight: 1.1
            }}
          >
            {adventure.name}
          </h3>
          <p
            style={{
              marginTop: 14,
              color: "var(--text-dim)",
              fontFamily: "rf-light, sans-serif",
              fontSize: 15,
              lineHeight: 1.65
            }}
          >
            {adventure.long ?? adventure.body}
          </p>

          <p style={{ marginBlock: 16, fontSize: 15, color: "white" }}>
            {adventure.name === "Factions"
              ? "In the lobby, open Game Menu in your first hotbar slot and choose Factions."
              : "Open Game Menu in your first hotbar slot to see the available games."}
          </p>
          <ServerAddresses />
        </div>
      </div>

      <style>{`
        @keyframes rfFadeUp {
          from { opacity: 0; transform: translateY(8px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </dialog>
  )
}
