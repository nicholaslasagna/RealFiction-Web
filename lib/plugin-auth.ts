import "server-only"

import { readBoundedRequestText } from "@/lib/bounded-request-text"
import {
  constantTimeEqual,
  describeError,
  getRequestSecret,
  isSharedSecretAuthAllowed,
  requireConfiguredSecret,
  safeJsonError,
  sha256Hex,
  verifySharedSecret
} from "@/lib/security"
import { insertPluginNonce } from "@/lib/supabase/service-role-rest"

const HMAC_WINDOW_MS = 5 * 60 * 1000
export const MAX_PLUGIN_BODY_BYTES = 4 * 1024 * 1024

export type PluginAuthResult =
  | { ok: true; mode: "hmac" | "shared-secret"; serverId: string; rawBody: string }
  | { ok: false; response: Response }

async function hmacSha256Hex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message))

  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function getPluginSecret() {
  try {
    return requireConfiguredSecret("REALCORE_PLUGIN_SECRET")
  } catch {
    return null
  }
}

export async function readPluginBody(request: Request, maxBytes: number): Promise<string | Response> {
  const declaredLength = request.headers.get("content-length")
  if (declaredLength !== null) {
    const length = Number(declaredLength)
    if (!/^\d+$/.test(declaredLength) || !Number.isSafeInteger(length)) {
      return safeJsonError("Invalid request length.", 400)
    }
    if (length > maxBytes) {
      return safeJsonError("Plugin request is too large.", 413)
    }
  }

  try {
    return await readBoundedRequestText(request, maxBytes) ?? safeJsonError("Plugin request is too large.", 413)
  } catch {
    return safeJsonError("Invalid plugin request body.", 400)
  }
}

export async function requirePluginAuth(request: Request, routeName: string, maxBytes = MAX_PLUGIN_BODY_BYTES): Promise<PluginAuthResult> {
  const expectedSecret = getPluginSecret()

  if (!expectedSecret) {
    return { ok: false, response: safeJsonError("Plugin authorization is not configured.", 503) }
  }

  const serverId = request.headers.get("x-realfiction-plugin-server-id")
  const timestamp = request.headers.get("x-realfiction-plugin-timestamp")
  const nonce = request.headers.get("x-realfiction-plugin-nonce")
  const signature = request.headers.get("x-realfiction-plugin-signature")

  if (serverId && timestamp && nonce && signature) {
    // Reject malformed credentials before reading or hashing an attacker-controlled body.
    if (serverId.length < 2 || serverId.length > 80 || !/^\d{1,16}$/.test(timestamp)
        || !/^[\x20-\x7e]{8,128}$/.test(nonce) || !/^[a-f0-9]{64}$/i.test(signature)) {
      return { ok: false, response: safeJsonError("Unauthorized.", 401) }
    }
    const timestampNumber = Number(timestamp)
    if (!Number.isSafeInteger(timestampNumber) || Math.abs(Date.now() - timestampNumber) > HMAC_WINDOW_MS) {
      return { ok: false, response: safeJsonError("Plugin signature expired.", 401) }
    }

    const rawBody = await readPluginBody(request, maxBytes)
    if (rawBody instanceof Response) return { ok: false, response: rawBody }
    const pathname = new URL(request.url).pathname
    const signedMessage = `${serverId}.${timestamp}.${nonce}.${request.method.toUpperCase()}.${pathname}.${rawBody}`
    const expectedSignature = await hmacSha256Hex(expectedSecret, signedMessage)
    if (!constantTimeEqual(signature.toLowerCase(), expectedSignature)) {
      return { ok: false, response: safeJsonError("Unauthorized.", 401) }
    }

    // Only authenticated requests reach the replay-protection database.
    const nonceHash = await sha256Hex(`${serverId}:${routeName}:${nonce}`)
    let nonceResult: Awaited<ReturnType<typeof insertPluginNonce>>
    try {
      nonceResult = await insertPluginNonce({
        nonce_hash: nonceHash,
        server_id: serverId,
        route: routeName,
        expires_at: new Date(Date.now() + HMAC_WINDOW_MS).toISOString()
      })
    } catch (error) {
      console.error("plugin_auth_nonce_config", { route: routeName, ...describeError(error) })
      return { ok: false, response: safeJsonError("Plugin authorization backend is not configured.", 503) }
    }

    const { error } = nonceResult
    if (error?.code === "23505" || error?.status === 409) {
      return { ok: false, response: safeJsonError("Plugin request replay rejected.", 401) }
    }
    if (error) {
      console.error("plugin_auth_nonce", { route: routeName, ...describeError(error) })
      return { ok: false, response: safeJsonError("Plugin authorization could not be verified.", 503) }
    }

    return { ok: true, mode: "hmac", serverId, rawBody }
  }

  if (isSharedSecretAuthAllowed()) {
    const providedSecret = getRequestSecret(request, "x-realfiction-plugin-secret")
    if (verifySharedSecret(providedSecret, expectedSecret)) {
      const rawBody = await readPluginBody(request, maxBytes)
      if (rawBody instanceof Response) return { ok: false, response: rawBody }
      return { ok: true, mode: "shared-secret", serverId: serverId ?? "shared-secret-client", rawBody }
    }
  }

  return { ok: false, response: safeJsonError("Unauthorized.", 401) }
}

export function parsePluginJson(rawBody: string) {
  try {
    return JSON.parse(rawBody) as unknown
  } catch {
    return null
  }
}
