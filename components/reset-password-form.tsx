"use client"

import Link from "next/link"
import { CircleCheckBig, LockKeyhole } from "lucide-react"
import { FormEvent, useState } from "react"

import { AccountAuthCard } from "@/components/account-auth-card"
import { useAccountMail } from "@/components/account-mail"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

export function ResetPasswordForm() {
  const recovery = useAccountMail()
  const [requestNew, setRequestNew] = useState(false)
  const [state, setState] = useState<"invalid" | "done" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!recovery || typeof recovery !== "object" || busy || state) return
    setError(null)

    const form = new FormData(event.currentTarget)
    const password = String(form.get("password") ?? "")
    const confirm = String(form.get("confirm") ?? "")

    if (password !== confirm) {
      setError("Those passwords do not match.")
      return
    }

    setBusy(true)
    const result = await recovery.save(password)
    setBusy(false)

    if (result === "retry") {
      setError("We could not update your password. Try a different password or request a new link.")
      return
    }

    setState(result)
    if (result === "done") window.setTimeout(() => window.location.replace("/account"), 1600)
  }

  if (requestNew) return <AccountAuthCard initialMode="forgot" />

  return (
    <div className="mx-auto w-full max-w-[460px] rounded-lg border border-amber-200/12 bg-[#080d18]/92 p-6 shadow-[0_30px_90px_rgba(0,0,0,0.48)] backdrop-blur-xl md:p-9">
      {state === "done" ? (
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-emerald-300/25 bg-emerald-400/12 text-emerald-200">
            <CircleCheckBig className="h-8 w-8" />
          </div>
          <h1 className="display-font mt-6 text-3xl font-semibold text-white">Password updated</h1>
          <p className="mt-3 text-sm text-muted-foreground">Taking you to your account...</p>
        </div>
      ) : recovery === null ? (
        <h1 aria-live="polite" className="text-center text-xl text-white">Checking your reset link…</h1>
      ) : state === "invalid" || typeof recovery !== "object" ? (
        <div className="text-center">
          <h1 className="display-font text-3xl font-semibold text-white">Unable to verify reset link</h1>
          <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-muted-foreground">
            Open the latest link in the same browser you used to request it, or request a new one here.
          </p>
          <Button className="mt-6" type="button" onClick={() => setRequestNew(true)}>
            Request a new link
          </Button>
          <Link className="mt-4 block text-sm text-amber-200 hover:underline" href="/account">
            Back to account
          </Link>
        </div>
      ) : (
        <>
          <h1 className="display-font text-3xl font-semibold text-white md:text-4xl">Choose a new password</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Pick something at least 8 characters long.
          </p>

          <form method="post" className="mt-7 grid gap-5" onSubmit={submit}>
            <label className="grid gap-2 text-sm font-bold text-slate-100">
              New password
              <span className="relative">
                <LockKeyhole className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <Input
                  autoComplete="new-password"
                  className="h-12 border-white/10 bg-white/[0.035] pl-10"
                  minLength={8}
                  name="password"
                  placeholder="At least 8 characters"
                  required
                  type="password"
                />
              </span>
            </label>
            <label className="grid gap-2 text-sm font-bold text-slate-100">
              Confirm password
              <span className="relative">
                <LockKeyhole className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <Input
                  autoComplete="new-password"
                  className="h-12 border-white/10 bg-white/[0.035] pl-10"
                  minLength={8}
                  name="confirm"
                  placeholder="Re-enter your password"
                  required
                  type="password"
                />
              </span>
            </label>

            <Button className="h-12 w-full text-base" disabled={busy} type="submit">
              {busy ? "Saving..." : "Update password"}
            </Button>

            {error ? (
              <p className={cn("rounded-md border border-rose-400/25 bg-rose-500/10 p-3 text-sm text-rose-100")}>{error}</p>
            ) : null}
          </form>
        </>
      )}
    </div>
  )
}
