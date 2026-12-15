import type { Metadata } from "next"

import { LegalDocument, type LegalSection } from "@/components/legal-document"

export const metadata: Metadata = {
  title: "Terms & Refund Policy",
  description:
    "The terms for using RealFiction, buying cosmetic items and supporter perks, gift cards, store credit, refunds, and chargebacks."
}

const UPDATED = "December 15, 2026"

const INTRO = [
  "These Terms govern your use of the RealFiction website, web store, and Minecraft network, and your purchase of digital items from us. They include our Refund Policy. Please read them before making a purchase.",
  "By creating an account, linking a Minecraft account, or placing an order you agree to these Terms. If you do not agree, do not use the service."
]

const SECTIONS: LegalSection[] = [
  {
    heading: "1. Accounts and eligibility",
    body: [
      "You must be at least 13 to play. No RealFiction website account is needed to join the Minecraft network. If you are under the age of majority where you live, involve a parent or guardian. A parent’s permission does not lower any minimum age.",
      "You must be at least 18 to create a website account, link a Minecraft account, claim a gift card or place an order. We accept new payments only from U.S. residents currently in the United States. We check your connection’s country and ask you to confirm your eligibility before payment. This location check does not prevent you from claiming an existing gift card or spending existing credit that covers the whole order.",
      "Keep your login credentials secure. You are responsible for activity under your account. Check your linked Minecraft identity before ordering."
    ]
  },
  {
    heading: "2. Digital items and fair play",
    body: [
      "RealFiction sells access to cosmetics and lobby features. Purchases do not give competitive advantages, bypass moderation or affect survival gameplay. You receive a license to use the listed features for the selected term while your account is in good standing. Ownership of the game content stays with its owners."
    ]
  },
  {
    heading: "3. Pricing and currency",
    body: [
      "The store lists prices in U.S. dollars (USD). Prices may change for future orders. Check your items, term, credit applied and payment total before you order. Your bank may separately charge fees. An order fully covered by credit does not charge your card. When a partial credit payment would leave less than $0.50 to pay, we apply less credit so at least $0.50 remains due. Unused credit stays on your account."
    ]
  },
  {
    heading: "4. One-time payments and access periods",
    body: [
      "A one-time payment buys 30, 90, 180 or 365 days of access, as shown for each item. These are fixed day counts, even when the menu uses months as a shortcut. Nothing renews automatically and there is no subscription to cancel. Choose one term per item. You can buy it again after the current term expires. Gift cards and gift-card credit do not expire."
    ]
  },
  {
    heading: "5. Delivery",
    body: [
      "Game items require a verified email and a single verified Minecraft link. After payment confirmation, the server applies access to the linked player, usually within a few minutes. Check your account for your order history and the linked player. Payment review, restarts or maintenance may delay delivery. Contact support if an item is missing.",
      "Gift cards have separate email delivery and claim requirements. The Gift Card Terms explain how to use existing cards and balances, even when new card sales are paused."
    ]
  },
  {
    heading: "6. Refund Policy",
    body: [
      "Digital items are generally final sale. If you need a cancellation or refund, contact us promptly. We will issue a refund when the law requires it. The 14-day support window below does not limit legal rights or applicable dispute deadlines. The Gift Card Terms describe refunds for gift cards. We also consider discretionary refunds when one of the following applies."
    ],
    bullets: [
      "You were charged more than once for the same order, or charged in error.",
      "A purchase was not delivered and we are unable to deliver it after a reasonable effort to resolve the issue.",
      "A product was materially misdescribed.",
      "A purchase was made fraudulently without the account owner’s authorization (report it to us promptly)."
    ]
  },
  {
    heading: "7. How to request a refund",
    body: [
      "For a discretionary refund, email support@realfiction.live within 14 days of purchase. Include your order ID or gift card reference, the purchase email address and, for game items, the Minecraft username. Never send card numbers, passwords or gift claim links.",
      "We review each request individually. We return approved payment refunds to the original payment method. If you also used store credit, support reviews the credit portion separately. The refunded item or value is removed. For gift cards, the review depends on whether the card has been claimed or spent."
    ]
  },
  {
    heading: "8. Chargebacks",
    body: [
      "Please contact us if something went wrong. You can also contact your payment provider directly and exercise your dispute rights. We may hold the affected credit or suspend purchases and rewards on the accounts involved during review. We may reverse benefits paid for with a reversed payment. Fraudulent chargebacks may lead to a permanent ban."
    ]
  },
  {
    heading: "9. Gift cards and store credit",
    body: [
      "Use your private claim link with a RealFiction account verified at the recipient address. Keep the link private. Contact support if it is lost or shared. Credit is tied to the account that claims it. It cannot be transferred, used to buy more gift cards or redeemed for cash except where required by law. The Gift Card Terms explain how to request a review."
    ]
  },
  {
    heading: "10. Acceptable use",
    body: [
      "You agree not to abuse the website or network, including by attempting to exploit the store, file fraudulent payment disputes, defraud other players, evade bans, or interfere with the service. We may refuse service, cancel orders, or suspend accounts that violate these Terms or our community rules."
    ]
  },
  {
    heading: "11. Disclaimers and limitation of liability",
    body: [
      "The service is provided “as is” and “as available,” without warranties of any kind to the fullest extent permitted by law. RealFiction is not liable for indirect, incidental, or consequential damages, and our total liability for any claim relating to a purchase is limited to the amount you paid for that purchase. Some jurisdictions do not allow certain limitations, so some of these may not apply to you."
    ]
  },
  {
    heading: "12. Not affiliated with Mojang or Microsoft",
    body: [
      "RealFiction is an independent, community-run Minecraft network. It is not affiliated with, endorsed by, or sponsored by Mojang Studios, Microsoft, or any vote listing site. “Minecraft” is a trademark of Mojang Studios."
    ]
  },
  {
    heading: "13. Changes to these Terms",
    body: [
      "We may update these Terms as the network evolves or as the law requires. When we make material changes we will update the “Last updated” date above. Continued use of the service after changes take effect means you accept the updated Terms."
    ]
  }
]

export default function TermsPage() {
  return (
    <LegalDocument title="Terms & Refund Policy" updated={UPDATED} intro={INTRO} sections={SECTIONS} />
  )
}
