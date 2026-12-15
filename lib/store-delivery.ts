import { isMinecraftLinkIdentity, type MinecraftEdition } from "@/lib/minecraft-link-identity"

type VerifiedLinkRow = {
  minecraft_username: string
  minecraft_uuid: string | null
  platform: MinecraftEdition
}

// RealCore accepts compact and dashed UUIDs. Floodgate UUIDs can have a
// zero version nibble, so an RFC version check would reject Bedrock players.
const MINECRAFT_UUID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i

/** Only verified links scoped to the authenticated buyer go into this resolver. */
export function resolveDeliveryTarget(rows: readonly VerifiedLinkRow[] | null) {
  if (!rows || rows.length !== 1) return null
  const { minecraft_username: username, minecraft_uuid: uuid, platform } = rows[0]
  if (typeof username !== "string" || !isMinecraftLinkIdentity({ minecraftUsername: username, platform })) {
    return null
  }
  if (typeof uuid !== "string" || !MINECRAFT_UUID.test(uuid) || /^0+$/.test(uuid.replaceAll("-", ""))) {
    return null
  }
  // Keep the exact stored identity. Entitlements and relinking match the UUID
  // as text and the Floodgate prefix distinguishes Bedrock from Java.
  return { username, uuid }
}
