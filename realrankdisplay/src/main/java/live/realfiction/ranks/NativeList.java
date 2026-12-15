package live.realfiction.ranks;

import com.velocitypowered.api.proxy.ProxyServer;
import java.util.UUID;
import java.util.function.ToIntFunction;
import org.slf4j.Logger;

/** Keep the optional Geyser classes out of the normal Java startup path. */
interface NativeList {
    NativeList NONE = new NativeList() {};
    String TESTED = "2.12.2-b1336 (git-master-418025b)";

    default void refresh(UUID id) {}
    default void close() {}

    static NativeList start(ProxyServer server, ToIntFunction<UUID> masks, Logger log) {
        var plugin = server.getPluginManager().getPlugin("geyser");
        if (plugin.isEmpty()) return NONE;
        String version = plugin.get().getDescription().getVersion().orElse("unknown");
        if (!TESTED.equals(version)) {
            log.warn("Untested Geyser {}. Keeping stock Bedrock names and /ranklist until revalidated.", version);
            return NONE;
        }
        try {
            return new GeyserList(server, masks, log);
        } catch (RuntimeException | LinkageError failure) {
            log.warn("Bedrock name integration unavailable. Keeping stock names and /ranklist.", failure);
            return NONE;
        }
    }
}
