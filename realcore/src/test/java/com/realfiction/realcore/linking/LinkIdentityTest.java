package com.realfiction.realcore.linking;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.realfiction.realcore.api.dto.LinkConfirmRequest;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class LinkIdentityTest {
  private static final UUID BEDROCK = UUID.randomUUID();
  private static final UUID JAVA = UUID.randomUUID();

  public interface TestFloodgateApi {
    static TestFloodgateApi getInstance() {
      return BEDROCK::equals;
    }

    boolean isFloodgatePlayer(UUID playerId);
  }

  private LinkConfirmRequest request(UUID id, String name, String fallback, Class<?> api)
      throws ReflectiveOperationException {
    return LinkIdentity.request("lobby-1", " abc123 ", id, name, fallback, api);
  }

  @Test
  void identifiesPlayersOnOneBackendByUuidAndPreservesTheirExactNames() throws Exception {
    LinkConfirmRequest bedrock = request(BEDROCK, ".AB_def1234567890", "java", TestFloodgateApi.class);
    assertEquals("bedrock", bedrock.platform);
    assertEquals(".AB_def1234567890", bedrock.minecraftUsername);
    assertEquals(BEDROCK.toString(), bedrock.minecraftUuid);
    assertEquals("ABC123", bedrock.verificationCode);
    assertEquals("lobby-1", bedrock.serverId);
    assertEquals("java", request(JAVA, "SameName", "bedrock", TestFloodgateApi.class).platform);
    assertEquals("bedrock", request(BEDROCK, "SameName", "java", TestFloodgateApi.class).platform);
  }

  @Test
  void neverClassifiesAPrefixAsProofOfEdition() throws Exception {
    assertEquals("java", request(JAVA, ".Player", "java", TestFloodgateApi.class).platform);
    assertEquals("java", request(JAVA, ".Player", "java", null).platform);
  }

  @Test
  void keepsSingleEditionBackendsWorkingWithoutFloodgate() throws Exception {
    assertEquals("java", request(JAVA, "Player", "java", null).platform);
    assertEquals("bedrock", request(BEDROCK, "Player", "bedrock", null).platform);
    assertThrows(IllegalArgumentException.class, () -> request(JAVA, "Player", "other", null));
  }

  @Test
  void incompatibleApiCannotSilentlyFallBackToJava() {
    assertThrows(ReflectiveOperationException.class, () -> request(BEDROCK, "Player", "java", Object.class));
  }
}
