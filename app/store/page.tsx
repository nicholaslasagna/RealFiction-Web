import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"

import { HolidayStoreBanner } from "@/components/holiday-store-banner"
import { Reveal } from "@/components/reveal"
import { FairPlayPromise } from "@/components/store/fair-play"
import { Storefront } from "@/components/storefront"
import { Button } from "@/components/ui/button"
import { evaluateGiftCardAvailability } from "@/lib/gift-card/checkout-policy"
import { isGiftCardCryptoConfigured } from "@/lib/gift-card/crypto"
import { isStripeConfigured } from "@/lib/payment-readiness"
import { getStorefrontAccess } from "@/lib/store/ownership"
import { getVerifiedMinecraftLink } from "@/lib/store-server"
import { getAuthenticatedUser } from "@/lib/supabase/server"

export const metadata: Metadata = {
  title: "Store",
  description:
    "Choose RealFiction cosmetics, pets, particles, username colors, and lobby perks with one-time payments for 30, 90, 180, or 365 days."
}

// Checkout eligibility (signed in + linked account) is gated in the cart, so
// this needs fresh per-request auth state.
export const dynamic = "force-dynamic"

export default async function StorePage() {
  const user = await getAuthenticatedUser().catch(() => null)
  const link = user ? await getVerifiedMinecraftLink(user.id).catch(() => null) : null
  // Authoritative access, resolved server-side: real entitlement expiry dates,
  // never inferred from a product's duration. The browser is shown these; it is
  // never asked for them.
  const ownership = await getStorefrontAccess(user?.id ?? null)
  // Availability is decided on the SERVER. A browser cannot turn gift cards on
  // by editing state, and a missing key renders the coming-soon card rather
  // than a purchase form that would fail at checkout.
  const giftCards = evaluateGiftCardAvailability(process.env, {
    stripeConfigured: isStripeConfigured(process.env),
    cryptoConfigured: isGiftCardCryptoConfigured(process.env)
  })
  return (
    <section>
      <HolidayStoreBanner />
      <div className="relative overflow-hidden border-b border-amber-200/10 py-16 md:py-20">
        <Image
          alt="RealFiction store"
          src="/images/hero1.webp"
          fill
          priority
          className="-z-20 object-cover opacity-32 blur-[1px]"
          sizes="100vw"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-background/70 via-background/82 to-background" />
        <div className="container-shell">
          <Reveal className="max-w-4xl">
            <h1 className="display-font text-4xl font-semibold leading-tight sm:text-5xl md:text-7xl">
              RealFiction Store
            </h1>
            <p className="mt-5 max-w-3xl text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
              Choose cosmetics, pets, particles, username colors, and lobby perks for 30, 90, 180,
              or 365 days. Every purchase is a one-time payment. No paid power, no gameplay shortcuts.
            </p>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-100">
              RealFiction sells these perks in USD. New payments are for U.S. residents aged 18+
              currently in the United States. Read the{" "}
              <Link href="/terms" className="text-amber-200 underline">Terms &amp; Refund Policy</Link>
              {" "}or <Link href="/contact" className="text-amber-200 underline">contact support</Link>.
            </p>
            <p className="mt-3 text-sm font-semibold text-slate-100">
              This independent Minecraft store is not approved by or associated with Mojang or Microsoft.
            </p>
            <Button asChild className="mt-7" variant="outline">
              <Link href="/account">{link ? "View your account" : "Link your Minecraft account"}</Link>
            </Button>
          </Reveal>
        </div>
      </div>

      <div className="container-shell py-10 md:py-14">
        {/* Quiet, icon-free trust band — clean rf-bold uppercase labels
            on top, body line below. Reads like a server MOTD instead of
            a generic SaaS feature row. */}
        <Reveal className="grid gap-3 md:grid-cols-3">
          {[
            { label: "Checkout", body: "Pay once with store credit or Stripe. Nothing renews automatically." },
            { label: "Delivery", body: "Access is delivered to your linked Minecraft account." },
            { label: "What's sold", body: "Choose one duration per item. You can buy it again after your access expires." }
          ].map((item) => (
            <div
              key={item.label}
              className="border border-amber-200/14 bg-black/24 px-4 py-3"
            >
              <div
                className="text-[11px] uppercase tracking-[0.18em] text-amber-200/85"
                style={{ fontFamily: "rf-bold, sans-serif" }}
              >
                {item.label}
              </div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </Reveal>

        <Reveal className="mt-10">
          <Storefront
            giftCardsEnabled={giftCards.available}
            buyerEmail={user?.email ?? null}
            signedIn={Boolean(user)}
            linkedUsername={link?.username ?? null}
            entitlements={ownership.entitlements}
          />
        </Reveal>

        <Reveal className="mt-10">
          <FairPlayPromise />
        </Reveal>
      </div>
    </section>
  )
}
