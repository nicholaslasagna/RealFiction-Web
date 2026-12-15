-- Award the advertised 15/30/75 bonuses without increasing the lobby's
-- general credit limit. Preserve the ledger and existing unique receipt path.
create or replace function public.apply_economy_transaction(
  p_server_id text,
  p_server_group text,
  p_currency_key text,
  p_minecraft_uuid text,
  p_minecraft_username text,
  p_amount_minor bigint,
  p_category text,
  p_reason text,
  p_idempotency_key text,
  p_external_ref_type text default null,
  p_external_ref_id text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns table(
  ledger_id uuid,
  balance_minor bigint,
  duplicate boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency text := lower(coalesce(nullif(p_currency_key, ''), 'realfiction_main'));
  v_category text := lower(coalesce(nullif(p_category, ''), ''));
  v_reason text := coalesce(nullif(p_reason, ''), v_category);
  v_metadata jsonb := coalesce(p_metadata, '{}'::jsonb);
  v_existing public.economy_ledger%rowtype;
  v_balance public.economy_balances%rowtype;
  v_new_balance bigint;
  v_ledger_id uuid;
  v_large_bonus boolean := p_server_id = 'lobby-1' and v_category = 'vote_reward' and p_amount_minor > 50000;
begin
  perform public._economy_assert_plugin_category(v_category);
  if v_large_bonus then
    -- The separate bonus schedule is available only with permission to issue
    -- the $500 tier. Preserve server, group, amount floor and batch checks.
    perform public._economy_assert_policy(p_server_id, p_server_group, v_category, 50000, 1);

    -- Only the exact RealCore receipt for a claimed monthly bonus qualifies.
    -- Do not derive the amount, identity or entitlement from plugin metadata.
    -- Lock the queue entry so a retry cannot race settlement or cancellation.
    perform 1 from public.reward_queue q
    join public.votes v on v.id = q.source_id and v.minecraft_uuid = q.minecraft_uuid
    where q.id = p_external_ref_id::uuid and p_external_ref_id = q.id::text
      and p_external_ref_type = 'reward_queue' and v_currency = 'realfiction_main'
      and p_server_group = 'lobby' and q.target_server_id = p_server_id
      and q.source = 'vote' and q.payload->'safe_reward' = 'true'::jsonb
      and q.payload->>'vote_id' = v.id::text
      and q.reward_key = 'vote.milestone.' || (q.payload->>'milestone')
      and q.payload->>'monthly_votes' = q.payload->>'milestone'
      and p_amount_minor = case q.reward_key
        when 'vote.milestone.15' then 100000
        when 'vote.milestone.30' then 150000
        when 'vote.milestone.75' then 250000
      end
      and p_minecraft_uuid = (q.minecraft_uuid::uuid)::text
      and p_idempotency_key = 'reward:' || q.id || ':' || q.reward_key || ':' || v_currency
      and ((q.status = 'processing' and q.claimed_by_server = p_server_id)
        or (q.status = 'delivered' and exists (
          select 1 from public.economy_ledger l
          where l.currency_key = v_currency and l.idempotency_key = p_idempotency_key
            and l.category = v_category and l.source_server_id = p_server_id
            and l.external_ref_type = p_external_ref_type and l.external_ref_id = p_external_ref_id
            and l.minecraft_uuid = p_minecraft_uuid and l.amount_minor = p_amount_minor
        )))
    for update of q;
    if not found then
      raise exception 'Unverified vote milestone credit';
    end if;
  else
    perform public._economy_assert_policy(p_server_id, p_server_group, v_category, p_amount_minor, 1);
  end if;

  if p_minecraft_uuid is null or p_minecraft_uuid = '' then
    raise exception 'minecraft_uuid is required';
  end if;
  if p_idempotency_key is null or p_idempotency_key = '' then
    raise exception 'idempotency_key is required';
  end if;
  if p_amount_minor is null or p_amount_minor = 0 then
    raise exception 'amount_minor must be non-zero';
  end if;
  if jsonb_typeof(v_metadata) <> 'object' then
    raise exception 'metadata must be an object';
  end if;

  select *
  into v_existing
  from public.economy_ledger el
  where el.currency_key = v_currency
    and el.idempotency_key = p_idempotency_key;

  if found then
    -- A receipt key alone cannot prove an earlier attempt paid this bonus.
    if v_large_bonus and (
      v_existing.minecraft_uuid is distinct from p_minecraft_uuid
      or v_existing.amount_minor is distinct from p_amount_minor
      or v_existing.category is distinct from v_category
      or v_existing.source_server_id is distinct from p_server_id
      or v_existing.external_ref_type is distinct from p_external_ref_type
      or v_existing.external_ref_id is distinct from p_external_ref_id
    ) then
      raise exception 'Conflicting vote milestone receipt';
    end if;
    ledger_id := v_existing.id;
    balance_minor := v_existing.balance_after_minor;
    duplicate := true;
    return next;
    return;
  end if;

  insert into public.economy_balances (currency_key, minecraft_uuid, minecraft_username, balance_minor)
  values (v_currency, p_minecraft_uuid, nullif(p_minecraft_username, ''), 0)
  on conflict (currency_key, minecraft_uuid) do update set
    minecraft_username = coalesce(nullif(excluded.minecraft_username, ''), public.economy_balances.minecraft_username)
  returning * into v_balance;

  select *
  into v_balance
  from public.economy_balances eb
  where eb.currency_key = v_currency
    and eb.minecraft_uuid = p_minecraft_uuid
  for update;

  v_new_balance := v_balance.balance_minor + p_amount_minor;

  if v_new_balance < 0 then
    raise exception 'economy transaction would create a negative balance';
  end if;

  insert into public.economy_ledger (
    currency_key,
    minecraft_uuid,
    minecraft_username,
    amount_minor,
    balance_after_minor,
    category,
    reason,
    idempotency_key,
    source,
    source_server_id,
    source_server_group,
    external_ref_type,
    external_ref_id,
    actor_type,
    actor_id,
    metadata
  ) values (
    v_currency,
    p_minecraft_uuid,
    nullif(p_minecraft_username, ''),
    p_amount_minor,
    v_new_balance,
    v_category,
    v_reason,
    p_idempotency_key,
    'plugin',
    p_server_id,
    lower(coalesce(nullif(p_server_group, ''), null)),
    nullif(p_external_ref_type, ''),
    nullif(p_external_ref_id, ''),
    'plugin',
    p_server_id,
    v_metadata
  )
  returning id into v_ledger_id;

  update public.economy_balances eb
  set balance_minor = v_new_balance,
      minecraft_username = coalesce(nullif(p_minecraft_username, ''), eb.minecraft_username),
      last_ledger_id = v_ledger_id,
      version = eb.version + 1,
      updated_at = now()
  where eb.currency_key = v_currency
    and eb.minecraft_uuid = p_minecraft_uuid;

  ledger_id := v_ledger_id;
  balance_minor := v_new_balance;
  duplicate := false;
  return next;
end;
$$;

revoke all on function public.apply_economy_transaction(text, text, text, text, text, bigint, text, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_economy_transaction(text, text, text, text, text, bigint, text, text, text, text, text, jsonb)
  to service_role;
