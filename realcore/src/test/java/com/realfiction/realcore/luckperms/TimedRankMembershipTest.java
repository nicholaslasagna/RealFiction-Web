package com.realfiction.realcore.luckperms;

import static org.junit.jupiter.api.Assertions.*;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.Predicate;
import net.luckperms.api.LuckPerms;
import net.luckperms.api.context.ImmutableContextSet;
import net.luckperms.api.model.data.DataMutateResult;
import net.luckperms.api.model.data.NodeMap;
import net.luckperms.api.model.group.Group;
import net.luckperms.api.model.group.GroupManager;
import net.luckperms.api.model.user.User;
import net.luckperms.api.model.user.UserManager;
import net.luckperms.api.node.Node;
import net.luckperms.api.node.NodeBuilderRegistry;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.PermissionNode;
import org.junit.jupiter.api.Test;

/** Exercise the actual LP service with a small in-memory substitute for LP's async interfaces. */
final class TimedRankMembershipTest {
  private final TimedRank grant = new TimedRank(UUID.randomUUID(), "realvip", Instant.now().plusSeconds(3600), false);
  private final TimedRank revoke = new TimedRank(grant.player(), grant.group(), grant.expiry(), true);
  private final List<Node> members = new ArrayList<>();
  private final List<Node> groupNodes = new ArrayList<>(List.of(node(PermissionNode.class, grant.marker(), null, true)));
  private int saves;
  private int pushes;
  private boolean missingGroup;
  private boolean failSave;

  private static <T> T stub(Class<T> type, InvocationHandler handler) {
    return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, handler));
  }

  private static Node node(Class<? extends Node> type, String key, Instant expiry, boolean global) {
    return stub(type, (proxy, method, args) -> switch (method.getName()) {
      case "getKey", "getGroupName" -> key;
      case "getExpiry" -> expiry;
      case "hasExpiry" -> expiry != null;
      case "hasExpired" -> expiry != null && expiry.isBefore(Instant.now());
      case "getContexts" -> stub(ImmutableContextSet.class, (p, m, a) -> global);
      case "getValue" -> true;
      default -> throw new AssertionError(method);
    });
  }

  @SuppressWarnings("unchecked")
  private LuckPermsApiService service() {
    NodeMap data = stub(NodeMap.class, (proxy, method, args) -> switch (method.getName()) {
      case "toCollection" -> List.copyOf(members);
      case "add" -> {
        members.add((Node) args[0]);
        yield DataMutateResult.SUCCESS;
      }
      case "clear" -> {
        members.removeIf((Predicate<Node>) args[0]);
        yield null;
      }
      default -> throw new AssertionError(method);
    });
    User user = stub(User.class, (proxy, method, args) -> data);
    UserManager users = stub(UserManager.class, (proxy, method, args) -> switch (method.getName()) {
      case "loadUser" -> {
        assertEquals(grant.player(), args[0]);
        yield CompletableFuture.completedFuture(user);
      }
      case "saveUser" -> {
        saves++;
        yield failSave ? CompletableFuture.failedFuture(new IllegalStateException("offline"))
            : CompletableFuture.completedFuture(null);
      }
      default -> throw new AssertionError(method);
    });
    Group group = stub(Group.class, (proxy, method, args) -> groupNodes);
    GroupManager groups = stub(GroupManager.class, (proxy, method, args) -> {
      assertEquals(grant.group(), args[0]);
      return CompletableFuture.completedFuture(missingGroup ? Optional.empty() : Optional.of(group));
    });
    NodeBuilderRegistry builders = stub(NodeBuilderRegistry.class, (registry, category, params) ->
        stub(InheritanceNode.Builder.class, (proxy, method, args) -> switch (method.getName()) {
          case "group" -> {
            assertEquals(grant.group(), args[0]);
            yield proxy;
          }
          case "expiry" -> {
            assertEquals(grant.expiry(), args[0]);
            yield proxy;
          }
          case "build" -> node(InheritanceNode.class, grant.group(), grant.expiry(), true);
          default -> throw new AssertionError(method);
        }));
    return new LuckPermsApiService(null, stub(LuckPerms.class, (proxy, method, args) -> switch (method.getName()) {
      case "getUserManager" -> users;
      case "getMessagingService" -> Optional.of(stub(net.luckperms.api.messaging.MessagingService.class,
          (service, call, values) -> {
            assertEquals("pushUserUpdate", call.getName());
            assertSame(user, values[0]);
            pushes++;
            return null;
          }));
      case "getGroupManager" -> groups;
      case "getNodeBuilderRegistry" -> builders;
      default -> throw new AssertionError(method);
    }));
  }

  @Test
  void rankRequiresAnExistingIsolatedGroupWithTheExactGlobalPermanentMarker() {
    LuckPermsApiService lp = service();
    missingGroup = true;
    assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
    missingGroup = false;
    groupNodes.add(node(InheritanceNode.class, "donator", null, true));
    assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
    groupNodes.clear();
    assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
    for (Node invalid : List.of(node(PermissionNode.class, "*", null, true),
        node(PermissionNode.class, grant.marker(), grant.expiry(), true),
        node(PermissionNode.class, grant.marker(), null, false))) {
      groupNodes.clear();
      groupNodes.add(invalid);
      assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
    }
    assertEquals(0, saves);
    assertTrue(members.isEmpty());
  }

  @Test
  void retriesSaveAgainWithoutExtendingAndRefundRemovesOnlyTheMatchingGlobalTerm() {
    LuckPermsApiService lp = service();
    members.add(node(InheritanceNode.class, "vip", grant.expiry(), true));
    members.add(node(InheritanceNode.class, "donator", null, true));
    members.add(node(InheritanceNode.class, grant.group(), grant.expiry(), false));
    List<Node> original = List.copyOf(members);
    failSave = true;
    assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
    assertEquals(0, pushes);
    failSave = false;
    assertFalse(lp.applyRank(grant).join());
    assertEquals(2, saves);
    assertEquals(1, pushes);
    assertEquals(4, members.size());
    assertEquals(grant.expiry(), members.get(3).getExpiry());
    assertTrue(lp.applyRank(revoke).join());
    assertFalse(lp.applyRank(revoke).join());
    assertEquals(3, pushes);
    assertEquals(3, members.size());
    for (int i = 0; i < original.size(); i++) assertSame(original.get(i), members.get(i));
  }

  @Test
  void neverReplaceOrStripIndependentAccess() {
    LuckPermsApiService lp = service();
    for (Instant independent : new Instant[]{null, grant.expiry().plusSeconds(1), grant.expiry().minusSeconds(1)}) {
      Node other = node(InheritanceNode.class, grant.group(), independent, true);
      members.clear();
      members.add(other);
      assertThrows(CompletionException.class, () -> lp.applyRank(grant).join());
      assertFalse(lp.applyRank(revoke).join());
      assertEquals(1, members.size());
      assertSame(other, members.get(0));
    }
  }
}
