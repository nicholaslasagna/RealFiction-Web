export function PurchaseConfirmation({
  confirmed,
  onConfirm,
  busy
}: {
  confirmed: boolean
  onConfirm: (value: boolean) => void
  busy: boolean
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-md border border-white/15 bg-black/20 p-3 text-sm leading-5 text-slate-100">
      <input
        type="checkbox"
        required
        checked={confirmed}
        disabled={busy}
        onChange={(event) => onConfirm(event.currentTarget.checked)}
        className="mt-0.5 size-4 shrink-0 accent-amber-300"
      />
      <span>I confirm that I am at least 18, live in the United States and am currently in the United States.</span>
    </label>
  )
}
