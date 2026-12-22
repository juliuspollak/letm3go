-- Frost Siege campaign progress. Every write arrives from the submit function
-- after it has replayed the run, so rows here only ever hold values derived from
-- a verified run summary. Reads stay on the player's own rows; the family
-- leaderboard is a definer function scoped to household and mutual friends.
begin;
create table public.frost_profiles(
 owner uuid primary key references auth.users(id) on delete cascade,
 revision integer not null default 0 check(revision>=0),
 xp integer not null default 0 check(xp>=0),
 highest_level integer not null default 0 check(highest_level between 0 and 999),
 weapon text not null default 'slingshot' check(weapon in ('slingshot','rifle','breaker','avalanche','cryo','nuke')),
 levels jsonb not null default '{}'::jsonb,
 counters jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.frost_periods(
 owner uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('daily','weekly')),
 period text not null check(period ~ '^[0-9W-]{8,10}$'),
 counters jsonb not null default '{}'::jsonb,
 awarded text[] not null default '{}',
 updated_at timestamptz not null default now(),
 primary key(owner,kind)
);
create table public.frost_runs(
 owner uuid not null references auth.users(id) on delete cascade,
 run_id text not null check(run_id ~ '^[a-z0-9][a-z0-9-]{7,63}$'),
 level integer not null check(level between 1 and 999),
 weapon text not null,
 seed bigint not null default 0 check(seed between 0 and 4294967295),
 steps integer not null default 0 check(steps between 0 and 45000),
 score integer not null default 0 check(score>=0),
 waves integer not null default 0 check(waves>=0),
 stars integer not null default 0 check(stars between 0 and 3),
 victory boolean not null default false,
 duration_ms integer not null default 0 check(duration_ms between 0 and 3600000),
 created_at timestamptz not null default now(),
 primary key(owner,run_id)
);
create index frost_runs_recent on public.frost_runs(owner,created_at desc);
alter table public.frost_profiles enable row level security;
alter table public.frost_periods enable row level security;
alter table public.frost_runs enable row level security;
revoke all on public.frost_profiles,public.frost_periods,public.frost_runs from public,anon,authenticated;
grant select on public.frost_profiles,public.frost_periods,public.frost_runs to authenticated;
create policy frost_profiles_read on public.frost_profiles for select to authenticated using(owner=auth.uid());
create policy frost_periods_read on public.frost_periods for select to authenticated using(owner=auth.uid());
create policy frost_runs_read on public.frost_runs for select to authenticated using(owner=auth.uid());
create policy account_active on public.frost_profiles as restrictive for all to authenticated
 using((select public.account_is_active())) with check((select public.account_is_active()));
create policy account_active on public.frost_periods as restrictive for all to authenticated
 using((select public.account_is_active())) with check((select public.account_is_active()));
create policy account_active on public.frost_runs as restrictive for all to authenticated
 using((select public.account_is_active())) with check((select public.account_is_active()));

-- Bounds every number that reaches storage, whatever the function sends.
create function public.frost_int(p jsonb,lo bigint,hi bigint) returns bigint
language sql immutable set search_path='' as $$
 select case when jsonb_typeof(p)='number'
  then greatest(lo::numeric,least(floor((p#>>'{}')::numeric),hi::numeric))::bigint else 0 end
$$;
create function public.frost_clean_counters(p jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(key,public.frost_int(value,0,2000000000)),'{}'::jsonb)
 from jsonb_each(case when jsonb_typeof(p)='object' then p else '{}'::jsonb end)
 where key in ('enemies','spiders','stalkers','armoured','bombers','brutes','snipers','ufos','drones',
  'meteors','bosses','bombsIntercepted','crates','waves','frozen','shattered','flawless','slingshotBoss',
  'won','score','nukes','bonus','traps','damageTaken','runs','shots','hits','playMs','endlessWins',
  'bestScore','streak','endlessWaves','survivalMs')
$$;
create function public.frost_clean_levels(p jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(key,jsonb_build_object(
  'cleared',case when jsonb_typeof(value->'cleared')='boolean' then (value->>'cleared')::boolean else false end,
  'stars',public.frost_int(value->'stars',0,3),
  'bestScore',public.frost_int(value->'bestScore',0,2000000000),
  'plays',public.frost_int(value->'plays',0,1000000),
  'bestWeapon',case when jsonb_typeof(value->'bestWeapon')='string'
   and value->>'bestWeapon' in ('slingshot','rifle','breaker','avalanche','cryo','nuke')
   then value->>'bestWeapon' end,
  'clearedAt',case when jsonb_typeof(value->'clearedAt')='string'
   and value->>'clearedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$' then value->>'clearedAt' end)),'{}'::jsonb)
 from jsonb_each(case when jsonb_typeof(p)='object' then p else '{}'::jsonb end)
 where key ~ '^[1-9][0-9]{0,2}$' and key::int<=999 and jsonb_typeof(value)='object'
$$;
revoke all on function public.frost_int(jsonb,bigint,bigint),
 public.frost_clean_counters(jsonb),public.frost_clean_levels(jsonb) from public,anon,authenticated;

create function public.frost_state_for(me uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare

 p public.frost_profiles%rowtype;
 d public.frost_periods%rowtype;
 w public.frost_periods%rowtype;
begin
 if me is null or not exists(select 1 from auth.users where id=me)
  or exists(select 1 from public.account_deletion_requests where owner_id=me) then
  raise exception 'Sign in to play Frost Siege.' using errcode='42501';
 end if;
 select * into p from public.frost_profiles where owner=me;
 select * into d from public.frost_periods where owner=me and kind='daily';
 select * into w from public.frost_periods where owner=me and kind='weekly';
 return jsonb_build_object(
  'profile',jsonb_build_object('revision',coalesce(p.revision,0),'xp',coalesce(p.xp,0),
   'highestLevel',coalesce(p.highest_level,0),'weapon',coalesce(p.weapon,'slingshot'),
   'levels',coalesce(p.levels,'{}'::jsonb),'counters',coalesce(p.counters,'{}'::jsonb)),
  'periods',jsonb_strip_nulls(jsonb_build_object(
   'daily',case when d.owner is null then null else jsonb_build_object(
    'period',d.period,'counters',d.counters,'awarded',to_jsonb(d.awarded)) end,
   'weekly',case when w.owner is null then null else jsonb_build_object(
    'period',w.period,'counters',w.counters,'awarded',to_jsonb(w.awarded)) end)));
end $$;

revoke all on function public.frost_state_for(uuid) from public,anon,authenticated,service_role;
create function public.frost_profile_state() returns jsonb
language sql stable security definer set search_path='' as $$
 select public.frost_state_for(auth.uid())
$$;

-- One call commits a verified run and the profile that follows from it. A
-- repeated run id or a stale base revision changes nothing and hands back the
-- current state so the caller can retry against fresher numbers.
create function public.frost_run_commit(p_owner uuid,p_run jsonb,p_base_revision integer,p_profile jsonb,p_periods jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=p_owner;
 p public.frost_profiles%rowtype;
 run_id text;
 item record;
begin
 if me is null or not exists(select 1 from auth.users where id=me)
  or exists(select 1 from public.account_deletion_requests where owner_id=me) then
  raise exception 'Sign in to play Frost Siege.' using errcode='42501';
 end if;
 if jsonb_typeof(p_run) is distinct from 'object'
  or jsonb_typeof(p_profile) is distinct from 'object'
  or jsonb_typeof(p_periods) is distinct from 'object' then
  raise exception 'Invalid Frost Siege run.' using errcode='22023';
 end if;
 run_id:=p_run->>'id';
 if run_id is null or run_id !~ '^[a-z0-9][a-z0-9-]{7,63}$' then
  raise exception 'Invalid Frost Siege run.' using errcode='22023';
 end if;
 if pg_column_size(p_run)>4000 or pg_column_size(p_profile)>32000 or pg_column_size(p_periods)>4000 then
  raise exception 'Frost Siege run is too large.' using errcode='22023';
 end if;
 insert into public.frost_profiles(owner) values(me) on conflict(owner) do nothing;
 select * into p from public.frost_profiles where owner=me for update;
 if exists(select 1 from public.frost_runs r where r.owner=me and r.run_id=p_run->>'id') then
  return jsonb_build_object('duplicate',true,'conflict',false)||public.frost_state_for(me);
 end if;
 if p.revision<>greatest(0,coalesce(p_base_revision,0)) then
  return jsonb_build_object('duplicate',false,'conflict',true)||public.frost_state_for(me);
 end if;
 insert into public.frost_runs(owner,run_id,level,weapon,seed,steps,score,waves,stars,victory,duration_ms)
 values(me,run_id,public.frost_int(p_run->'level',1,999)::integer,
  case when p_run->>'weapon' in ('slingshot','rifle','breaker','avalanche','cryo','nuke') then p_run->>'weapon' else 'slingshot' end,
  public.frost_int(p_run->'seed',0,4294967295),public.frost_int(p_run->'steps',0,45000)::integer,
  public.frost_int(p_run->'score',0,2000000000)::integer,public.frost_int(p_run->'waves',0,999)::integer,
  public.frost_int(p_run->'stars',0,3)::integer,
  jsonb_typeof(p_run->'victory')='boolean' and (p_run->>'victory')::boolean,
  public.frost_int(p_run->'durationMs',0,3600000)::integer);
 update public.frost_profiles set
  revision=p.revision+1,
  xp=public.frost_int(p_profile->'xp',0,2000000000)::integer,
  highest_level=public.frost_int(p_profile->'highestLevel',0,999)::integer,
  levels=public.frost_clean_levels(p_profile->'levels'),
  counters=public.frost_clean_counters(p_profile->'counters'),
  weapon=case when p_profile->>'weapon' in ('slingshot','rifle','breaker','avalanche','cryo','nuke')
   then p_profile->>'weapon' else p.weapon end,
  updated_at=now()
 where owner=me;
 for item in select key,value from jsonb_each(p_periods) loop
  if item.key in ('daily','weekly') and jsonb_typeof(item.value)='object'
   and coalesce(item.value->>'period','') ~ '^[0-9W-]{8,10}$' then
   insert into public.frost_periods(owner,kind,period,counters,awarded,updated_at)
   values(me,item.key,item.value->>'period',public.frost_clean_counters(item.value->'counters'),
    coalesce((select array_agg(id) from jsonb_array_elements_text(
     case when jsonb_typeof(item.value->'awarded')='array' then item.value->'awarded' else '[]'::jsonb end) id
     where id ~ '^[A-Za-z0-9_]{1,40}$'),'{}'::text[]),now())
   on conflict(owner,kind) do update set period=excluded.period,counters=excluded.counters,
    awarded=excluded.awarded,updated_at=now();
  end if;
 end loop;
 return jsonb_build_object('duplicate',false,'conflict',false)||public.frost_state_for(me);
end $$;
-- The family leaderboard shows the caller plus their household and mutual
-- friends. Nobody outside that circle, and no contact details, are exposed.
create function public.frost_leaderboard()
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
 where c.user_id=auth.uid()
  or not exists(select 1 from public.account_deletion_requests d where d.owner_id=c.user_id)
 order by 3 desc,4 desc,5 desc,1
 limit 25
$$;
revoke all on function public.frost_run_commit(uuid,jsonb,integer,jsonb,jsonb),
 public.frost_profile_state(),public.frost_leaderboard() from public,anon,authenticated;
grant execute on function public.frost_run_commit(uuid,jsonb,integer,jsonb,jsonb) to service_role;
grant execute on function public.frost_profile_state(),public.frost_leaderboard() to authenticated,service_role;
commit;
