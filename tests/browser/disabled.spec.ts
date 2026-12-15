// Gift cards OFF — the production default.
//
// The gate is a server decision, so "hidden in the browser" is not the claim
// being tested: with the environment values absent, the purchase form is never
// rendered at all.
import { expect, test } from "@playwright/test"

test.describe("store with gift cards disabled", () => {
  test("explains the pause and existing claims without purchase controls", async ({ page }) => {
    await page.goto("/store")

    await expect(page.getByText("New sales paused")).toBeVisible()
    await expect(page.getByText(/still claim an existing card/i)).toBeVisible()
    await expect(page.getByText(/spend available store credit/i)).toBeVisible()
    await expect(page.getByRole("link", { name: "Gift card terms" }).first()).toHaveAttribute("href", "/legal/gift-cards")
    await expect(page.getByRole("heading", { name: "Gift cards", exact: true })).toBeVisible()

    // Nothing that could start a purchase exists in the document.
    await expect(page.getByRole("radiogroup", { name: /choose an amount/i })).toHaveCount(0)
    await expect(page.getByLabel(/recipient email/i)).toHaveCount(0)
    await expect(page.getByLabel(/your name/i)).toHaveCount(0)
    await expect(page.getByLabel(/message/i)).toHaveCount(0)
    await expect(page.getByRole("button", { name: /buy .* gift card/i })).toHaveCount(0)
  })

  test("no denomination appears anywhere in the gift-card section", async ({ page }) => {
    await page.goto("/store")
    const section = page.locator("section", { has: page.getByRole("heading", { name: "Gift cards", exact: true }) })
    for (const amount of ["$5.00", "$25.00", "$100.00"]) {
      await expect(section.getByText(amount, { exact: true })).toHaveCount(0)
    }
  })

  test("empty-cart copy does not offer gift cards", async ({ page }) => {
    await page.goto("/store")
    const body = await page.locator("body").innerText()
    expect(body).not.toMatch(/or gift cards/i)
  })

  test("published terms remain available even when new purchases are disabled", async ({ page }) => {
    const response = await page.goto("/legal/gift-cards")
    expect(response?.status()).toBe(200)
    await expect(page.getByText(/draft|not yet in effect/i)).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Gift Card Terms", exact: true })).toBeVisible()
    await expect(page.getByText(/not redeemable for cash except where required by law/i)).toBeVisible()
  })

  test("navigating directly exposes no hidden purchase form", async ({ page }) => {
    await page.goto("/store#gift-cards")
    await expect(page.getByRole("button", { name: /buy .* gift card/i })).toHaveCount(0)
    // And the checkout endpoint refuses before creating anything.
    const refusal = await page.request.post("/api/store/gift-cards/checkout", {
      data: { slug: "gift-card-25", recipientEmail: "x@e.test", checkoutAttemptId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301" }
    })
    expect(refusal.status()).toBe(503)
  })
})

// ===========================================================================
// The section count, with the feature OFF
//
// Counterpart to the enabled-side DOM checks. The count fix must not leak a
// purchasable-looking number into the paused state: showing "Gift Cards 9"
// above a panel that says they are not on sale would advertise nine products
// that cannot be bought.
// ===========================================================================

test("the DISABLED gift-card section does not advertise any available amounts", async ({ page }) => {
  await page.goto("/store")

  const body = await page.locator("body").innerText()

  expect(body).toMatch(/New gift card purchases are paused/i)
  expect(body, "a disabled section must not advertise nine denominations").not.toMatch(
    /Gift Cards\s*9\b/
  )

  // No gift-card purchase affordance: no amount picker, no card art.
  //
  // Scoped to the gift-card picker specifically. The page legitimately has
  // seven other radio groups — the 1m/3m/6m/12m duration pickers on the
  // ordinary products — and asserting on `[role="radiogroup"]` globally would
  // fail on those rather than on anything to do with gift cards.
  await expect(page.getByText("Choose an amount")).toHaveCount(0)
  await expect(page.locator('img[src*="giftcard-"]')).toHaveCount(0)
})
