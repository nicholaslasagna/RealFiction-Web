import type { SupabaseClient } from "@supabase/supabase-js"

type Auth = SupabaseClient["auth"]
export type AccountMail = { kind: "confirm" | "reset"; email: string }

export async function requestAccountMail(
  auth: Pick<Auth, "resend" | "resetPasswordForEmail">,
  { kind, email }: AccountMail,
  origin: string,
  captchaToken?: string
) {
  try {
    const { error } = kind === "reset"
      ? await auth.resetPasswordForEmail(email, { redirectTo: origin + "/account/reset-password", captchaToken })
      : await auth.resend({ type: "signup", email, options: { emailRedirectTo: origin + "/account", captchaToken } })
    return !error
  } catch {
    return false
  }
}

export type PasswordRecovery = {
  kind: "reset"
  save: (password: string) => Promise<"done" | "invalid" | "retry">
}

export type MailResult = "none" | "invalid" | "confirmed" | PasswordRecovery

// Supabase's browser client auto-consumes the URL on initialization. Remove the
// code first so this single exchange can distinguish a valid link from a
// session that happened to be signed in already.
export async function completeAccountMail(
  url: URL,
  clearUrl: (path: string) => void,
  getClient: () => Pick<SupabaseClient, "auth"> | null
): Promise<MailResult> {
  const path = url.pathname
  if (path !== "/account" && path !== "/account/reset-password") return "invalid"
  const hash = new URLSearchParams(url.hash.slice(1))
  const error = [url.searchParams, hash].some(params =>
    params.has("error") || params.has("error_code") || params.has("error_description")
  )
  const codes = url.searchParams.getAll("code")
  if (!error && !codes.length) return "none"
  clearUrl(path)
  if (error || codes.length !== 1 || !codes[0].trim()) return "invalid"

  try {
    const auth = getClient()?.auth
    if (!auth) return "invalid"
    let recoveryToken: string | undefined
    const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") recoveryToken = session?.access_token
    })
    try {
      const { data, error } = await auth.exchangeCodeForSession(codes[0])
      if (error || !data.session?.access_token) return "invalid"
      if (path === "/account") return "confirmed"
      if (recoveryToken !== data.session.access_token) return "invalid"

      return {
        kind: "reset",
        async save(password) {
          try {
            // A different tab could have signed out or switched accounts.
            const current = await auth.getSession()
            if (current.error || current.data.session?.access_token !== recoveryToken) return "invalid"
            const { error } = await auth.updateUser({ password })
            return error ? "retry" : "done"
          } catch {
            return "retry"
          }
        }
      }
    } finally {
      subscription.unsubscribe()
    }
  } catch {
    return "invalid"
  }
}
