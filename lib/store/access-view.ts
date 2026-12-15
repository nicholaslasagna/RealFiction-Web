// Display existing access using authoritative dates from the server.
export const TERM_DAYS = { 1: 30, 3: 90, 6: 180, 12: 365 } as const

export type EntitlementView = {
  /** Catalog product id, i.e. the slug without the `product:` prefix. */
  productId: string
  /** Server-provided expiry. Null means non-expiring, which store products are not. */
  expiresAt: string | null
}

/**
 * A raw entitlement row, as stored. The account page and the storefront read
 * the same table, so they share this shape.
 */
export type EntitlementRecord = {
  entitlement_key: string
  status?: string | null
  expires_at?: string | null
}

/**
 * THE rule for "does this account currently hold this?".
 *
 * An entitlement is CURRENT only while both are true:
 *   1. its status is `active` — a revoked or refunded grant is not ownership; and
 *   2. it has not expired — no `expires_at` (a permanent grant), or one in the
 *      future.
 *
 * Condition 2 is the one that gets forgotten, because `status` stays `active`
 * on a term grant after its date passes: nothing sweeps the column, and nothing
 * should — the row is the historical record of a real purchase. Expiry is a
 * function of the DATE, not of a flag, and reading only the flag is what made
 * the account page report a May 30 one-month purchase as owned indefinitely.
 *
 * Stacking works naturally: a customer with several rows for one product is
 * current while ANY of them is unexpired, which is the furthest-out date.
 *
 * Returns the slugs (`product:` prefix removed), not the raw rows, so callers
 * cannot accidentally re-derive ownership from a row this already rejected.
 */
export function activeEntitlementSlugs(
  rows: readonly EntitlementRecord[],
  now: number = Date.now()
): Set<string> {
  const active = new Set<string>()

  for (const row of rows) {
    // Absent status is treated as active: the storefront query filters on
    // status server-side and does not always re-select the column.
    const status = (row.status ?? "active").trim().toLowerCase()
    if (status !== "active") {
      continue
    }

    const expiry = row.expires_at ?? null
    if (expiry) {
      const parsed = Date.parse(expiry)
      // An UNPARSEABLE date is treated as expired, not as permanent. Reading a
      // corrupt value as "never expires" would grant access forever.
      if (Number.isNaN(parsed) || parsed <= now) {
        continue
      }
    }

    active.add(String(row.entitlement_key).replace(/^product:/, ""))
  }

  return active
}

export type AccessState =
  | { kind: "none" }
  | { kind: "active"; label: string; expiresAt: string }
  | { kind: "expired"; label: string; expiredAt: string }

export function formatAccessDate(value: string): string | null {
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) {
    return null
  }
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(
    new Date(parsed)
  )
}

/**
 * The furthest-out expiry this account holds for a product.
 *
 * A product can have several entitlement rows — one per paid order item — and
 * the customer's real access runs to the latest of them. Taking the max is what
 * makes two stacked purchases read as one continuous period.
 */
export function latestExpiry(
  productId: string,
  entitlements: readonly EntitlementView[]
): string | null {
  let latest: number | null = null
  for (const entitlement of entitlements) {
    if (entitlement.productId !== productId || !entitlement.expiresAt) {
      continue
    }
    const parsed = Date.parse(entitlement.expiresAt)
    if (!Number.isNaN(parsed) && (latest === null || parsed > latest)) {
      latest = parsed
    }
  }
  return latest === null ? null : new Date(latest).toISOString()
}

export function accessStateFor(
  productId: string,
  entitlements: readonly EntitlementView[],
  now: number = Date.now()
): AccessState {
  const expiry = latestExpiry(productId, entitlements)
  if (!expiry) {
    return { kind: "none" }
  }

  const parsed = Date.parse(expiry)
  const formatted = formatAccessDate(expiry)
  if (!formatted) {
    return { kind: "none" }
  }

  return parsed > now
    ? { kind: "active", label: `Active until ${formatted}`, expiresAt: expiry }
    : { kind: "expired", label: `Expired ${formatted}`, expiredAt: expiry }
}

/** Estimate from checkout time. The actual term starts at fulfillment. */
export function projectedExpiry(months: keyof typeof TERM_DAYS, now: number = Date.now()): string {
  return new Date(now + TERM_DAYS[months] * 86_400_000).toISOString()
}

export function projectionSentence(months: keyof typeof TERM_DAYS, now: number = Date.now()): string | null {
  const formatted = formatAccessDate(projectedExpiry(months, now))
  return formatted ? `Estimated expiration if purchased today is ${formatted}.` : null
}

/** Customer-facing wording for checkout refusals. No reason codes, no internals. */
export const CHECKOUT_ERRORS: Record<string, string> = {
  product_not_sold: "That item is not available for purchase. Anything you already have is unaffected.",
  gift_cards_disabled: "Gift cards are not available yet.",
  paypal_disabled: "That payment method is not available. Please continue with secure card payment.",
  service_unavailable:
    "We could not start checkout safely just now. Nothing was charged. Please try again shortly.",
  checkout_failed: "We could not start checkout. Nothing was charged. Please try again."
}

export function checkoutErrorMessage(code: string | null | undefined, fallback?: string | null): string {
  if (code && CHECKOUT_ERRORS[code]) {
    return CHECKOUT_ERRORS[code]
  }
  return fallback ?? CHECKOUT_ERRORS.checkout_failed
}
