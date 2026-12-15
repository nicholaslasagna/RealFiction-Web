package live.realfiction.ranks;

import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelOutboundHandlerAdapter;
import io.netty.channel.ChannelPromise;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.function.ToIntFunction;
import org.cloudburstmc.protocol.bedrock.netty.BedrockPacketWrapper;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket.Action;
import org.cloudburstmc.protocol.bedrock.packet.PlayerListPacket.Entry;
import org.slf4j.Logger;

/** Runs on one Bedrock channel's event loop, before Geyser encodes a list. */
final class BedrockRoster extends ChannelOutboundHandlerAdapter {
    private static final String[] PREFIX = {"", "§8[§dVIP§8]§r ", "§8[§bSUP§8]§r ", "§8[§dVIP§8+§bSUP§8]§r "};
    private static final int MAX_ROWS = 1024;
    private final Supplier<UUID> bedrockSelf;
    private final Supplier<UUID> javaSelf;
    private final ToIntFunction<UUID> masks;
    private final Logger log;
    private final Map<UUID, Row> rows = new HashMap<>();
    private record Row(Entry original, int shown) {}
    private ChannelHandlerContext context;
    private boolean disabled;

    BedrockRoster(Supplier<UUID> bedrockSelf, Supplier<UUID> javaSelf,
                  ToIntFunction<UUID> masks, Logger log) {
        this.bedrockSelf = bedrockSelf;
        this.javaSelf = javaSelf;
        this.masks = masks;
        this.log = log;
    }

    @Override public void handlerAdded(ChannelHandlerContext ctx) { context = ctx; }
    @Override public void handlerRemoved(ChannelHandlerContext ctx) {
        context = null;
        rows.clear();
    }

    @Override public void write(ChannelHandlerContext ctx, Object message, ChannelPromise promise) throws Exception {
        if (!disabled && message instanceof BedrockPacketWrapper wrapper
                && wrapper.getPacket() instanceof PlayerListPacket packet
                && wrapper.getSenderSubClientId() == 0 && wrapper.getTargetSubClientId() == 0) {
            try {
                if (wrapper.getPacketBuffer() == null) {
                    var result = decorate(packet);
                    if (result != packet) wrapper.setPacket(result);
                } else {
                    // Already encoded. Never replay stale rows after an opaque update.
                    rows.clear();
                }
            } catch (RuntimeException | LinkageError failure) {
                disable(failure);
            }
        }
        ctx.write(message, promise);
    }

    private void disable(Throwable cause) {
        disabled = true;
        rows.clear();
        log.warn("Bedrock list tags disabled for this session. Original packets will pass through ({})",
                cause.getClass().getSimpleName());
    }

    private int mask(UUID id) {
        if (id == null) return 0;
        int value = masks.applyAsInt(id);
        return value >= 1 && value <= 3 ? value : 0;
    }

    private PlayerListPacket decorate(PlayerListPacket packet) {
        PlayerListPacket result = null;
        var entries = packet.getEntries();
        UUID self = bedrockSelf.get();
        for (int i = 0; i < entries.size(); i++) {
            Entry entry = entries.get(i);
            Action action = entry.getAction() == null ? packet.getAction() : entry.getAction();
            UUID uuid = entry.getUuid();
            Entry replacement = entry;
            CharSequence name = entry.getName(CharSequence.class);
            if (action != Action.ADD || entry.getSkin() == null || name == null
                    || name.toString().isBlank() || entry.isSubClient()) {
                rows.remove(uuid);
            } else if (rows.size() < MAX_ROWS || rows.containsKey(uuid)) {
                int value = mask(uuid.equals(self) ? javaSelf.get() : uuid);
                // Keep only the latest original row. Skins and images are referenced,
                // never copied. The original packet may be shared with other viewers.
                rows.put(uuid, new Row(entry, value));
                if (value != 0) replacement = copy(entry, value);
            }
            if (replacement != entry && result == null) {
                result = new PlayerListPacket();
                result.setAction(packet.getAction());
                result.getEntries().addAll(entries.subList(0, i));
            }
            if (result != null) result.getEntries().add(replacement);
        }
        return result == null ? packet : result;
    }

    // Re-send an ADD for the exact same listed identity, like Geyser's own skin
    // update. Never unlist and relist a player, or re-create a removed entry.
    void refresh(UUID id) {
        if (disabled || context == null || !context.channel().isActive()) return;
        try {
            UUID key = id.equals(javaSelf.get()) ? bedrockSelf.get() : id;
            Row row = rows.get(key);
            if (row == null) return;
            int value = mask(id);
            if (row.shown() == value) return;
            var update = new PlayerListPacket();
            update.setAction(Action.ADD);
            update.getEntries().add(copy(row.original(), value));
            rows.put(key, new Row(row.original(), value));
            context.writeAndFlush(BedrockPacketWrapper.create(0, 0, 0, update, null));
        } catch (RuntimeException | LinkageError failure) {
            disable(failure);
        }
    }

    private static Entry copy(Entry source, int value) {
        var entry = new Entry(source.getUuid());
        entry.setAction(Action.ADD);
        entry.setName(PREFIX[value] + source.getName(CharSequence.class));
        entry.setEntityId(source.getEntityId());
        entry.setSkin(source.getSkin());
        entry.setXuid(source.getXuid());
        entry.setPlatformChatId(source.getPlatformChatId());
        entry.setBuildPlatform(source.getBuildPlatform());
        entry.setTeacher(source.isTeacher());
        entry.setHost(source.isHost());
        entry.setTrustedSkin(source.isTrustedSkin());
        entry.setSubClient(source.isSubClient());
        entry.setColor(source.getColor());
        return entry;
    }
}
