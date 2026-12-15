package live.realfiction.ranks;

import com.velocitypowered.api.command.SimpleCommand;
import com.velocitypowered.api.proxy.Player;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.function.ToIntFunction;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;

/** Text alternative for clients that ignore Java display names in the player list. */
final class RankList implements SimpleCommand {
    private static final int LIMIT = 8;
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();
    private final ToIntFunction<UUID> masks;

    RankList(ToIntFunction<UUID> masks) { this.masks = masks; }

    @Override public void execute(Invocation invocation) {
        if (!(invocation.source() instanceof Player viewer) || !viewer.isActive()) return;
        int page = pageNumber(invocation.arguments());
        if (page == 0) {
            viewer.sendMessage(Component.text("Use /ranklist or /ranklist <page>.", NamedTextColor.GRAY));
            return;
        }
        // Never enumerate the server roster, resolve names or query LuckPerms.
        // Only echo names already shown to this viewer, including disguises.
        List<Component> names = new ArrayList<>();
        for (var entry : viewer.getTabList().getEntries()) {
            if (!entry.isListed()) continue;
            int mask = masks.applyAsInt(entry.getProfile().getId());
            if (mask == 0) continue;
            entry.getDisplayNameComponent().filter(name -> matches(name, mask)).ifPresent(names::add);
        }
        viewer.sendMessage(render(names, page));
    }

    static int pageNumber(String[] arguments) {
        if (arguments.length == 0) return 1;
        return arguments.length == 1 && arguments[0].matches("[1-9][0-9]{0,4}") ? Integer.parseInt(arguments[0]) : 0;
    }

    static boolean matches(Component name, int mask) {
        var text = PLAIN.serialize(name);
        return mask >= 1 && mask <= 3 && text.contains("[RealVIP]") == ((mask & 1) != 0)
                && text.contains("[RealSupporter]") == ((mask & 2) != 0);
    }

    static Component render(List<Component> names, int page) {
        if (names.isEmpty()) return Component.text("No rank tags are visible in your player list.", NamedTextColor.GRAY);
        names.sort(Comparator.comparing(PLAIN::serialize, String.CASE_INSENSITIVE_ORDER));
        int last = 1 + (names.size() - 1) / LIMIT;
        page = Math.clamp(page, 1, last);
        int start = (page - 1) * LIMIT;
        Component text = Component.text("Visible ranks (" + page + "/" + last + ")", NamedTextColor.GOLD);
        for (int i = start; i < Math.min(start + LIMIT, names.size()); i++) {
            text = text.appendNewline().append(names.get(i));
        }
        if (page < last) text = text.appendNewline().append(Component.text("Next: /ranklist " + (page + 1), NamedTextColor.GRAY));
        return text;
    }
}
