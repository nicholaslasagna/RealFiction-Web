-- Apply before deploying /api/vote. No old votes are rewritten or paid again.
-- PostgREST runs this call in one transaction. Only the insert winner advances
-- the streak, and any error (including a failed milestone) rolls it all back.
create or replace function public.record_vote_with_rewards(
  p_site_id uuid,
  p_minecraft_username text,
  p_provider_event_id text,
  p_idempotency_key text,
  p_ip_hash text,
  p_voted_at timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_site public.vote_sites%rowtype;
  v_link public.minecraft_account_links%rowtype;
  v_name text;
  v_month text := to_char(p_voted_at at time zone 'UTC', 'YYYY-MM');
  v_vote uuid;
  v_queue uuid;
  v_streak record;
  v_milestone boolean := false;
  v_key text;
  v_payload jsonb;
begin
  if nullif(btrim(p_provider_event_id), '') is null
     or nullif(btrim(p_idempotency_key), '') is null
     or p_minecraft_username is null or p_voted_at is null then
    raise exception 'Incomplete vote event';
  end if;

  select * into strict v_site from public.vote_sites
  where id = p_site_id and active for share;

  -- A provider supplies no edition. Preserve prefixes and match underscores
  -- literally. Two verified editions with the same name are ambiguous.
  begin
    select * into strict v_link from public.minecraft_account_links
    where status = 'verified' and lower(minecraft_username) = lower(p_minecraft_username)
    for share;
  exception
    when no_data_found then null;
    when too_many_rows then
      raise exception using errcode = 'RF001', message = 'Ambiguous vote target';
  end;
  -- RealCore uses a verified UUID when a name cannot be a Java command token.
  if p_minecraft_username !~ '^[A-Za-z0-9_]{3,16}$'
     and (v_link.platform is distinct from 'bedrock' or nullif(v_link.minecraft_uuid, '') is null) then
    raise exception using errcode = 'RF001', message = 'Vote target needs a verified Bedrock link';
  end if;
  v_name := coalesce(v_link.minecraft_username, p_minecraft_username);

  insert into public.votes (
    site_id, user_id, minecraft_uuid, minecraft_username, provider_event_id, ip_hash, idempotency_key, voted_at
  ) values (
    p_site_id, v_link.user_id, v_link.minecraft_uuid, p_minecraft_username,
    p_provider_event_id, p_ip_hash, p_idempotency_key, p_voted_at
  )
  on conflict (site_id, provider_event_id) do nothing
  returning id into v_vote;

  if v_vote is null then
    -- Never re-grant a historical vote. Do not acknowledge a conflicting
    -- identity or pretend an old, partially committed event has a reward.
    select v.id into v_vote
    from public.votes v
    join public.reward_queue q on q.source = 'vote' and q.source_id = v.id
      and q.idempotency_key = 'vote:' || v.id
    where v.site_id = p_site_id and v.provider_event_id = p_provider_event_id
      and lower(v.minecraft_username) = lower(p_minecraft_username);
    if v_vote is null then
      raise exception using errcode = 'RF002', message = 'Existing vote needs reconciliation';
    end if;
    return jsonb_build_object('accepted', true, 'duplicate', true, 'voteId', v_vote, 'rewardQueued', true);
  end if;

  select * into strict v_streak from public.apply_vote_streak(
    v_link.user_id, v_link.minecraft_uuid, v_name, v_month, p_voted_at
  );

  v_payload := jsonb_build_object('vote_id', v_vote, 'vote_site', v_site.slug, 'safe_reward', true);
  insert into public.reward_queue (
    user_id, minecraft_uuid, minecraft_username, source, source_id,
    reward_key, payload, idempotency_key, status
  ) values (
    v_link.user_id, v_link.minecraft_uuid, v_name, 'vote', v_vote,
    v_site.reward_key, v_payload, 'vote:' || v_vote, 'pending'
  ) returning id into strict v_queue;

  insert into public.vote_rewards (vote_id, reward_queue_id, reward_key)
  values (v_vote, v_queue, v_site.reward_key);

  if v_streak.monthly_votes in (5, 15, 30, 75) then
    v_key := 'vote_milestone:' || lower(v_name) || ':' || v_month || ':' || v_streak.monthly_votes;
    insert into public.reward_queue (
      user_id, minecraft_uuid, minecraft_username, source, source_id,
      reward_key, payload, idempotency_key, status
    ) values (
      v_link.user_id, v_link.minecraft_uuid, v_name, 'vote', v_vote,
      'vote.milestone.' || v_streak.monthly_votes,
      v_payload || jsonb_build_object('milestone', v_streak.monthly_votes, 'monthly_votes', v_streak.monthly_votes),
      v_key, 'pending'
    )
    -- Older streak rows can differ only in case. Honor an already-issued
    -- monthly milestone without blocking the player's next standard reward.
    on conflict (idempotency_key) do nothing;
    v_milestone := found;
  end if;

  return jsonb_build_object(
    'accepted', true, 'voteId', v_vote, 'rewardQueued', true, 'milestoneQueued', v_milestone,
    'streak', jsonb_build_object(
      'current', v_streak.current_streak, 'longest', v_streak.longest_streak, 'monthly', v_streak.monthly_votes
    )
  );
end;
$$;

revoke all on function public.record_vote_with_rewards(uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_vote_with_rewards(uuid, text, text, text, text, timestamptz)
  to service_role;

-- Make the new RPC available to the website once the migration commits.
notify pgrst, 'reload schema';
