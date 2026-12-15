// The public Worker replaces x-rf-checkout-country with the result from
// Cloudflare. The second header is the buyer's declaration, not proof of age.
// Never persist a birth date or send a visitor IP to the payment provider here.
export const PURCHASE_CONFIRMATION = { "x-rf-purchase-confirmation": "us-adult-v1" } as const

export function paidCheckoutError(request: Request): string | null {
  if (request.headers.get("x-rf-checkout-country") !== "US") {
    return "New payments are available only from the United States. If your location was detected incorrectly, contact support@realfiction.live."
  }
  if (request.headers.get("x-rf-purchase-confirmation") !== PURCHASE_CONFIRMATION["x-rf-purchase-confirmation"]) {
    return "Refresh the store and confirm that you are at least 18 and live in the United States before paying."
  }
  return null
}
