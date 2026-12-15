package live.realfiction.ranks;

import com.velocitypowered.api.event.Subscribe;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.ToIntFunction;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextColor;
import net.william278.velocitab.api.TabDisplayNameEvent;
import net.william278.velocitab.api.VelocitabAPI;

/** Decorate only entries Velocitab has already decided the viewer may see. */
public final class TabNames {
    private static final TextColor BRACKET = TextColor.color(0x8793A7);
    private static final Component VIP = badge("RealVIP", 0xFF86C8);
    private static final Component SUPPORTER = badge("RealSupporter", 0x54E7FF);
    private static final Component BOTH = Component.empty().append(VIP).append(SUPPORTER);
    private final ToIntFunction<UUID> masks;

    public TabNames(ToIntFunction<UUID> masks) {
        this.masks = masks;
    }

    private static Component badge(String name, int color) {
        return Component.text("[", BRACKET)
                .append(Component.text(name, TextColor.color(color)))
                .append(Component.text("] ", BRACKET));
    }

    // The formatter is invoked per viewer. Read the target's cached membership only.
    @Subscribe(async = false)
    public void onDisplayName(TabDisplayNameEvent event) {
        int mask = masks.applyAsInt(event.getPlayer().getPlayer().getUniqueId());
        Component original = event.getDisplayName();
        Component result = decorate(original, mask);
        if (result != original) event.setDisplayName(result);
    }

    static Component decorate(Component original, int mask) {
        Component ranks = switch (mask) {
            case 1 -> VIP;
            case 2 -> SUPPORTER;
            case 3 -> BOTH;
            default -> null;
        };
        if (ranks == null) return original;
        List<Component> parts = original.children();
        if (parts.contains(ranks)) return original;

        // All six MiniMessage formats render "[", server gradient, "]", space,
        // name gradient. Keep the username, per-letter styles and nicknames intact.
        if (parts.size() >= 5 && parts.get(0).equals(Component.text("[", parts.get(0).color()))
                && parts.get(2).equals(Component.text("]", parts.get(2).color()))
                && parts.get(3).equals(Component.space())) {
            var updated = new ArrayList<>(parts);
            updated.add(4, ranks);
            return original.children(updated);
        }
        // A custom layout may not expose a safe insertion point.
        return Component.empty().append(ranks).append(original);
    }

    /** Call once when this player's membership changes, including removal. */
    public void refresh(UUID id) {
        var list = VelocitabAPI.getInstance().getTabList();
        list.getTabPlayer(id).ifPresent(target -> {
            if (!target.isLoaded()) return;
            // Velocitab skips the display event when the original name is cached.
            // Leave cached teams, nametags, sorting and visibility entirely to it.
            target.getRelationalDisplayNames().clear();
            list.updateDisplayName(target);
        });
    }
}
