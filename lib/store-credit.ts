// Pure store-credit math (no "server-only" so it's unit testable).
//
// The server is always the source of truth for `availableCents` (read from
// store_credit_ledger). This only decides how much of a cart a given balance
// covers. All integer cents; credit can never exceed the balance or the
// subtotal, and `dueCents` is never negative.

// Mixed payments must leave a valid USD charge. A fully covered order
// bypasses Stripe and can spend the exact subtotal.
export const STRIPE_USD_MINIMUM_CENTS = 50

export type CreditApplication = {
  creditCents: number
  dueCents: number
}

export function computeCreditApplication(
  subtotalCents: number,
  availableCents: number,
  apply: boolean
): CreditApplication {
  const subtotal = Math.max(0, Math.trunc(subtotalCents || 0))
  const available = Math.max(0, Math.trunc(availableCents || 0))

  if (!apply || available <= 0 || subtotal <= 0) {
    return { creditCents: 0, dueCents: subtotal }
  }

  const creditCents = available >= subtotal
    ? subtotal
    : Math.min(available, Math.max(0, subtotal - STRIPE_USD_MINIMUM_CENTS))
  return { creditCents, dueCents: subtotal - creditCents }
}
