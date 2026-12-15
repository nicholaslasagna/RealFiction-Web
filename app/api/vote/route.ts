import { z } from "zod"

import { isBedrockServerName } from "@/lib/minecraft-link-identity"
import { readBoundedRequestText } from "@/lib/bounded-request-text"

import {
  getRequestSecret,
  requireConfiguredSecret,
  safeJsonError,
  sha256Hex,
  verifySharedSecret
} from "@/lib/security"
import { requirePluginAuth } from "@/lib/plugin-auth"
import { getSupabaseServiceRoleClient } from "@/lib/supabase/service-role"

// The signed JSON envelope has only a handful of small fields. Leave room
// for JSON escaping and whitespace without buffering an unlimited body.
const MAX_VOTE_BODY_BYTES = 16 * 1024

const voteWebhookSchema = z.object({
  site: z.string().trim().min(2).max(80),
  minecraftUsername: z.string().trim().max(17).refine(isBedrockServerName),
  voteToken: z.string().trim().min(8).max(240),
  votedAt: z.string().datetime().optional(),
  address: z.string().trim().min(1).max(120).optional()
})

const voteSiteAliases: Record<string, string> = {
  minecraftserversorg: "minecraftservers-org",
  planetminecraft: "planetminecraft",
  planetminecraftcom: "planetminecraft",
  minecraftmp: "minecraft-mp",
  minecraftmpcom: "minecraft-mp",
  topg: "topg",
  topgorg: "topg",
  minecraftmenu: "minecraft-menu",
  serversminecraft: "servers-minecraft",
  minecraftbuzz: "minecraft-buzz",
  curseforge: "curseforge",
  mclistio: "mclist-io",
  mcsl: "mcsl"
}

// Accept only receipts from a committed transaction. Parsing also strips
// unrelated fields before sending the response back to the vote provider.
const receipt = z.object({
  accepted: z.literal(true),
  voteId: z.string().uuid(),
  rewardQueued: z.literal(true)
})
const voteResult = z.union([
  receipt.extend({ duplicate: z.literal(true) }),
  receipt.extend({
    streak: z.object({
      current: z.number().int().positive(),
      longest: z.number().int().positive(),
      monthly: z.number().int().positive()
    }),
    milestoneQueued: z.boolean()
  })
])

function voteSiteLookupKey(site: string) {
  return site.toLowerCase().replace(/[^a-z0-9]/g, "")
}

function hasPluginAuthHeaders(request: Request) {
  return [
    "x-realfiction-plugin-server-id",
    "x-realfiction-plugin-timestamp",
    "x-realfiction-plugin-nonce",
    "x-realfiction-plugin-signature"
  ].some((header) => Boolean(request.headers.get(header)))
}

async function authorizeVoteRequest(request: Request, rawBody: string) {
  const pluginHeaders = hasPluginAuthHeaders(request)

  if (pluginHeaders) {
    return requirePluginAuth(request, rawBody, "vote")
  }

  const providedSecret = getRequestSecret(request, "x-realfiction-vote-secret")

  if (!providedSecret) {
    return { ok: false as const, response: Response.json({ error: "Unauthorized vote webhook." }, { status: 401 }) }
  }

  let expectedSecret: string
  try {
    expectedSecret = requireConfiguredSecret("VOTE_WEBHOOK_SECRET")
  } catch {
    return { ok: false as const, response: Response.json({ error: "Unauthorized vote webhook." }, { status: 401 }) }
  }

  if (!verifySharedSecret(providedSecret, expectedSecret)) {
    return { ok: false as const, response: Response.json({ error: "Unauthorized vote webhook." }, { status: 401 }) }
  }

  return {
    ok: true as const,
    mode: "shared-secret" as const,
    serverId: request.headers.get("x-realfiction-plugin-server-id") ?? "vote-webhook"
  }
}

export async function POST(request: Request) {
  let rawBody: string | null
  try {
    rawBody = await readBoundedRequestText(request, MAX_VOTE_BODY_BYTES)
  } catch {
    return Response.json({ error: "Invalid vote payload." }, { status: 400 })
  }

  if (rawBody === null) {
    return Response.json({ error: "Vote payload too large." }, { status: 413 })
  }
  const auth = await authorizeVoteRequest(request, rawBody)

  if (!auth.ok) {
    return auth.response
  }

  const body = (() => {
    try {
      return JSON.parse(rawBody || "null") as unknown
    } catch {
      return null
    }
  })()
  const parsed = voteWebhookSchema.safeParse(body)

  if (!parsed.success) {
    return Response.json({ error: "Invalid vote payload." }, { status: 400 })
  }

  try {
    const supabase = getSupabaseServiceRoleClient()
    const votedAt = parsed.data.votedAt ? new Date(parsed.data.votedAt) : new Date()
    const idempotencyKey = await sha256Hex(`${parsed.data.site}:${parsed.data.voteToken}`)
    const ipHash = parsed.data.address ? await sha256Hex(parsed.data.address) : null

    console.info("vote_received", {
      site: parsed.data.site,
      minecraftUsername: parsed.data.minecraftUsername,
      authMode: auth.mode,
      serverId: auth.serverId
    })

    const { data: siteBySlug, error: siteBySlugError } = await supabase
      .from("vote_sites")
      .select("id, slug")
      .eq("slug", parsed.data.site)
      .eq("active", true)
      .maybeSingle()

    if (siteBySlugError) {
      throw new Error("Could not load vote site.")
    }

    const { data: siteByName, error: siteByNameError } = siteBySlug
      ? { data: null, error: null }
      : await supabase
          .from("vote_sites")
          .select("id, slug")
          .eq("name", parsed.data.site)
          .eq("active", true)
          .maybeSingle()

    if (siteByNameError) {
      throw new Error("Could not load vote site.")
    }

    const aliasSlug = voteSiteAliases[voteSiteLookupKey(parsed.data.site)]
    const { data: siteByAlias, error: siteByAliasError } = siteBySlug || siteByName || !aliasSlug
      ? { data: null, error: null }
      : await supabase
          .from("vote_sites")
          .select("id, slug")
          .eq("slug", aliasSlug)
          .eq("active", true)
          .maybeSingle()

    if (siteByAliasError) {
      throw new Error("Could not load vote site.")
    }

    const site = siteBySlug ?? siteByName ?? siteByAlias

    if (!site) {
      return Response.json({ error: "Unknown vote site." }, { status: 404 })
    }

    // Never fall back to separate writes if the migration has not been
    // applied. The bridge can retry the same event without a second grant.
    const { data, error } = await supabase.rpc("record_vote_with_rewards", {
      p_site_id: site.id,
      p_minecraft_username: parsed.data.minecraftUsername,
      p_provider_event_id: parsed.data.voteToken,
      p_idempotency_key: idempotencyKey,
      p_ip_hash: ipHash,
      p_voted_at: votedAt.toISOString()
    })

    if (error) {
      // Never log the provider token, address or Postgres error details.
      console.error("vote_transaction_failed", { site: site.slug, code: error.code })
      if (error.code === "RF001") {
        return safeJsonError("Vote target requires an unambiguous linked account.", 422)
      }
      if (error.code === "RF002") {
        return safeJsonError("Existing vote requires review.", 409)
      }
      return safeJsonError("Vote could not be processed.", 503)
    }

    const result = voteResult.safeParse(data)
    if (!result.success) {
      throw new Error("Invalid vote receipt.")
    }

    console.info("vote_committed", {
      site: site.slug,
      voteId: result.data.voteId,
      duplicate: "duplicate" in result.data,
      milestoneQueued: "milestoneQueued" in result.data && result.data.milestoneQueued
    })
    return Response.json(result.data)
  } catch {
    console.error("vote_webhook_error")
    return safeJsonError("Vote could not be processed.", 500)
  }
}
