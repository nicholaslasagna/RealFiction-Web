package live.realfiction.ranks;

import com.velocitypowered.api.proxy.ProxyServer;
import com.velocitypowered.api.proxy.player.TabListEntry;
import io.netty.channel.Channel;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.ToIntFunction;
import org.cloudburstmc.protocol.bedrock.netty.codec.packet.BedrockPacketCodec;
import org.geysermc.geyser.api.GeyserApi;
import org.geysermc.geyser.api.connection.GeyserConnection;
import org.geysermc.geyser.api.event.EventRegistrar;
import org.geysermc.geyser.api.event.bedrock.SessionDisconnectEvent;
import org.geysermc.geyser.api.event.bedrock.SessionInitializeEvent;
import org.geysermc.geyser.api.event.bedrock.SessionJoinEvent;
import org.geysermc.geyser.session.GeyserSession;
import org.slf4j.Logger;

/** Only loaded with the tested Velocity build of Geyser. No profile or entity edits. */
final class GeyserList implements NativeList {
    private static final String HANDLER = "realfiction-native-ranks";
    private final GeyserApi api = GeyserApi.api();
    private final EventRegistrar registrar = EventRegistrar.of(this);
    private final ProxyServer server;
    private final ToIntFunction<UUID> masks;
    private final Logger log;
    private record View(Channel channel, BedrockRoster roster) {}
    private final ConcurrentHashMap<GeyserSession, View> views = new ConcurrentHashMap<>();
    private volatile boolean closed;

    GeyserList(ProxyServer server, ToIntFunction<UUID> masks, Logger log) {
        this.server = server;
        this.masks = masks;
        this.log = log;
        var bus = api.eventBus();
        try {
            bus.subscribe(registrar, SessionInitializeEvent.class, event -> attach(event.connection()));
            bus.subscribe(registrar, SessionJoinEvent.class, event -> attach(event.connection()));
            bus.subscribe(registrar, SessionDisconnectEvent.class, event -> detach(event.connection()));
        } catch (RuntimeException | LinkageError failure) {
            bus.unregisterAll(registrar);
            throw failure;
        }
        log.info("Native Bedrock player list hooks registered for Geyser {}", TESTED);
    }

    private void attach(GeyserConnection connection) {
        if (closed || !(connection instanceof GeyserSession session) || views.containsKey(session)) return;
        try {
            var upstream = session.getUpstream().getSession();
            if (upstream.isSubClient()) return;
            var channel = upstream.getPeer().getChannel();
            run(channel, () -> {
                if (closed || session.isClosed() || !channel.isActive() || views.containsKey(session)) return;
                var pipeline = channel.pipeline();
                var codec = pipeline.context(BedrockPacketCodec.class);
                if (codec == null || pipeline.get(HANDLER) != null) return;
                var roster = new BedrockRoster(
                        () -> session.getAuthData() == null ? null : session.getAuthData().uuid(),
                        session::javaUuid, masks, log);
                var view = new View(channel, roster);
                pipeline.addAfter(codec.name(), HANDLER, roster);
                views.put(session, view);
                channel.closeFuture().addListener(future -> views.remove(session, view));
                if (closed || session.isClosed()) detach(session);
            });
        } catch (RuntimeException | LinkageError failure) {
            log.warn("Could not attach Bedrock roster. Keeping original display ({})", failure.getClass().getSimpleName());
        }
    }

    private void run(Channel channel, Runnable task) {
        try {
            channel.eventLoop().execute(() -> {
                try {
                    task.run();
                } catch (RuntimeException | LinkageError failure) {
                    log.warn("Bedrock roster update skipped ({})", failure.getClass().getSimpleName());
                }
            });
        } catch (RejectedExecutionException ignored) {
            // A closing channel can reject cleanup or an in-flight change.
        }
    }

    @Override public void refresh(UUID id) {
        views.forEach((session, view) -> run(view.channel(), () -> {
            if (closed || session.isClosed() || views.get(session) != view) return;
            UUID viewer = session.javaUuid();
            if (viewer == null) return;
            // Recheck visibility at delivery time, even if the previous ADD
            // was only temporary (Geyser sometimes uses them for skins).
            var player = server.getPlayer(viewer).orElse(null);
            if (player == null || !player.isActive() || player.getCurrentServer().isEmpty()) return;
            if (player.getTabList().getEntry(id).filter(TabListEntry::isListed).isPresent()) {
                view.roster().refresh(id);
            }
        }));
    }

    private void detach(GeyserConnection connection) {
        if (!(connection instanceof GeyserSession session)) return;
        View view = views.remove(session);
        if (view != null) run(view.channel(), () -> {
            var pipeline = view.channel().pipeline();
            if (pipeline.context(view.roster()) != null) pipeline.remove(view.roster());
        });
    }

    @Override public void close() {
        closed = true;
        views.keySet().forEach(this::detach);
        try {
            api.eventBus().unregisterAll(registrar);
        } catch (RuntimeException | LinkageError ignored) {
            // Velocity can shut down Geyser first.
        }
    }
}
