// The economy RPC reports counts for the entire batch. In particular a duplicate
// batch ID alone says nothing about which award the original request contained.
type Award = {
  category: string
  externalRefType?: string
  externalRefId?: string
  reason: string
  minecraftUuid: string
  amountMinor: number
  idempotencyKey: string
}

type LedgerRow = {
  currency_key: string
  source_server_id: string | null
  source: string
  category: string
  external_ref_type: string | null
  external_ref_id: string | null
  reason: string
  minecraft_uuid: string
  amount_minor: number
  idempotency_key: string
}

// The returned positions refer only to transactions in this specific request.
// A retry with the same key but a different payload must not get a receipt.
export async function confirmedParkourIndices(
  batch: { currencyKey: string; serverId: string; transactions: Award[] },
  readLedger: (keys: string[]) => Promise<LedgerRow[]>
): Promise<number[]> {
  const awards = batch.transactions
    .map((tx, index) => ({ tx, index }))
    .filter(({ tx }) => tx.category === "gameplay_earn" && tx.externalRefType === "lobby_parkour"
      && tx.externalRefId && tx.amountMinor > 0)
  const confirmed: number[] = []
  // Keep PostgREST filter URLs bounded even for a batch of 500 long keys.
  for (let offset = 0; offset < awards.length; offset += 20) {
    const chunk = awards.slice(offset, offset + 20)
    const rows = await readLedger(chunk.map(({ tx }) => tx.idempotencyKey))
    for (const { tx, index } of chunk) {
      if (rows.some((row) =>
        row.currency_key === batch.currencyKey && row.source_server_id === batch.serverId
        && row.source === "plugin" && row.category === tx.category
        && row.external_ref_type === tx.externalRefType && row.external_ref_id === tx.externalRefId
        && row.reason === tx.reason && row.minecraft_uuid === tx.minecraftUuid
        && row.amount_minor === tx.amountMinor && row.idempotency_key === tx.idempotencyKey
      )) {
        confirmed.push(index)
      }
    }
  }
  return confirmed
}
