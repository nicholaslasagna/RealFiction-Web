package live.realfiction.ranks;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.plugin.messaging.PluginMessageListener;

/** The backends never grant anything or modify chat audiences. */
public final class BackendDisplay extends JavaPlugin implements Listener, PluginMessageListener {
    private final ConcurrentHashMap<UUID, DisplayState.Session> sessions = new ConcurrentHashMap<>();

    @Override public void onEnable() {
        var bus = getServer().getMessenger();
        bus.registerOutgoingPluginChannel(this, DisplayState.CHANNEL);
        bus.registerIncomingPluginChannel(this, DisplayState.CHANNEL, this);
        var pm = getServer().getPluginManager();
        boolean factions = pm.isPluginEnabled("RealFactions");
        var chat = new ChatFormatting(this::mask, factions);
        pm.registerEvents(this, this);
        pm.registerEvents(chat, this);
        if (factions) pm.registerEvents(chat.legacy(), this);
        getLogger().info("Public chat rank display ready. Factions integration=" + factions);
    }

    @Override public void onDisable() { sessions.clear(); }

    private int mask(UUID id) {
        var state = sessions.get(id);
        return state == null ? 0 : state.display().mask(Instant.now().getEpochSecond());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void joined(PlayerJoinEvent event) {
        var player = event.getPlayer();
        var id = player.getUniqueId();
        var nonce = UUID.randomUUID();
        sessions.put(id, new DisplayState.Session(nonce));
        // Handshake on the player's region. A reply for an ordinary user also
        // ends the bounded retries. Nothing runs periodically on the backend.
        for (long ticks : new long[]{1, 12, 60, 200}) {
            player.getScheduler().execute(this, () -> {
                var current = sessions.get(id);
                if (current != null && current.serial() == 0 && nonce.equals(current.nonce()) && player.isOnline()) {
                    player.sendPluginMessage(this, DisplayState.CHANNEL, DisplayState.request(nonce));
                }
            }, null, ticks);
        }
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void left(PlayerQuitEvent event) { sessions.remove(event.getPlayer().getUniqueId()); }

    @Override public void onPluginMessageReceived(String channel, Player player, byte[] data) {
        if (!DisplayState.CHANNEL.equals(channel)) return;
        sessions.computeIfPresent(player.getUniqueId(), (id, state) ->
                state.accept(data, Instant.now().getEpochSecond()));
    }
}
