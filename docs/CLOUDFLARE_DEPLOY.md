# Cloudflare Deployment & Environment Variables

RealFiction deploys as a **Cloudflare Worker** via OpenNext.

## Build & deploy configuration

Use `wrangler.toml` and `package.json` as the source of the build and deployment commands.

- Run `npm run build:cloudflare` to produce `.open-next/`. The deploy script calls `opennextjs-cloudflare deploy`.
- Keep `main = "worker/index.ts"`. This entry delegates HTTP requests to the generated Worker, re-exports its Durable Objects and handles scheduled jobs. Deploying only `.open-next/worker.js` would bypass the scheduled mail and payment recovery handlers.
- Keep the five-minute cron, the `.open-next/assets` directory, `nodejs_compat` and `global_fetch_strictly_public`. Confirm the current custom domains before deploying with `workers_dev` and `preview_urls` disabled.
- Check the production build branch and command in Workers Builds before publishing a commit. Use a private release record for build IDs, routes, rollback versions and operational evidence. Keep deployment credentials, server addresses, logs and billing details out of this public repository.

> Do **not** set the build command to `npm run build`. `opennextjs-cloudflare build`
> invokes the package `build` script internally, so `build` must remain `next build`
> (otherwise the build recurses infinitely). Use `build:cloudflare` for the build step.

## Environment variables

There are **two classes**. Set them in the dashboard under
**Workers & Pages → realfiction → Settings → Variables and Secrets**.

### 1. Build-time variables (`NEXT_PUBLIC_*`)

Next.js inlines `NEXT_PUBLIC_*` values **at build time**. Verify them in the production build environment before packaging. A local fixture build can pass with sign-in disabled and must never be deployed to production.

| Variable | Purpose | Already in wrangler.toml |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL (checkout return URLs) | yes (`[vars]`) |
| `NEXT_PUBLIC_MINECRAFT_SERVER` | Java host for live player count | yes (`[vars]`) |
| `NEXT_PUBLIC_BEDROCK_SERVER` | Bedrock host (display) | yes (`[vars]`) |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser auth (sign in / account) | **no — add it** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser auth (sign in / account) | **no — add it** |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile widget on sign in/up | **no — add it** |
| `NEXT_PUBLIC_BEDROCK_LINKING_ENABLED` | Show edition selector | Keep unset until backend Floodgate detection and linking have passed for both editions |

### Bot protection (Cloudflare Turnstile)

The sign-in / create-account form renders a Cloudflare Turnstile widget and
passes its token to Supabase as `captchaToken`. To enable real verification:

1. Cloudflare dashboard → Turnstile → add a widget for `realfiction.live`; copy
   the **site key** and **secret key**.
2. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (build var) to the site key.
3. Supabase dashboard → Authentication → Bot & Abuse Protection → enable
   Turnstile and paste the **secret key** (Supabase verifies the token server-side).

In local development only, the widget uses Cloudflare's always-pass **test key**.
Production never uses the test key, because it shows a "testing only" warning to
visitors. If the production site key is missing, the page shows a small setup
message instead of the test widget.

Without the two Supabase `NEXT_PUBLIC_*` values at build time, the account
sign-in UI stays disabled (the header simply shows **Sign in** and the form is
inert). Everything else still renders.

### 2. Runtime secrets (server-only, encrypted)

Add these as **Secrets** (encrypted) on the Worker. They are read only by server
route handlers and never reach the browser.

| Secret | Powers |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Order/entitlement/reward writes, webhooks, plugin endpoints |
| `STRIPE_ENVIRONMENT` | Set runtime mode to `live` for production |
| `STRIPE_SECRET_KEY` | Matching live server key for Checkout and recovery |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signature verification |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` | PayPal checkout + capture |
| `PAYPAL_WEBHOOK_ID` | PayPal webhook verification |
| `PAYPAL_ENVIRONMENT` | Optional live-only opt-in. Leave disabled unless separately approved |
| `VOTE_WEBHOOK_SECRET` | Optional legacy vote callback fallback |
| `REALCORE_PLUGIN_SECRET` | RealCore and RealVoteBridge HMAC auth |
| `REALCORE_ALLOW_SHARED_SECRET` | Leave **unset** in production (HMAC only) |

`PLAYER_COUNT_ENDPOINT` is **not** required — the player count uses the public
`mcsrvstat.us` API keyed off `NEXT_PUBLIC_MINECRAFT_SERVER`.

## Graceful degradation (no secrets set)

The site builds and deploys with **zero** secrets. Until each is configured:

- Home, store browsing, vote list, map, rules, updates, contact, Discord: **work**.
- Live player count: **works** (public API).
- Account sign in / sign up: needs the two `NEXT_PUBLIC_SUPABASE_*` build vars.
- Checkout (card/PayPal): shows a friendly "payments unavailable" message until
  Supabase + Stripe/PayPal are set.
- Webhooks, vote callback, plugin endpoints: reject requests until their secrets
  are set (safe default — no traffic is processed without verification).

## Provider wiring (after secrets are set)

- Stripe webhook endpoint → `https://realfiction.live/api/webhooks/stripe`; the
  signing secret must equal `STRIPE_WEBHOOK_SECRET`. Use all nine events in
  [Stripe setup](STRIPE_SETUP.md) and the [launch checklist](PAYMENTS_GO_LIVE.md).
- PayPal webhook endpoint → `https://realfiction.live/api/webhooks/paypal`; the
  webhook id must equal `PAYPAL_WEBHOOK_ID`.
- See `docs/STAGING_SUPABASE_CHECKLIST.md` for migrations and
  `docs/CLOUDFLARE_RATELIMIT.md` for WAF / rate-limit rules.
