package live.realfiction.ranks;

import static org.junit.jupiter.api.Assertions.*;

import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.List;
import java.util.function.Function;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.event.ClickEvent;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextColor;
import net.kyori.adventure.text.minimessage.MiniMessage;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import net.luckperms.api.context.ImmutableContextSet;
import net.luckperms.api.model.data.NodeMap;
import net.luckperms.api.model.user.User;
import net.luckperms.api.node.Node;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.PermissionNode;
import org.junit.jupiter.api.Test;

class ProxyDisplayTest {
    // LuckPerms' builders require a running server. Fail any attempt to consult
    // effective permissions, inherited groups or transient data in these tests.
    private static <T> T stub(Class<T> api, Function<String, Object> answer) {
        return api.cast(Proxy.newProxyInstance(api.getClassLoader(), new Class<?>[]{api},
                (proxy, method, args) -> answer.apply(method.getName())));
    }

    private static User user(Node... direct) {
        var data = stub(NodeMap.class, method -> {
            if (method.equals("toCollection")) return List.of(direct);
            throw new AssertionError(method);
        });
        return stub(User.class, method -> {
            if (method.equals("data")) return data;
            throw new AssertionError(method);
        });
    }

    private static InheritanceNode parent(String group, boolean value, boolean global, Instant expiry) {
        var contexts = stub(ImmutableContextSet.class, method -> {
            if (method.equals("isEmpty")) return global;
            throw new AssertionError(method);
        });
        return stub(InheritanceNode.class, method -> switch (method) {
            case "getGroupName" -> group;
            case "getValue" -> value;
            case "getContexts" -> contexts;
            case "getExpiry" -> expiry;
            default -> throw new AssertionError(method);
        });
    }

    @Test void latestDirectGlobalTermWinsAndRanksExpireIndependently() {
        var state = ProxyDisplay.read(user(
                parent("realvip", true, true, Instant.ofEpochSecond(300)),
                parent("realvip", true, true, Instant.ofEpochSecond(150)),
                parent("realsupporter", true, true, Instant.ofEpochSecond(200)),
                parent("realvip", true, false, Instant.ofEpochSecond(900))));
        assertEquals(new DisplayState(300, 200), state);
        assertEquals(3, state.mask(199));
        assertEquals(1, state.mask(200));
        assertEquals(0, state.mask(300));
        assertEquals(2, ProxyDisplay.read(user(
                parent("realsupporter", true, true, Instant.ofEpochSecond(200)))).mask(199));
    }

    @Test void wildcardStaffPermanentScopedNegatedAndMissingDoNotQualify() {
        var expiry = Instant.ofEpochSecond(500);
        var wildcard = stub(PermissionNode.class, method -> switch (method) {
            case "getPermission", "getKey" -> "*";
            case "getValue" -> true;
            default -> throw new AssertionError(method);
        });
        assertEquals(DisplayState.EMPTY, ProxyDisplay.read(null));
        assertEquals(DisplayState.EMPTY, ProxyDisplay.read(user()));
        assertEquals(DisplayState.EMPTY, ProxyDisplay.read(user(wildcard,
                parent("admin", true, true, expiry),
                parent("*", true, true, expiry),
                parent("realvip", true, true, null),
                parent("realsupporter", false, true, expiry),
                parent("realvip", true, false, expiry))));
    }

    private static String plain(Component component) {
        return PlainTextComponentSerializer.plainText().serialize(component);
    }

    @Test void badgesFitBetweenServerAndUsernameWithoutChangingGradients() {
        var entry = MiniMessage.miniMessage().deserialize(
                "<dark_gray>[</dark_gray><gradient:#ff3b3b:#ff7a00><bold>ANARCHY</bold></gradient>"
                + "<dark_gray>]</dark_gray> <gradient:#ff7a00:#ff3b3b><bold>.Guest</bold></gradient>");
        for (int mask : new int[]{0, -1, 4, 7}) assertSame(entry, TabNames.decorate(entry, mask));
        assertEquals("[ANARCHY] [RealVIP] .Guest", plain(TabNames.decorate(entry, 1)));
        assertEquals("[ANARCHY] [RealSupporter] .Guest", plain(TabNames.decorate(entry, 2)));
        var both = TabNames.decorate(entry, 3);
        assertEquals("[ANARCHY] [RealVIP] [RealSupporter] .Guest", plain(both));
        assertEquals(entry.children().subList(0, 4), both.children().subList(0, 4));
        assertEquals(entry.children().getLast(), both.children().getLast());
        var badges = both.children().get(4).children();
        assertEquals(TextColor.color(0x8793A7), badges.getFirst().color());
        assertEquals(TextColor.color(0xFF86C8), badges.getFirst().children().getFirst().color());
        assertEquals(TextColor.color(0x54E7FF), badges.getLast().children().getFirst().color());
        assertSame(both, TabNames.decorate(both, 3));
    }

    @Test void unknownLayoutKeepsStaffNicknameAndClickActionWithoutDuplicateBadges() {
        var entry = Component.text("[Admin] ", NamedTextColor.RED)
                .append(Component.text("Nick", NamedTextColor.AQUA))
                .clickEvent(ClickEvent.suggestCommand("/msg Nick "));
        var decorated = TabNames.decorate(entry, 1);
        assertEquals("[RealVIP] [Admin] Nick", plain(decorated));
        assertEquals(entry, decorated.children().getLast());
        assertSame(decorated, TabNames.decorate(decorated, 1));
    }
}
