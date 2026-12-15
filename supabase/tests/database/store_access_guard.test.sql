-- Synthetic users, no Stripe calls. Everything rolls back, including the test grants.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, email) values
  ('ac010000-0000-4000-8000-000000000001', 'guard-a@example.test'),
  ('ac010000-0000-4000-8000-000000000002', 'guard-b@example.test');
insert into public.profiles (id, email)
select id, email from auth.users where email in ('guard-a@example.test', 'guard-b@example.test')
on conflict do nothing;
insert into public.minecraft_account_links
  (user_id, minecraft_username, minecraft_uuid, platform, verification_code, status, verified_at)
values
  ('ac010000-0000-4000-8000-000000000001', '.GuardA', '00000000-0000-0000-0009-00000000abcd', 'bedrock', 'AC0101', 'verified', now()),
  ('ac010000-0000-4000-8000-000000000002', 'GuardB', 'abc00000-0000-4000-8000-000000000002', 'java', 'AC0102', 'verified', now());

create function pg_temp.new_cart(
  slugs text[],
  player int default 1,
  player_uuid text default null,
  payment public.order_provider default 'stripe'
) returns uuid language sql as $$
  insert into public.orders (user_id, minecraft_username, minecraft_uuid, provider, status, metadata)
  values (
    case player when 1 then 'ac010000-0000-4000-8000-000000000001'::uuid
                when 2 then 'ac010000-0000-4000-8000-000000000002'::uuid end,
    case player when 1 then '.GuardA' when 2 then 'GuardB' end,
    coalesce(player_uuid, case player when 1 then '0000000000000000000900000000ABCD'
                                      when 2 then 'abc00000-0000-4000-8000-000000000002' end),
    payment, 'pending', jsonb_build_object('checkout_version', 2, 'product_slugs', slugs, 'is_gift', false)
  ) returning id
$$;

set local role service_role;
select lives_ok($$select pg_temp.new_cart('{gift-card-25}', 0)$$, 'gift cards need no Minecraft identity');
select throws_ok($$select pg_temp.new_cart('{realpets-1m}', 0)$$,
  'P0001','store_delivery_identity','ordinary checkout needs an owner');
select throws_ok($$select pg_temp.new_cart('{realpets-1m}', 1, 'abc00000-0000-4000-8000-000000000002')$$,
  'P0001','store_delivery_identity','the verified link must match');
select throws_ok($$select pg_temp.new_cart('{realpets-1m,realpets-12m}')$$,
  'P0001','store_access_overlap','two terms for one node in a cart');
select throws_ok($$select pg_temp.new_cart('{realpets-1m,realpets-1m}')$$,
  'P0001','store_access_overlap','duplicate same term in a cart');
select lives_ok($$select pg_temp.new_cart('{realpets-1m,particle-vault-3m}')$$,
  'a linked Bedrock player may buy two distinct grants');
select throws_ok($$select pg_temp.new_cart('{realpets-3m,username-colors-12m}')$$,
  'P0001','store_access_overlap','the order reserves grants before items or session exist');
select throws_ok($$select pg_temp.new_cart('{particle-vault-3m}',1,null,'gift_card')$$,
  'P0001','store_access_overlap','payment entirely by store credit still grants access');
select lives_ok($$select pg_temp.new_cart('{realpets-3m}',2)$$,'another account and player can buy the same access');

-- Attach the existing order to simulate a retry of the same checkout attempt.
insert into public.checkout_attempts (user_id, attempt_id, cart_fingerprint, order_id)
select user_id, 'ac010000-0000-4000-8000-0000000000aa', 'cart-guard', id from public.orders
where user_id = 'ac010000-0000-4000-8000-000000000001';
select is((select existing_order_id from public.claim_checkout_attempt(
  'ac010000-0000-4000-8000-000000000001', 'ac010000-0000-4000-8000-0000000000aa', 'cart-guard', 3600)),
  (select id from public.orders where user_id = 'ac010000-0000-4000-8000-000000000001'),
  'a retry resumes the existing order');
update public.checkout_attempts set attempt_expires_at = now() - interval '1 minute'
where attempt_id = 'ac010000-0000-4000-8000-0000000000aa';
select lives_ok($$select pg_temp.new_cart('{realpets-12m}')$$,'expired attempt without a session releases access');
update public.orders set created_at = now() - interval '3 days' where user_id = 'ac010000-0000-4000-8000-000000000001';
select lives_ok($$select pg_temp.new_cart('{realpets-6m}')$$,'abandoned pre-attempt orders age out');
update public.orders set provider_session_id = 'cs_test_guard', created_at = now() - interval '3 days'
where user_id = 'ac010000-0000-4000-8000-000000000001' and metadata->'product_slugs' ? 'realpets-6m';
select throws_ok($$select pg_temp.new_cart('{realpets-3m}')$$,
  'P0001','store_access_overlap','a provider session requires reconciliation even after the local timer');
update public.orders set status = 'cancelled' where provider_session_id = 'cs_test_guard';
select lives_ok($$select pg_temp.new_cart('{realpets-3m}')$$,'cancelled checkout releases access');

-- A legacy paid order has no metadata array. Its line items still identify the grant.
with prior as (
  insert into public.orders (user_id, provider, status, minecraft_uuid)
  values ('ac010000-0000-4000-8000-000000000002','stripe','paid','00000000-0000-0000-0009-00000000abcd')
  returning id
)
insert into public.order_items (order_id, product_id, product_snapshot, quantity, unit_price_cents, total_cents)
select prior.id, p.id, jsonb_build_object('slug',p.slug), 1, p.price_cents, p.price_cents
from prior cross join public.products p where p.slug = 'lobby-flight-3m';
select throws_ok($$select pg_temp.new_cart('{lobby-flight-1m}')$$,
  'P0001','store_access_overlap','paid but not fulfilled blocks by equivalent UUID, even after a change of account');
select throws_ok($$select pg_temp.new_cart('{lobby-flight-6m}',2)$$,
  'P0001','store_access_overlap','paid but not fulfilled blocks by owner even if the player changed');

insert into public.entitlements (user_id, minecraft_uuid, entitlement_key, expires_at)
values ('ac010000-0000-4000-8000-000000000002', '00000000-0000-0000-0009-00000000abcd',
        'product:username-colors-12m', now() + interval '1 day'),
       ('ac010000-0000-4000-8000-000000000001', null, 'product:realvip-monthly', null);
select throws_ok($$select pg_temp.new_cart('{username-colors-1m}')$$,
  'P0001','store_access_overlap','active entitlement on the same UUID');
select throws_ok($$select pg_temp.new_cart('{username-colors-3m}',2)$$,
  'P0001','store_access_overlap','active entitlement on the same account');
select throws_ok($$select pg_temp.new_cart('{realvip-6m}')$$,
  'P0001','store_access_overlap','legacy access with no expiry blocks repurchase');
update public.entitlements set expires_at = now() - interval '1 second'
where user_id = 'ac010000-0000-4000-8000-000000000002' and entitlement_key = 'product:username-colors-12m';
select lives_ok($$select pg_temp.new_cart('{username-colors-3m}')$$,'naturally expired entitlement releases access');
update public.entitlements set status = 'refunded'
where user_id = 'ac010000-0000-4000-8000-000000000001' and entitlement_key = 'product:realvip-monthly';
select lives_ok($$select pg_temp.new_cart('{realvip-6m}')$$,'refunded access permits repurchase');
insert into public.orders (user_id, provider, status, metadata, created_at, stripe_charge_id)
values ('ac010000-0000-4000-8000-000000000001', 'stripe', 'pending',
        '{"product_slugs":["cosmetic-atelier-12m"]}', now() - interval '1 day', 'ch_test_guard');
select throws_ok($$select pg_temp.new_cart('{cosmetic-atelier-1m}')$$,
  'P0001','store_access_overlap','a charge ID is payment evidence even without a checkout session');
insert into public.minecraft_account_links
  (user_id, minecraft_username, minecraft_uuid, platform, verification_code, status, verified_at)
values ('ac010000-0000-4000-8000-000000000001', 'GuardC', 'abc00000-0000-4000-8000-000000000003', 'java', 'AC0103', 'verified', now());
select throws_ok($$select pg_temp.new_cart('{real-supporter-3m}')$$,
  'P0001','store_delivery_identity','ambiguous links cannot receive a new purchase');
select throws_ok($$select pg_temp.new_cart('{real-supporter-3m}',2,'00000000000000000000000000000000')$$,
  'P0001','store_delivery_identity','zero UUID cannot receive a new purchase');
update public.minecraft_account_links set status = 'revoked' where user_id = 'ac010000-0000-4000-8000-000000000001';
select throws_ok($$select pg_temp.new_cart('{real-supporter-3m}')$$,
  'P0001','store_delivery_identity','revoked link cannot receive a new purchase');

reset role;
select * from finish();
rollback;
