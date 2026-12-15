-- A LuckPerms grant has one node across all terms. Buying another term
-- while that node is active can charge the buyer without extending access,
-- and refunding either order can then revoke both. Reserve access BEFORE
-- the order_items, credit reservations or Stripe session are created.
-- Existing indexes serve the account side. Compact and dashed UUIDs must
-- also identify each other without scanning every purchase on each click.
create index if not exists entitlements_active_player_idx
on public.entitlements (lower(replace(minecraft_uuid, '-', ''))) where status = 'active';

create index if not exists orders_open_player_idx
on public.orders (lower(replace(minecraft_uuid, '-', ''))) where status in ('paid', 'pending');

create or replace function public.guard_ordinary_store_access()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uuid text := lower(replace(new.minecraft_uuid, '-', ''));
  v_families text[];
  v_slugs text[];
  v_keys text[];
begin
  -- A purchase of a gift card has no in-game target. A purchase WITH gift
  -- credit still grants access, so do not filter by orders.provider.
  select array_agg(regexp_replace(p.slug, '-(1|3|6|12)m$', ''))
  into v_families
  from jsonb_array_elements_text(new.metadata->'product_slugs') as cart(slug)
  join public.products p on p.slug = cart.slug
  where p.category <> 'gift_cards';

  if v_families is null then
    return new;
  end if;

  if new.user_id is null or new.minecraft_uuid is null
     or new.minecraft_uuid !~* '^([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
     or v_uuid = repeat('0', 32)
     or new.gifted_to_minecraft_username is not null
     or new.metadata->>'is_gift' = 'true' then
    raise exception using errcode = 'P0001', message = 'store_delivery_identity';
  end if;

  if cardinality(v_families) <> (select count(distinct f) from unnest(v_families) f) then
    raise exception using errcode = 'P0001', message = 'store_access_overlap';
  end if;

  -- PostgREST runs checkout at READ COMMITTED. Acquire both transaction
  -- locks in fixed order, then use a fresh snapshot to see the winner even
  -- when the competing attempts have different cart fingerprints.
  perform pg_advisory_xact_lock(hashtext('rf:store:buyer'), hashtext(new.user_id::text));
  perform pg_advisory_xact_lock(hashtext('rf:store:uuid'), hashtext(v_uuid));

  -- Preserve the exact account name, including the Floodgate prefix.
  perform 1 from public.minecraft_account_links l
  where l.user_id = new.user_id and l.status = 'verified'
    and lower(replace(l.minecraft_uuid, '-', '')) = v_uuid
    and l.minecraft_username = new.minecraft_username
  for share;
  if not found or (select count(*) from public.minecraft_account_links l
                    where l.user_id = new.user_id and l.status = 'verified') <> 1 then
    raise exception using errcode = 'P0001', message = 'store_delivery_identity';
  end if;

  -- Include retired permanent and monthly grants without modifying history.
  select array_agg(slug), array_agg('product:' || slug)
  into v_slugs, v_keys
  from (
    select family || suffix as slug
    from unnest(v_families) family
    cross join unnest(array['', '-1m', '-3m', '-6m', '-12m']) suffix
    union all select 'realvip-monthly' where 'realvip' = any(v_families)
    union all select 'realpets-pack' where 'realpets' = any(v_families)
  ) variants;

  -- Use a single snapshot across both sides of the fulfillment transaction.
  -- The account and the normalized Minecraft UUID independently own access.
  if exists (
    select 1 from public.entitlements e
    where e.status = 'active' and (e.expires_at is null or e.expires_at > now())
      and e.entitlement_key = any(v_keys)
      and (e.user_id = new.user_id or lower(replace(e.minecraft_uuid, '-', '')) = v_uuid)
  ) or exists (
    select 1 from public.orders o
    left join public.checkout_attempts a on a.order_id = o.id
    where o.id <> new.id and o.status in ('paid', 'pending')
      and (o.user_id = new.user_id or lower(replace(o.minecraft_uuid, '-', '')) = v_uuid)
      and (
        -- Never infer failure from the local timer after a payment may
        -- have started. Expiry/cancellation reconciliation releases these.
        o.status = 'paid' or o.paid_at is not null or o.provider_payment_id is not null
        or o.stripe_charge_id is not null or o.provider_session_id is not null
        or a.stripe_session_id is not null or a.stripe_session_url is not null
        or (a.closed_at is null and coalesce(a.attempt_expires_at, o.created_at + interval '1 hour') > now())
      )
      and (
        o.metadata->'product_slugs' ?| v_slugs
        or exists (
          select 1 from public.order_items i join public.products p on p.id = i.product_id
          where i.order_id = o.id and p.slug = any(v_slugs)
        )
      )
  ) then
    raise exception using errcode = 'P0001', message = 'store_access_overlap';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_ordinary_store_access() from public, anon, authenticated, service_role;

-- Attempts resume by reading the existing order. Leave that path, as well
-- as webhook fulfillment, refunds, expiry, manual and legacy orders alone.
create or replace trigger guard_ordinary_store_access
before insert on public.orders
for each row
when (new.status = 'pending' and new.metadata->>'checkout_version' = '2'
      and jsonb_typeof(new.metadata->'product_slugs') = 'array')
execute function public.guard_ordinary_store_access();
