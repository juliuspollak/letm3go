-- A workout heartbeat refreshes activity only. The last GPS fix keeps its capture time.
begin;

alter table public.household_live_locations add column workout_status_at timestamptz, add column workout_running boolean not null default false;
alter table public.friend_presence_shares add column workout_status_at timestamptz, add column workout_running boolean not null default false;

create function public.publish_workout_heartbeat(
 p_token text,p_channel text,p_running boolean,p_observed_at timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_hash bytea; v_at timestamptz;
begin
 if p_token is null or length(p_token)<>64 or p_running is null or p_observed_at is null
  or p_observed_at<now()-interval '2 minutes' or p_observed_at>now()+interval '5 seconds' then return false; end if;
 v_hash:=sha256(convert_to(p_token,'UTF8'));
 v_at:=least(p_observed_at,now());
 if p_channel='household' then
  update public.household_live_locations l set workout_status_at=v_at,workout_running=p_running
   where l.enabled and l.publish_token_hash=v_hash and l.publish_token_expires_at>now()
    and (l.workout_status_at is null or l.workout_status_at<v_at or (workout_status_at=v_at and not p_running))
    and exists(select 1 from public.household_memberships m where m.user_id=l.user_id);
 elsif p_channel='friend' then
  update public.friend_presence_shares f set workout_status_at=v_at,workout_running=p_running
   where f.enabled and f.publish_token_hash=v_hash and f.publish_token_expires_at>now()
    and (f.workout_status_at is null or f.workout_status_at<v_at or (workout_status_at=v_at and not p_running));
 else
  return false;
 end if;
 return found;
end $$;
revoke all on function public.publish_workout_heartbeat(text,text,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.publish_workout_heartbeat(text,text,boolean,timestamptz) to anon,authenticated;

-- A disabled or replaced credential cannot carry its old workout into the next share.
create function public.clear_workout_on_sharing_change() returns trigger
language plpgsql set search_path='' as $$
begin
 if not new.enabled or new.publish_token_hash is distinct from old.publish_token_hash then
  new.workout_status_at:=null; new.workout_running:=false;
 end if;
 return new;
end $$;
revoke all on function public.clear_workout_on_sharing_change() from public,anon,authenticated;
create trigger clear_household_workout before update on public.household_live_locations
 for each row execute function public.clear_workout_on_sharing_change();
create trigger clear_friend_workout before update on public.friend_presence_shares
 for each row execute function public.clear_workout_on_sharing_change();

drop function if exists public.my_friend_locations();
create or replace function public.my_friend_locations()
returns table(user_id uuid,display_name text,latitude double precision,longitude double precision,updated_at timestamptz,place_name text,place_since timestamptz,activity text,workout_age double precision)
language sql security definer set search_path=public,pg_temp as $$
 select p.user_id,f.display_name::text,p.latitude,p.longitude,p.updated_at,p.place_name,p.place_since,
  case when p.workout_status_at is null and p.workout_at=p.updated_at and p.workout_at>now()-interval '2 minutes' then 'workout'::text end,
  case when p.workout_running and p.workout_status_at>now()-interval '2 minutes'
   then extract(epoch from now()-p.workout_status_at)::double precision end
 from public.my_friends() f join public.friend_presence_shares p on p.user_id=f.user_id
 where auth.uid() is not null and p.enabled and p.updated_at>now()-interval '24 hours' order by p.updated_at desc
$$;

revoke all on function public.my_friend_locations() from public,anon,authenticated;
grant execute on function public.my_friend_locations() to authenticated;

drop function if exists public.my_household_location_status();
create function public.my_household_location_status()
returns table(user_id uuid,display_name text,sharing_enabled boolean,
 latitude double precision,longitude double precision,accuracy_m double precision,
 speed_kmh double precision,location_at timestamptz,server_now timestamptz,arrived_at timestamptz,activity text,workout_age double precision)
language sql stable security definer set search_path='' as $$
 select member.user_id,
  public.person_display_name(member.user_id),
  coalesce(l.enabled,false),
  case when v.visible then l.latitude end,
  case when v.visible then l.longitude end,
  case when v.visible then l.accuracy_m end,
  case when v.visible then l.speed_kmh end,
  case when coalesce(l.enabled,false) and l.location_at>=greatest(me.joined_at,member.joined_at) then l.location_at end,
  now(),
  case when v.visible and public.live_location_arrival(l)>=greatest(me.joined_at,member.joined_at)
   then public.live_location_arrival(l) end,
  case when v.visible and (l.workout_status_at is null or l.activity is distinct from 'workout') then l.activity end,
  case when v.visible and l.workout_running and l.workout_status_at>=greatest(me.joined_at,member.joined_at)
   and l.workout_status_at>now()-interval '2 minutes' then extract(epoch from now()-l.workout_status_at)::double precision end
 from public.household_memberships me
 join public.household_memberships member on member.household_id=me.household_id and member.user_id<>me.user_id
 left join public.household_live_locations l on l.user_id=member.user_id
 cross join lateral (select coalesce(l.enabled,false) and l.latitude is not null and l.longitude is not null
  and l.location_at>now()-interval '24 hours'
  and l.location_at>=greatest(me.joined_at,member.joined_at) as visible) v
 where me.user_id=auth.uid()
 order by 2
$$;
revoke all on function public.my_household_location_status() from public,anon,authenticated;
grant execute on function public.my_household_location_status() to authenticated;
create or replace function public.signal_household_location() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_topic text;
begin
 if tg_op='UPDATE' and new.location_at is not distinct from old.location_at and new.enabled=old.enabled
    and new.workout_running=old.workout_running then return null; end if;
 if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then return null; end if;
 for v_topic in select 'household:'||m.household_id from public.household_memberships m where m.user_id=new.user_id loop
  begin
   perform realtime.send('{}'::jsonb,'location',v_topic,true);
  exception when others then null;
  end;
 end loop;
 return null;
end $$;
revoke all on function public.signal_household_location() from public,anon,authenticated;

commit;
