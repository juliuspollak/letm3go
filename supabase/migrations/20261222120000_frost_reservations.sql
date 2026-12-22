begin;
create index frost_device_issue on public.frost_tickets(owner,device,issued,id);

-- Share the account projection without allocating reservations or calculating
-- scores. An offline result belongs to the UTC period in which it finished.
create function public.frost_snapshot(me uuid,day date) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'profile',coalesce((select jsonb_build_object(
    'revision',revision,'xp',xp,'highestLevel',highest_level,'weapon',weapon,
    'levels',levels,'counters',counters,'achievements',achievements,'arsenal',arsenal,'combo',combo)
    from public.frost_profiles where owner=me),
    '{"revision":0,"xp":0,"highestLevel":0,"weapon":"slingshot","levels":{},"counters":{}}'::jsonb),
  'periods',jsonb_strip_nulls(jsonb_build_object(
    'daily',(select progress from public.frost_calendar where owner=me and period=to_char(day,'YYYY-MM-DD')),
    'weekly',(select progress from public.frost_calendar where owner=me and period=to_char(day,'IYYY-"W"IW')))))
$$;

create function public.frost_targets() returns jsonb
language sql stable security definer set search_path='' as $$
 with circle as (select m.user_id from public.household_members() m union select f.user_id from public.my_friends() f)
 select coalesce(jsonb_agg(c.user_id),'[]') from circle c where c.user_id<>auth.uid()
 and not exists(select from public.account_deletion_requests d where d.owner_id=c.user_id)
$$;

-- Deliberately keep the installed client's RPC signature. After 30 days a
-- reservation stops being offered. Already completed offline runs have a
-- further 90 days to upload. Cleanup is owner-scoped and requires no scheduler.
create or replace function public.frost_sync(p_device uuid,p_pending text[] default '{}',p_day date default (now() at time zone 'UTC')::date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); available int; capacity int; result jsonb;
begin
 if p_device is null or not public.account_is_active() then raise exception 'Active session required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,12));
 delete from public.frost_tickets where owner=me and issued<now()-interval '120 days';
 select count(*) filter(where device=p_device and issued>now()-interval '30 days'),640-count(*) filter(where issued>now()-interval '30 days')
 into available,capacity from public.frost_tickets where owner=me;
 insert into public.frost_tickets(owner,device) select me,p_device
 from generate_series(1,least(64-available,capacity));
 result:=public.frost_snapshot(me,p_day);
 return result||jsonb_build_object('device',p_device,'targets',public.frost_targets(),
  'tickets',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'seed',seed,'device',device,
    'expires',issued+interval '30 days') order by issued,id),'[]') from public.frost_tickets
    where owner=me and device=p_device and issued>now()-interval '30 days'),
  'accepted',(select coalesce(jsonb_agg(run_id),'[]') from public.frost_runs where owner=me and run_id=any(p_pending)));
end $$;

-- No writes, leaderboard scans or ticket lists on the verification path.
create function public.frost_submission(p_device uuid,p_id uuid,p_completed timestamptz,p_targets boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); reservation public.frost_tickets; day date:=(p_completed at time zone 'UTC')::date;
begin
 if not public.account_is_active() then raise exception 'Active session required' using errcode='42501';end if;
 if exists(select from public.frost_runs where owner=me and run_id=p_id::text) then
  return public.frost_snapshot(me,day)||jsonb_build_object('duplicate',true);
 end if;
 select * into reservation from public.frost_tickets where id=p_id and owner=me and device=p_device;
 if reservation.id is null or p_completed>reservation.issued+interval '31 days'
  or reservation.issued<now()-interval '120 days' then return jsonb_build_object('unavailable',true);end if;
 return public.frost_snapshot(me,day)||jsonb_build_object('seed',reservation.seed,'targets',case when p_targets then public.frost_targets() else '[]'::jsonb end);
end $$;
revoke all on function public.frost_snapshot(uuid,date),public.frost_targets(),public.frost_submission(uuid,uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.frost_submission(uuid,uuid,timestamptz,boolean) to authenticated;

-- Match the weekly board during the deletion freeze.
create or replace function public.frost_leaderboard()
returns table(user_id uuid,display_name text,xp integer,highest_level integer,stars integer,
 cleared integer,best_score integer,runs integer,updated_at timestamptz)
language sql stable security definer set search_path='' as $$
 with circle as(
  select auth.uid() as user_id
  union select m.user_id from public.household_members() m
  union select f.user_id from public.my_friends() f
 )
 select c.user_id,
  coalesce(nullif(p.display_name,''),nullif(u.raw_user_meta_data->>'display_name',''),'Player') as display_name,
  coalesce(fp.xp,0) as xp,coalesce(fp.highest_level,0) as highest_level,
  coalesce((select sum(public.frost_int(l.value->'stars',0,3))::integer
   from jsonb_each(case when jsonb_typeof(fp.levels)='object' then fp.levels else '{}'::jsonb end) l),0) as stars,
  coalesce((select count(*)::integer
   from jsonb_each(case when jsonb_typeof(fp.levels)='object' then fp.levels else '{}'::jsonb end) l
   where l.value->>'cleared'='true'),0) as cleared,
  coalesce((select max(r.score) from public.frost_runs r where r.owner=c.user_id),0) as best_score,
  coalesce(public.frost_int(fp.counters->'runs',0,2000000000)::integer,0) as runs,
  coalesce(fp.updated_at,fp.created_at) as updated_at
 from circle c
 join auth.users u on u.id=c.user_id
 left join public.account_preferences p on p.user_id=c.user_id
 left join public.frost_profiles fp on fp.owner=c.user_id
 where public.account_is_active() and not exists(select 1 from public.account_deletion_requests d where d.owner_id=c.user_id)
 order by 3 desc,4 desc,5 desc,1
 limit 25
$$;
commit;
