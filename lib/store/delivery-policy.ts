import type { CheckoutLine } from "@/lib/store-server"
import { TERM_DAYS } from "./access-view"
import { deliveryPermission, findPrice } from "./catalog"

/** No side effects. Check resolved database rows before reserving money. */
export function prepareDelivery(lines: readonly CheckoutLine[]): CheckoutLine[] | null {
  const seen = new Set<string>()
  const verified: CheckoutLine[] = []
  for (const line of lines) {
    const row = line.product
    const match = findPrice(row.slug)
    if (!match) return null
    const { product, price } = match
    const permission = deliveryPermission(product.id)
    const days = TERM_DAYS[price.months]
    const metadata = row.metadata
    if (
      !permission || seen.has(product.id) || line.quantity !== 1 ||
      !row.active || row.category !== product.category || row.currency !== "USD" ||
      row.price_cents !== price.priceCents || line.lineTotalCents !== price.priceCents ||
      row.fulfillment_type !== "subscription" || row.duration_days !== days ||
      metadata?.safe_reward !== true || metadata.duration_months !== price.months ||
      metadata.luckperms_permission !== permission ||
      Object.keys(metadata).some((key) => key.startsWith("luckperms_") && key !== "luckperms_permission")
    ) return null
    seen.add(product.id)
    // Stripe must describe exactly the same features as the storefront.
    verified.push({ ...line, product: {
      ...row, name: `${product.name} (${days} days)`, description: product.description
    } })
  }
  return verified.length ? verified : null
}
