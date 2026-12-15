package live.realfiction.ranks;

import com.google.inject.Inject;
import com.velocitypowered.api.event.PostOrder;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.DisconnectEvent;
import com.velocitypowered.api.event.connection.PluginMessageEvent;
import com.velocitypowered.api.event.player.ServerPostConnectEvent;
import com.velocitypowered.api.event.proxy.ProxyInitializeEvent;
import com.velocitypowered.api.event.proxy.ProxyShutdownEvent;
import com.velocitypowered.api.proxy.Player;
import com.velocitypowered.api.proxy.ProxyServer;
import com.velocitypowered.api.proxy.ServerConnection;
import com.velocitypowered.api.proxy.messages.MinecraftChannelIdentifier;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import net.luckperms.api.LuckPerms;
import net.luckperms.api.LuckPermsProvider;
import net.luckperms.api.event.user.UserDataRecalculateEvent;
import net.luckperms.api.model.user.User;
import net.luckperms.api.node.types.InheritanceNode;
import org.slf4j.Logger;

public final class ProxyDisplay {
    private static final MinecraftChannelIdentifier CHANNEL = MinecraftChannelIdentifier.from(DisplayState.CHANNEL);
    private final ProxyServer server;
    private final Logger log;
    private LuckPerms permissions;
    private TabNames tab;
    private volatile NativeList nativeList = NativeList.NONE;
    private final AtomicLong sequence = new AtomicLong();
    private record Link(ServerConnection connection, UUID nonce) {}
    private final ConcurrentHashMap<UUID, Link> links = new ConcurrentHashMap<>();
    private record Shown(DisplayState state, int mask, long scheduledExpiry) {}
    private final ConcurrentHashMap<UUID, Shown> ranked = new ConcurrentHashMap<>();
    private final Object[] stripes = java.util.stream.IntStream.range(0, 64)
            .mapToObj(i -> new Object()).toArray();
    private Object lock(UUID id) { return stripes[id.hashCode() & 63]; }

    @Inject public ProxyDisplay(ProxyServer server, Logger log) {
        this.server = server;
        this.log = log;
    }

    @Subscribe(order = PostOrder.LAST)
    public void start(ProxyInitializeEvent event) {
        permissions = LuckPermsProvider.get();
        tab = new TabNames(this::mask);
        server.getEventManager().register(this, tab);
        server.getChannelRegistrar().register(CHANNEL);
        nativeList = NativeList.start(server, this::mask, log);
        var commands = server.getCommandManager();
        if (commands.hasCommand("ranklist")) {
            log.warn("The /ranklist command is already registered. Leaving the existing command intact.");
        } else {
            commands.register(commands.metaBuilder("ranklist").plugin(this).build(), new RankList(this::mask));
            log.info("Registered /ranklist for visible player list entries");
        }
        permissions.getEventBus().subscribe(this, UserDataRecalculateEvent.class, e -> {
            var id = e.getUser().getUniqueId();
            if (server.getPlayer(id).isPresent()) schedule(id, 30);
        });
        // Only check cached online rank holders for expiry. No DB queries or
        // website calls. Each short-lived backend hint also expires on its own.
        server.getScheduler().buildTask(this, () -> ranked.forEach((id, state) ->
                server.getPlayer(id).ifPresent(player -> update(player, true))))
                .repeat(40, TimeUnit.SECONDS).schedule();
        log.info("RealFiction timed rank display ready, LuckPerms transport={}",
                permissions.getMessagingService().map(service -> service.getName()).orElse("local"));
    }

    private static long now() { return Instant.now().getEpochSecond(); }

    static DisplayState read(User user) {
        if (user == null) return DisplayState.EMPTY;
        long vip = 0, supporter = 0;
        // A wildcard, OP, inherited groups or a matching display name do not
        // identify a purchase. Only the two direct, global timed parents do.
        for (var node : user.data().toCollection()) {
            if (!(node instanceof InheritanceNode group) || !node.getValue()
                    || !node.getContexts().isEmpty() || node.getExpiry() == null) continue;
            long deadline = node.getExpiry().getEpochSecond();
            switch (group.getGroupName()) {
                case "realvip" -> vip = Math.max(vip, deadline);
                case "realsupporter" -> supporter = Math.max(supporter, deadline);
            }
        }
        return new DisplayState(vip, supporter);
    }

    private int mask(UUID id) {
        var shown = ranked.get(id);
        return shown == null ? 0 : shown.state().mask(now());
    }

    private void schedule(UUID id, long delay) {
        server.getScheduler().buildTask(this, () -> server.getPlayer(id).ifPresent(player -> update(player, false)))
                .delay(delay, TimeUnit.MILLISECONDS).schedule();
    }

    private void update(Player player, boolean renew) {
        var id = player.getUniqueId();
        boolean changed;
        Link link;
        byte[] packet = null;
        // Recalculation, switch, renewal and expiry can race. Serialize only the
        // in-memory snapshot, never a network send or Velocitab callback.
        synchronized (lock(id)) {
            if (!player.isActive() || server.getPlayer(id).orElse(null) != player) return;
            var state = read(permissions.getUserManager().getUser(id));
            long now = now();
            int mask = state.mask(now);
            var previous = ranked.get(id);
            changed = mask != (previous == null ? 0 : previous.mask());
            if (mask == 0) {
                ranked.remove(id);
            } else {
                long next = state.nextExpiry(now);
                long scheduled = 0;
                // Each renewal checks whether a long term is now near expiry.
                // Keep at most one alarm per deadline, retaining only the UUID.
                if (next - now <= 42) {
                    scheduled = next;
                    if (previous == null || previous.scheduledExpiry() != next) {
                        schedule(id, Math.max(1, next * 1000L - System.currentTimeMillis() + 20));
                    }
                }
                ranked.put(id, new Shown(state, mask, scheduled));
            }
            link = links.get(id);
            if (link != null && (renew || changed || (previous != null && !state.equals(previous.state())))) {
                packet = state.response(link.nonce(), sequence.incrementAndGet(), now);
            }
        }
        if (packet != null && player.getCurrentServer().orElse(null) == link.connection()) {
            link.connection().sendPluginMessage(CHANNEL, packet);
        }
        if (changed) {
            nativeList.refresh(id);
            tab.refresh(id);
        }
    }

    @Subscribe public void connected(ServerPostConnectEvent event) {
        var player = event.getPlayer();
        links.computeIfPresent(player.getUniqueId(), (id, link) ->
                player.getCurrentServer().orElse(null) == link.connection() ? link : null);
        update(player, true);
    }

    @Subscribe(order = PostOrder.FIRST)
    public void message(PluginMessageEvent event) {
        if (!CHANNEL.equals(event.getIdentifier())) return;
        // Claim the channel BEFORE reading the message. Never forward client
        // input or accept a requested target UUID or rank from either side.
        event.setResult(PluginMessageEvent.ForwardResult.handled());
        if (!(event.getSource() instanceof ServerConnection backend)) return;
        Player player = backend.getPlayer();
        if (player.getCurrentServer().orElse(null) != backend) return;
        UUID nonce = DisplayState.readRequest(event.getData());
        if (nonce == null) return;
        var id = player.getUniqueId();
        synchronized (lock(id)) {
            if (!player.isActive() || server.getPlayer(id).orElse(null) != player
                    || player.getCurrentServer().orElse(null) != backend) return;
            links.put(id, new Link(backend, nonce));
        }
        update(player, true);
    }

    @Subscribe public void left(DisconnectEvent event) {
        var player = event.getPlayer();
        var id = player.getUniqueId();
        synchronized (lock(id)) {
            if (server.getPlayer(id).filter(p -> p != player).isPresent()) return;
            links.remove(id);
            ranked.remove(id);
        }
    }

    @Subscribe public void stop(ProxyShutdownEvent event) {
        nativeList.close();
        server.getChannelRegistrar().unregister(CHANNEL);
        links.clear();
        ranked.clear();
    }
}
