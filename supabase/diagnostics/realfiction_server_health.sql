-- Run as an operator who can see the full queue. RLS can hide rows.
-- Each count stops at 1,001, meaning "more than 1,000". No player fields.
-- The first query works without pg_cron. See the optional second query below.
with cron_access as (
  select count(*) = 2 and coalesce(bool_and(
    has_schema_privilege(n.oid, 'USAGE') and has_table_privilege(c.oid, 'SELECT')
  ), false) as cron_tables_readable
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'cron' and c.relname in ('job', 'job_run_details')
), heartbeats as (
  select last_seen_at from public.plugin_servers
  where last_seen_at > now() - interval '360 seconds'
  order by last_seen_at desc limit 1001
), expired as (
  select expires_at from public.plugin_request_nonces
  where expires_at < now() order by expires_at limit 1001
), ready as (
  select available_at from public.reward_queue
  where status = 'pending' and available_at <= now()
  order by available_at limit 1001
), processing as (
  select processing_at, attempts
  from public.reward_queue where status = 'processing'
  order by available_at limit 1001
), failed as (
  select available_at from public.reward_queue
  where status = 'failed' and available_at between now() - interval '24 hours' and now()
  order by available_at limit 1001
)
select now() as observed_at,
       (row_security_active('public.reward_queue'::regclass)
         or row_security_active('public.plugin_request_nonces'::regclass)
         or row_security_active('public.plugin_servers'::regclass)) as rls_may_filter,
       (select count(*) from heartbeats where last_seen_at > now() - interval '60 seconds') as ids_seen_last_60s,
       (select count(*) from heartbeats where last_seen_at > now() - interval '150 seconds') as ids_seen_last_150s,
       (select count(*) from heartbeats) as ids_seen_last_360s,
       exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') as cron_installed,
       cron_tables_readable,
       to_regprocedure('public.cleanup_plugin_request_nonces(integer)') is not null as batched_prune_present,
       (select count(*) from expired) as expired_nonces,
       (select min(expires_at) from expired) as oldest_expiry,
       (select count(*) from ready) as pending_due,
       (select min(available_at) from ready) as oldest_due,
       (select count(*) from processing) as processing_count,
       (select min(processing_at) from processing) as oldest_claim_in_sample,
       (select count(*) from processing
        where processing_at is null or
          (processing_at < now() - interval '5 minutes' and attempts >= 25)
       ) as stalled_in_sample,
       (select count(*) from failed) as failed_due_last_24h
from cron_access;

-- Only if cron_installed AND cron_tables_readable are true, select and run
-- the SQL inside this comment separately. Static references to missing cron
-- tables would otherwise fail during parsing, even inside a CASE expression.
-- Job visibility can still be restricted by row policies. Never print commands
-- or return_message, which may include operational details.
/*
select j.jobid, j.active, j.schedule,
       lower(regexp_replace(j.command, '[[:space:]]+', '', 'g'))
         in ('selectpublic.cleanup_plugin_request_nonces();',
             'selectpublic.cleanup_plugin_request_nonces()') as matches_migration,
       r.status, r.start_time, r.end_time
from cron.job j
left join lateral (
  select status, start_time, end_time
  from cron.job_run_details
  where jobid = j.jobid order by runid desc limit 4
) r on true
where j.database = current_database()
  and j.jobname = 'cleanup-plugin-request-nonces'
order by j.jobid, r.start_time desc nulls last;
*/
