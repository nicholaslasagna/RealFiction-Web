import assert from "node:assert/strict"
import { test } from "node:test"

const { isAtLeastMinimumAge } = await import("./age.ts")

// Local-time dates, the way a signup form sees "today".
const on = (year: number, month: number, day: number) => new Date(year, month - 1, day)

test("eligible from the 18th birthday, not the day before", () => {
  assert.equal(isAtLeastMinimumAge("2008-11-13", on(2026, 11, 13)), true)
  assert.equal(isAtLeastMinimumAge("2008-11-13", on(2026, 11, 12)), false)
  assert.equal(isAtLeastMinimumAge("2008-12-01", on(2026, 11, 30)), false)
})

test("a leap-day birthday counts from March 1 in non-leap years", () => {
  assert.equal(isAtLeastMinimumAge("2008-02-29", on(2026, 2, 28)), false)
  assert.equal(isAtLeastMinimumAge("2008-02-29", on(2026, 3, 1)), true)
})

test("missing, malformed and future dates are refused", () => {
  for (const value of ["", "11/13/2000", "2000-13-01", "2000-00-10", "0000-02-02", "2001-02-29", "2000-04-31", "2099-01-01"]) {
    assert.equal(isAtLeastMinimumAge(value, on(2026, 11, 13)), false, value)
  }
})
