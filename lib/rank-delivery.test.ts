import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const { rows, sql } = await import("../tests/support/pg-supabase.mjs")
const db = "rf_timed_rank_delivery"
execFileSync("bash", [fileURLToPath(new URL("../tests/support/build-db.sh", import.meta.url)), db], {
  encoding: "utf8",
  env: { ...process.env, LC_ALL: "C" }
})

function link(user: string, uuid: string) {
  const name = "Player" + uuid.slice(0, 8)
  sql(db, `
    insert into public.minecraft_account_links(user_id, minecraft_uuid, minecraft_username, verification_code, status, verified_at)
    values ('${user}', '${uuid}', '${name}', '${randomUUID()}', 'verified', now())
    on conflict (user_id, minecraft_username, platform) do update set status = 'verified', verified_at = now();
    select public.apply_minecraft_link('${user}', id, minecraft_uuid, minecraft_username)
    from public.minecraft_account_links where user_id = '${user}' and minecraft_uuid = '${uuid}';
  `)
  return name
}

function purchase(slug: string, beforePayment?: (user: string) => void) {
  const user = randomUUID()
  const uuid = randomUUID()
  const id = randomUUID()
  sql(db, `
    insert into auth.users(id, email) values ('${user}', '${user}@example.test');
    insert into public.profiles(id, email) values ('${user}', '${user}@example.test') on conflict do nothing;
  `)
  const name = link(user, uuid)
  sql(db, `
    insert into public.orders(id, user_id, buyer_email, minecraft_uuid, minecraft_username, provider, status,
      subtotal_cents, total_cents, payment_due_cents, metadata)
    select '${id}', '${user}', '${user}@example.test', '${uuid}', '${name}', 'stripe', 'pending',
      price_cents, price_cents, price_cents, '{"checkout_version":2,"product_slugs":["${slug}"]}'::jsonb
    from public.products where slug = '${slug}';
    insert into public.order_items(order_id, product_id, product_snapshot, quantity, unit_price_cents, total_cents)
    select '${id}', id, jsonb_build_object('slug', slug), 1, price_cents, price_cents from public.products where slug = '${slug}';
  `)
  beforePayment?.(user)
  sql(db, `
    select public.fulfill_paid_order('${id}');
    select public.fulfill_paid_order('${id}');
  `)
  const expires = rows(db, `select expires_at from public.entitlements where user_id = '${user}'`)[0].expires_at
  return { id, user, uuid, expires }
}

function poll(server = "lobby-1") {
  return rows(db, `select * from public.poll_reward_queue('${server}', 'lobby', 25)`)
}

function ack(rewardId: string) {
  sql(db, `select public.ack_reward_delivery('${rewardId}', 'lobby-1', 'delivered')`)
}

test("the eight prepaid rank terms deliver and reverse exactly once on Lobby1 with the original expiration", () => {
  for (const family of ["realvip", "real-supporter"]) {
    for (const months of [1, 3, 6, 12]) {
      const slug = `${family}-${months}m`
      const { id, uuid, expires } = purchase(slug)
      assert.ok(Date.parse(expires) > Date.now())
      for (const action of ["store", "revoke"]) {
        if (action === "revoke") {
          sql(db, `select public.revoke_order('${id}', 'refund'); select public.revoke_order('${id}', 'refund')`)
        }
        assert.deepEqual(poll("arcade-1"), [])
        const rewards = poll()
        assert.equal(rewards.length, 1)
        const r = rewards[0]
        assert.equal(r.reward_key, `${action}.${slug}`)
        assert.equal(r.minecraft_uuid, uuid)
        assert.equal(r.entitlement_key, "product:" + slug)
        assert.equal(r.entitlement_status, action === "store" ? "active" : "refunded")
        assert.equal(r.payload.entitlement_key, r.entitlement_key)
        assert.equal(r.payload.entitlement_status, r.entitlement_status)
        assert.equal(r.payload.expires_at, expires)
        assert.equal(r.entitlement_expires_at, expires)
        assert.deepEqual(r.payload.metadata, {
          luckperms_group: family.replace("-", ""), cosmetic_only: true, safe_reward: true
        })
        ack(r.reward_id)
        assert.deepEqual(poll(), [])
      }
    }
  }
})

test("relinking A to B to A cancels obsolete actions and keeps the original expiration", () => {
  const { user, uuid, expires } = purchase("real-supporter-1m")
  ack(poll()[0].reward_id)
  const other = randomUUID()
  sql(db, `select public.unlink_minecraft_account('${user}')`)
  link(user, other)
  sql(db, `select public.unlink_minecraft_account('${user}')`)
  link(user, uuid)
  assert.deepEqual(poll("arcade-1"), [])
  const actions = poll()
  assert.equal(actions.length, 2)
  for (const r of actions) {
    assert.equal(r.minecraft_uuid, r.source === "admin" ? other : uuid)
    assert.equal(r.payload.expires_at, expires)
    assert.equal(r.entitlement_expires_at, expires)
    ack(r.reward_id)
  }
  assert.deepEqual(actions.map((r: { source: string }) => r.source).sort(), ["admin", "subscription"])
})

test("chargebacks target the new recipient and suppress a pending redelivery", () => {
  const { id, user, uuid, expires } = purchase("realvip-3m")
  const other = randomUUID()
  link(user, other)
  sql(db, `select public.revoke_order('${id}', 'chargeback')`)
  const actions = poll()
  assert.equal(actions.length, 2)
  for (const r of actions) {
    assert.equal(r.source, "admin")
    assert.equal(r.minecraft_uuid, r.payload.mode === "chargeback" ? other : uuid)
    assert.equal(r.entitlement_status, "revoked")
    assert.equal(r.payload.expires_at, expires)
    ack(r.reward_id)
  }
  assert.deepEqual(poll(), [])
})

test("an in-flight grant blocks its reversal until it times out and cannot be retried after refund", () => {
  const { id } = purchase("realvip-6m")
  const grant = poll()[0]
  sql(db, `select public.revoke_order('${id}', 'refund')`)
  assert.deepEqual(poll(), [])
  sql(db, `update public.reward_queue set processing_at = now() - interval '6 minutes' where id = '${grant.reward_id}'`)
  assert.deepEqual(poll(), [])
  assert.equal(sql(db, `select status from public.reward_queue where id = '${grant.reward_id}'`), "cancelled")
  const [revoke] = poll()
  assert.equal(revoke.reward_key, "revoke.realvip-6m")
  ack(revoke.reward_id)
})

test("an expired or missing deadline can never turn a rank into permanent access", () => {
  for (const deadline of ["now() - interval '1 second'", "null"]) {
    const { user } = purchase("realvip-12m")
    sql(db, `update public.entitlements set expires_at = ${deadline} where user_id = '${user}'`)
    assert.deepEqual(poll(), [])
    assert.equal(sql(db, `select status from public.reward_queue where user_id = '${user}'`),
      deadline === "null" ? "failed" : "cancelled")
  }
})

test("if payment settles after a transfer, the new verified player gets the term and any refund", () => {
  const other = randomUUID()
  const { id, user, uuid, expires } = purchase("realvip-1m", user => link(user, other))
  const [grant] = poll()
  assert.equal(grant.minecraft_uuid, other)
  assert.equal(grant.payload.expires_at, expires)
  assert.equal(sql(db, `select minecraft_uuid from public.entitlements where user_id = '${user}'`), other)
  assert.equal(sql(db, `select minecraft_uuid from public.orders where id = '${id}'`), uuid)
  ack(grant.reward_id)
  sql(db, `select public.revoke_order('${id}', 'refund')`)
  const [revoke] = poll()
  assert.equal(revoke.minecraft_uuid, other)
  assert.equal(revoke.payload.expires_at, expires)
  ack(revoke.reward_id)
})

test("if payment settles while detached, only a future verified link gets the remaining term", () => {
  const { user, expires } = purchase("real-supporter-3m", user => {
    sql(db, `select public.unlink_minecraft_account('${user}')`)
  })
  assert.deepEqual(poll(), [])
  assert.equal(sql(db, `select minecraft_uuid is null from public.entitlements where user_id = '${user}'`), "t")
  const other = randomUUID()
  link(user, other)
  const [grant] = poll()
  assert.equal(grant.source, "subscription")
  assert.equal(grant.minecraft_uuid, other)
  assert.equal(grant.payload.expires_at, expires)
  ack(grant.reward_id)
})

test("ordinary non-rank grants retain their normal delivery route", () => {
  const { uuid } = purchase("realpets-1m")
  const [grant] = poll("arcade-1")
  assert.equal(grant.reward_key, "store.realpets-1m")
  assert.equal(grant.minecraft_uuid, uuid)
  assert.equal(grant.payload.metadata.luckperms_permission, "realfiction.pets.pack")
  sql(db, `select public.ack_reward_delivery('${grant.reward_id}', 'arcade-1', 'delivered')`)
})
