-- Disposable database only. Inject failures at the normal and milestone writes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

select ok(not has_function_privilege('anon',
  'public.record_vote_with_rewards(uuid,text,text,text,text,timestamptz)', 'execute'), 'no anonymous votes');
select ok(not has_function_privilege('authenticated',
  'public.record_vote_with_rewards(uuid,text,text,text,text,timestamptz)', 'execute'), 'no browser votes');
select ok(has_function_privilege('service_role',
  'public.record_vote_with_rewards(uuid,text,text,text,text,timestamptz)', 'execute'), 'service role may record votes');

insert into public.vote_sites (id, slug, name, url)
values ('a0000000-0000-4000-8000-000000000001', 'atomic-test', 'Atomic test', 'https://example.test');

create function pg_temp.record_test_vote(token text, player text default 'Rf_Atomic')
returns jsonb language sql as $$
  select public.record_vote_with_rewards(
    'a0000000-0000-4000-8000-000000000001', player, token, 'atomic-test:' || token, null,
    '2026-06-01 00:30:00+02'::timestamptz
  )
$$;

create function pg_temp.fail_test_reward() returns trigger language plpgsql as $$
begin
  if new.reward_key = current_setting('test.reject_reward', true) then
    raise exception 'Injected reward failure';
  end if;
  return new;
end;
$$;
create trigger reject_test_reward before insert on public.reward_queue
  for each row execute function pg_temp.fail_test_reward();

set local test.reject_reward = 'vote.standard';
select throws_ok($$select pg_temp.record_test_vote('test-vote-1')$$,
  'P0001', 'Injected reward failure', 'a failed standard reward aborts the RPC');
select is((select count(*) from public.votes where minecraft_username = 'Rf_Atomic'), 0::bigint,
  'no orphan vote after failure');
select is((select count(*) from public.vote_streaks where minecraft_username = 'Rf_Atomic'), 0::bigint,
  'no streak after failure');

set local test.reject_reward = '';
select is(pg_temp.record_test_vote('test-vote-1')->>'rewardQueued', 'true', 'successful retry');
select is(pg_temp.record_test_vote('test-vote-1')->>'duplicate', 'true', 'same event is a duplicate');
select is((select monthly_votes from public.vote_streaks where minecraft_username = 'Rf_Atomic'
  and month_key = '2026-05'), 1, 'UTC month and one increment');
select is((select count(*) from public.vote_rewards vr join public.reward_queue q
  on vr.reward_queue_id = q.id and vr.vote_id = q.source_id
  where q.minecraft_username = 'Rf_Atomic' and q.payload->>'vote_site' = 'atomic-test'
  and q.status = 'pending'), 1::bigint, 'one linked standard reward');
select throws_ok($$select pg_temp.record_test_vote('test-vote-1', 'OtherPlayer')$$,
  'RF002', 'Existing vote needs reconciliation', 'a provider token cannot be reassigned');

do $$ begin
  for i in 2..4 loop perform pg_temp.record_test_vote('test-vote-' || i); end loop;
end $$;
set local test.reject_reward = 'vote.milestone.5';
select throws_ok($$select pg_temp.record_test_vote('test-vote-5')$$,
  'P0001', 'Injected reward failure', 'a failed milestone aborts the RPC');
select is((select count(*) from public.reward_queue where minecraft_username = 'Rf_Atomic'),
  4::bigint, 'fifth standard reward rolled back with the milestone');
select is((select monthly_votes from public.vote_streaks where minecraft_username = 'Rf_Atomic'),
  4, 'milestone failure also rolls back the fifth increment');
set local test.reject_reward = '';
select is(pg_temp.record_test_vote('test-vote-5')->>'milestoneQueued', 'true', 'fifth vote can be retried');
select is(pg_temp.record_test_vote('test-vote-5')->>'duplicate', 'true', 'milestone retry is idempotent');
do $$ begin
  for i in 6..75 loop perform pg_temp.record_test_vote('test-vote-' || i); end loop;
end $$;
select is((select array_agg((payload->>'milestone')::int order by (payload->>'milestone')::int)
  from public.reward_queue where minecraft_username = 'Rf_Atomic' and payload ? 'milestone'),
  array[5,15,30,75], 'one of each monthly milestone');
select is((select count(*) from public.vote_rewards r join public.votes v on v.id = r.vote_id
  where v.minecraft_username = 'Rf_Atomic'), 75::bigint, 'all standard rewards recorded exactly once');

select is((select count(*) from public.reward_queue where minecraft_username = 'Rf_Atomic'
  and status = 'pending' and target_server_id = 'lobby-1'), 79::bigint, 'all standards and milestones target Lobby1');
select is((select count(*) from public.poll_reward_queue('arcade-1', 'arcade', 100)
  where minecraft_username = 'Rf_Atomic'), 0::bigint, 'Arcade cannot steal a single vote');
select is((select count(*) from public.poll_reward_queue('lobby-1', 'lobby', 100)
  where minecraft_username = 'Rf_Atomic'), 79::bigint, 'Lobby1 claims all 75 votes and four milestones');

update public.reward_queue set processing_at = now() - interval '6 minutes'
where minecraft_username = 'Rf_Atomic' and reward_key = 'vote.milestone.5';
select is((select count(*) from public.poll_reward_queue('arcade-1', 'arcade', 100)
  where minecraft_username = 'Rf_Atomic'), 0::bigint, 'stale lease stays on Lobby1');
select is((select count(*) from public.poll_reward_queue('lobby-1', 'lobby', 100)
  where minecraft_username = 'Rf_Atomic' and attempts = 2), 1::bigint, 'Lobby1 can recover the stale milestone');
update public.reward_queue set status = 'pending', target_server_id = null, claimed_by_server = null,
  claimed_at = null, processing_at = null
where minecraft_username = 'Rf_Atomic' and reward_key = 'vote.milestone.5';
select is((select target_server_id from public.reward_queue where minecraft_username = 'Rf_Atomic'
  and reward_key = 'vote.milestone.5'), 'lobby-1', 'manual retry remains pinned');
insert into public.reward_queue(source, reward_key, idempotency_key, minecraft_username)
values ('store', 'fixture.item', 'fixture.untargeted', 'Rf_Store');
select is((select count(*) from public.poll_reward_queue('arcade-1', 'arcade', 100)
  where minecraft_username = 'Rf_Store'), 1::bigint, 'unrelated global items remain claimable on Arcade');

insert into public.votes(site_id, minecraft_username, provider_event_id)
values ('a0000000-0000-4000-8000-000000000001', 'Rf_Legacy', 'legacy-gap');
select throws_ok($$select pg_temp.record_test_vote('legacy-gap', 'Rf_Legacy')$$,
  'RF002', 'Existing vote needs reconciliation', 'legacy gaps are not silently acknowledged');
select is((select count(*) from public.reward_queue where minecraft_username = 'Rf_Legacy'),
  0::bigint, 'legacy gaps do not cause automatic replays');

select throws_ok($$select pg_temp.record_test_vote('test-bedrock', '.PlayerOne')$$,
  'RF001', 'Vote target needs a verified Bedrock link', 'never strip a prefix to pay a Java name');
insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000002', 'votes@example.test');
insert into public.profiles(id, email) values ('a0000000-0000-4000-8000-000000000002', 'votes@example.test')
on conflict (id) do nothing;
insert into public.minecraft_account_links
  (user_id, minecraft_username, minecraft_uuid, platform, status, verification_code)
values ('a0000000-0000-4000-8000-000000000002', '.PlayerOne', 'a0000000-0000-4000-8000-000000000003',
  'bedrock', 'verified', 'verified');
do $$ begin perform pg_temp.record_test_vote('test-bedrock', '.playerone'); end $$;
select is((select minecraft_uuid from public.reward_queue where minecraft_username = '.PlayerOne'),
  'a0000000-0000-4000-8000-000000000003', 'preserve linked prefix, UUID and capitalization');
select throws_ok($$select pg_temp.record_test_vote('wrong-player', '.Player_ne')$$,
  'RF001', 'Vote target needs a verified Bedrock link', 'underscores match literally');

-- Exercise the actual website role, including its access to underlying tables.
set local role service_role;
do $$ begin
  perform public.record_vote_with_rewards('a0000000-0000-4000-8000-000000000001',
    'Rf_Service', 'test-service', 'atomic-test:service', null, '2026-06-01 00:30:00+02');
end $$;
reset role;
select is((select count(*) from public.reward_queue where minecraft_username = 'Rf_Service'),
  1::bigint, 'website role can commit a vote and queue its reward');

select * from finish();
rollback;
