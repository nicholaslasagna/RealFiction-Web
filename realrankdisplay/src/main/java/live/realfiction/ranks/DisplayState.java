package live.realfiction.ranks;

import java.nio.ByteBuffer;
import java.util.UUID;

/** A display hint is scoped to one backend session, never an authorization. */
record DisplayState(long vip, long supporter) {
    static final String CHANNEL = "realfiction:rank_display";
    static final DisplayState EMPTY = new DisplayState(0, 0);
    static final int REQUEST = 0x52460101;
    static final int RESPONSE = 0x52460102;
    static final int REQUEST_BYTES = 20;
    static final int RESPONSE_BYTES = 44;
    static final long LEASE_SECONDS = 100;

    int mask(long now) {
        return (vip > now ? 1 : 0) | (supporter > now ? 2 : 0);
    }

    long nextExpiry(long now) {
        return Math.min(vip > now ? vip : Long.MAX_VALUE, supporter > now ? supporter : Long.MAX_VALUE);
    }

    private static ByteBuffer buffer(int length, int type, UUID nonce) {
        return ByteBuffer.allocate(length).putInt(type)
                .putLong(nonce.getMostSignificantBits()).putLong(nonce.getLeastSignificantBits());
    }

    static byte[] request(UUID nonce) {
        return buffer(REQUEST_BYTES, REQUEST, nonce).array();
    }

    static UUID readRequest(byte[] packet) {
        if (packet.length != REQUEST_BYTES) return null;
        var bytes = ByteBuffer.wrap(packet);
        return bytes.getInt() == REQUEST ? new UUID(bytes.getLong(), bytes.getLong()) : null;
    }

    byte[] response(UUID nonce, long serial, long now) {
        return buffer(RESPONSE_BYTES, RESPONSE, nonce).putLong(serial)
                .putLong(Math.min(vip, now + LEASE_SECONDS))
                .putLong(Math.min(supporter, now + LEASE_SECONDS)).array();
    }

    record Session(UUID nonce, long serial, DisplayState display) {
        Session(UUID nonce) { this(nonce, 0, EMPTY); }
        Session accept(byte[] packet, long now) {
            if (packet.length != RESPONSE_BYTES) return this;
            var bytes = ByteBuffer.wrap(packet);
            if (bytes.getInt() != RESPONSE || !nonce.equals(new UUID(bytes.getLong(), bytes.getLong()))) return this;
            long seq = bytes.getLong(), vip = bytes.getLong(), supporter = bytes.getLong();
            long limit = now + LEASE_SECONDS + 10;
            if (seq <= serial || vip < 0 || supporter < 0 || vip > limit || supporter > limit) return this;
            return new Session(nonce, seq, new DisplayState(vip, supporter));
        }
    }
}
