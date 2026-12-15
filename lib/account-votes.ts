type MonthlyStreak = {
  month_key: string
  current_streak: number
  longest_streak: number
  monthly_votes: number
  last_vote_at: string | null
  minecraft_uuid: string | null
}

// The database maintains a separate streak per player and UTC month.
// Historical linked votes may predate streak tracking, so count receipts
// directly for the account's lifetime total.
export function accountVotes(rows: MonthlyStreak[], lifetime: number, linkedUuid: string | null, now: Date) {
  const month = now.toISOString().slice(0, 7)
  const current = linkedUuid ? rows.find(row => row.month_key === month && row.minecraft_uuid === linkedUuid) : null
  const active = current?.last_vote_at && Date.parse(current.last_vote_at) >= now.getTime() - 48 * 3_600_000
  return {
    current_streak: active ? current.current_streak : 0,
    monthly_votes: current?.monthly_votes ?? 0,
    longest_streak: rows.reduce((best, row) => Math.max(best, row.longest_streak), 0),
    total_votes: lifetime,
    last_vote_at: rows[0]?.last_vote_at ?? null
  }
}
