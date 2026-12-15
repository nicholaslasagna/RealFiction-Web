// Gift-card email content.
//
// The rule these exist to enforce: the claim secret appears in EXACTLY ONE
// message — the recipient's delivery — and nowhere else. Not the purchaser's
// receipt, not the claim confirmation, not a subject line.
import assert from "node:assert/strict"
import { register } from "node:module"
import { mock, test } from "node:test"

register("./test-alias-hook.mjs", import.meta.url)

mock.module("server-only", { namedExports: {}, defaultExport: {} })

const {
  buildGiftCardClaimedEmail,
  buildGiftCardDeliveryEmail,
  buildGiftCardPurchaseEmail,
  maskEmail
} = await import("./email/gift-card-templates.ts")

const SUPPORT = "support@realfiction.live"
const SITE = "https://realfiction.live"
const SECRET = "abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE"

const PURCHASE = {
  amountCents: 2500,
  currency: "USD",
  recipientEmail: "friend@example.com",
  senderName: "Nicholas",
  sentToSelf: false,
  publicRef: "RFG-ABCDEF0123",
  supportEmail: SUPPORT,
  siteUrl: SITE
}

const DELIVERY = {
  amountCents: 2500,
  currency: "USD",
  senderName: "Nicholas",
  message: "Happy birthday!",
  claimUrl: `${SITE}/gift-cards/claim#${SECRET}`,
  supportEmail: SUPPORT,
  siteUrl: SITE
}

// -- The purchaser's receipt --------------------------------------------------

test("the purchaser receipt states the amount, masked recipient, and reference", () => {
  const email = buildGiftCardPurchaseEmail(PURCHASE)
  for (const form of [email.text, email.html]) {
    assert.match(form, /\$25\.00/)
    assert.match(form, /RFG-ABCDEF0123/)
    assert.match(form, /f\*\*\*@example\.com/)
  }
  assert.match(email.subject, /\$25\.00/)
})

test("the receipt does not certify delivery of a separately queued email", () => {
  const email = buildGiftCardPurchaseEmail(PURCHASE)
  for (const form of [email.text, email.html]) {
    assert.match(form, /separate email/i)
    assert.match(form, /allow a few minutes/i)
    assert.ok(form.includes(`${SITE}/legal/gift-cards`))
    assert.doesNotMatch(form, /already been sent|safe to .*forward/i)
  }
})

test("the recipient address is MASKED in the purchaser receipt", () => {
  const email = buildGiftCardPurchaseEmail(PURCHASE)
  const body = `${email.subject}\n${email.text}\n${email.html}`
  assert.ok(!body.includes("friend@example.com"), "the full recipient address leaked")
  assert.equal(maskEmail("friend@example.com"), "f***@example.com")
  assert.equal(maskEmail("a@b.co"), "a*@b.co")
  assert.equal(maskEmail("not-an-email"), "hidden")
})

test("THE PURCHASER RECEIPT CARRIES NO CLAIM SECRET — even when sent to self", () => {
  for (const sentToSelf of [false, true]) {
    const email = buildGiftCardPurchaseEmail({ ...PURCHASE, sentToSelf })
    const body = `${email.subject}\n${email.text}\n${email.html}`
    assert.ok(!body.includes(SECRET), "the receipt leaked a claim secret")
    assert.ok(!/\/gift-cards\/claim#/.test(body), "the receipt leaked a claim link")
  }
})

test("the purchaser receipt states the no-expiry, no-fee, and cash policy", () => {
  const email = buildGiftCardPurchaseEmail(PURCHASE)
  assert.match(email.text, /never expires/i)
  assert.match(email.text, /no inactivity, maintenance, or service fees/i)
  assert.match(email.text, /not redeemable for cash except where required by law/i)
  assert.match(email.text, /refund/i)
})

// -- The recipient's delivery -------------------------------------------------

test("the delivery email carries the claim link exactly once", () => {
  const email = buildGiftCardDeliveryEmail(DELIVERY)
  assert.ok(email.text.includes(DELIVERY.claimUrl))
  assert.ok(email.html.includes(DELIVERY.claimUrl))
  assert.equal(email.text.split(DELIVERY.claimUrl).length - 1, 1)
})

test("the delivery email says opening the link does NOT claim", () => {
  // The single most important sentence in the message: a recipient who opens it
  // on a work laptop behind a scanning proxy must not believe value has moved.
  const email = buildGiftCardDeliveryEmail(DELIVERY)
  for (const form of [email.text, email.html]) {
    assert.match(form, /does not claim it/i)
    assert.match(form, /keep this link private/i)
    assert.match(form, /verify the email address that received the card/i)
    assert.match(form, /at least 18/i)
    assert.match(form, /verified Minecraft account/i)
    assert.ok(form.includes(`${SITE}/legal/gift-cards`))
    assert.doesNotMatch(form, /anyone who has it|see the amount|\branks\b/i)
  }
})

test("the delivery email states eligible use and the cash disclaimer", () => {
  const email = buildGiftCardDeliveryEmail(DELIVERY)
  assert.match(email.text, /cannot be used to buy\s*\n?\s*another gift card/i)
  assert.match(email.text, /not redeemable for cash except where required by law/i)
  assert.match(email.text, /never expires/i)
})

test("a missing message simply omits it", () => {
  const email = buildGiftCardDeliveryEmail({ ...DELIVERY, message: null })
  assert.ok(!email.text.includes('""'))
  assert.match(email.text, /sent you a \$25\.00/)
})

// -- Escaping -----------------------------------------------------------------

test("user content is ESCAPED in HTML", () => {
  const email = buildGiftCardDeliveryEmail({
    ...DELIVERY,
    senderName: "<img src=x onerror=alert(1)>",
    message: "<script>steal()</script>"
  })
  assert.ok(!email.html.includes("<img src=x"))
  assert.ok(!email.html.includes("<script>"))
  assert.match(email.html, /&lt;/)
})

test("control characters in user content are stripped before rendering", () => {
  const email = buildGiftCardDeliveryEmail({
    ...DELIVERY,
    senderName: "Nick\r\nBcc: evil@test",
    message: "line\u0000break"
  })
  assert.ok(!email.text.includes("\r"))
  assert.ok(!email.text.includes("\u0000"))
  assert.ok(!email.subject.includes("\n"), "a newline in a subject is header injection")
})

test("over-long user content is clamped, not rejected, at render time", () => {
  const email = buildGiftCardDeliveryEmail({
    ...DELIVERY,
    senderName: "N".repeat(500),
    message: "m".repeat(5000)
  })
  assert.ok(email.text.length < 6000)
  assert.ok(!email.text.includes("m".repeat(501)))
})

// -- Claim confirmation -------------------------------------------------------

test("the claim confirmation shows the amount added and the new balance", () => {
  const email = buildGiftCardClaimedEmail({
    amountCents: 2500,
    currency: "USD",
    balanceCents: 3800,
    supportEmail: SUPPORT,
    siteUrl: SITE
  })
  for (const form of [email.text, email.html]) {
    assert.match(form, /\$25\.00/)
    assert.match(form, /\$38\.00/)
  }
  const body = `${email.subject}\n${email.text}\n${email.html}`
  assert.ok(!body.includes(SECRET), "the confirmation leaked a spent secret")
})

// -- Parity and safety --------------------------------------------------------

test("every template has plain-text and HTML forms that agree on the figures", () => {
  const emails = [
    buildGiftCardPurchaseEmail(PURCHASE),
    buildGiftCardDeliveryEmail(DELIVERY),
    buildGiftCardClaimedEmail({
      amountCents: 2500,
      currency: "USD",
      balanceCents: 2500,
      supportEmail: SUPPORT,
      siteUrl: SITE
    })
  ]
  for (const email of emails) {
    assert.ok(email.subject.length > 0)
    assert.ok(email.text.length > 0)
    assert.ok(email.html.includes("<!doctype html>"))
    assert.ok(email.text.includes("$25.00"))
    assert.ok(email.html.includes("$25.00"))
  }
})

test("no template leaks a key, a verifier, or an internal identifier", () => {
  const bodies = [
    buildGiftCardPurchaseEmail(PURCHASE),
    buildGiftCardDeliveryEmail(DELIVERY),
    buildGiftCardClaimedEmail({
      amountCents: 100,
      currency: "USD",
      balanceCents: 100,
      supportEmail: SUPPORT,
      siteUrl: SITE
    })
  ].map((email) => `${email.subject}\n${email.text}\n${email.html}`)

  for (const body of bodies) {
    for (const pattern of [
      /verifier/i,
      /ciphertext/i,
      /pepper/i,
      /GIFT_CARD_/,
      /sk_(test|live)_/,
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    ]) {
      assert.doesNotMatch(body, pattern, `template leaked ${pattern}`)
    }
  }
})
