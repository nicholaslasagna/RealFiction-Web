import type { Metadata } from "next"
import Link from "next/link"
import Image from "next/image"

import { Reveal } from "@/components/reveal"
import { VoteRow } from "@/components/vote/vote-row"
import { voteMilestones, voteSites } from "@/lib/data"
import { getSupabaseServiceRoleClient } from "@/lib/supabase/service-role"
import { getAuthenticatedUser } from "@/lib/supabase/server"

export const metadata: Metadata = {
  title: "Vote",
  description: "Vote for RealFiction and track site cooldowns, your streak and monthly in-game bonuses."
}

// Per-user cooldowns are read per request, so the page can't be statically cached.
export const dynamic = "force-dynamic"

type VoteStreak = { current_streak: number; monthly_votes: number; last_vote_at: string | null } | null
type VoteReadiness =
  | { state: "signed-out" | "unlinked" | "unavailable" }
  | { state: "linked"; username: string | null; readyBySlug: Record<string, number>; streak: VoteStreak }

async function getVoteReadiness(now: Date): Promise<VoteReadiness> {
  try {
    const user = await getAuthenticatedUser()
    if (!user) return { state: "signed-out" }

    // Service-role reads must match both the owner and the verified player.
    // Names can change and may contain wildcard characters.
    const supabase = getSupabaseServiceRoleClient()
    const { data: link, error: linkError } = await supabase
      .from("minecraft_account_links")
      .select("minecraft_uuid,minecraft_username")
      .eq("user_id", user.id)
      .eq("status", "verified")
      .order("verified_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (linkError) return { state: "unavailable" }
    if (!link?.minecraft_uuid) return { state: "unlinked" }

    // Cooldowns span month boundaries. Only streaks reset with the UTC month.
    const [votes, streak] = await Promise.all([
      supabase
        .from("votes")
        .select("voted_at, vote_sites(slug, cooldown_hours)")
        .eq("user_id", user.id)
        .eq("minecraft_uuid", link.minecraft_uuid)
        .order("voted_at", { ascending: false })
        .limit(200),
      supabase
        .from("vote_streaks")
        .select("current_streak,monthly_votes,last_vote_at")
        .eq("user_id", user.id)
        .eq("minecraft_uuid", link.minecraft_uuid)
        .eq("month_key", now.toISOString().slice(0, 7))
        .order("last_vote_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
    ])

    if (votes.error || !votes.data || streak.error) return { state: "unavailable" }

    const readyBySlug: Record<string, number> = {}
    for (const row of votes.data) {
      const site = Array.isArray(row.vote_sites) ? row.vote_sites[0] : row.vote_sites
      const slug = site?.slug
      if (!slug || slug in readyBySlug) continue
      const hours = site.cooldown_hours ?? voteSites.find((entry) => entry.slug === slug)?.cooldownHours
      if (hours == null) continue
      const readyAt = Date.parse(row.voted_at) + hours * 3_600_000
      if (!Number.isFinite(readyAt)) return { state: "unavailable" }
      readyBySlug[slug] = readyAt
    }

    return { state: "linked", username: link.minecraft_username, readyBySlug, streak: streak.data }
  } catch {
    return { state: "unavailable" }
  }
}

export default async function VotePage() {
  const now = new Date()
  const readiness = await getVoteReadiness(now)
  const tracked = readiness.state === "linked"
  const streak = tracked ? readiness.streak : null

  // Without verified history, show the public directory without readiness labels.
  const withState = voteSites.map((site) => {
    const readyAt = tracked ? readiness.readyBySlug[site.slug] ?? null : null
    return { site, readyAt, cooling: readyAt !== null && readyAt > now.getTime() }
  })
  const available = withState.filter((entry) => !entry.cooling)
  const cooling = withState.filter((entry) => entry.cooling)

  // apply_vote_streak recalculates on the next vote. An expired run can
  // still have a positive stored count while this player is inactive.
  const activeStreak = streak?.last_vote_at && Date.parse(streak.last_vote_at) >= now.getTime() - 48 * 3_600_000
    ? streak.current_streak
    : 0
  const monthly = streak?.monthly_votes ?? 0
  const nextMilestone = voteMilestones.find((milestone) => milestone.votes > monthly) ?? null
  const progress = nextMilestone ? Math.min(100, Math.round((monthly / nextMilestone.votes) * 100)) : 100

  return (
    <section>
      <div className="relative overflow-hidden border-b border-amber-200/10 py-12 md:py-16">
        <Image
          alt="RealFiction voting hub"
          src="/images/tournaments.webp"
          fill
          priority
          className="-z-20 object-cover opacity-34 blur-[1px]"
          sizes="100vw"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-background/68 via-background/86 to-background" />
        <div className="container-shell">
          <Reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div className="min-w-0">
              <h1 className="display-font text-4xl font-semibold leading-tight md:text-6xl">
                Vote for RealFiction
              </h1>
              <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground">
                Every confirmed vote earns in-game money and counts toward a monthly bonus.
              </p>
            </div>

            {tracked ? (
              <div className="flex items-end gap-6" data-testid="vote-summary">
                <div>
                  <div className="font-mono text-4xl font-semibold leading-none text-amber-100 tabular-nums">
                    {available.length}
                    <span className="text-xl text-muted-foreground">/{voteSites.length}</span>
                  </div>
                  <div className="mt-1 text-xs uppercase tracking-wide text-muted-foreground">Ready now</div>
                </div>
                <div>
                  <div className="font-mono text-4xl font-semibold leading-none text-white tabular-nums">
                    {activeStreak}
                  </div>
                  <div className="mt-1 text-xs uppercase tracking-wide text-muted-foreground">Vote streak</div>
                </div>
              </div>
            ) : null}
          </Reveal>
        </div>
      </div>

      <div className="container-shell py-8 md:py-12">
        <div className="grid gap-8 lg:grid-cols-[1fr_280px] lg:gap-10">
          {/* ---- The board ------------------------------------------------ */}
          <Reveal>
            {readiness.state === "unavailable" ? (
              <p role="status" className="mb-5 text-sm leading-6 text-amber-100">
                We couldn’t load your voting status. Reload the page to check your cooldowns and progress.
              </p>
            ) : !tracked ? (
              <p className="mb-5 text-sm leading-6 text-muted-foreground">
                <Link href="/account" className="text-amber-100 underline underline-offset-4">
                  {readiness.state === "unlinked"
                    ? "Link your Minecraft account"
                    : "Sign in and link your Minecraft account"}
                </Link>{" "}
                before voting so your rewards reach the right player.
              </p>
            ) : (
              <p className="mb-5 text-sm leading-6 text-muted-foreground">
                {readiness.username ? (
                  <>
                    Vote as{" "}
                    <bdi className="select-all break-all font-mono font-semibold text-amber-100">{readiness.username}</bdi>.
                  </>
                ) : (
                  <>Use your linked Minecraft username.</>
                )}{" "}
                Check the name on each site before you vote.
              </p>
            )}

            {available.length > 0 ? (
              <>
                <h2 className="flex items-baseline gap-2 text-xs font-bold uppercase tracking-[0.14em] text-amber-100">
                  {tracked ? (
                    <>
                      Ready to vote
                      <span className="font-mono text-muted-foreground">{available.length}</span>
                    </>
                  ) : (
                    "Vote sites"
                  )}
                </h2>
                <div className="mt-2.5 divide-y divide-white/[0.06] border-y border-white/[0.06]">
                  {available.map(({ site, readyAt }) => (
                    <VoteRow
                      key={site.slug}
                      name={site.name}
                      reward={site.reward}
                      href={site.href}
                      signedIn={tracked}
                      readyAt={readyAt}
                    />
                  ))}
                </div>
              </>
            ) : null}

            {cooling.length > 0 ? (
              <>
                <h2 className="mt-8 flex items-baseline gap-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  On cooldown
                  <span className="font-mono">{cooling.length}</span>
                </h2>
                <div className="mt-2.5 divide-y divide-white/[0.06] border-y border-white/[0.06]">
                  {cooling.map(({ site, readyAt }) => (
                    <VoteRow
                      key={site.slug}
                      name={site.name}
                      reward={site.reward}
                      href={site.href}
                      signedIn={tracked}
                      readyAt={readyAt}
                    />
                  ))}
                </div>
              </>
            ) : null}
          </Reveal>

          {/* ---- Progress rail -------------------------------------------- */}
          <Reveal delay={0.1}>
            <aside className="lg:sticky lg:top-28">
              <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                {tracked ? "Monthly progress" : "Monthly rewards"}
              </h2>

              {tracked && nextMilestone ? (
                <div className="mt-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-2xl font-semibold text-white tabular-nums">{monthly}</span>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {nextMilestone.votes}
                    </span>
                  </div>
                  {/* A block-progress bar: pixel-stepped rather than a smooth
                      gradient, which reads as Minecraft without being a gimmick. */}
                  <div
                    className="mt-1.5 h-2 w-full bg-black/40"
                    role="progressbar"
                    aria-valuenow={monthly}
                    aria-valuemin={0}
                    aria-valuemax={nextMilestone.votes}
                    aria-label={`${monthly} of ${nextMilestone.votes} votes toward ${nextMilestone.reward}`}
                  >
                    <div className="h-full bg-amber-200/80" style={{ width: `${progress}%` }} />
                  </div>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    Reach {nextMilestone.votes} votes to earn your <span className="text-white">{nextMilestone.reward}</span>.
                  </p>
                </div>
              ) : null}

              <ol className="mt-5 space-y-0 border-t border-white/[0.06]">
                {voteMilestones.map((milestone) => {
                  const reached = monthly >= milestone.votes
                  return (
                    <li
                      key={milestone.votes}
                      className="flex items-center gap-3 border-b border-white/[0.06] py-2"
                    >
                      <span
                        className={`font-mono text-sm tabular-nums ${
                          reached ? "text-amber-100" : "text-muted-foreground"
                        }`}
                      >
                        {String(milestone.votes).padStart(2, "0")}
                      </span>
                      <span className={`flex-1 text-sm ${reached ? "text-white" : "text-muted-foreground"}`}>
                        {milestone.reward}
                      </span>
                      {reached ? (
                        <span className="text-xs font-bold uppercase text-amber-100" aria-label="Reached">
                          ✓
                        </span>
                      ) : null}
                    </li>
                  )
                })}
              </ol>

              <p className="mt-4 text-xs leading-5 text-muted-foreground">
                Each vote counts toward your streak, even on the same day. Vote again within 48 hours to
                keep it going. Streaks and milestones reset each month at midnight UTC.
              </p>
            </aside>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
