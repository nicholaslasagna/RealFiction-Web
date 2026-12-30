"use client"

import { useEffect, useRef, useState } from "react"
import { completeAccountMail, type MailResult } from "@/lib/auth-mail"
import { getSupabaseBrowserClient } from "@/lib/supabase/browser"

export function useAccountMail() {
  const [result, setResult] = useState<MailResult | null>(null)
  // Strict Mode may replay this effect. A one-use code must only be exchanged once.
  const pending = useRef<Promise<MailResult> | null>(null)
  useEffect(() => {
    let active = true
    pending.current ??= completeAccountMail(
      new URL(window.location.href),
      path => window.history.replaceState(window.history.state, "", path),
      getSupabaseBrowserClient
    )
    pending.current.then(value => {
      if (!active) return
      if (value === "confirmed") {
        // Render fresh server components with the new auth cookies.
        window.location.replace("/account")
      } else {
        setResult(value)
      }
    })
    return () => { active = false }
  }, [])
  return result
}

export function AccountMailNotice() {
  const result = useAccountMail()
  if (result !== "invalid") return null
  return (
    <p role="alert" className="mx-auto max-w-lg rounded-md bg-slate-900 p-4 text-sm text-amber-100">
      We couldn&rsquo;t finish signing you in from that link. Try signing in directly, or request a new link
      and open it in the same browser on this device.
    </p>
  )
}
