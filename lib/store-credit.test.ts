import assert from "node:assert/strict"
import { test } from "node:test"

import { computeCreditApplication } from "./store-credit.ts"

test("full coverage — credit equals subtotal, nothing due", () => {
  assert.deepEqual(computeCreditApplication(500, 500, true), { creditCents: 500, dueCents: 0 })
})

test("over-coverage — credit is capped at the subtotal", () => {
  assert.deepEqual(computeCreditApplication(500, 800, true), { creditCents: 500, dueCents: 0 })
})

test("partial coverage — only the remainder is due", () => {
  assert.deepEqual(computeCreditApplication(800, 500, true), { creditCents: 500, dueCents: 300 })
})

test("cannot apply more credit than available", () => {
  const { creditCents } = computeCreditApplication(1000, 250, true)
  assert.equal(creditCents, 250)
})

test("apply=false (or signed-out → availableCents 0) applies no credit", () => {
  assert.deepEqual(computeCreditApplication(500, 500, false), { creditCents: 0, dueCents: 500 })
  assert.deepEqual(computeCreditApplication(500, 0, true), { creditCents: 0, dueCents: 500 })
})

test("never produces a negative balance or negative due", () => {
  assert.deepEqual(computeCreditApplication(500, -100, true), { creditCents: 0, dueCents: 500 })
  const r = computeCreditApplication(-50, 999, true)
  assert.equal(r.creditCents, 0)
  assert.equal(r.dueCents, 0)
})

test("integer cents only", () => {
  const r = computeCreditApplication(799, 500, true)
  assert.equal(Number.isInteger(r.creditCents), true)
  assert.equal(Number.isInteger(r.dueCents), true)
  assert.equal(r.creditCents + r.dueCents, 799)
})

test("a partial USD payment never leaves a Stripe charge below 50 cents", () => {
  for (const available of [449, 450, 475, 498]) {
    assert.deepEqual(computeCreditApplication(499, available, true), { creditCents: 449, dueCents: 50 })
  }
  assert.deepEqual(computeCreditApplication(499, 448, true), { creditCents: 448, dueCents: 51 })
  assert.deepEqual(computeCreditApplication(499, 499, true), { creditCents: 499, dueCents: 0 })
})

test("a small subtotal never creates negative credit and can still be fully covered", () => {
  assert.deepEqual(computeCreditApplication(49, 48, true), { creditCents: 0, dueCents: 49 })
  assert.deepEqual(computeCreditApplication(50, 49, true), { creditCents: 0, dueCents: 50 })
  assert.deepEqual(computeCreditApplication(49, 49, true), { creditCents: 49, dueCents: 0 })
})
