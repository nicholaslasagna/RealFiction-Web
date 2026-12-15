import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { purchaserUpdates } from "@/lib/gift-card/customer-state"

export function GiftCardUpdates({ updates }: { updates: ReturnType<typeof purchaserUpdates> }) {
  if (!updates.length) return null

  return (
    <Card className="minecraft-card">
      <CardHeader>
        <CardTitle className="display-font text-3xl">Gift card updates</CardTitle>
        <CardDescription>
          Refunds and disputes for gift cards you bought. See Purchases for amounts and dates.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {updates.map(({ badge, count }) => (
            <li key={badge.label} className="rounded-md border border-white/10 bg-black/24 p-3" data-testid="gift-card-refund-state">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={badge.tone}>{badge.label}</Badge>
                <span className="text-sm text-muted-foreground">{count} {count === 1 ? "card" : "cards"}</span>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{badge.detail}</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
