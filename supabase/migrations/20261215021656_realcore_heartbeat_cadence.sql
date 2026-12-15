-- Advertise a slower heartbeat only after the matching ownership window exists.
begin;

-- The added OUT column changes the return type, so replace the function atomically.
drop function public.heartbeat_plugin_server(text, text, text, text, boolean);

create function public.heartbeat_plugin_server(
  p_server_id text,
  p_instance_id text,
  p_server_group text default null,
  p_display_name text default null,
  p_release boolean default false
)
returns table(conflict boolean, active_instance text, active_since timestamptz, heartbeat_interval_seconds integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.plugin_servers%rowtype;
begin
  if p_server_id is null or p_instance_id is null then
    raise exception 'server_id and instance_id are required';
  end if;

  heartbeat_interval_seconds := 30;
  if p_release then
    delete from public.plugin_servers
    where server_id = p_server_id and instance_id = p_instance_id;
    conflict := false;
    active_instance := null;
    active_since := null;
    return next;
    return;
  end if;

  -- The conditional upsert serializes even competing first claims of a new ID.
  insert into public.plugin_servers as registry
    (server_id, instance_id, server_group, display_name, last_seen_at)
  values (p_server_id, p_instance_id, p_server_group, p_display_name, now())
  on conflict (server_id) do update set
    instance_id = excluded.instance_id,
    server_group = excluded.server_group,
    display_name = excluded.display_name,
    last_seen_at = now(),
    created_at = case when registry.instance_id = excluded.instance_id then registry.created_at else now() end
  where registry.instance_id = excluded.instance_id
     or registry.last_seen_at <= now() - interval '360 seconds'
  returning * into v_row;

  if found then
    conflict := false;
    active_instance := v_row.instance_id;
    active_since := v_row.created_at;
    heartbeat_interval_seconds := 120;
  else
    select * into v_row from public.plugin_servers where server_id = p_server_id;
    conflict := true;
    active_instance := v_row.instance_id;
    active_since := v_row.created_at;
  end if;
  return next;
end;
$$;

revoke all on function public.heartbeat_plugin_server(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.heartbeat_plugin_server(text, text, text, text, boolean) to service_role;

notify pgrst, 'reload schema';
commit;
