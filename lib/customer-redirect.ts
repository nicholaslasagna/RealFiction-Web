// Checkout and other signed-in mutations accept only the apex origin. Move
// customers there before rendering a page or establishing new auth cookies.
// Keep this list explicit so API, auth, admin and future routes pass through.
const customerPages = new Set([
  "/",
  "/account",
  "/account/settings",
  "/contact",
  "/discord",
  "/gift-cards/claim",
  "/leaderboards",
  "/legal/gift-cards",
  "/map",
  "/privacy",
  "/rules",
  "/store",
  "/terms",
  "/updates",
  "/vote"
])

// Supabase confirmation callbacks on /account may need the PKCE verifier
// cookie on the original host. /account/reset-password is never redirected.
const authParameter = /^(?:code|state|type|token|token_hash|access_token|refresh_token|error|error_code|error_description)$/i

function customerRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null

  const url = new URL(request.url)
  if (url.origin !== "https://www.realfiction.live" && url.origin !== "http://www.realfiction.live") return null

  const page = url.pathname === "/" ? "/" : url.pathname.replace(/\/$/, "")
  if (!customerPages.has(page) && !/^\/updates\/[a-z0-9-]{1,80}$/.test(page)) return null
  if (page === "/account" || page === "/") {
    for (const key of url.searchParams.keys()) {
      if (authParameter.test(key)) return null
    }
  }

  // No forwarded header, return URL or other input can change the destination
  // origin. Keep duplicate parameters and encoding, and leave fragments to the
  // browser (gift card secrets are never sent to the Worker).
  return new Response(null, {
    status: 307,
    headers: {
      Location: "https://realfiction.live" + url.pathname + url.search,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload"
    }
  })
}

type OpenNextFetch = (request: Request, env: unknown, ctx: unknown) => Promise<Response>

export function withCustomerRedirect(forward: OpenNextFetch) {
  return (request: Request, env: unknown, ctx: unknown) =>
    customerRedirect(request) ?? forward(request, env, ctx)
}
