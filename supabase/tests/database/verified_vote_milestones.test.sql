-- Only in a disposable database. Generate awards with the same RPC as the site.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);
update public.economy_server_policies
set enabled = true, can_reward = true, can_earn = true, max_credit_minor = 50000, max_batch_count = 50
where server_id = 'lobby-1';
insert into auth.users (id, email)
values ('d0000000-0000-4000-8000-000000000001','vote-test@example.test');
insert into public.profiles(id, email)
values ('d0000000-0000-4000-8000-000000000001','vote-test@example.test') on conflict (id) do nothing;
insert into public.minecraft_account_links(user_id,minecraft_uuid,minecraft_username,platform,status,verification_code)
values ('d0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000002','VoteTester','java','verified','test');
insert into public.vote_sites(id,slug,name,url)
values ('d0000000-0000-4000-8000-000000000003','milestone-test','Fixture','https://example.test');
do $$ begin
  for i in 1..75 loop
    perform public.record_vote_with_rewards('d0000000-0000-4000-8000-000000000003',
      'VoteTester', 'event-'||i, 'fixture:'||i, null, '2026-12-15 15:00+00');
  end loop;
end $$;

create function pg_temp.pay_bonus(tier int, amount bigint, changes jsonb default '{}')
returns int language sql as $$
  select b.applied_count from public.reward_queue q
  cross join lateral public.apply_economy_batch('lobby-1','lobby','realfiction_main',gen_random_uuid(),
    jsonb_build_array(jsonb_build_object(
      'minecraftUuid',q.minecraft_uuid, 'minecraftUsername',q.minecraft_username,
      'amountMinor',amount, 'reason','Vote reward ledger: '||q.reward_key, 'category','vote_reward',
      'idempotencyKey','reward:'||q.id||':'||q.reward_key||':realfiction_main',
      'externalRefType','reward_queue','externalRefId',q.id::text
    ) || changes)) b
  where q.minecraft_username = 'VoteTester' and q.reward_key = 'vote.milestone.'||tier
$$;

select throws_ok($$select pg_temp.pay_bonus(15,100000)$$,
  'P0001','Unverified vote milestone credit','unclaimed award rejected');
select is((select count(*) from public.poll_reward_queue('lobby-1','lobby',100)
  where minecraft_username = 'VoteTester'),79::bigint,'standards and bonuses claimed');
select throws_ok($$select pg_temp.pay_bonus(5,100000)$$,
  'P0001','Unverified vote milestone credit','five-vote award cannot claim a larger tier');
select throws_ok($$select pg_temp.pay_bonus(15,250000)$$,
  'P0001','Unverified vote milestone credit','wrong amount rejected');
select throws_ok($$select pg_temp.pay_bonus(30,150000,'{"minecraftUuid":"d0000000-0000-4000-8000-000000000004"}')$$,
  'P0001','Unverified vote milestone credit','wrong player rejected');
select throws_ok($$select pg_temp.pay_bonus(75,250000,'{"idempotencyKey":"different"}')$$,
  'P0001','Unverified vote milestone credit','alternate receipt rejected');
select throws_ok($$select pg_temp.pay_bonus(75,250000,'{"category":"gameplay_earn"}')$$,
  'P0001','economy credit exceeds policy for lobby-1','unchanged cap for other earnings');
select throws_ok($$select pg_temp.pay_bonus(15,100000,'{"externalRefType":"custom"}')$$,
  'P0001','Unverified vote milestone credit','unrelated references rejected');
update public.economy_server_policies set can_reward=false where server_id='lobby-1';
select throws_ok($$select pg_temp.pay_bonus(75,250000)$$,
  'P0001','server lobby-1 is not allowed to apply vote rewards','vote permission still required');
update public.economy_server_policies set can_reward=true, max_credit_minor=20000 where server_id='lobby-1';
select throws_ok($$select pg_temp.pay_bonus(15,100000)$$,
  'P0001','economy credit exceeds policy for lobby-1','reduced policy blocks higher tiers');
update public.economy_server_policies set max_credit_minor=50000 where server_id='lobby-1';
-- Simulate an earlier incorrect small receipt without retaining its balance.
do $$ begin
  begin
    perform pg_temp.pay_bonus(15,25000);
    perform pg_temp.pay_bonus(15,100000);
    raise exception 'Expected a conflicting receipt';
  exception when raise_exception then
    if sqlerrm <> 'Conflicting vote milestone receipt' then raise; end if;
  end;
end $$;
select is((select count(*) from public.economy_ledger where minecraft_username='VoteTester'),
  0::bigint, 'mismatched receipt rejected and fixture rolled back');
select is(pg_temp.pay_bonus(5,50000),1,'five-vote bonus delivered');
select is(pg_temp.pay_bonus(15,100000),1,'fifteen-vote bonus delivered');
select is(pg_temp.pay_bonus(30,150000),1,'thirty-vote bonus delivered');
select is(pg_temp.pay_bonus(75,250000),1,'seventy-five-vote bonus delivered');
select is(pg_temp.pay_bonus(75,250000),0,'repeat batch creates no second credit');
select is((select ack_status::text from public.ack_reward_delivery(
  (select id from public.reward_queue where minecraft_username='VoteTester' and reward_key='vote.milestone.75'),
  'lobby-1','delivered')), 'delivered', 'bonus acknowledged');
select is(pg_temp.pay_bonus(75,250000),0,'settled receipt can only return duplicate');
select is((select count(*) from public.economy_ledger where minecraft_username='VoteTester'),4::bigint,
  'one entry per bonus');
select is((select balance_minor from public.economy_balances where minecraft_username='VoteTester'),550000::bigint,
  'precise bonus total');
select is((select max_credit_minor from public.economy_server_policies where server_id='lobby-1'),
  50000::bigint,'no general policy change');
select * from finish();
rollback;
