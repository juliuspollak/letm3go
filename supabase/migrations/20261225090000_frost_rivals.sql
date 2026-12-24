-- Frost Siege family rivalry and knockout alerts.
--
-- A verified run knows which real friends' bubbles it knocked out (rules v8
-- summaries carry that list; snow creatures have no user id and never appear).
-- The submit function hands the list to the verified commit, which tallies it
-- in frost_knockouts and tells the friend through the existing inbox and push
-- outbox. Only a mutual friend or household member is ever told, repeated
-- knockouts are grouped and rate limited, and the switch in notification_settings
-- turns the alert off. Nothing runs during replay verification or for a
-- duplicate submission, so a replayed run can never notify twice.
begin;

create table public.frost_knockouts(
 attacker uuid not null references auth.users(id) on delete cascade,
 victim uuid not null references auth.users(id) on delete cascade,
 count integer not null default 0 check(count>=0),
 -- The alert that currently covers this pair: how recently it was sent, the
 -- total that predates it (notify_base), the total its body last reported
 -- (notify_covered) and the notification it updates while it stays unread.
 notified_at timestamptz,
 notify_base integer not null default 0 check(notify_base>=0),
 notify_covered integer not null default 0 check(notify_covered>=0),
 notify_ref bigint references public.notifications(id) on delete set null,
 updated_at timestamptz not null default now(),
 primary key(attacker,victim),
 check(attacker<>victim),
 check(notify_base<=count),
 check(notify_covered<=count)
);
create index frost_knockouts_victim on public.frost_knockouts(victim,updated_at desc);
alter table public.frost_knockouts enable row level security;
revoke all on public.frost_knockouts from public,anon,authenticated;

-- The Frost Siege knockout alert can be switched off in Account & settings. It
-- shares the existing notification settings row; segment switches and pokes are
-- unaffected.
alter table public.notification_settings add column if not exists frost_combat boolean not null default true;

create function public.wants_frost_notification(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select frost_combat from public.notification_settings where user_id=p_user),true);
$$;
revoke all on function public.wants_frost_notification(uuid) from public,anon,authenticated;

create function public.frost_knockout_body(p_name text,p_count integer) returns text
language sql immutable set search_path='' as $$
 select case when p_count<=1
  then left(p_name,40)||' knocked out your bubble in Frost Siege. Tap ❄ Play and hit back!'
  else left(p_name,40)||' knocked out your bubble ×'||p_count||' in Frost Siege. Tap ❄ Play and hit back!' end
$$;
revoke all on function public.frost_knockout_body(text,integer) from public,anon,authenticated;

-- The rivalry list for one player: every current friend or household member the
-- player has traded knockouts with, with my knockouts (wins) and theirs
-- (losses), most contested first. Former friends and deleted accounts are left
-- out, so their history is neither shown nor named.
create function public.frost_rivals(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with circle as(
  select m.user_id from public.household_memberships mine
   join public.household_memberships m on m.household_id=mine.household_id
   where mine.user_id=p_user
  union
  select case when f.user_low=p_user then f.user_high else f.user_low end
   from public.friend_connections f where f.user_low=p_user or f.user_high=p_user
 ),
 rows as(
  select case when k.attacker=p_user then k.victim else k.attacker end as opponent,
   sum(case when k.attacker=p_user then k.count else 0 end)::integer as wins,
   sum(case when k.victim=p_user then k.count else 0 end)::integer as losses
  from public.frost_knockouts k
  where p_user is not null and (k.attacker=p_user or k.victim=p_user)
  group by 1
 ),
 named as(
  select r.opponent,greatest(0,least(r.wins,1000000000)) as wins,greatest(0,least(r.losses,1000000000)) as losses,
   left(coalesce(nullif(btrim(pr.display_name),''),nullif(btrim(p.display_name),''),
    nullif(btrim(u.raw_user_meta_data->>'display_name'),''),'Player'),60) as name
  from rows r
  join circle c on c.user_id=r.opponent and r.opponent<>p_user
  join auth.users u on u.id=r.opponent
  left join public.profiles pr on pr.id=r.opponent
  left join public.account_preferences p on p.user_id=r.opponent
  where not exists(select 1 from public.account_deletion_requests d where d.owner_id=r.opponent)
 ),
 top as(
  select * from named where wins+losses>0
  order by (wins+losses) desc,wins desc,name,opponent
  limit 25
 )
 select coalesce(jsonb_agg(jsonb_build_object('userId',opponent,'name',name,'wins',wins,'losses',losses)
  order by (wins+losses) desc,wins desc,name,opponent),'[]'::jsonb)
 from top
$$;
revoke all on function public.frost_rivals(uuid) from public,anon,authenticated;

-- Records one verified run's knockouts and tells the friends it hit. Called only
-- by frost_verified_commit after a run has actually committed. A knockout is
-- counted only for an existing friend or household relation, and a deleting
-- account is never told. While an alert from the same pair is younger than half
-- an hour and unread it absorbs the new knockouts instead of sending another;
-- per sender and per recipient hourly caps keep a busy afternoon quiet.
create function public.frost_knockouts_record(p_attacker uuid,p_items jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
 item jsonb; target uuid; hits integer; alert_count integer; sent integer:=0;
 row public.frost_knockouts%rowtype; alert bigint; name text;
begin
 if p_attacker is null or jsonb_typeof(p_items) is distinct from 'array' then return 0; end if;
 if not exists(select 1 from auth.users where id=p_attacker) then return 0; end if;
 for item in select value from jsonb_array_elements(p_items) with ordinality t(value,pos) order by pos limit 8 loop
  if jsonb_typeof(item)<>'object' then continue; end if;
  target:=null;
  begin target:=nullif(btrim(item->>'userId'),'')::uuid; exception when others then target:=null; end;
  if target is null or target=p_attacker then continue; end if;
  hits:=public.frost_int(item->'count',1,50)::integer;
  if hits<1 then continue; end if;
  if not exists(select 1 from public.friend_connections where user_low=least(p_attacker,target) and user_high=greatest(p_attacker,target))
   and not exists(select 1 from public.household_memberships a join public.household_memberships b on b.household_id=a.household_id
    where a.user_id=p_attacker and b.user_id=target) then continue; end if;
  if exists(select 1 from public.account_deletion_requests where owner_id=target) then continue; end if;
  insert into public.frost_knockouts(attacker,victim,count,updated_at) values(p_attacker,target,hits,now())
   on conflict(attacker,victim) do update set count=least(public.frost_knockouts.count+excluded.count,1000000),updated_at=now()
   returning * into row;
  if not public.wants_frost_notification(target) then continue; end if;
  name:=left(public.display_name_of(p_attacker),40);
  if row.notified_at is not null and row.notified_at>now()-interval '30 minutes' then
   if row.notify_ref is not null then
    alert_count:=row.count-row.notify_base;
    update public.notifications n set body=public.frost_knockout_body(name,alert_count)
     where n.id=row.notify_ref and n.recipient_id=target and n.actor_id=p_attacker and n.kind='snowball' and n.read_at is null;
    if found then
     update public.frost_knockouts set notify_covered=row.count where attacker=p_attacker and victim=target;
    end if;
   end if;
   continue;
  end if;
  if (select count(*) from public.notifications where actor_id=p_attacker and kind='snowball' and created_at>now()-interval '1 hour')>=20
   or (select count(*) from public.notifications where recipient_id=target and kind='snowball' and created_at>now()-interval '1 hour')>=10 then
   continue;
  end if;
  -- A new alert starts where the previous one stopped: knockouts that arrived
  -- while the old alert was already read are reported with it, not dropped.
  row.notify_base:=greatest(row.notify_base,least(row.notify_covered,row.count));
  alert_count:=row.count-row.notify_base;
  insert into public.notifications(event_key,recipient_id,actor_id,kind,title,body,route)
   values('frost-knockout:'||p_attacker::text||':'||target::text||':'||gen_random_uuid()::text,
    target,p_attacker,'snowball','Frost Siege knockout! ❄️',
    public.frost_knockout_body(name,alert_count),jsonb_build_object('screen','frost'))
   returning id into alert;
  update public.frost_knockouts set notify_ref=alert,notified_at=now(),notify_base=row.notify_base,notify_covered=count
   where attacker=p_attacker and victim=target;
  sent:=sent+1;
 end loop;
 return sent;
end $$;
revoke all on function public.frost_knockouts_record(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.frost_knockouts_record(uuid,jsonb) to service_role;

create index if not exists notifications_snowball_sender on public.notifications(actor_id,created_at desc) where kind='snowball';
create index if not exists notifications_snowball_recipient on public.notifications(recipient_id,created_at desc) where kind='snowball';

-- The verified commit keeps its signature and result. After a run has been
-- written, it records that run's friend knockouts; a duplicate, invalid or
-- conflicting submission returns before this, so it never notifies.
create or replace function public.frost_verified_commit(p_owner uuid,p_run jsonb,p_base_revision integer,p_profile jsonb,p_periods jsonb,p_completed timestamptz)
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
 perform public.frost_knockouts_record(p_owner,p_run->'knockouts');
 return result;
end $$;
revoke all on function public.frost_verified_commit(uuid,jsonb,integer,jsonb,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.frost_verified_commit(uuid,jsonb,integer,jsonb,jsonb,timestamptz) to service_role;

-- Same sync signature and reservations; the rivalry list rides along with the
-- targets so the Stats tab has it on every sync.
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
  'rivals',public.frost_rivals(me),
  'tickets',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'seed',seed,'device',device,
    'expires',issued+interval '30 days') order by issued,id),'[]') from public.frost_tickets
    where owner=me and device=p_device and issued>now()-interval '30 days'),
  'accepted',(select coalesce(jsonb_agg(run_id),'[]') from public.frost_runs where owner=me and run_id=any(p_pending)));
end $$;
revoke all on function public.frost_sync(uuid,text[],date) from public,anon,authenticated;
grant execute on function public.frost_sync(uuid,text[],date) to authenticated;

-- Starting the campaign over clears the knockouts the player scored. Knockouts
-- other players scored on this bubble stay on their record, so nobody else's
-- rivalry statistics change when one player resets.
create or replace function public.frost_reset() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); stamp timestamptz:=now();
begin
 if me is null or not public.account_is_active() then
  raise exception 'Active session required' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,12));
 update public.frost_profiles set revision=revision+1,xp=0,highest_level=0,weapon='slingshot',
  levels='{}'::jsonb,counters='{}'::jsonb,achievements='{}'::jsonb,arsenal='{}'::jsonb,combo=0,
  updated_at=stamp
  where owner=me;
 delete from public.frost_runs where owner=me;
 delete from public.frost_periods where owner=me;
 delete from public.frost_calendar where owner=me;
 delete from public.frost_tickets where owner=me;
 delete from public.frost_knockouts where attacker=me;
 insert into public.frost_personal_saves(owner,revision,progress,reset_at)
  values(me,1,
   '{"xp":0,"highestLevel":0,"counters":{},"levels":{},"achievements":{},"arsenal":{},"combo":0,"periods":{},"cursors":{}}'::jsonb,
   stamp)
  on conflict(owner) do update set revision=public.frost_personal_saves.revision+1,
   progress=excluded.progress,reset_at=excluded.reset_at;
 return public.frost_snapshot(me,(stamp at time zone 'UTC')::date)||jsonb_build_object('rivals',public.frost_rivals(me));
end $$;
revoke all on function public.frost_reset() from public,anon,authenticated;
grant execute on function public.frost_reset() to authenticated;
commit;




