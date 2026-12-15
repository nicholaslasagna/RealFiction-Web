package live.realfiction.ranks;

import static org.junit.jupiter.api.Assertions.*;

import io.papermc.paper.chat.ChatRenderer;
import io.papermc.paper.event.player.AsyncChatEvent;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.ChatColor;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.player.AsyncPlayerChatEvent;
import org.junit.jupiter.api.Test;

class ChatFormattingTest {
    private static String plain(Component text) {
        return PlainTextComponentSerializer.plainText().serialize(text);
    }

    @Test void independentRanksDoNotReplaceStaffOrNicknameStyle() {
        var name = Component.text("[Admin] ", NamedTextColor.RED)
                .append(Component.text(".Guest", NamedTextColor.GREEN))
                .clickEvent(ClickEvent.suggestCommand("/msg .Guest "));
        assertEquals("[RealVIP] [Admin] .Guest", plain(ChatFormatting.decorate(name, 1)));
        assertEquals("[RealSupporter] [Admin] .Guest", plain(ChatFormatting.decorate(name, 2)));
        var both = ChatFormatting.decorate(name, 3);
        assertEquals("[RealVIP] [RealSupporter] [Admin] .Guest", plain(both));
        assertEquals(name, both.children().get(2));
        assertEquals(TextColor.color(0x8793A7), both.children().get(0).color());
        assertEquals(TextColor.color(0xFF86C8), both.children().get(0).children().get(0).color());
        assertEquals(TextColor.color(0x54E7FF), both.children().get(1).children().get(0).color());
        assertSame(both, ChatFormatting.decorate(both, 3));
    }

    @Test void missingInvalidAndAnonymousNamesAreUnchanged() {
        var name = Component.text("Alex");
        var blank = Component.text(" ");
        for (int mask : new int[]{0, -1, 4, 7}) {
            assertSame(name, ChatFormatting.decorate(name, mask));
            assertEquals("<%1$s> %2$s", ChatFormatting.legacyFormat("<%1$s> %2$s", mask));
        }
        assertSame(blank, ChatFormatting.decorate(blank, 1));
        assertSame(Component.empty(), ChatFormatting.decorate(Component.empty(), 2));
        var renderer = ChatRenderer.defaultRenderer();
        assertSame(renderer, ChatFormatting.wrap(renderer, 0));
    }

    @Test void existingSplitOrLegacyBadgeIsNotDuplicated() {
        Component name = Component.text("[").append(Component.text("RealVIP", NamedTextColor.LIGHT_PURPLE))
                .append(Component.text("] Alex"));
        assertSame(name, ChatFormatting.decorate(name, 1));
        assertEquals("[RealSupporter] [RealVIP] Alex", plain(ChatFormatting.decorate(name, 3)));
        var legacy = Component.text("§8[§bRealSupporter§8]§r Alex");
        assertSame(legacy, ChatFormatting.decorate(legacy, 2));
    }

    @Test void forwardsViewerAndOriginalMessageToExistingRenderer() {
        Audience first = new Audience() {};
        Audience second = new Audience() {};
        var input = Component.text("[RealVIP] §d%1$s <red>", NamedTextColor.YELLOW);
        ChatRenderer prior = (sender, display, message, viewer) -> {
            assertSame(input, message);
            return Component.text(viewer == first ? "[Ally] " : "[Enemy] ")
                    .append(display).append(Component.text(": ")).append(message);
        };
        ChatRenderer wrapper = ChatFormatting.wrap(prior, 1);
        var name = Component.text("Alex");
        assertEquals("[Ally] [RealVIP] Alex: [RealVIP] §d%1$s <red>", plain(wrapper.render(null, name, input, first)));
        assertEquals("[Enemy] [RealVIP] Alex: [RealVIP] §d%1$s <red>", plain(wrapper.render(null, name, input, second)));
    }

    @Test void preservesEssentialsSharedRenderAndViewerCache() {
        var calls = new AtomicInteger();
        ChatRenderer prior = ChatRenderer.viewerUnaware((source, display, message) -> {
            calls.incrementAndGet();
            return Component.text("").append(display).append(Component.text(": ")).append(message);
        });
        var wrapper = ChatFormatting.wrap(prior, 2);
        assertInstanceOf(ChatRenderer.ViewerUnaware.class, wrapper);
        for (int i = 0; i < 12; i++) {
            assertEquals("[RealSupporter] Alex: OK", plain(wrapper.render(null,
                    Component.text("Alex"), Component.text("OK"), new Audience() {})));
        }
        assertEquals(1, calls.get());
    }

    @Test void factionFormatPreservesNameColorAndMessageArguments() {
        String original = "[FACTION] §c§l<%1$s> §f%2$s";
        String format = ChatFormatting.legacyFormat(original, 3);
        assertEquals("[FACTION] §c§l<§8[§dRealVIP§8]§r §8[§bRealSupporter§8]§r §c§l%1$s> §f%2$s", format);
        assertEquals("[Acme] <[RealVIP] [RealSupporter] [Admin] Alex> 80% %1$s",
                ChatColor.stripColor(String.format(format.replace("[FACTION]", "[Acme]"), "[Admin] Alex", "80% %1$s")));
        assertEquals(format, ChatFormatting.legacyFormat(format, 3));
        assertEquals("%%s §8[§dRealVIP§8]§r %s: %s", ChatFormatting.legacyFormat("%%s %s: %s", 1));
        assertEquals("Anonymous: %2$s", ChatFormatting.legacyFormat("Anonymous: %2$s", 3));
    }

    @Test void canceledChatCannotTriggerLookupOrChangeViewers() throws Exception {
        var listener = new ChatFormatting(id -> { throw new AssertionError("Unexpected lookup"); }, true);
        var prior = ChatRenderer.defaultRenderer();
        var input = Component.text("private");
        Set<Audience> viewers = Set.of(Audience.empty());
        var event = new AsyncChatEvent(true, null, viewers, prior, input, input, null);
        event.setCancelled(true);
        listener.onChat(event);
        assertSame(prior, event.renderer());
        assertSame(input, event.message());
        assertEquals(viewers, event.viewers());
        assertTrue(event.isCancelled());
        var paper = ChatFormatting.class.getMethod("onChat", AsyncChatEvent.class).getAnnotation(EventHandler.class);
        assertEquals(EventPriority.HIGHEST, paper.priority());
        assertTrue(paper.ignoreCancelled());
        var legacy = listener.legacy().getClass().getMethod("onFactionsChat", AsyncPlayerChatEvent.class)
                .getAnnotation(EventHandler.class);
        assertTrue(legacy.ignoreCancelled());
        assertEquals(EventPriority.HIGH, legacy.priority());
    }
}
