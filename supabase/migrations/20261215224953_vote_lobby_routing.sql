-- Lobby1 is the sole vote ledger writer. Other servers may still claim
-- merchandise and game rewards. This also covers explicit manual retries.
create or replace function public.route_vote_to_lobby()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.target_server_id := 'lobby-1';
  return new;
end;
$$;

revoke all on function public.route_vote_to_lobby() from public, anon, authenticated, service_role;

create or replace trigger route_vote_to_lobby
before insert or update of status, target_server_id on public.reward_queue
for each row when (new.source = 'vote' and new.status = 'pending')
execute function public.route_vote_to_lobby();

-- No replay of failed, cancelled, delivered or in-flight rewards.
update public.reward_queue
set target_server_id = 'lobby-1'
where source = 'vote' and status = 'pending' and target_server_id is distinct from 'lobby-1';
