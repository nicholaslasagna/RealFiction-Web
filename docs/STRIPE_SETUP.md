# Stripe setup for RealFiction

Use the dedicated RealFiction Stripe account. Keep the Ko-fi Connect account
separate. Confirm business activation, payouts, statement descriptor, support
details and account requirements before launch. Follow the
[payment launch checklist](PAYMENTS_GO_LIVE.md) for player account, catalog,
database and delivery checks. Test all four terms of both supporter ranks.
Direct username gifts remain disabled.

## Environments and credentials

| Setting | Isolated sandbox | Public production |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Explicit local or isolated staging URL | `https://realfiction.live` |
| `STRIPE_ENVIRONMENT` | `test` | `live` |
| `STRIPE_SECRET_KEY` | Sandbox restricted or secret API key | Live restricted or secret API key |
| `STRIPE_WEBHOOK_SECRET` | Sandbox destination or local forwarding secret | Live destination signing secret |

Set the site URL at build time and in the runtime. Store both server keys in
Cloudflare Worker encrypted runtime secrets. Keep the mode in runtime settings.
Never store credentials in source, browser variables, build output or logs.
Deploy the new Worker version with all related bindings together.

Prefer a restricted server key. Verify permissions for Checkout Session creation
and retrieval with the PaymentIntent expanded. Verify any additional access
needed for receipt lookups or authorized gift-card refunds and reconciliation.
A matching `rk_` or `sk_` key prefix and `whsec_` signing-secret format only
check configuration shape. They cannot establish the account, permissions,
destination ownership or actual signature validity.

Use a separate sandbox destination and isolated database and game server.
Never switch the public Worker to test mode or send sandbox events to it.
Both the configured site and request hostname are checked for new sales on
`realfiction.live` and `www.realfiction.live`. A missing or invalid configured
site URL blocks test sales. Authenticated recovery of an existing payment uses
the matching API key and mode independently of signing-secret availability.

## Catalog

RealFiction constructs one-time Stripe Checkout Sessions with inline
`price_data` from server-resolved products. No manual Stripe Price creation
is required. Existing Stripe catalog records and historical orders should
remain intact. Consult `lib/store/delivery-policy.ts` for sale requirements.

## Webhook endpoint

Configure a single production destination at

```
https://realfiction.live/api/webhooks/stripe
```

Use the live account's Snapshot destination for this URL. Use a separate
non-production host with the same path for sandbox deliveries.

Subscribe each environment’s destination to all nine events.

```
checkout.session.completed
checkout.session.async_payment_succeeded
checkout.session.async_payment_failed
checkout.session.expired
refund.created
refund.updated
refund.failed
charge.dispute.created
charge.dispute.closed
```

| Event | Ordinary order outcome after verification |
| --- | --- |
| `checkout.session.completed` (payment_status `paid`) | Order paid → fulfilled |
| `checkout.session.completed` (still `unpaid`) | Stays pending; waits for the async result |
| `checkout.session.async_payment_succeeded` | Order paid → fulfilled |
| `checkout.session.async_payment_failed` | Store credit released once; order cancelled; no entitlement |
| `checkout.session.expired` | Store credit released once; unpaid order cancelled; a paid order is untouched |
| `refund.created` / `refund.updated`, status ≠ `succeeded` | Recorded only — never revokes |
| `refund.created` / `refund.updated`, status `succeeded`, **full** amount | Order revoked (refund) |
| `refund.*` succeeded, **partial** amount | `payment_reviews` manual review — never auto-revokes a whole order |
| `refund.failed` | Recorded only — access is never removed |
| `charge.dispute.created` | Order revoked (chargeback) |
| `charge.dispute.closed`, `lost` | Stays revoked (idempotent re-revoke) |
| `charge.dispute.closed`, `won` / other | Manual review — access is never auto-restored |

Refunds and disputes may change access only when their PaymentIntent matches
the recorded Stripe payment. Unmatched operations go to `payment_reviews`.
Gift cards use separate stored-value, freeze and dispute handlers. Investigate
unmatched or out-of-order events before acting on access or balances.

This release expects **Snapshot** events using `2026-04-22.dahlia`.
Session creation pins that version in `lib/payments.ts`. Validate new API
versions in isolation before changing the destination or request version.

## Delivery diagnostics

- `401` indicates signature verification failed. Check the signing secret,
  exact raw body, destination and five-minute timestamp tolerance.
- `202` indicates a signed delivery was ignored for missing or mismatched
  environment information. Investigate immediately, since retries will stop.
- `500` indicates a processing failure. Check the event ID and database
  availability. A persisted, unprocessed event can run again safely.
- `200` includes successful work, previously processed events and manual
  reviews. Check the order, audit trail and reward acknowledgement explicitly.
- A checkout `503` can indicate missing or mismatched settings. Check the
  deployment bindings before creating any new order.

## Checkout attempt lifecycle (bounded)

The application uses a one-hour checkout window. Reusing the same order key
after provider idempotency records expire could create another payable Session.

| Property | Value |
| --- | --- |
| Attempt lifetime | **1 hour** (`CHECKOUT_ATTEMPT_TTL_SECONDS`) |
| Stripe Session lifetime | **1 hour** — sent as an explicit `expires_at` |
| Retry/resume window | While the attempt is unclosed **and** unexpired |
| `after_expiration.recovery` | **Never enabled** (a recovery URL is a second payable link) |

**Identity.** The browser generates a random `checkoutAttemptId` (UUID) per
checkout intent and reuses it across retries. The server binds it to the account,
the canonical server-resolved cart (slugs, quantities, provider, store-credit
choice) and the **verified Minecraft UUID**.

**Postgres checkout attempt constraints**

1. `unique (user_id, attempt_id)` — one internal order per attempt.
2. `unique (user_id, cart_fingerprint) where closed_at is null` — the
   **active-cart lock**: at most one *live* checkout per account+cart, no matter
   how many attempt UUIDs exist. This is what stops two browser tabs, or a reload
   that lost its client-side id, from opening two payable Sessions.

**What happens on retry**

- *Same attempt, still active, Session valid* → the stored Session URL is
  returned. Stripe is not called.
- *Different attempt, same cart, one already active* → the live Session is
  returned when usable; otherwise `409 checkout_already_in_progress`.
- *Attempt expired or closed* → `409 checkout_attempt_expired`. Stripe is **not**
  called with that order again, because its idempotency key may have been pruned.
  The order stays immutable and auditable.
- *Ambiguous Stripe response* → retry within the window reuses the same
  order-derived key (`realfiction-checkout:<order-id>`), so Stripe replays the
  original Session. Attachment is compare-and-set: a *different* Session can
  never replace an already-attached one.

A closed checkout attempt does not establish eligibility to buy another term.
The database independently prevents overlapping access by account and Minecraft
UUID. Only start a new attempt once existing access and unresolved payments
are cleared. The browser stores its attempt ID in `sessionStorage` for retries.

## Receipts and fulfillment email

Stripe Checkout receives the buyer’s verified address as `customer_email` and
`payment_intent_data[receipt_email]`. Verify live receipt settings separately
for payments and refunds. RealFiction also queues its own delivery confirmation.

The webhook commits a durable `email_deliveries` entry in the payment
transaction. The Worker’s scheduled handler drains the queue every five
minutes (`wrangler.toml`). Inspect delivery state separately from charge
and entitlement state. A mail outage should never trigger another purchase.

| Cloudflare setting | Name | Notes |
| --- | --- | --- |
| **Secret** (runtime) | `RESEND_API_KEY` | Runtime only — **never** a Build variable |
| Variable (runtime) | `EMAIL_FROM` | `RealFiction <support@realfiction.live>` |
| Variable (runtime) | `EMAIL_SUPPORT_ADDRESS` | `support@realfiction.live` |

Verify the sender domain, SPF and DKIM in Resend before launch. Send a test
to a mailbox you control, then verify the From and Reply-To headers. Check
Stripe public support details and Supabase Auth SMTP separately. Those
services do not use the Worker’s mail settings. Use `support@realfiction.live`
for both. Keep legacy account replies routed to the same Support mailbox.
Keep the confirmation and recovery targets on the Auth redirect allowlist
at `https://realfiction.live/account` and
`https://realfiction.live/account/reset-password`. Use the standard
`{{ .ConfirmationURL }}` in both templates and disable link tracking on
single-use links. Never forward a customer’s reset URL in a support ticket.

Without `RESEND_API_KEY` the queue is not lost: deliveries park as
`unconfigured` without consuming their attempt budget, and send once the binding
is added.
