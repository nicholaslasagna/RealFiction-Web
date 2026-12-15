import { expect, test, type Page } from "@playwright/test"

const java = "realfiction.live"
const bedrock = "bedrock.realfiction.live"

async function openHome(page: Page) {
  await page.route("**/api/player-count", route => route.fulfill({ json: { online: true, playersOnline: 0 } }))
  await page.goto("/?holiday=off")
  await expect(page.locator(".playercount")).toContainText("0 players online")
  await page.evaluate(() => document.fonts.ready)
}

test("copy each address alone, leaving the Bedrock port visible", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => { document.body.dataset.copied = value } }
    })
  })
  await openHome(page)
  for (const [edition, value] of [["Java", java], ["Bedrock", bedrock]]) {
    const button = page.getByRole("button", { name: "Copy " + edition + " IP" })
    await button.focus()
    await page.keyboard.press("Enter")
    await expect(page.locator("body")).toHaveAttribute("data-copied", value)
    await expect(page.getByText(edition + " address copied.", { exact: true })).toHaveCount(1)
  }
  await expect(page.getByRole("textbox", { name: "Bedrock Edition server address" })).toHaveAccessibleDescription(/Port 19132/)
  await expect(page.locator(".server-port")).toHaveText("Port 19132")
  await page.getByText("How to join", { exact: true }).click()
  await expect(page.locator(".join-steps")).toContainText("/rf menu")
})

for (const mode of ["denied", "missing"]) {
  test("offer manual copy with clipboard " + mode, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", error => errors.push(error.message))
    await page.addInitScript(state => {
      Object.defineProperty(navigator, "clipboard", {
        value: state === "missing" ? undefined : { writeText: async () => { throw new Error("denied") } }
      })
    }, mode)
    await openHome(page)
    await page.getByRole("button", { name: "Copy Bedrock IP" }).click()
    const address = page.getByRole("textbox", { name: "Bedrock Edition server address" })
    await expect(address).toBeFocused()
    await expect(page.getByText(/device’s Copy command/)).toBeVisible()
    expect(await address.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!)
    )).toBe(bedrock)
    expect(errors).toEqual([])
  })
}

test("Factions directions and both addresses are accessible in a keyboard dialog", async ({ page }) => {
  await openHome(page)
  const card = page.getByRole("button", { name: "About Factions" })
  await card.focus()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Factions" })
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused()
  await expect(dialog).toContainText("choose Factions")
  await expect(dialog.locator("input").first()).toHaveValue(java)
  await expect(dialog.locator("input").last()).toHaveValue(bedrock)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(card).toBeFocused()
  await card.click()
  await page.getByRole("button", { name: "Close" }).click()
  await expect(card).toBeFocused()
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden")
})

test("small phones and landscape keep controls readable and clear of navigation", async ({ page }) => {
  await openHome(page)
  for (const [width, height] of [[320,568], [390,844], [844,390], [1366,768]]) {
    await page.setViewportSize({ width, height })
    const box = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        hiddenLogo: rect(".rf-nav").bottom - rect("#rf-logo").top,
        overlap: rect(".hero-actions").bottom - rect(".hero").bottom,
        clipped: Array.from(document.querySelectorAll(".server-row input"))
          .some(el => el.scrollWidth > el.clientWidth + 1)
      }
    })
    expect(box.overflow).toBe(0)
    expect(box.hiddenLogo).toBeLessThanOrEqual(0)
    expect(box.overlap).toBeLessThanOrEqual(0)
    expect(box.clipped).toBe(false)
  }
})

test("map previews point to their selected public world", async ({ page }) => {
  await openHome(page)
  for (const [name, host] of [["Factions", "map2.realfiction.live"], ["Anarchy", "map.realanarchy.live"], ["SMP", "map.realfiction.live"]]) {
    await page.getByRole("button", { name, exact: true }).click()
    await expect(page.locator(".map-frame a")).toHaveAttribute("href", "https://" + host)
  }
})

test("addresses and instructions remain usable without scripting", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    const page = await context.newPage()
    await page.goto("/")
    await expect(page.locator("#join .copy-address").first()).toBeHidden()
    await expect(page.locator("#join input").first()).toHaveValue(java)
    await expect(page.locator("#join input").last()).toHaveValue(bedrock)
    await page.getByText("How to join", { exact: true }).click()
    await expect(page.locator(".join-steps")).toContainText("19132")
  } finally {
    await context.close()
  }
})
