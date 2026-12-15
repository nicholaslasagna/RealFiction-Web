package live.realfiction.ranks;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.ByteBuffer;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DisplayStateTest {
    private final UUID nonce = UUID.randomUUID();
    private final DisplayState both = new DisplayState(105, 10000);
    private final DisplayState.Session initial = new DisplayState.Session(nonce);

    @Test void handshakeIsVersionedAndExactLength() {
        var bytes = DisplayState.request(nonce);
        assertEquals(nonce, DisplayState.readRequest(bytes));
        assertNull(DisplayState.readRequest(new byte[19]));
        assertNull(DisplayState.readRequest(new byte[21]));
        bytes[3]++;
        assertNull(DisplayState.readRequest(bytes));
        assertNull(DisplayState.readRequest(both.response(nonce, 1, 100)));
    }

    @Test void leasesNeverExtendAPaidTermAndFailClosed() {
        var accepted = initial.accept(both.response(nonce, 1, 100), 100);
        assertEquals(3, accepted.display().mask(104));
        assertEquals(2, accepted.display().mask(105));
        assertEquals(0, accepted.display().mask(200));
        assertEquals(105, both.nextExpiry(104));
        assertEquals(10000, both.nextExpiry(105));
        assertEquals(Long.MAX_VALUE, both.nextExpiry(10000));
        assertEquals(1, new DisplayState(110, 0).mask(109));
    }

    @Test void noCrossSessionReplayOrOutOfOrderRegrant() {
        var grant = both.response(nonce, 2, 100);
        var other = new DisplayState.Session(UUID.randomUUID());
        assertSame(other, other.accept(grant, 100));
        var revoked = initial.accept(grant, 100).accept(DisplayState.EMPTY.response(nonce, 3, 100), 100);
        assertEquals(0, revoked.display().mask(100));
        assertSame(revoked, revoked.accept(grant, 100));
        assertSame(revoked, revoked.accept(both.response(nonce, 3, 100), 100));
    }

    @Test void malformedResponsesAreIgnored() {
        var bytes = both.response(nonce, 1, 100);
        assertSame(initial, initial.accept(DisplayState.request(nonce), 100));
        assertSame(initial, initial.accept(new byte[45], 100));
        assertSame(initial, initial.accept(both.response(nonce, 1, 111), 100));
        ByteBuffer.wrap(bytes).putLong(28, -1);
        assertSame(initial, initial.accept(bytes, 100));
        bytes = both.response(nonce, 1, 100);
        bytes[3]++;
        assertSame(initial, initial.accept(bytes, 100));
    }
}
