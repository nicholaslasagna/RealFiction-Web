"use client"

import { GIFT_CARD_DENOMINATIONS } from "@/lib/gift-card/checkout-policy"
import Image from "next/image"
import Link from "next/link"
import { ShoppingCart, Trash2 } from "lucide-react"

import { useEffect, useMemo, useRef, useState } from "react"

import { GiftCardPurchaseForm } from "@/components/gift-card/purchase-form"
import { Badge } from "@/components/ui/badge"
import { PurchaseConfirmation } from "@/components/store/purchase-confirmation"
import { PURCHASE_CONFIRMATION } from "@/lib/store/purchase-eligibility"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  productCategories,
  STORE_BANNER_HEIGHT,
  STORE_BANNER_WIDTH,
  storeProducts,
  type ProductCategory
} from "@/lib/data"
import { DURATION_LABEL, findPrice, STORE_SECTIONS } from "@/lib/store/catalog"
import { computeCreditApplication, STRIPE_USD_MINIMUM_CENTS } from "@/lib/store-credit"
import { TERM_DAYS, type EntitlementView } from "@/lib/store/access-view"
import { ProductCard } from "@/components/store/product-card"
import { cn, formatCurrency } from "@/lib/utils"


/** sessionStorage key for the in-progress checkout attempt (UX only). */
const CHECKOUT_ATTEMPT_STORAGE_KEY = "rf.checkoutAttempt"

/**
 * A single payment brand mark.
 *
 * Official brand SVGs on a white pill so they stay legible on the dark cart
 * surface. `alt=""` is deliberate — these are decorative inside a group that
 * already has an accessible label; announcing each brand individually would
 * imply a definitive accepted-methods list, which Stripe does not guarantee.
 */
function PayMark({ src }: { src: string }) {
  return (
    // Pill sized for the WIDEST mark. The wordmarks (Visa 256x83, Apple Pay and
    // Google Pay ~512x210) are far wider than the square ones, so a narrow pill
    // silently squeezes them to ~11-14px tall while Amex/Mastercard stay full
    // size — inconsistent and unreadable. 58px wide with an 18px height cap
    // renders every mark at 15-18px.
    <span className="inline-flex h-9 w-[58px] items-center justify-center rounded bg-white px-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        aria-hidden
        className="max-h-[18px] max-w-[46px] w-auto object-contain"
        loading="lazy"
        decoding="async"
      />
    </span>
  )
}

export function Storefront({
  giftCardsEnabled = false,
  buyerEmail = null,
  signedIn,
  linkedUsername,
  entitlements = []
}: {
  signedIn: boolean
  linkedUsername: string | null
  /** Real expiry dates, server-resolved. Never inferred from a duration. */
  entitlements?: EntitlementView[]
  /**
   * Server-resolved. True only when Stripe approval, the feature flag, gift-card
   * cryptographic keys, the email configuration, AND the reviewed tax treatment
   * are all present. Defaults false so a caller that forgets to pass it renders
   * the paused notice.
   */
  giftCardsEnabled?: boolean
  buyerEmail?: string | null
}) {
  // Which duration each product card is showing. Defaults to the shortest, so
  // nothing is preselected at a higher price than the customer asked for.
  const [selectedDuration, setSelectedDuration] = useState<Record<string, string>>({})
  const [category, setCategory] = useState<ProductCategory | "all">("all")
  // One duration slug per product. Email gift cards have their own checkout.
  const [cart, setCart] = useState<Record<string, string>>({})
  const [applyCredit, setApplyCredit] = useState(false)
  const [storeCreditCents, setStoreCreditCents] = useState(0)
  const [checkoutState, setCheckoutState] = useState<string | null>(null)
  const [purchaseConfirmed, setPurchaseConfirmed] = useState(false)
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  // Identity of the CURRENT checkout intent. Cleared whenever the cart changes,
  // so a different cart can never reuse a previous attempt id.
  const checkoutAttemptIdRef = useRef<string | null>(null)
  const cartRef = useRef<HTMLElement>(null)

  // Deep link: /store#<category> (e.g. from the homepage perk cards)
  // pre-selects that category filter. Runs on mount and on hash changes.
  useEffect(() => {
    const valid = new Set(productCategories.map((c) => c.id as string))
    function applyHash() {
      const hash = window.location.hash.replace(/^#/, "")
      if (hash && valid.has(hash)) {
        setCategory(hash as ProductCategory | "all")
      }
    }
    applyHash()
    window.addEventListener("hashchange", applyHash)
    return () => window.removeEventListener("hashchange", applyHash)
  }, [])

  // Load the signed-in user's store-credit balance so it can be applied at
  // checkout. The amount actually applied is always recomputed server-side.
  useEffect(() => {
    if (!signedIn) {
      return
    }
    let active = true
    fetch("/api/account/store-credit", { headers: { Accept: "application/json" }, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { balanceCents?: number } | null) => {
        if (active && body && typeof body.balanceCents === "number") {
          setStoreCreditCents(Math.max(0, Math.trunc(body.balanceCents)))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [signedIn])

  const sections = useMemo(
    () =>
      productCategories
        .filter((c) => c.id !== "all" && (category === "all" || category === c.id))
        .map((c) => ({
          meta: c,
          id: c.id,
          products: c.id === "gift-cards" ? [] : storeProducts.filter((p) => p.category === c.id)
        }))
        .filter((s) => s.products.length > 0 || s.id === "gift-cards"),
    [category]
  )

  const cartLines = Object.values(cart).flatMap((slug) => {
    const selected = findPrice(slug)
    if (!selected) return []
    const { product, price } = selected
    return [{
      id: product.id,
      slug,
      name: `${product.name} · ${DURATION_LABEL[price.months]} (${TERM_DAYS[price.months]} days)`,
      total: price.priceCents,
      art: product.banner
    }]
  })
  const total = cartLines.reduce((sum, item) => sum + item.total, 0)

  // Share the server's rules for the preview. The actual balance and amount
  // are always checked again at checkout.
  const creditAvailable = signedIn && storeCreditCents > 0
  const { creditCents: creditToApply, dueCents } = computeCreditApplication(
    total, storeCreditCents, applyCredit && creditAvailable
  )
  const fullCredit = creditToApply > 0 && dueCents === 0
  const creditLimited = applyCredit && creditAvailable && !fullCredit && total > 0 && creditToApply < storeCreditCents
  const deliveryReady = Boolean(linkedUsername?.trim())
  const hasPayableCart = cartLines.length > 0 && total > 0
  const canCheckout = signedIn && hasPayableCart && deliveryReady && (fullCredit || (purchaseConfirmed && dueCents >= STRIPE_USD_MINIMUM_CENTS))

  // Persist only the cart shape. Never send a username or a credit amount.
  const clientCartKey = useMemo(
    () => JSON.stringify({ items: Object.values(cart).sort(), applyCredit }),
    [cart, applyCredit]
  )

  // Persist the active attempt id for THIS cart so a same-tab refresh resumes
  // the same checkout instead of starting a second one. Purely a UX aid — the
  // database active-cart lock is the real guarantee. Contains no personal data
  // and no secrets: a random UUID plus a hash-free cart shape.
  useEffect(() => {
    if (typeof window === "undefined") {
      return
    }
    try {
      const stored = window.sessionStorage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY)
      const parsed = stored ? (JSON.parse(stored) as { cartKey?: string; attemptId?: string }) : null
      // Only restore when it belongs to the cart currently on screen.
      checkoutAttemptIdRef.current =
        parsed && parsed.cartKey === clientCartKey && typeof parsed.attemptId === "string"
          ? parsed.attemptId
          : null
      if (!checkoutAttemptIdRef.current) {
        window.sessionStorage.removeItem(CHECKOUT_ATTEMPT_STORAGE_KEY)
      }
    } catch {
      // Storage unavailable (private mode/quota) — fall back to in-memory only.
      checkoutAttemptIdRef.current = null
    }
  }, [clientCartKey])

  function clearCheckoutAttempt() {
    checkoutAttemptIdRef.current = null
    try {
      window.sessionStorage.removeItem(CHECKOUT_ATTEMPT_STORAGE_KEY)
    } catch {
      // ignore
    }
  }

  function removeFromCart(productId: string) {
    if (checkoutBusy) return
    setCheckoutState(null)
    setCart((current) => {
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  function addToCart(slug: string) {
    const selected = findPrice(slug)
    if (checkoutBusy || !selected) return
    const { product } = selected
    const replaced = cart[product.id] && cart[product.id] !== slug
    setCheckoutState(replaced ? `Updated the duration for ${product.name}.` : null)
    setCart((current) => ({ ...current, [product.id]: slug }))
    // On mobile the cart sits below the whole product list — bring it into view
    // so the item visibly lands and checkout is right there, no long scroll.
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => {
        cartRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      })
    }
  }

  async function checkout(provider: "stripe") {
    // Guard against double submission: a second click while the first request is
    // in flight would create a second checkout attempt. The server also collapses
    // duplicate attempts onto one order, but the button must not invite it.
    if (checkoutBusy || !canCheckout) {
      return
    }

    // One cryptographically random id per checkout intent, REUSED for every
    // retry of that intent (that is why it is a ref, not a fresh value per
    // call). The server binds it to this account + cart, and a unique DB
    // constraint turns any number of retries or duplicate tabs into exactly one
    // order — and therefore one payable Stripe session.
    if (!checkoutAttemptIdRef.current) {
      checkoutAttemptIdRef.current = crypto.randomUUID()
    }
    const checkoutAttemptId = checkoutAttemptIdRef.current
    try {
      window.sessionStorage.setItem(
        CHECKOUT_ATTEMPT_STORAGE_KEY,
        JSON.stringify({ cartKey: clientCartKey, attemptId: checkoutAttemptId })
      )
    } catch {
      // Storage unavailable — the DB lock still prevents a second checkout.
    }

    setCheckoutBusy(true)
    setCheckoutState("Getting your payment ready...")

    try {
      const response = await fetch("/api/store/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(!fullCredit && purchaseConfirmed ? PURCHASE_CONFIRMATION : {}) },
        body: JSON.stringify({
          provider,
          checkoutAttemptId,
          applyStoreCredit: applyCredit,
          items: cartLines.map((item) => ({ productId: item.slug, quantity: 1 }))
        })
      })

      const json = (await response.json()) as {
        checkoutUrl?: string | null
        completed?: boolean
        message?: string
        error?: string
        code?: string
      }

      // Fully covered by store credit — the order completed server-side with no
      // payment provider; send the buyer to their account to see it.
      if (json.completed) {
        clearCheckoutAttempt()
        window.location.href = "/account?checkout=success"
        return
      }
      if (json.checkoutUrl) {
        window.location.href = json.checkoutUrl
        return
      }
      // The server closes attempts that fail during order setup. Keep the
      // original ID for uncertain outcomes or a concurrent request in flight.
      if ((response.status === 409 && json.code !== "checkout_already_in_progress") ||
        (response.status === 503 && json.code === "checkout_not_started")) {
        clearCheckoutAttempt()
      }
      setCheckoutState(json.message ?? json.error ?? "This payment option is not ready yet.")
      setCheckoutBusy(false)
    } catch (error) {
      // Network failure: keep the SAME attempt id. Retrying must resume this
      // intent, not create a second order.
      setCheckoutState(error instanceof Error ? error.message : "Checkout failed.")
      setCheckoutBusy(false)
    }
    // Note: on the success paths above we intentionally leave the button
    // disabled — the page is navigating away to Stripe/account.
  }

  return (
    <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_390px]">
      <div className="min-w-0 space-y-6">
        {/* Horizontal scroll is right on a phone and wrong on a desktop: with the
            cart occupying 390px the filter row was 986px of content in a 790px
            column, so two filters sat permanently off-screen behind the cart.
            Wraps from `sm` up; still swipes below it. */}
        <div className="-mx-4 flex max-w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-2 sm:flex-wrap sm:overflow-x-visible">
          {productCategories.map((item) => {
            const Icon = item.icon
            const active = category === item.id

            return (
              <button
                key={item.id}
                aria-pressed={active}
                className={cn(
                  "inline-flex h-11 shrink-0 items-center gap-2 rounded-md border px-4 text-sm font-bold transition",
                  active
                    ? "border-amber-200/45 bg-amber-200/14 text-amber-100"
                    : "border-amber-200/14 bg-black/24 text-muted-foreground hover:bg-amber-200/8 hover:text-amber-100"
                )}
                onClick={() => setCategory(item.id)}
                type="button"
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="space-y-10">
          {sections.map((section) => {
            const SectionIcon = section.meta.icon
            const isGiftCards = section.meta.id === "gift-cards"
            // Gift cards have no rows in `storeProducts` — the purchase form
            // renders straight from GIFT_CARD_DENOMINATIONS — so the count has
            // to come from the same list the form does, or the badge disagrees
            // with what is on screen. It read a hardcoded empty array from when
            // this section could only ever be Coming Soon, which is why an
            // enabled storefront showed "Gift Cards 0" above nine denominations.
            const count = isGiftCards
              ? giftCardsEnabled
                ? GIFT_CARD_DENOMINATIONS.length
                : 0
              : section.products.length

            return (
              <section key={section.meta.id} id={section.meta.id} className="scroll-mt-24 space-y-4">
                <div className="flex items-center gap-2.5">
                  <span className="rounded-md border border-amber-200/20 bg-black/30 p-2">
                    <SectionIcon className="h-4 w-4 text-amber-200" />
                  </span>
                  <h2 className="display-font text-2xl font-semibold">{section.meta.label}</h2>
                  <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-muted-foreground">
                    {count}
                  </span>
                </div>

                {section.id === "supporter" ? (
                  <p className="max-w-prose text-sm leading-6 text-muted-foreground">
                    {STORE_SECTIONS.find((item) => item.id === "supporter")?.blurb}
                  </p>
                ) : null}
                {isGiftCards && giftCardsEnabled ? (
                  // Only reachable when the SERVER has confirmed every gate:
                  // feature flag, crypto keys, email configuration, and the
                  // reviewed tax treatment. The client is never the authority.
                  <Card className="minecraft-card">
                    <CardContent className="py-8">
                      <CardTitle className="display-font text-xl">Gift cards</CardTitle>
                      <p className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
                        Send RealFiction store credit by email. The recipient can claim it on their own account.
                      </p>
                      <div className="mt-6">
                        <GiftCardPurchaseForm buyerEmail={buyerEmail} />
                      </div>
                    </CardContent>
                  </Card>
                ) : isGiftCards ? (
                  <Card className="minecraft-card">
                    <CardContent className="flex flex-col items-start gap-3 py-8">
                      <Badge variant="outline">New sales paused</Badge>
                      <CardTitle className="display-font text-xl">Gift cards</CardTitle>
                      <p className="max-w-prose text-sm leading-6 text-muted-foreground">
                        New gift card purchases are paused. You can still claim an existing card using the
                        private link in your email and spend available store credit on eligible products.{" "}
                        <a className="underline hover:text-amber-100" href="/legal/gift-cards">Gift card terms</a>
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid gap-5 sm:grid-cols-2">
                    {section.products.map((product) => (
                      <ProductCard
                        key={product.id}
                        product={product}
                        selectedSlug={selectedDuration[product.id] ?? product.prices[0].slug}
                        onSelect={(slug) => setSelectedDuration((prev) => ({ ...prev, [product.id]: slug }))}
                        onAdd={addToCart}
                        entitlements={entitlements}
                        signedIn={signedIn}
                      />
                    ))}
                  </div>
                )}

              </section>
            )
          })}
        </div>
      </div>

      <aside
        ref={cartRef}
        className="min-w-0 scroll-mt-24 lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1"
      >
        <Card className="minecraft-panel">
          <CardHeader>
            <CardTitle className="display-font flex items-center gap-2 text-3xl">
              <ShoppingCart className="h-5 w-5 text-amber-200" />
              Server Cart
            </CardTitle>
            <CardDescription>Pay with store credit, Stripe, or both.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {!signedIn ? (
              <div className="rounded-lg border border-amber-200/18 bg-black/24 p-4">
                <div className="text-sm font-semibold text-white">Delivery</div>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Sign in to checkout and deliver rewards safely.
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200/14 bg-black/24 p-4">
                <div className="text-sm font-semibold text-white">Delivery</div>
                {deliveryReady ? (
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Delivering to{" "}
                    <span className="font-semibold text-emerald-200">{linkedUsername}</span>
                  </p>
                ) : (
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Link your Minecraft account before checkout so rewards know where to go.
                  </p>
                )}
              </div>
            )}

            <div className="grid gap-3">
              {cartLines.length === 0 ? (
                <div className="rounded-lg border border-dashed border-amber-200/18 bg-black/18 p-5 text-sm text-muted-foreground">
                  Choose a rank, a cosmetic or a lobby perk, then add a term to your cart.
                </div>
              ) : (
                cartLines.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-lg border border-amber-200/14 bg-black/24 p-3">
                    <div className="flex min-w-0 items-start gap-3">
                      {item.art ? (
                        <Image
                          alt=""
                          aria-hidden
                          src={item.art}
                          width={STORE_BANNER_WIDTH}
                          height={STORE_BANNER_HEIGHT}
                          className="h-9 w-[74px] shrink-0 rounded border border-white/10 object-cover"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <div className="font-semibold">{item.name}</div>
                        <div className="text-sm text-muted-foreground">{formatCurrency(item.total)}</div>
                      </div>
                    </div>
                    <button
                      aria-label={`Remove ${item.name}`}
                      className="rounded-md p-2 text-muted-foreground hover:bg-amber-200/10 hover:text-amber-100"
                      disabled={checkoutBusy}
                      onClick={() => removeFromCart(item.id)}
                      type="button"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
              {cartLines.length > 0 ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  One-time payment. Does not automatically renew. Adding a different duration replaces the one in your cart.
                </p>
              ) : null}
            </div>

            {/* Store credit — only when signed in with a positive balance. */}
            {creditAvailable ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-amber-200/16 bg-black/16 p-3 text-sm">
                <span className="font-semibold text-white">
                  Apply store credit
                  <span className="ml-2 font-normal text-muted-foreground">
                    {formatCurrency(storeCreditCents)} available
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-amber-300"
                  checked={applyCredit}
                  disabled={checkoutBusy}
                  onChange={(event) => {
                    setCheckoutState(null)
                    setApplyCredit(event.target.checked)
                  }}
                />
              </label>
            ) : null}

            {creditLimited ? (
              <p className="text-xs leading-5 text-amber-100" role="status">
                Stripe requires a minimum payment of {formatCurrency(STRIPE_USD_MINIMUM_CENTS)}. You’ll keep{" "}
                {formatCurrency(storeCreditCents - creditToApply)} in store credit.
              </p>
            ) : null}

            {/* Totals — break down credit when applied, otherwise a plain total. */}
            <div className="space-y-2 border-t border-border pt-4" aria-live="polite">
              {creditToApply > 0 ? (
                <>
                  <div className="flex items-center justify-between text-sm text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="font-mono">{formatCurrency(total)}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm text-emerald-200">
                    <span>Store credit</span>
                    <span className="font-mono">-{formatCurrency(creditToApply)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Due today</span>
                    <strong className="font-mono text-xl text-amber-100">{formatCurrency(dueCents)}</strong>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Total</span>
                  <strong className="font-mono text-xl text-amber-100">{formatCurrency(total)}</strong>
                </div>
              )}
            </div>

            <p className="text-xs leading-5 text-muted-foreground">
              One-time purchase in USD. Access ends after the term shown. By ordering you agree to the{" "}
              <Link href="/terms" className="text-amber-200 underline">Terms &amp; Refund Policy</Link>.
              {" "}See our <Link href="/privacy" className="text-amber-200 underline">Privacy Policy</Link>.
              {" "}Stripe processes any payment due after store credit.
            </p>
            {signedIn && deliveryReady && hasPayableCart && !fullCredit ? (
              <PurchaseConfirmation confirmed={purchaseConfirmed} onConfirm={setPurchaseConfirmed} busy={checkoutBusy} />
            ) : null}

            {!signedIn ? (
              <Button asChild className="w-full">
                <Link href="/account">Sign in to checkout</Link>
              </Button>
            ) : !deliveryReady ? (
              <Button asChild className="w-full" variant="outline">
                <Link href="/account">Link Minecraft account</Link>
              </Button>
            ) : fullCredit ? (
              <div className="grid gap-2">
                <Button
                  aria-label="Place order with store credit"
                  disabled={!canCheckout || checkoutBusy}
                  onClick={() => checkout("stripe")}
                  type="button"
                >
                  {checkoutBusy ? "Placing order…" : "Place order with store credit"}
                </Button>
              </div>
            ) : (
              <div className="grid gap-2">
                <Button
                  aria-label="Secure checkout through Stripe"
                  disabled={!canCheckout || checkoutBusy}
                  onClick={() => checkout("stripe")}
                  type="button"
                >
                  <span>
                    {checkoutBusy ? "Starting checkout…" : creditToApply > 0 ? `Pay ${formatCurrency(dueCents)}` : "Checkout"}
                  </span>
                </Button>
                {/* Representative marks, not an accepted-methods list. Stripe
                    Checkout decides what each buyer is actually offered, so the
                    row is labelled as examples and always sits next to the
                    "shown at checkout" copy. PayPal is deliberately absent. */}
                <div className="space-y-2 text-center">
                  <p className="text-xs font-medium text-slate-200">Secure checkout through Stripe</p>
                  <div
                    role="img"
                    aria-label="Example payment methods including Visa, Mastercard, American Express, Apple Pay and Google Pay. The methods available to you are shown at checkout."
                    className="flex flex-wrap items-center justify-center gap-1.5"
                  >
                    <PayMark src="/images/payments/visa.svg" />
                    <PayMark src="/images/payments/mastercard.svg" />
                    <PayMark src="/images/payments/amex.svg" />
                    <PayMark src="/images/payments/apple-pay.svg" />
                    <PayMark src="/images/payments/google-pay.svg" />
                    <span
                      aria-hidden
                      className="inline-flex h-9 items-center rounded border border-white/15 px-2 text-[11px] font-medium text-muted-foreground"
                    >
                      + more
                    </span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Eligible payment methods are shown at checkout based on your location, device,
                    currency, and purchase amount.
                  </p>
                </div>
              </div>
            )}

            {checkoutState ? (
              <p
                className="rounded-md border border-border bg-background/55 p-3 text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                {checkoutState}
              </p>
            ) : null}

          </CardContent>
        </Card>
      </aside>
    </div>
  )
}
