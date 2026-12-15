package live.realfiction.ranks;

import static org.junit.jupiter.api.Assertions.*;

import io.netty.channel.embedded.EmbeddedChannel;
import java.awt.Color;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.cloudburstmc.protocol.bedrock.PacketDirection;
import org.cloudburstmc.protocol.bedrock.codec.BedrockCodec;
import org.cloudburstmc.protocol.bedrock.data.BuildPlatform;
import org.cloudburstmc.protocol.bedrock.data.skin.ImageData;
import org.cloudburstmc.protocol.bedrock.data.skin.SerializedSkin;
import org.cloudburstmc.protocol.bedrock.netty.BedrockPacketWrapper;
import org.cloudburstmc.protocol.bedrock.netty.codec.packet.BedrockPacketCodec;
import org.cloudburstmc.protocol.bedrock.netty.codec.packet.BedrockPacketCodec_v3;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket.Action;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket.Entry;
import org.geysermc.geyser.network.bedrock.GameProtocol;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.slf4j.LoggerFactory;

class BedrockRosterTest {
    private static final UUID PLAYER = UUID.randomUUID(), GUEST = UUID.randomUUID();
    private static final UUID BEDROCK = UUID.randomUUID(), JAVA = new UUID(0, 123);
    private static final String VIP = "§8[§dVIP§8]§r ";
    private static final String SUPPORTER = "§8[§bSUP§8]§r ";
    private static final String BOTH = "§8[§dVIP§8+§bSUP§8]§r ";

    private static Entry add(UUID id, String name, int pattern) {
        byte[] rgba = new byte[64 * 64 * 4];
        Arrays.fill(rgba, (byte) pattern);
        var skin = SerializedSkin.of("test" + pattern, "geometry.humanoid.custom",
                ImageData.of(64, 64, rgba), ImageData.EMPTY, "{}", "", false);
        var entry = new Entry(id);
        entry.setAction(Action.ADD);
        entry.setEntityId(id.getLeastSignificantBits());
        entry.setName(name);
        entry.setSkin(skin);
        entry.setXuid(id.equals(BEDROCK) ? "123" : "");
        entry.setBuildPlatform(id.equals(BEDROCK) ? BuildPlatform.GOOGLE : BuildPlatform.UNKNOWN);
        entry.setPlatformChatId("test");
        entry.setTrustedSkin(true);
        entry.setColor(Color.LIGHT_GRAY);
        return entry;
    }

    private static BedrockPacketWrapper packet(Entry... entries) {
        var list = new PlayerListPacket();
        list.setAction(entries[0].getAction());
        list.getEntries().addAll(Arrays.asList(entries));
        return BedrockPacketWrapper.create(0, 0, 0, list, null);
    }

    private static EmbeddedChannel channel(BedrockCodec version, PacketDirection direction) {
        var channel = new EmbeddedChannel();
        channel.attr(PacketDirection.ATTRIBUTE).set(direction);
        var codec = new BedrockPacketCodec_v3();
        codec.setCodec(version);
        channel.pipeline().addLast(BedrockPacketCodec.NAME, codec);
        return channel;
    }

    private static BedrockRoster handler(Map<UUID, Integer> masks) {
        return new BedrockRoster(() -> BEDROCK, () -> JAVA, id -> masks.getOrDefault(id, 0),
                LoggerFactory.getLogger(BedrockRosterTest.class));
    }

    private static List<Entry> receive(EmbeddedChannel server, EmbeddedChannel client) {
        server.runPendingTasks();
        server.checkException();
        BedrockPacketWrapper outbound = server.readOutbound();
        assertNotNull(outbound);
        var bytes = outbound.getPacketBuffer().retainedDuplicate();
        outbound.release();
        assertTrue(client.writeInbound(bytes));
        BedrockPacketWrapper inbound = client.readInbound();
        try {
            assertNull(server.readOutbound(), "duplicate packet");
            return List.copyOf(assertInstanceOf(PlayerListPacket.class, inbound.getPacket()).getEntries());
        } finally {
            inbound.release();
        }
    }

    private static void check(Entry received, Entry stock, String prefix) {
        assertEquals(prefix + stock.getName(), received.getName());
        received.setName(stock.getName());
        assertEquals(stock, received, "identity, skin and other fields must round-trip unchanged");
    }

    @TestFactory Stream<DynamicTest> supportedBedrockProtocols() {
        return Stream.of(2168, 2169, 2193, 2225, 2259).map(version ->
                DynamicTest.dynamicTest("Bedrock protocol " + version, () -> roundTrip(GameProtocol.getBedrockCodec(version))));
    }

    private void roundTrip(BedrockCodec version) {
        assertNotNull(version);
        var stock = channel(version, PacketDirection.CLIENT_BOUND);
        var server = channel(version, PacketDirection.CLIENT_BOUND);
        var client = channel(version, PacketDirection.SERVER_BOUND);
        var masks = new HashMap<>(Map.of(PLAYER, 1, JAVA, 2));
        var roster = handler(masks);
        server.pipeline().addAfter(BedrockPacketCodec.NAME, "test", roster);
        try {
            Entry player = add(PLAYER, "LabGuest001", 17);
            Entry guest = add(GUEST, "LabGuest002", 21);
            Entry self = add(BEDROCK, "BedGuest001", 29);
            stock.writeOutbound(packet(player, guest, self));
            var baseline = receive(stock, client);
            server.writeOutbound(packet(player, guest, self));
            var received = receive(server, client);
            assertEquals(3, received.size());
            check(received.get(0), baseline.get(0), VIP);
            check(received.get(1), baseline.get(1), "");
            check(received.get(2), baseline.get(2), SUPPORTER);
            assertEquals("LabGuest001", player.getName(), "shared input was mutated");

            for (int mask : new int[]{3, 2, 0, 1}) {
                masks.put(PLAYER, mask);
                roster.refresh(PLAYER);
                var change = receive(server, client);
                assertEquals(1, change.size());
                check(change.get(0), baseline.get(0), new String[]{"", VIP, SUPPORTER, BOTH}[mask]);
            }
            roster.refresh(PLAYER);
            assertNull(server.readOutbound());
            masks.put(JAVA, 3);
            roster.refresh(JAVA);
            check(receive(server, client).get(0), baseline.get(2), BOTH);

            var fresh = add(PLAYER, "LabGuest001", 55);
            stock.writeOutbound(packet(fresh));
            Entry freshStock = receive(stock, client).get(0);
            server.writeOutbound(packet(fresh));
            check(receive(server, client).get(0), freshStock, VIP);
            masks.put(PLAYER, 2);
            roster.refresh(PLAYER);
            check(receive(server, client).get(0), freshStock, SUPPORTER);

            var remove = new Entry(PLAYER);
            remove.setAction(Action.REMOVE);
            server.writeOutbound(packet(remove));
            var removed = receive(server, client).get(0);
            assertEquals(Action.REMOVE, removed.getAction());
            assertEquals(PLAYER, removed.getUuid());
            masks.put(PLAYER, 3);
            roster.refresh(PLAYER);
            assertNull(server.readOutbound(), "hidden player was restored");
            for (int i = 0; i < 2; i++) {
                server.writeOutbound(packet(player));
                check(receive(server, client).get(0), baseline.get(0), BOTH);
            }
        } finally {
            server.finishAndReleaseAll();
            client.finishAndReleaseAll();
            stock.finishAndReleaseAll();
        }
    }

    @Test void leaveUnrelatedClientsAndBlankEntriesAlone() {
        var masks = new HashMap<>(Map.of(PLAYER, 1));
        var roster = handler(masks);
        var server = new EmbeddedChannel(roster);
        try {
            var unrelated = packet(add(PLAYER, "Guest", 2));
            unrelated.setTargetSubClientId((byte) 1);
            var blank = packet(add(PLAYER, "", 3));
            for (var wrapper : List.of(unrelated, blank)) {
                var original = wrapper.getPacket();
                server.writeOutbound(wrapper);
                BedrockPacketWrapper sent = server.readOutbound();
                assertSame(original, sent.getPacket());
                sent.release();
            }
            masks.put(PLAYER, 2);
            roster.refresh(PLAYER);
            assertNull(server.readOutbound());
        } finally {
            server.finishAndReleaseAll();
        }
    }
}
