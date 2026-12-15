export const MINIMUM_AGE = 18

// Compares calendar dates from the YYYY-MM-DD value of a date input. Parsing it
// with new Date() would read it as UTC midnight, which is the previous evening
// in US time zones and lets people through a day early.
export function isAtLeastMinimumAge(dateOfBirth: string, today: Date = new Date()): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth)
  if (!match) {
    return false
  }

  const [year, month, day] = match.slice(1).map(Number)
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }
  // Reject impossible calendar dates instead of normalizing them into March.
  const birth = new Date(0)
  birth.setUTCFullYear(year, month - 1, day)
  if (birth.getUTCMonth() !== month - 1) return false

  const todayMonth = today.getMonth() + 1
  const birthdayStillAhead = todayMonth < month || (todayMonth === month && today.getDate() < day)
  return today.getFullYear() - year - (birthdayStillAhead ? 1 : 0) >= MINIMUM_AGE
}
