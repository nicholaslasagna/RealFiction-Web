import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Gift Card Terms",
  description: "Terms for RealFiction gift cards and gift-card store credit."
}

export default function GiftCardTermsPage() {
  return (
    <section className="container-shell py-16 md:py-24">
      <div className="mx-auto max-w-2xl">
        <h1 className="display-font text-3xl font-semibold sm:text-4xl">Gift Card Terms</h1>

        <p className="mt-4 text-sm text-muted-foreground">
          Published <time dateTime="2026-12-15">December 15, 2026</time>
        </p>

        <div className="mt-10 space-y-8 text-sm leading-7 text-muted-foreground">
          <section>
            <h2 className="text-lg font-semibold text-white">What a gift card is</h2>
            <p className="mt-2">
              A RealFiction gift card is prepaid store credit for the RealFiction Minecraft network.
              Claiming adds the full value to the recipient&rsquo;s RealFiction account. The recipient can
              spend it on eligible lobby cosmetics and perks currently available in the store.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">No expiration and no fees</h2>
            <p className="mt-2">
              Gift cards do not expire. Gift-card store credit does not expire. There are no
              inactivity fees, maintenance fees, balance-inquiry fees, or service fees of any kind.
              Refunds, cash redemption requests and payment disputes can affect the available balance
              as described below.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">What it can be used for</h2>
            <p className="mt-2">
              Spending credit requires a verified Minecraft account linked to the recipient&rsquo;s
              RealFiction account. Gift-card credit is redeemable only for eligible RealFiction products. It{" "}
              <strong className="text-white">cannot be used to purchase another gift card.</strong>{" "}
              It has no value outside the RealFiction store and cannot be transferred between
              accounts after it has been claimed.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Cash redemption</h2>
            <p className="mt-2">
              Gift cards and gift-card store credit are{" "}
              <strong className="text-white">
                not redeemable for cash except where required by law
              </strong>
              , and have no cash value beyond those legal requirements. Where a jurisdiction requires
              cash redemption of a remaining balance, contact support or use the review option in{" "}
              <a className="underline hover:text-amber-100" href="/account">your account</a> if available.
              Gift-card credit placed on hold during an account review cannot be spent until the hold is
              released. A review does not guarantee a payout.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Delivery and lost gift cards</h2>
            <p className="mt-2">
              After payment is confirmed, we send a private claim link to the email address chosen at
              checkout. Please allow a few minutes for delivery. The buyer receives a separate receipt.
              Keep the link private and do not forward it.
            </p>
            <p className="mt-2">
              If the email is missing or the recipient address is wrong, the purchaser can contact
              support. We verify the purchase before resending the email or correcting the address.
              When we issue a replacement link, the previous link stops working.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Claiming</h2>
            <p className="mt-2">
              Buyers and recipients must be at least 18. To claim a gift card, open the private link,
              sign in to a RealFiction account with a verified email address matching the address the
              card was sent to, and select <strong>Claim gift card</strong>. You can spend the balance
              across several purchases.
            </p>
            <p className="mt-2">
              Once claimed, the value belongs to the claiming account, subject to the refund and
              dispute rules below. A purchaser who sends a card to someone else cannot move that credit
              to their own account, view the recipient&rsquo;s balance or see how the value was spent.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Refunds</h2>
            <p className="mt-2">
              Refund eligibility depends on the state of the card. An unclaimed gift card can be
              refunded in full, which permanently invalidates its claim link. A card that has been
              claimed but whose balance is entirely unspent may be refundable on review. Once any of
              the balance has been spent, a refund requires support review and is not automatic.
              During refund processing, the claim link may stop working or unspent credit may be
              temporarily unavailable. An approved refund can reverse that credit.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Fraud, disputes, and reversed payments</h2>
            <p className="mt-2">
              If a gift-card purchase is disputed, charged back, or found to be fraudulent, we may
              invalidate an unclaimed card, or freeze any remaining unspent value from a claimed
              card, while the matter is reviewed. Products already delivered from spent value are
              handled case by case.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Support</h2>
            <p className="mt-2">
              For help with a gift card, email{" "}
              <a className="underline hover:text-amber-100" href="mailto:support@realfiction.live">
                support@realfiction.live
              </a>
              . Include the purchase reference if you have it. Never share your claim link.
              See our{" "}
              <a className="underline hover:text-amber-100" href="/terms">Terms &amp; Refund Policy</a>
              {" "}and{" "}
              <a className="underline hover:text-amber-100" href="/privacy">Privacy Policy</a>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white">Not affiliated with Mojang or Microsoft</h2>
            <p className="mt-2">
              RealFiction is not affiliated with, endorsed by, or associated with Mojang Studios or
              Microsoft. Minecraft is a trademark of Mojang Studios.
            </p>
          </section>
        </div>
      </div>
    </section>
  )
}
