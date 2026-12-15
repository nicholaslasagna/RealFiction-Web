# RealFiction payment launch checklist

A working Checkout page alone does not prove payment delivery. Verify the database,
the live Stripe destination, the Worker and RealCore before announcing sales.
Use [Stripe setup](STRIPE_SETUP.md) for the event list and failure handling.

## Lobby setup for timed ranks

1. Check for existing groups or assignments before using either name. Create
   two independent groups in the shared LuckPerms store. Each should have a
   single permanent, global, true permission. The group membership itself
   always expires. Do not inherit an old group or grant an operator wildcard.

   | Group | Permission |
   | --- | --- |
   | `realvip` | `realfiction.rank.realvip` |
   | `realsupporter` | `realfiction.rank.realsupporter` |

2. On Lobby1 (`lobby-1`), merge the [six options](../realcore/examples/lobby-rank-effects.yml)
   into the existing RealCore config. Preserve other options and player selections.
   Use the tested RealCore rank build with lobby, cosmetics and rewards enabled.
   Verify both groups after restart and check `rf rewards status`.
3. Apply `20261215212652_timed_rank_lobby_delivery.sql` before enabling the storefront.
   The queue sends rank actions only to Lobby1. The poller supplies the original
   entitlement expiry to LuckPerms, including after a link change. A detached
   account keeps its website entitlement until expiration and can link again.
   Review any failed rank action before retrying. Never grant a permanent group
   as a workaround.
4. To pause sales, revert the website release or deactivate only the eight term
   SKUs. Keep the rank consumer, database routes, permissions and effects in
   service for purchases, refunds and relinks until the last term is resolved.
   Do not restore a previous database snapshot over later transactions.

## 1. Verify which purchases are supported

- Sign in with a verified email address and exactly one verified Minecraft link.
  Ordinary purchases use the linked account name and UUID, including the Floodgate
  prefix for Bedrock. The checkout endpoint refuses username gifts and alternate
  recipients. Check that both Java and Bedrock accounts receive their own rewards.
- RealVIP and RealSupporter are independent ranks. Verify each dedicated
  LuckPerms group before selling it. RealVIP uses `realvip` for Rose Aura and
  Stardust Trail. RealSupporter uses `realsupporter` for Aurora Aura, Ember Aura,
  Comet Trail and Enchanted Trail. Check the account badge and equip one aura
  and one trail in the lobby with `/cosmetics`. Test each rank separately and
  together, including expiration and reversal of one while retaining the other.
  Verify [RealRankDisplay](../realrankdisplay/README.md) on the proxy and every
  backend. Use a second client to check the sender's network player list tag
  and public chat after a switch. On Bedrock, check the native list for
  `[VIP]`, `[SUP]` or `[VIP+SUP]` and verify `/ranklist` as the fallback. Check removal without reconnecting. Never add
  a LuckPerms prefix to the dedicated groups to implement this.
  Preserve unrelated groups, orders and entitlements. Verify database prices,
  durations and the exact group or permission against `lib/store/catalog.ts`.
- Sell one term per product family, quantity one. Terms run 30, 90, 180 or 365
  days with a single charge. Active or unresolved access for the same buyer or
  player blocks another purchase in that family. Resume the existing checkout
  or wait for the prior term to expire. Do not promise stacking or auto-renewal.
  Ordinary checkout limits accounts to 10 attempts per five minutes.
- A fully credit-funded order needs no Stripe Session. Mixed payments reserve
  only the applied credit and charge the remaining balance.
- Email gift cards have a separate checkout and delivery system. Keep sales
  disabled pending review of stored-value rules, tax treatment, claim encryption,
  abuse limits, email delivery and reversals. See `lib/gift-card/checkout-policy.ts`.
  Existing claims and refunds still need their original keys and records.
  Keep `STRIPE_GIFT_CARDS_APPROVED` unset or false until Stripe has confirmed
  this merchant's program. Document coverage and any conditions privately.
  This extra flag gates new sales only. It does not replace the existing
  `STORE_GIFT_CARDS_ENABLED`, tax, mail, encryption and abuse checks.
- The network is for players aged 13 and up. Site accounts and orders are 18+.
  New payments require a US connection and the buyer's confirmation of age,
  US residency and current location. Full-credit redemption is unaffected.
  Keep the Worker as the only public entry point. It overwrites the country
  header with the value derived from Cloudflare request metadata before
  routing. A bare Next.js server must never be public or trust these headers.
  Direct local requests without a Worker country fail closed on new payments.
  Browser confirmation is a declaration, not identity verification.
- Review [Stripe business restrictions](https://stripe.com/legal/restricted-businesses),
  [state registrations](https://docs.stripe.com/tax/registering) and product
  tax treatment for card, mixed and credit-only sales with qualified advisers.
  A working payment or an active tax settings page does not establish coverage.
  Check gift refunds, small balance rights and unclaimed property before
  closing an account. Preserve proof of purchase and outstanding balances.

## 2. Validate an isolated deployment

Use a separate Stripe sandbox, non-production Worker or localhost, isolated
Supabase data, test mailboxes and a separate Minecraft test server. Never use
the public site, live credentials, production player data or real charges for tests.
Set the sandbox site URL explicitly, for example `http://localhost:3000`.
Use `STRIPE_ENVIRONMENT=test` and matching sandbox keys. Configure the same
nine events against that environment's `/api/webhooks/stripe` path.

1. Apply the reviewed migrations, including `20261215202550_guard_ordinary_store_access.sql`.
   Check product prices, term lengths and permission mappings against the catalog.
2. Verify a paid sandbox order from checkout through the signed webhook,
   `webhook_events.processed_at`, order, entitlement, `reward_queue`, RealCore
   acknowledgement, correct LuckPerms node and `email_deliveries`. A return
   URL alone proves nothing. Verify the feature in game, then check expiry.
3. Repeat with mixed and full credit. Exercise two open tabs, duplicate
   deliveries, a temporary database failure plus retry, an expired checkout,
   a failed delayed payment, a full refund and a partial refund. Check that
   access, credit and notifications change only once.
4. Verify unmatched rank grants, username gifts, missing or ambiguous links, repeated
   products and overlapping active terms are rejected before payment.
5. Run the project tests and type checks. Verify webhook delivery independently
   of scheduled reconciliation, which can also recover a paid order.

## 3. Configure production

Use the dedicated RealFiction account. Check activation, payment and payout
status, outstanding verification requirements, customer support details,
statement descriptor, approved payment methods and applicable tax settings.
Keep the public site on live mode throughout.

| Setting | Production requirement |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://realfiction.live` in the build and Worker runtime |
| `STRIPE_ENVIRONMENT` | `live` in the Worker runtime |
| `STRIPE_SECRET_KEY` | Encrypted live server key from RealFiction, preferably restricted |
| `STRIPE_WEBHOOK_SECRET` | Encrypted signing secret for the live destination below |
| Supabase | Correct public build settings, runtime project URL and encrypted `SUPABASE_SERVICE_ROLE_KEY` |
| RealCore | Matching server authentication and working reward polling and acknowledgements |
| Email | Encrypted `RESEND_API_KEY`, verified `EMAIL_FROM` and correct `EMAIL_SUPPORT_ADDRESS` |

Configure **one live Snapshot destination** at
`https://realfiction.live/api/webhooks/stripe`. Subscribe to all nine events
listed in [Stripe setup](STRIPE_SETUP.md#webhook-endpoint). Check its status and
delivery history. Deploy the verified Worker version with the matching runtime
bindings, database migration and five-minute scheduled handler.

PayPal is independent and disabled by default. Neither `sandbox` nor `production`
enables it. Leave it disabled unless reviewed separately. Its opt-in requires
`PAYPAL_ENVIRONMENT=live`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` and
`PAYPAL_WEBHOOK_ID` for `https://realfiction.live/api/webhooks/paypal`.
Its events are `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED` and
`PAYMENT.CAPTURE.REVERSED`.

## 4. Observe normal traffic and handle incidents

Monitor live delivery history, failed webhooks, unresolved orders, payment
reviews, undelivered rewards and mail queue failures. Follow the first genuine
purchase through delivery without creating a test transaction on production.
If delivery breaks, pause new sales while preserving webhook processing,
reconciliation, claim keys and existing order history. Resolve the cause before
replaying failed events. Never manually grant a second reward or release a
credit hold on the basis of a local timeout.
