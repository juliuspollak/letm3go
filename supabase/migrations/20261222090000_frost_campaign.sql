begin;
-- Only the verified submitter writes results. Tickets can be cached before losing connectivity.
create table public.frost_tickets(
 owner uuid references auth.users on delete cascade not null,
 device uuid not null,
 id uuid primary key default gen_random_uuid(),
 seed bigint not null default floor(random()*4294967295)::bigint+1,
 issued timestamptz not null default now()
);
create index frost_ticket_owner on public.frost_tickets(owner);
alter table public.frost_tickets enable row level security;
revoke all on public.frost_tickets from public,anon,authenticated;
grant select on public.frost_tickets to service_role;
alter table public.frost_profiles add column achievements jsonb not null default '{}',
 add column arsenal jsonb not null default '{}',add column combo integer not null default 0;
alter table public.frost_runs add column completed timestamptz,add column earned integer not null default 0;
update public.frost_runs set completed=created_at;
create index frost_completed on public.frost_runs(owner,completed);
create table public.frost_calendar(
 owner uuid references auth.users on delete cascade not null,
 period text not null, progress jsonb not null,primary key(owner,period)
);
alter table public.frost_calendar enable row level security;
revoke all on public.frost_calendar from public,anon,authenticated;
insert into public.frost_calendar select owner,period,jsonb_build_object('period',period,'counters',counters,'awarded',awarded) from public.frost_periods;

create function public.frost_sync(p_device uuid,p_pending text[] default '{}',p_day date default (now() at time zone 'UTC')::date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); result jsonb; extras jsonb; available int;
begin
 perform pg_advisory_xact_lock(hashtextextended(me::text,12));
 result:=public.frost_state_for(me);
 select jsonb_build_object('achievements',achievements,'arsenal',arsenal,'combo',combo)
 into extras from public.frost_profiles where owner=me;
 result:=jsonb_set(result,'{profile}',(result->'profile')||coalesce(extras,'{}'));
 select count(*) into available from public.frost_tickets where owner=me and device=p_device;
 if available<64 and (select count(*) from public.frost_tickets where owner=me)<640 then
  insert into public.frost_tickets(owner,device) select me,p_device from generate_series(1,64-available);
 end if;
 return result||jsonb_build_object(
 'periods',jsonb_strip_nulls(jsonb_build_object(
 'daily',(select progress from public.frost_calendar where owner=me and period=to_char(p_day,'YYYY-MM-DD')),
 'weekly',(select progress from public.frost_calendar where owner=me and period=to_char(p_day,'IYYY-"W"IW')))),
 'targets',(select coalesce(jsonb_agg(user_id),'[]') from public.frost_leaderboard() where user_id<>me),
 'tickets',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'seed',seed) order by issued,id),'[]') from public.frost_tickets where owner=me and device=p_device),
 'accepted',(select coalesce(jsonb_agg(run_id),'[]') from public.frost_runs where owner=me and run_id=any(p_pending)));
end $$;

create function public.frost_verified_commit(p_owner uuid,p_run jsonb,p_base_revision integer,p_profile jsonb,p_periods jsonb,p_completed timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; ticket public.frost_tickets; item record;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,12));
 if exists(select from public.frost_runs where owner=p_owner and run_id=p_run->>'id') then
  return jsonb_build_object('duplicate',true);
 end if;
 select * into ticket from public.frost_tickets where owner=p_owner and id=(p_run->>'id')::uuid for update;
 if ticket.id is null or ticket.seed<>(p_run->>'seed')::bigint or p_completed is null
  or p_completed>now()+interval '30 seconds'
  or p_completed-ticket.issued<((p_run->>'durationMs')::int-1500)*interval '1 millisecond'
  or exists(select from public.frost_runs r where r.owner=p_owner
    and r.completed>p_completed-((p_run->>'durationMs')::int-500)*interval '1 millisecond'
    and p_completed>r.completed-(r.duration_ms-500)*interval '1 millisecond') then
  return jsonb_build_object('invalid',true);
 end if;
 result:=public.frost_run_commit(p_owner,p_run,p_base_revision,p_profile,p_periods);
 if (result->>'conflict')::boolean or (result->>'duplicate')::boolean then return result; end if;
 update public.frost_runs set completed=p_completed,earned=(p_run->>'earned')::int
 where owner=p_owner and run_id=p_run->>'id';
 update public.frost_profiles set achievements=p_profile->'achievements',arsenal=p_profile->'arsenal',
 combo=(p_profile->>'combo')::int where owner=p_owner;
 for item in select value from jsonb_each(p_periods) loop
  insert into public.frost_calendar values(p_owner,item.value->>'period',item.value)
  on conflict(owner,period) do update set progress=excluded.progress;
 end loop;
 delete from public.frost_tickets where id=ticket.id;
 return result;
end $$;

create function public.frost_weekly() returns table(user_id uuid,display_name text,xp integer,
 highest_level integer,stars integer,cleared integer,best_score integer,runs integer)
language sql stable security definer set search_path='' as $$
 with circle as (select auth.uid() id union select m.user_id from public.household_members() m
 union select f.user_id from public.my_friends() f)
 select c.id,coalesce(nullif(p.display_name,''),nullif(u.raw_user_meta_data->>'display_name',''),'Player'),
 coalesce(sum(r.earned),0)::integer,coalesce(max(r.level) filter(where r.victory),0),
 coalesce(sum(r.stars),0)::integer,count(*) filter(where r.victory)::integer,coalesce(max(r.score),0),count(r.run_id)::integer
 from circle c join auth.users u on u.id=c.id left join public.account_preferences p on p.user_id=c.id
 left join public.frost_runs r on r.owner=c.id and r.completed>=date_trunc('week',now(),'UTC')
 and r.completed<date_trunc('week',now(),'UTC')+interval '7 days'
 where public.account_is_active() and not exists(select from public.account_deletion_requests d where d.owner_id=c.id)
 group by c.id,p.display_name,u.raw_user_meta_data order by 3 desc,7 desc,1 limit 25
$$;
revoke all on function public.frost_sync(uuid,text[],date),public.frost_verified_commit(uuid,jsonb,integer,jsonb,jsonb,timestamptz),
 public.frost_weekly() from public,anon,authenticated;
grant execute on function public.frost_sync(uuid,text[],date),public.frost_weekly() to authenticated;
grant execute on function public.frost_verified_commit(uuid,jsonb,integer,jsonb,jsonb,timestamptz) to service_role;
commit;
