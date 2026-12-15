-- The eight paid rank terms use dedicated lobby groups. Other merchandise,
-- votes, old permanent memberships and manually managed groups retain their
-- dispatch rules. Do not alter existing orders, products, links or grants.
create or replace function public.route_timed_rank_reward()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_slug text := split_part(new.reward_key, '.', 2);
  v_revoke boolean := new.source = 'admin';
  v_group text := case when v_slug like 'realvip-%' then 'realvip' else 'realsupporter' end;
  v_ent public.entitlements%rowtype;
  v_link public.minecraft_account_links%rowtype;
  v_target text;
  v_matching boolean;
begin
  -- Resolve by exact entitlement, never by username or an arbitrary client
  -- supplied node. The normal checkout, relink and reversal writers all use
  -- order_item_id as source_id.
  select e.* into v_ent
  from public.entitlements e
  where e.order_item_id = new.source_id
    and e.entitlement_key = 'product:' || v_slug
    and e.user_id = new.user_id;

  new.target_server_id := 'lobby-1';
  if not found or v_ent.expires_at is null or not isfinite(v_ent.expires_at)
     or new.payload->>'product_slug' is distinct from v_slug
     or coalesce(new.payload->>'action', 'grant') <> (case when v_revoke then 'revoke' else 'grant' end)
     or new.payload->'metadata'->>'luckperms_group' is distinct from v_group
     or new.payload->'metadata'->'safe_reward' is distinct from 'true'::jsonb then
    -- Never let a missing term turn into permanent access.
    new.status := 'failed';
    new.failure_reason := 'Timed rank could not be matched to its entitlement';
    new.failed_at := now();
    return new;
  end if;

  -- A payment can settle after the buyer has unlinked or moved to a new
  -- verified account. Bind only this new rank to the one current link. Keep
  -- the financial record and absolute expiry untouched. If detached, the
  -- normal apply_minecraft_link path will redeliver the remaining term.
  if tg_op = 'INSERT' and new.source = 'store' and v_ent.status = 'active' then
    begin
      select l.* into strict v_link
      from public.minecraft_account_links l
      where l.user_id = new.user_id and l.status = 'verified'
      for share;
    exception when no_data_found or too_many_rows then
      v_link := null;
    end;
    new.minecraft_uuid := v_link.minecraft_uuid;
    new.minecraft_username := v_link.minecraft_username;
    if new.minecraft_uuid is null then
      new.status := 'cancelled';
      new.failure_reason := 'Rank awaiting a verified Minecraft account';
    end if;
    if v_ent.minecraft_uuid is distinct from new.minecraft_uuid
        or v_ent.minecraft_username is distinct from new.minecraft_username then
      update public.entitlements
      set minecraft_uuid = new.minecraft_uuid, minecraft_username = new.minecraft_username, updated_at = now()
      where id = v_ent.id and status = 'active'
      returning * into v_ent;
    end if;
  end if;

  -- Refunds and chargebacks reference the original checkout. A relink can
  -- have moved the grant. Unlink revokes instead need the old, explicit UUID.
  if tg_op = 'INSERT' and v_revoke and new.payload->>'mode' in ('refund', 'chargeback') then
    new.minecraft_uuid := v_ent.minecraft_uuid;
    new.minecraft_username := v_ent.minecraft_username;
  end if;
  v_target := lower(replace(new.minecraft_uuid, '-', ''));
  v_matching := coalesce(v_ent.status = 'active'
    and lower(replace(v_ent.minecraft_uuid, '-', '')) = v_target, false);

  -- Deliver the exact entitlement deadline for grants, relinks and matching
  -- revokes, including fractional seconds. Never round up a relink to days.
  -- Rebuild the LP metadata so unrelated permission, prefix or suffix fields
  -- can never become extra rank actions.
  new.payload := new.payload || jsonb_build_object(
    'entitlement_id', v_ent.id, 'entitlement_key', v_ent.entitlement_key,
    'entitlement_status', v_ent.status, 'expires_at', v_ent.expires_at,
    'metadata', jsonb_build_object('safe_reward', true, 'cosmetic_only', true, 'luckperms_group', v_group)
  );

  if tg_op = 'INSERT' then
    -- Unlink queues the removal before moving the entitlement. Cancel only
    -- superseded pending actions for this specific term and player. A payment
    -- replay cannot cancel the original pending grant.
    if v_revoke or (new.source = 'subscription' and v_matching) then
      update public.reward_queue q
      set status = 'cancelled', failure_reason = 'Superseded rank delivery'
      where q.source_id = new.source_id and q.status = 'pending'
        and q.user_id = new.user_id
        and lower(replace(q.minecraft_uuid, '-', '')) = v_target
        and ((v_revoke and q.source in ('store','subscription') and q.reward_key = 'store.' || v_slug)
          or (not v_revoke and q.source = 'admin' and q.reward_key = 'revoke.' || v_slug));
    end if;
  elsif v_target is null or v_target !~ '^[a-f0-9]{32}$' or v_target = repeat('0', 32)
      or (not v_revoke and (not v_matching or v_ent.expires_at <= now()
        or not exists (
          select 1 from public.minecraft_account_links l
          where l.user_id = new.user_id and l.status = 'verified'
            and lower(replace(l.minecraft_uuid, '-', '')) = v_target
        )))
      or (v_revoke and v_matching and v_ent.expires_at > now()) then
    -- Revalidate each claim and stale retry. A cancelled row is excluded from
    -- the poll result below, even when the UPDATE originally said processing.
    new.status := 'cancelled';
    new.failure_reason := 'Obsolete rank action or detached player';
    new.claimed_by_server := null;
    new.claimed_at := null;
    new.processing_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.route_timed_rank_reward() from public, anon, authenticated, service_role;

create or replace trigger route_timed_rank_reward
before insert or update of status on public.reward_queue
for each row
when (new.status in ('pending', 'processing') and (
  (new.source in ('store','subscription') and new.reward_key ~ '^store[.](realvip|real-supporter)-(1|3|6|12)m$')
  or (new.source = 'admin' and new.reward_key ~ '^revoke[.](realvip|real-supporter)-(1|3|6|12)m$')
))
execute function public.route_timed_rank_reward();

-- Add a small index exclusively for pending and in-flight rank deliveries.
create index if not exists rank_queue_open_item_idx on public.reward_queue (source_id)
where status in ('pending', 'processing') and target_server_id = 'lobby-1';

-- Preserve the v202605200012 poll contract and visibility timeout. Serialize
-- a later rank action behind an unacknowledged grant/revoke for the same
-- player and term. Never block a different rank or the rest of the queue.
create or replace function public.poll_reward_queue(
  p_server_id text,
  p_server_group text default 'global',
  p_limit integer default 25
)
returns table(
  reward_id uuid,
  source text,
  reward_key text,
  minecraft_uuid text,
  minecraft_username text,
  server_group text,
  attempts integer,
  payload jsonb,
  entitlement_key text,
  entitlement_expires_at timestamptz,
  entitlement_status text,
  available_at timestamptz,
  processing_at timestamptz,
  claimed_at timestamptz,
  claimed_by_server text
)
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select id
    from public.reward_queue q
    where (target_server_id is null or target_server_id = p_server_id)
      and (server_group = 'global' or server_group = p_server_group)
      and (
        (status = 'pending' and available_at <= now())
        or (
          status = 'processing'
          and processing_at is not null
          and processing_at < now() - interval '5 minutes'
          and attempts < 25
        )
      )
      and case when q.target_server_id = 'lobby-1' and q.status = 'pending'
          and q.reward_key ~ '^(store|revoke)[.](realvip|real-supporter)-(1|3|6|12)m$'
        then not exists (
          select 1 from public.reward_queue f
          where f.source_id = q.source_id and f.target_server_id = 'lobby-1'
            and f.status = 'processing'
            and (f.processing_at >= now() - interval '5 minutes' or f.attempts < 25)
            and lower(replace(f.minecraft_uuid, '-', '')) = lower(replace(q.minecraft_uuid, '-', ''))
        ) else true end
    order by available_at asc, created_at asc
    limit least(greatest(coalesce(p_limit, 25), 1), 100)
    for update skip locked
  ),
  updated as (
    update public.reward_queue rq
    set status = 'processing',
        processing_at = now(),
        claimed_at = now(),
        claimed_by_server = p_server_id,
        attempts = rq.attempts + 1,
        last_error = case
          when rq.status = 'processing' then 'Reclaimed after stale processing timeout'
          else null
        end
    from picked
    where rq.id = picked.id
      and rq.status in ('pending', 'processing')
    returning rq.*
  )
  select
    updated.id as reward_id,
    updated.source::text,
    updated.reward_key,
    updated.minecraft_uuid,
    updated.minecraft_username,
    updated.server_group,
    updated.attempts,
    updated.payload,
    entitlements.entitlement_key,
    entitlements.expires_at as entitlement_expires_at,
    entitlements.status::text as entitlement_status,
    updated.available_at,
    updated.processing_at,
    updated.claimed_at,
    updated.claimed_by_server
  from updated
  left join public.entitlements
    on entitlements.order_item_id = updated.source_id
   and (updated.source = 'store' or (
          updated.source in ('admin', 'subscription')
          and updated.reward_key ~ '^(store|revoke)[.](realvip|real-supporter)-(1|3|6|12)m$'
          and entitlements.entitlement_key = updated.payload->>'entitlement_key'
        ))
  where updated.status = 'processing';
$$;

revoke all on function public.poll_reward_queue(text, text, integer) from public, anon, authenticated;
grant execute on function public.poll_reward_queue(text, text, integer) to service_role;
