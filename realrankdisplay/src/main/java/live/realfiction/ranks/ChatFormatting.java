package live.realfiction.ranks;

import io.papermc.paper.chat.ChatRenderer;
import io.papermc.paper.event.player.AsyncChatEvent;
import java.util.UUID;
import java.util.function.ToIntFunction;
import java.util.regex.Pattern;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.ChatColor;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.AsyncPlayerChatEvent;
import org.bukkit.metadata.MetadataValue;

/** Decorate only the sender in the current chat event. Never send or redirect messages. */
public final class ChatFormatting implements Listener {
    private static final TextColor BRACKET = TextColor.color(0x8793A7);
    private static final Component VIP = badge("RealVIP", 0xFF86C8);
    private static final Component SUPPORTER = badge("RealSupporter", 0x54E7FF);
    private static final Pattern LEGACY_SENDER = Pattern.compile("%%|%(?:1\\$)?[sS]");
    private final ToIntFunction<UUID> ranks;
    private final boolean factions;

    public ChatFormatting(ToIntFunction<UUID> ranks, boolean factions) {
        this.ranks = ranks;
        this.factions = factions;
    }

    private static Component badge(String label, int rgb) {
        return Component.text("[", BRACKET)
                .append(Component.text(label, TextColor.color(rgb)))
                .append(Component.text("] ", BRACKET));
    }

    private int visibleMask(Player sender) {
        int mask = ranks.applyAsInt(sender.getUniqueId());
        if (mask < 1 || mask > 3) return 0;
        for (MetadataValue flag : sender.getMetadata("vanished")) {
            if (flag.asBoolean()) return 0;
        }
        return mask;
    }

    // EssentialsChat installs its Paper renderer at HIGHEST. Register after it and
    // pass a decorated name to that renderer, retaining nicknames and viewer rules.
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onChat(AsyncChatEvent event) {
        if (event.isCancelled()) return;
        int mask = visibleMask(event.getPlayer());
        if (mask != 0) event.renderer(wrap(event.renderer(), mask));
    }

    static ChatRenderer wrap(ChatRenderer renderer, int mask) {
        if (mask < 1 || mask > 3) return renderer;
        if (renderer instanceof ChatRenderer.ViewerUnaware shared) {
            return ChatRenderer.viewerUnaware((sender, name, message) ->
                    shared.render(sender, decorate(name, mask), message));
        }
        return (sender, name, message, viewer) ->
                renderer.render(sender, decorate(name, mask), message, viewer);
    }

    private static int missing(int mask, String existing) {
        if (mask < 1 || mask > 3) return 0;
        if (existing.contains("[RealVIP]")) mask &= ~1;
        if (existing.contains("[RealSupporter]")) mask &= ~2;
        return mask;
    }

    static Component decorate(Component name, int mask) {
        if (mask < 1 || mask > 3 || name.equals(Component.empty())) return name;
        String plain = PlainTextComponentSerializer.plainText().serialize(name);
        if (plain.isBlank()) return name;
        int add = missing(mask, ChatColor.stripColor(plain));
        if (add == 0) return name;
        Component result = Component.empty();
        if ((add & 1) != 0) result = result.append(VIP);
        if ((add & 2) != 0) result = result.append(SUPPORTER);
        return result.append(name);
    }

    // Register this extra listener only on RealFactions. It sends relation-colored
    // public chat to individual recipients at HIGHEST, before the Paper renderer.
    public Listener legacy() {
        return new Listener() {
            @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
            public void onFactionsChat(AsyncPlayerChatEvent event) {
                if (!factions || event.isCancelled()) return;
                int mask = visibleMask(event.getPlayer());
                if (mask == 0) return;
                String format = event.getFormat();
                String updated = legacyFormat(format, mask);
                if (!updated.equals(format)) event.setFormat(updated);
            }
        };
    }

    static String legacyFormat(String format, int mask) {
        if (mask < 1 || mask > 3) return format;
        var match = LEGACY_SENDER.matcher(format);
        while (match.find()) {
            if (match.group().equals("%%")) continue;
            String before = format.substring(0, match.start());
            int add = missing(mask, ChatColor.stripColor(before));
            if (add == 0) return format;
            return before
                    + ((add & 1) == 0 ? "" : "§8[§dRealVIP§8]§r ")
                    + ((add & 2) == 0 ? "" : "§8[§bRealSupporter§8]§r ")
                    + ChatColor.getLastColors(before) + format.substring(match.start());
        }
        // No sender placeholder. A channel can deliberately withhold identities.
        return format;
    }
}
