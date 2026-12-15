// Both sides use the exact in-game name, including the Floodgate prefix.
// Removing the prefix could assign a Bedrock player the name of a Java player.
// Edition comes from the authenticated backend, never from a username pattern.
export type MinecraftEdition = "java" | "bedrock"

export function isBedrockServerName(name: string) {
  return /^[.*!+\-]?[A-Za-z0-9_]{1,16}$/.test(name)
}

export function isMinecraftLinkIdentity({
  minecraftUsername,
  platform
}: {
  minecraftUsername: string
  platform: MinecraftEdition
}) {
  return platform === "bedrock"
    ? isBedrockServerName(minecraftUsername)
    : platform === "java" && /^[A-Za-z0-9_]{3,16}$/.test(minecraftUsername)
}
