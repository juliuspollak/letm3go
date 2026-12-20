begin;
alter table public.snow_rooms add column battle boolean not null default false;
alter table public.snow_players add column side text check(side in ('blue','red'));

-- Keep the original membership, rate limits and damage rules behind this entry point.
alter function public.snow_room(text,text,uuid) rename to snow_room_core;
alter function public.snow_split(text,integer,uuid[],boolean,text) rename to snow_split_core;
revoke all on function public.snow_room_core(text,text,uuid), public.snow_split_core(text,integer,uuid[],boolean,text) from public,anon,authenticated;

create function public.snow_room(p_action text,p_code text default '',p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.snow_rooms%rowtype;
 me uuid:=auth.uid();
 mine text;
 result jsonb;
 changed boolean:=false;
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 if p_action='battle' then
  result:=public.snow_room_core('create');
  update public.snow_rooms set battle=true where id=(result->>'id')::uuid returning * into r;
  update public.snow_players set side='blue' where room=r.id and player=me;
  p_action:='state';
  p_code:=r.code;
 elsif p_action='create' then
  return public.snow_room_core('create');
 else
  select * into r from public.snow_rooms where code=upper(trim(p_code)) for update;
  if not found or not r.battle then return public.snow_room_core(p_action,p_code,p_target); end if;
 end if;
 if p_action not in ('join','state') then
  perform public.snow_room_core('state',p_code);
  select side into mine from public.snow_players where room=r.id and player=me;
  if p_action in ('blue','red') then
   if r.starts is not null then raise exception 'Teams are locked.'; end if;
   if (select count(*) from public.snow_players where room=r.id and side=p_action and player<>me)>=3 then raise exception 'Side is full.'; end if;
   update public.snow_players set side=p_action where room=r.id and player=me;
   changed:=true;
  elsif p_action='start' then
   if exists(select 1 from public.snow_players where room=r.id and side is null)
      or (select count(distinct side) from public.snow_players where room=r.id)<>2 then
    raise exception 'Everyone must choose a side and both sides need players.';
   end if;
  elsif p_action='leave' and r.starts is not null then
   -- Forfeit without deleting the host's room or changing a completed result.
   if clock_timestamp()<r.starts+interval '60 seconds' and
      (select count(distinct side) from public.snow_players where room=r.id and life>0)=2 then
    update public.snow_players set life=0,shield=0 where room=r.id and player=me;
    changed:=true;
   else return null; end if;
  elsif p_action<>'leave' then
   if p_action not in ('hit','hit_ice','hit_perfect') or not exists(
    select 1 from public.snow_players where room=r.id and player=p_target and side<>mine and life>0
   ) then raise exception 'Choose a live opponent.'; end if;
  end if;
 end if;
 if changed then
  update public.snow_rooms set revision=revision+1 where id=r.id;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
   perform realtime.send('{}'::jsonb,'refresh','snow:'||r.id,true);
  end if;
  p_action:='state';
 end if;
 result:=public.snow_room_core(p_action,p_code,p_target);
 if result is null then return null; end if;
 return result||jsonb_build_object('battle',true,'players',(
  select jsonb_agg(item||jsonb_build_object('side',p.side) order by ord)
  from jsonb_array_elements(result->'players') with ordinality as j(item,ord)
  join public.snow_players p on p.room=r.id and p.player=(item->>'userId')::uuid));
end $$;

create function public.snow_split(p_code text,p_wave integer,p_targets uuid[],p_gift boolean,p_power text default 'snow')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.snow_rooms where code=upper(trim(p_code)) and battle for update) then
  raise exception 'Split shots unavailable in team battles.';
 end if;
 return public.snow_split_core(p_code,p_wave,p_targets,p_gift,p_power);
end $$;
revoke all on function public.snow_room(text,text,uuid),public.snow_split(text,integer,uuid[],boolean,text) from public,anon,authenticated;
grant execute on function public.snow_room(text,text,uuid),public.snow_split(text,integer,uuid[],boolean,text) to authenticated;

-- Authorize each pilot's own outbound stream and only fellow room members as readers.
create function public.snow_stream_allowed(topic text,sending boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.snow_players p join public.snow_rooms r on r.id=p.room
  join public.snow_players pilot on pilot.room=r.id
  where p.player=auth.uid() and r.battle and r.starts is not null and now()<r.starts+interval '60 seconds'
  and topic='pilot:'||r.id||':'||pilot.player and (not sending or pilot.player=p.player))
$$;
revoke all on function public.snow_stream_allowed(text,boolean) from public,anon;
grant execute on function public.snow_stream_allowed(text,boolean) to authenticated;
do $$
begin
 if to_regclass('realtime.messages') is not null then
  create policy snow_pilot_read on realtime.messages for select to authenticated
   using (extension='broadcast' and public.snow_stream_allowed((select realtime.topic()),false));
  create policy snow_pilot_send on realtime.messages for insert to authenticated
   with check (extension='broadcast' and public.snow_stream_allowed((select realtime.topic()),true));
 end if;
end $$;
commit;
