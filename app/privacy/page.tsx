import type { Metadata } from "next"

import { LegalDocument, type LegalSection } from "@/components/legal-document"

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How RealFiction collects, uses, stores, and protects your information across the website, store, and Minecraft network."
}

const UPDATED = "December 15, 2026"

const INTRO = [
  "This Privacy Policy explains what information RealFiction (“RealFiction,” “we,” “us,” or “our”) collects when you visit realfiction.live, create an account, link a Minecraft account, vote, or make a purchase, and how we use and protect that information.",
  "RealFiction operates this service from the United States and is responsible for how it handles player and customer data. You can reach us at support@realfiction.live."
]

const SECTIONS: LegalSection[] = [
  {
    heading: "1. Who this applies to",
    body: [
      "This policy covers the RealFiction website, the web store, account and Minecraft-linking features, voting rewards, and the in-game services that connect to them. It does not cover third-party websites we link to (such as voting list sites or payment providers), which have their own privacy policies."
    ]
  },
  {
    heading: "2. Information we collect",
    bullets: [
      "Website accounts — your email address, optional Minecraft username and sign-in details. Supabase Auth stores a hash of your password. If you enable two-factor authentication, it also manages your authenticator setup.",
      "Minecraft identity and gameplay — your Java or Bedrock username, unique player ID (UUID), playtime, statistics and in-game economy activity. The network records these even if you never create a website account. Linking connects your player identity to your website account.",
      "Orders — the email address used for the order, items, prices, any credit applied, payment records and the Minecraft account receiving in-game items.",
      "Gift cards and store credit — balances, claims, spending, refunds and cash redemption requests. A buyer can give us your email address to deliver a gift even if you have no account. We also store any sender name and personal message the buyer supplies.",
      "Votes — listing sites can send your Minecraft username, voting site, time, vote identifier and IP address. We record a hash of the address if supplied, track streaks and award rewards.",
      "Support — your name, email, optional Minecraft username, subject and message. We associate a contact form submission with your account if signed in and use a hash of your IP address to limit repeated submissions.",
      "Technical data — IP address, browser and device information, pages viewed, connection logs and security checks. For a new payment, Cloudflare estimates your country from your connection. We check whether it is in the United States and ask you to confirm your U.S. residency, location and age eligibility. Contact support if the location check seems wrong."
    ]
  },
  {
    heading: "3. How we use your information",
    bullets: [
      "Create and maintain your account and verify your Minecraft account link.",
      "Process orders, deliver cosmetics, supporter perks, and gift-card credit, and apply voting rewards.",
      "Detect and respond to fraud, chargebacks, abuse and security incidents. Automated checks use account activity and hashed IP and email addresses to limit repeated requests. A gift card transaction can be blocked or flagged for staff review. Contact support if you think a check was mistaken.",
      "Respond to support requests and communicate important service or policy changes.",
      "Operate, analyze, and improve the website and network."
    ]
  },
  {
    heading: "4. Cookies and similar technologies",
    body: [
      "We use cookies to keep you signed in and secure your session. The store also uses your browser’s session storage to recognize a checkout attempt if you refresh the same tab. Blocking cookies may prevent sign-in or checkout.",
      "We do not sell your data or use it for cross-site advertising. Our website does not change its behavior when it receives a browser’s Do Not Track signal. Services that provide images, security checks and payment processing can receive information about visits over time on this and other sites that use their services. See sections 5 and 6."
    ]
  },
  {
    heading: "5. Payments",
    body: [
      "When you pay through Stripe Checkout, we send Stripe your purchase details, order reference and email address. For in-game items, we can also send your Minecraft username. You enter payment details directly with Stripe. RealFiction does not store full card numbers or card security codes.",
      "We store Stripe’s payment notifications to confirm orders, prevent duplicate delivery, handle refunds and investigate disputes. Depending on the transaction, these records can include billing and contact details, payment identifiers, amounts, status and limited payment method details. Stripe’s privacy policy describes its own use of payment information."
    ]
  },
  {
    heading: "6. How we share information",
    body: [
      "Public leaderboards and their data feeds can show your Minecraft username, UUID, avatar, playtime, vote totals and in-game balance. World maps can make your builds visible to others. These features can include players without website accounts."
    ],
    bullets: [
      "Hosting and security — our hosting providers run the website and game servers. Supabase provides account services and database storage. Cloudflare serves and protects the site. Where enabled, Cloudflare Turnstile checks browser and network signals to detect automated traffic.",
      "Email and gifts — we use email providers including Resend for receipts, gift delivery and account notices. Gift recipients see the sender name and message the buyer supplies. Buying a gift for someone else does not give you access to their store-credit balance or spending history.",
      "Support — if team notifications are enabled, the contact form can send your name, email, Minecraft username, subject, message and ticket ID to staff through Discord. This can happen even if you do not use Discord. Keep passwords, payment details and private gift links out of support messages.",
      "Player images — your browser can request avatars from mc-heads.net using a player’s UUID or username. The image service receives the visitor’s IP address with the request.",
      "External services — when you visit a voting site or join our Discord community, the service’s own privacy policy applies.",
      "Legal and safety matters — we may share information when required by law or to protect the rights, safety and property of RealFiction, our players or others."
    ]
  },
  {
    heading: "7. Data retention",
    body: [
      "For gift card abuse checks, scheduled cleanup removes IP-based counters older than seven days and other counters older than 45 days. These periods apply only to those counters. Orders, support tickets and voting records are kept separately.",
      "We keep account, order, and reward records for as long as your account is active and as needed to provide the service, resolve disputes, prevent abuse, and meet legal, tax, and accounting obligations. When data is no longer needed we delete or anonymize it. You may request deletion of your account as described below."
    ]
  },
  {
    heading: "8. Security",
    body: [
      "We use HTTPS on the website, hashed passwords and access controls to protect your information. No method of transmission or storage is perfectly secure, so we cannot guarantee absolute security, but we work to protect your data and to respond promptly to any incident.",
      "Use a strong, unique password and enable two-factor authentication in your account settings to help keep your account safe."
    ]
  },
  {
    heading: "9. Children’s privacy",
    body: [
      "You must be at least 18 to create a website account, link a Minecraft account or make a purchase. The sign-up form checks your date of birth in your browser and leaves it out of the registration data sent to Supabase. Claiming a gift card requires an account with a verified email matching the delivery address.",
      "You may play on the network without a website account from age 13. The server still records the gameplay information in section 2. If you are under the age of majority where you live, a parent or guardian must be involved. Their involvement does not change these minimum ages.",
      "We do not knowingly collect personal information from children under 13 or accept website registrations or purchases from anyone under 18. If you believe a child under 13 has used the network, or someone under 18 has registered or made a purchase, contact support@realfiction.live so we can investigate, stop unauthorized use and remove information subject to applicable legal retention requirements."
    ]
  },
  {
    heading: "10. Your rights and choices",
    body: [
      "Depending on where you live, you may have the right to access, correct, export, or delete your personal information, and to object to or restrict certain processing. To make a request, email support@realfiction.live. You can do this even without a website account. We will verify your identity before acting on a request and respond within the time required by applicable law.",
      "You can update your email and password in account settings or unlink your Minecraft account from the account dashboard. Unlinking leaves your order history and gameplay records in place. You can ask us to close your website account at any time."
    ]
  },
  {
    heading: "11. International users",
    body: [
      "RealFiction operates from the United States. Our providers may process and store information in other countries. By using the service you understand your information may be processed in those locations, which may have different data-protection rules than your home country."
    ]
  },
  {
    heading: "12. Changes to this policy",
    body: [
      "We may update this Privacy Policy as the network evolves or as the law requires. When we make material changes we will update the “Last updated” date above and, where appropriate, provide additional notice. Continued use of the service after changes take effect means you accept the updated policy."
    ]
  }
]

export default function PrivacyPolicyPage() {
  return <LegalDocument title="Privacy Policy" updated={UPDATED} intro={INTRO} sections={SECTIONS} />
}
