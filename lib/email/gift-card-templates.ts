// Gift-card transactional email content.
//
// Pure: no "server-only", no network, no DB — so the rules about what may
// appear in a gift-card email are enforced by tests rather than by reviewer
// memory. Same shape as lib/email/templates.ts.
//
// THE RULE THAT MATTERS MOST
// ==========================
// The claim secret appears in EXACTLY ONE place: the recipient's delivery
// email. Not in the purchaser's confirmation (they may not be the recipient),
// not in the claim confirmation (it has been spent), and never in the outbox
// row that carries the parameters — the processor opens the sealed secret while
// rendering and passes it here directly, so it never rests in a queue row that
// gets retried, logged, and read by staff.

import { escapeHtml, formatMoney } from "./templates"

const NO_EXPIRY = "Your balance never expires. There are no inactivity, maintenance, or service fees."
const CASH_DISCLAIMER = "Not redeemable for cash except where required by law."
const DELIVERY_NOTE = "The recipient gets a separate email with a private claim link. Please allow a few minutes for delivery."
const CLAIM_NOTE = "Opening the link does not claim it. Sign in to your RealFiction account, verify the email address that received the card and select Claim gift card. If you need to sign in first, reopen the link afterward."
const USE_NOTE = "You must be at least 18 to claim this card. Link a verified Minecraft account to spend credit on eligible lobby cosmetics and perks. Credit cannot be used to buy another gift card."
const REFUND_NOTE = "An unclaimed gift card can be refunded in full. Contact support to review a refund after a card has been claimed."

/**
 * Removes the control characters that let a sender break out of a plain-text
 * block or inject a header.
 *
 * WHY THIS IS A LOOP AND NOT A REGEX
 * ==================================
 * It was `/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g` — and worse, it was written
 * with those control characters as LITERAL BYTES in this file, which is why
 * grep treated the file as binary. CodeQL flagged the class as an overly large
 * range, and the deeper problem is that nobody reviewing a range of invisible
 * bytes can see what it covers or what it leaves out.
 *
 * Explicit code points have no ambiguity to argue about: each decision is a
 * named condition a reader can check. Iterating with `for...of` walks CODE
 * POINTS, so an emoji is one unit and its surrogate halves are never inspected
 * or split individually.
 *
 * WHAT IS KEPT, AND WHY IT MATTERS THAT IT IS KEPT
 * ===============================================
 * Tab, newline, and carriage return survive this step ON PURPOSE. They are the
 * characters an injection attempt actually uses, so deleting them here would
 * turn `"Happy\nbirthday"` into `"Happybirthday"` — silently mangling ordinary
 * multi-line messages. Instead they are preserved just long enough for the
 * whitespace collapse below to fold them into a single space, which both keeps
 * the words apart and leaves no line break behind.
 */
function stripUnsafeControls(value: string): string {
  let out = ""

  for (const char of value) {
    const code = char.codePointAt(0) ?? 0

    // Tab, line feed, carriage return: kept for the collapse below.
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += char
      continue
    }
    // Every other C0 control, and DEL.
    if (code < 0x20 || code === 0x7f) {
      continue
    }
    out += char
  }

  return out
}

/** User-supplied text, clamped and stripped of anything that is not plain text. */
function plainText(value: string | null | undefined, max: number): string {
  const collapsed = stripUnsafeControls(String(value ?? ""))
    // Folds the surviving tabs and line breaks — and any run of spaces — into
    // one space. After this there is no line terminator left in the string.
    .replace(/\s+/g, " ")
    .trim()

  // `Array.from` splits by CODE POINT, so a message cut at the limit cannot end
  // in half an emoji. `.slice(0, max)` on the string would cut by UTF-16 unit
  // and could leave a lone surrogate.
  return Array.from(collapsed).slice(0, max).join("")
}

export const SENDER_NAME_MAX = 60
export const GIFT_MESSAGE_MAX = 500

/** `n***@example.com` — enough for the purchaser to confirm, not to harvest. */
export function maskEmail(email: string): string {
  const [local, domain] = String(email).split("@")
  if (!domain) {
    return "hidden"
  }
  const head = local.slice(0, 1)
  return `${head}${"*".repeat(Math.max(1, Math.min(local.length - 1, 3)))}@${domain}`
}

const shell = (title: string, body: string) => `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#021429;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;width:100%;">
    <tr><td style="padding-bottom:16px;">
      <div style="font-size:22px;font-weight:700;color:#f6f4ef;">${escapeHtml(title)}</div>
    </td></tr>
    <tr><td style="padding:20px;background:#07203a;border-radius:8px;color:#f6f4ef;font-size:15px;line-height:23px;">
      ${body}
    </td></tr>
  </table>
</body>
</html>`

export type GiftCardPurchaseEmail = {
  amountCents: number
  currency: string
  recipientEmail: string
  senderName: string
  sentToSelf: boolean
  publicRef: string
  supportEmail: string
  siteUrl: string
}

/**
 * The purchaser's receipt.
 *
 * Carries NO claim secret, even when the buyer sent the card to themselves:
 * this email is reachable from order history, and a long-lived secret sitting
 * in a mailbox thread that is also linked from an account page is a wider
 * exposure than the single-purpose delivery email.
 */
export function buildGiftCardPurchaseEmail(data: GiftCardPurchaseEmail) {
  const amount = formatMoney(data.amountCents, data.currency)
  const to = data.sentToSelf ? "you" : maskEmail(data.recipientEmail)

  const lines = [
    `Your ${amount} RealFiction Gift Card is on its way.`,
    "",
    `Amount: ${amount}`,
    `Sent to: ${to}`,
    `From: ${plainText(data.senderName, SENDER_NAME_MAX) || "RealFiction"}`,
    `Reference: ${data.publicRef}`,
    "",
    DELIVERY_NOTE,
    "",
    NO_EXPIRY,
    CASH_DISCLAIMER,
    "",
    REFUND_NOTE,
    `Gift card terms: ${data.siteUrl}/legal/gift-cards`,
    "",
    `Your orders: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    `Your ${amount} gift card is on its way`,
    `<p>Amount: <strong>${escapeHtml(amount)}</strong></p>
     <p>Sent to: <strong>${escapeHtml(to)}</strong></p>
     <p>From: ${escapeHtml(plainText(data.senderName, SENDER_NAME_MAX) || "RealFiction")}</p>
     <p style="color:#9db3c4;font-size:13px;">Reference ${escapeHtml(data.publicRef)}</p>
     <p>${escapeHtml(DELIVERY_NOTE)}</p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(NO_EXPIRY)}<br>${escapeHtml(CASH_DISCLAIMER)}</p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(REFUND_NOTE)} <a href="${escapeHtml(data.siteUrl)}/legal/gift-cards" style="color:#ffd479;">Gift card terms</a></p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your orders</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: `Your ${amount} RealFiction gift card`, text: lines.join("\n"), html }
}

export type GiftCardDeliveryEmail = {
  amountCents: number
  currency: string
  senderName: string
  message: string | null
  /** The ONE place a claim secret appears. Never persisted by the caller. */
  claimUrl: string
  supportEmail: string
  siteUrl: string
}

export function buildGiftCardDeliveryEmail(data: GiftCardDeliveryEmail) {
  const amount = formatMoney(data.amountCents, data.currency)
  const sender = plainText(data.senderName, SENDER_NAME_MAX) || "Someone"
  const message = plainText(data.message, GIFT_MESSAGE_MAX)

  const lines = [
    `${sender} sent you a ${amount} RealFiction gift card.`,
    "",
    message ? `"${message}"` : "",
    message ? "" : "",
    `Amount: ${amount}`,
    "",
    "Claim it here:",
    data.claimUrl,
    "",
    CLAIM_NOTE,
    "",
    "Keep this link private.",
    "",
    USE_NOTE,
    `Gift card terms: ${data.siteUrl}/legal/gift-cards`,
    "",
    NO_EXPIRY,
    CASH_DISCLAIMER,
    "",
    `Questions? ${data.supportEmail}`
  ].filter((line, index, all) => !(line === "" && all[index - 1] === ""))

  const html = shell(
    `${sender} sent you a ${amount} gift card`,
    `<p style="font-size:28px;font-weight:700;color:#ffd479;margin:0 0 12px;">${escapeHtml(amount)}</p>
     ${message ? `<p style="font-style:italic;color:#cfe0ee;">${escapeHtml(`"${message}"`)}</p>` : ""}
     <p style="margin:20px 0;">
       <a href="${escapeHtml(data.claimUrl)}"
          style="display:inline-block;background:#ffd479;color:#04182b;padding:12px 22px;border-radius:6px;font-weight:700;text-decoration:none;">
         Claim your gift card
       </a>
     </p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(CLAIM_NOTE)}</p>
     <p style="color:#ffb4b4;font-size:13px;"><strong>Keep this link private.</strong></p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(USE_NOTE)} <a href="${escapeHtml(data.siteUrl)}/legal/gift-cards" style="color:#ffd479;">Gift card terms</a></p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(NO_EXPIRY)}<br>${escapeHtml(CASH_DISCLAIMER)}</p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: `${sender} sent you a ${amount} RealFiction gift card`, text: lines.join("\n"), html }
}

export type GiftCardClaimedEmail = {
  amountCents: number
  currency: string
  balanceCents: number
  supportEmail: string
  siteUrl: string
}

export function buildGiftCardClaimedEmail(data: GiftCardClaimedEmail) {
  const amount = formatMoney(data.amountCents, data.currency)
  const balance = formatMoney(data.balanceCents, data.currency)

  const lines = [
    `${amount} has been added to your RealFiction store credit.`,
    "",
    `Added: ${amount}`,
    `New balance: ${balance}`,
    "",
    NO_EXPIRY,
    "",
    `Spend it: ${data.siteUrl}/store`,
    `Your account: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    `${amount} added to your store credit`,
    `<p>Added: <strong>${escapeHtml(amount)}</strong></p>
     <p>New balance: <strong>${escapeHtml(balance)}</strong></p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(NO_EXPIRY)}</p>
     <p><a href="${escapeHtml(data.siteUrl)}/store" style="color:#ffd479;">Visit the store</a> ·
        <a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your account</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: `${amount} added to your RealFiction store credit`, text: lines.join("\n"), html }
}

// ===========================================================================
// Refunds and disputes
// ===========================================================================
//
// PRIVACY RUNS IN BOTH DIRECTIONS
// ===============================
// The purchaser and the recipient are usually different people, and a refund is
// the moment their interests diverge. So:
//
//   * A PURCHASER email never says whether the card was claimed, how much of it
//     was spent, on what, or by whom. It says what happened to their payment.
//   * A RECIPIENT email never says who disputed the charge, what payment method
//     was used, what it cost, or that a chargeback exists at all — a chargeback
//     is an accusation, and repeating it to the person holding the value would
//     be both a leak and, quite often, wrong.
//
// Neither carries a claim secret: by refund time the credential is either spent
// or deliberately dead.

export type GiftCardRefundEmail = {
  amountCents: number
  currency: string
  publicRef: string
  supportEmail: string
  siteUrl: string
}

/** Purchaser: the money is on its way back. */
export function buildGiftCardRefundedEmail(data: GiftCardRefundEmail) {
  const amount = formatMoney(data.amountCents, data.currency)

  const lines = [
    `Your ${amount} RealFiction gift card has been refunded.`,
    "",
    `Refunded: ${amount}`,
    `Reference: ${data.publicRef}`,
    "",
    "The refund goes back to your original payment method. Most banks post it",
    "within 5-10 business days.",
    "",
    "The gift card has been canceled and its claim link no longer works.",
    "",
    `Your orders: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    `Your ${amount} gift card has been refunded`,
    `<p>Refunded: <strong>${escapeHtml(amount)}</strong></p>
     <p style="color:#9db3c4;font-size:13px;">Reference ${escapeHtml(data.publicRef)}</p>
     <p>The refund goes back to your original payment method. Most banks post it within 5-10 business days.</p>
     <p>The gift card has been canceled and its claim link no longer works.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your orders</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: `Your ${amount} RealFiction gift card has been refunded`, text: lines.join("\n"), html }
}

/**
 * Purchaser: the refund needs a human.
 *
 * Deliberately vague about WHY. "Some of the balance has been spent" would tell
 * the purchaser what the recipient did with the card, which is exactly the
 * disclosure the whole refund path is built to avoid.
 */
export function buildGiftCardRefundReviewEmail(data: GiftCardRefundEmail) {
  const amount = formatMoney(data.amountCents, data.currency)

  const lines = [
    `We have received your refund request for a ${amount} RealFiction gift card.`,
    "",
    `Reference: ${data.publicRef}`,
    "",
    "This one needs a quick look from our support team before we can complete it.",
    "You do not need to do anything — we will email you with the outcome.",
    "",
    "No charge has been made or changed while we review it.",
    "",
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    "We are reviewing your refund request",
    `<p>Amount: <strong>${escapeHtml(amount)}</strong></p>
     <p style="color:#9db3c4;font-size:13px;">Reference ${escapeHtml(data.publicRef)}</p>
     <p>This one needs a quick look from our support team before we can complete it. You do not need to do anything — we will email you with the outcome.</p>
     <p>No charge has been made or changed while we review it.</p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "We are reviewing your RealFiction refund request", text: lines.join("\n"), html }
}

export type GiftCardRecipientValueEmail = {
  amountCents: number
  currency: string
  balanceCents: number
  supportEmail: string
  siteUrl: string
}

/**
 * Recipient: value that was in their balance has been returned to the sender.
 *
 * They are told plainly, because their balance changed and they will notice.
 * They are NOT told who requested it or how it was paid for.
 */
export function buildGiftCardRefundedRecipientEmail(data: GiftCardRecipientValueEmail) {
  const amount = formatMoney(data.amountCents, data.currency)
  const balance = formatMoney(data.balanceCents, data.currency)

  const lines = [
    `A gift card on your account has been refunded to the sender.`,
    "",
    `Removed: ${amount}`,
    `Your balance: ${balance}`,
    "",
    "Nothing you have already bought is affected — your ranks, cosmetics, and",
    "perks stay exactly as they are.",
    "",
    `Your account: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    "A gift card was returned to the sender",
    `<p>Removed: <strong>${escapeHtml(amount)}</strong></p>
     <p>Your balance: <strong>${escapeHtml(balance)}</strong></p>
     <p>Nothing you have already bought is affected — your ranks, cosmetics, and perks stay exactly as they are.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your account</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "A gift card on your RealFiction account was returned", text: lines.join("\n"), html }
}

/**
 * Recipient: the value is temporarily on hold.
 *
 * The word "dispute" and the word "chargeback" do not appear. The bank has
 * asked us a question about the payment; the recipient is not the one being
 * asked, and telling them a payment was disputed invites them to conclude
 * something about the sender that may well be false.
 */
export function buildGiftCardFrozenRecipientEmail(data: GiftCardRecipientValueEmail) {
  const amount = formatMoney(data.amountCents, data.currency)

  const lines = [
    `${amount} of your RealFiction store credit is temporarily on hold.`,
    "",
    `On hold: ${amount}`,
    "",
    "The payment behind a gift card on your account is under review with the",
    "payment provider. While that is open, this part of your balance cannot be",
    "spent. The rest of your balance is unaffected.",
    "",
    "Nothing you have already bought is affected.",
    "",
    "We will email you as soon as the review closes.",
    "",
    `Your account: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    `${amount} of your credit is temporarily on hold`,
    `<p>On hold: <strong>${escapeHtml(amount)}</strong></p>
     <p>The payment behind a gift card on your account is under review with the payment provider. While that is open, this part of your balance cannot be spent. The rest of your balance is unaffected.</p>
     <p>Nothing you have already bought is affected.</p>
     <p>We will email you as soon as the review closes.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your account</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "Part of your RealFiction credit is temporarily on hold", text: lines.join("\n"), html }
}

/** Recipient: the hold is off and the value is spendable again. */
export function buildGiftCardRestoredRecipientEmail(data: GiftCardRecipientValueEmail) {
  const amount = formatMoney(data.amountCents, data.currency)
  const balance = formatMoney(data.balanceCents, data.currency)

  const lines = [
    `${amount} of your RealFiction store credit is available again.`,
    "",
    `Released: ${amount}`,
    `Your balance: ${balance}`,
    "",
    "The review has closed and the hold has been removed. There is nothing you",
    "need to do.",
    "",
    NO_EXPIRY,
    "",
    `Spend it: ${data.siteUrl}/store`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    `${amount} of your credit is available again`,
    `<p>Released: <strong>${escapeHtml(amount)}</strong></p>
     <p>Your balance: <strong>${escapeHtml(balance)}</strong></p>
     <p>The review has closed and the hold has been removed. There is nothing you need to do.</p>
     <p style="color:#9db3c4;font-size:13px;">${escapeHtml(NO_EXPIRY)}</p>
     <p><a href="${escapeHtml(data.siteUrl)}/store" style="color:#ffd479;">Visit the store</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "Your RealFiction store credit is available again", text: lines.join("\n"), html }
}

// ---------------------------------------------------------------------------
// Cash-redemption review
// ---------------------------------------------------------------------------
//
// THE RULE, AGAIN
// ===============
// No amount, no eligibility, no timeframe, no legal reasoning. An email is
// forwarded, screenshotted, and quoted back to us months later, so anything
// that reads as a commitment here is worse than the same words on a web page.
//
// Only three moments produce one: received, closed without payout, and paid.
// The intermediate review states send nothing at all.

export type CashRedemptionEmail = {
  supportEmail: string
  siteUrl: string
}

export function buildCashRedemptionReceivedEmail(data: CashRedemptionEmail) {
  const lines = [
    "We have received your cash-redemption request.",
    "",
    "A member of our team will review it and email you with the outcome.",
    "Requesting a review does not guarantee a payout.",
    "",
    "While the review is open, the part of your store credit it covers is held",
    "and cannot be spent. If we close the review without a payout, it becomes",
    "spendable again.",
    "",
    `Your account: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    "We have received your request",
    `<p>A member of our team will review your cash-redemption request and email you with the outcome.</p>
     <p style="color:#9db3c4;font-size:13px;">Requesting a review does not guarantee a payout.</p>
     <p>While the review is open, the part of your store credit it covers is held and cannot be spent. If we close the review without a payout, it becomes spendable again.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your account</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "We have received your cash-redemption request", text: lines.join("\n"), html }
}

/**
 * Closed with no payout.
 *
 * Says NO reason. The determination turns on jurisdiction and on how the
 * balance arose, and publishing it by email would both give a compliance answer
 * we are not making by template and hand over the rules. A customer who wants
 * the reasoning gets a person, not a form letter.
 */
export function buildCashRedemptionClosedEmail(data: CashRedemptionEmail) {
  const lines = [
    "We have completed the review of your cash-redemption request.",
    "",
    "We are not able to redeem this balance for cash.",
    "",
    "Your store credit is unchanged and is available to spend as normal.",
    "",
    "If you would like to discuss this, reply to this email and a person will",
    "look at your account.",
    "",
    `Spend it: ${data.siteUrl}/store`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    "Your cash-redemption review is closed",
    `<p>We have completed the review of your cash-redemption request.</p>
     <p>We are not able to redeem this balance for cash.</p>
     <p><strong>Your store credit is unchanged</strong> and is available to spend as normal.</p>
     <p>If you would like to discuss this, reply to this email and a person will look at your account.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/store" style="color:#ffd479;">Visit the store</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "Your cash-redemption review is closed", text: lines.join("\n"), html }
}

/**
 * Sent only after a person has actually paid, by hand, and recorded it.
 *
 * Carries no amount and no payment details: the payout was arranged outside
 * this system, and restating its value from a queue row risks contradicting
 * what was actually sent.
 */
export function buildCashRedemptionCompletedEmail(data: CashRedemptionEmail) {
  const lines = [
    "Your cash-redemption request has been completed.",
    "",
    "The balance covered by your request has been removed from your RealFiction",
    "store credit and paid out separately. Details of the payment were arranged",
    "with you directly.",
    "",
    "Any remaining store credit is unaffected.",
    "",
    `Your account: ${data.siteUrl}/account`,
    `Questions? ${data.supportEmail}`
  ]

  const html = shell(
    "Your cash-redemption request is complete",
    `<p>The balance covered by your request has been removed from your RealFiction store credit and paid out separately. Details of the payment were arranged with you directly.</p>
     <p>Any remaining store credit is unaffected.</p>
     <p><a href="${escapeHtml(data.siteUrl)}/account" style="color:#ffd479;">Your account</a></p>
     <p style="color:#9db3c4;font-size:13px;">Questions? ${escapeHtml(data.supportEmail)}</p>`
  )

  return { subject: "Your cash-redemption request is complete", text: lines.join("\n"), html }
}
