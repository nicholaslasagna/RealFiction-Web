-- Operations review only. Run using a read-only role with SELECT access to all
-- relevant rows. Incomplete RLS visibility can make valid rewards look missing.
-- No provider tokens, IP hashes or email addresses are returned.
-- Results are leads for reconciliation, never a replay or payment list.
--
-- Standard rewards use vote:<id>. A missing mapping with a queue row means
-- the grant might already be delivered. Check its state and the server ledger.
-- Failed or pending deliveries with a complete mapping are not ingestion gaps.
select v.id as vote_id, v.voted_at, s.slug as site, q.id as queue_id, q.status,
       case when q.id is null then 'missing_standard_reward'
            else 'missing_vote_rewards_mapping' end as finding
from public.votes v
join public.vote_sites s on s.id = v.site_id
left join public.reward_queue q
  on q.idempotency_key = 'vote:' || v.id and q.source = 'vote' and q.source_id = v.id
where q.id is null or not exists (
  select 1 from public.vote_rewards r where r.vote_id = v.id and r.reward_queue_id = q.id
)
order by v.voted_at desc, v.id;

-- A milestone was due when a stored monthly count reached the threshold.
-- Inspect history separately for months predating milestones or archived rows.
-- This cannot detect a missing streak counter or an event that never arrived.
select st.id as streak_id, st.month_key, st.monthly_votes, m.threshold as missing_milestone
from public.vote_streaks st
cross join (values (5), (15), (30), (75)) as m(threshold)
where st.monthly_votes >= m.threshold
  and not exists (
    select 1 from public.reward_queue q
    where q.idempotency_key = 'vote_milestone:' || lower(st.minecraft_username) || ':' ||
        st.month_key || ':' || m.threshold
      and q.source = 'vote' and q.reward_key = 'vote.milestone.' || m.threshold
  )
order by st.month_key desc, st.id, m.threshold;
