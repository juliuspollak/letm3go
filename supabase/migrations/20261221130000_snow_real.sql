begin;
alter table public.snow_rooms add column real_mode boolean not null default false;
alter table public.snow_players add column peer_key text, add column peer_ticket uuid,
 add column real_launch jsonb, add column real_fired timestamptz;
-- Keep existing clients on their own game protocols, including split shots.
alter function public.snow_room(text,text,uuid) rename to snow_room_modes;
alter function public.snow_split(text,integer,uuid[],boolean,text) rename to snow_split_modes;
revoke all on function public.snow_room_modes(text,text,uuid),public.snow_split_modes(text,integer,uuid[],boolean,text)
 from public,anon,authenticated;

create function public.snow_room(p_action text,p_code text default '',p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.snow_rooms where code=upper(trim(p_code)) and real_mode for update)
 then raise exception 'Open Real to join this room.';end if;
 return public.snow_room_modes(p_action,p_code,p_target);
end $$;
create function public.snow_split(p_code text,p_wave integer,p_targets uuid[],p_gift boolean,p_power text default 'snow')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.snow_rooms where code=upper(trim(p_code)) and real_mode for update)
 then raise exception 'Open Real to join this room.';end if;
 return public.snow_split_modes(p_code,p_wave,p_targets,p_gift,p_power);
end $$;

create function public.snow_real(p_action text,p_code text default '',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 r public.snow_rooms%rowtype;
 m public.snow_players%rowtype;
 other public.snow_players%rowtype;
 result jsonb;
 t timestamptz;
 k text:=p_data->>'key';
 shot uuid;
 held float8;
 dx float8;dy float8;dz float8;gap float8;flight float8;
 age float8;cx float8;cy float8;cz float8;
 ax float8;ay float8;az float8;
 damage int;blocked boolean;
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501';end if;
 if p_action is null or p_action not in ('create','join','state','start','leave','throw','impact') then
  raise exception 'Invalid Real action.';
 end if;
 if p_action in ('create','join') and (k is null or k !~ '^[A-Za-z0-9+/]{43}=$') then raise exception 'Missing phone key.';end if;
 if p_action='create' then
  result:=public.snow_room_core('create');
  update public.snow_rooms set real_mode=true where id=(result->>'id')::uuid returning * into r;
 else
  select * into r from public.snow_rooms where code=upper(trim(p_code)) and real_mode
   and created_at>now()-interval '30 minutes' for update;
  if not found then raise exception 'Room closed or code invalid. Use a Real room.';end if;
  select * into m from public.snow_players where room=r.id and player=me;
  if not found and p_action<>'join' then raise exception 'Room closed or code invalid.';end if;
  if p_action not in ('throw','impact') then
   result:=public.snow_room_core(p_action,r.code);
   if p_action='leave' then return null;end if;
  end if;
 end if;
 if p_action in ('create','join') then
  if r.starts is not null and m.peer_key is distinct from k then raise exception 'Rejoin on the original phone.';end if;
  update public.snow_players set peer_key=k,peer_ticket=gen_random_uuid()
   where room=r.id and player=me and peer_key is distinct from k;
 end if;
 if p_action in ('throw','impact') then
  t:=clock_timestamp();
  if r.starts is null or t<r.starts or t>=r.starts+interval '60 seconds' or m.life=0 then raise exception 'Round is not live.';end if;
  if p_action='throw' then
   held:=(p_data->>'held')::float8;
   dx:=(p_data->'delta'->>0)::float8;dy:=(p_data->'delta'->>1)::float8;dz:=(p_data->'delta'->>2)::float8;
   gap:=sqrt(dx*dx+dy*dy+dz*dz);
   if gap is null or gap not between .199 and 23.601 or held is null or held not between 0 and 3600 then raise exception 'Invalid launch.';end if;
   if m.real_fired>t-interval '400 milliseconds' or
      extract(epoch from t-greatest(r.starts,m.real_fired))*1000+120<held then raise exception 'Wait for the next throw.';end if;
   shot:=gen_random_uuid();
   update public.snow_players set real_fired=t,real_launch=jsonb_build_object('id',shot,'dx',dx,'dy',dy,'dz',dz,'held',held)
    where room=r.id and player=me;
   return jsonb_build_object('id',shot);
  end if;
  if m.real_launch is null or m.real_launch->>'id' is distinct from p_data->>'id' or t-m.real_fired>interval '4 seconds'
   then raise exception 'Throw expired.';end if;
  select * into other from public.snow_players where room=r.id and player=(p_data->>'target')::uuid
   and player<>me and life>0 and peer_ticket=(p_data->>'ticket')::uuid;
  if not found then raise exception 'Player is not paired.';end if;
  -- Recompute the ballistic arc and vertical capsule from relative metres.
  -- The phone supplies AR measurements, never damage, a lob flag or points.
  dx:=(m.real_launch->>'dx')::float8;dy:=(m.real_launch->>'dy')::float8;dz:=(m.real_launch->>'dz')::float8;
  held:=(m.real_launch->>'held')::float8;
  flight:=greatest(.12,least(1.6,sqrt(dx*dx+dy*dy+dz*dz)/(6+held/600)));
  age:=(p_data->>'age')::float8;
  cx:=(p_data->'center'->>0)::float8;cy:=(p_data->'center'->>1)::float8;cz:=(p_data->'center'->>2)::float8;
  if age is null or age not between 0 and flight+.001 or age>extract(epoch from t-m.real_fired)+.45
    or cx is null or cy is null or cz is null then raise exception 'Invalid contact.';end if;
  ax:=dx*age/flight-cx;ay:=dy*age/flight+3.2*age*(flight-age)-cy;az:=dz*age/flight-cz;
  if ax*ax+az*az+greatest(0,abs(ay)-.95)^2>.426^2 then raise exception 'Throw missed.';end if;
  damage:=case when held>=2400 then 3 when held>=1000 then 2 else 1 end;
  blocked:=other.shield>0 and not (dy/flight+3.2*flight-6.4*age < -0.4 and ay>=.342);
  update public.snow_players set shield=case when blocked then greatest(0,shield-damage) when life<=damage then 0 else shield end,
   life=case when blocked then life else greatest(0,life-damage) end where room=r.id and player=other.player;
  update public.snow_players set real_launch=null,points=points+case when blocked then 0 else 10 end where room=r.id and player=me;
  update public.snow_rooms set revision=revision+1 where id=r.id;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
   perform realtime.send('{}'::jsonb,'refresh','snow:'||r.id,true);
  end if;
  result:=public.snow_room_core('state',r.code)||jsonb_build_object('blocked',blocked,'award',case when blocked then 0 else 10 end);
 end if;
 return result||jsonb_build_object('ticket',(select peer_ticket from public.snow_players where room=r.id and player=me),
  'players',(select jsonb_agg(item||jsonb_build_object('peerKey',p.peer_key) order by ord)
  from jsonb_array_elements(result->'players') with ordinality as j(item,ord)
  join public.snow_players p on p.room=r.id and p.player=(item->>'userId')::uuid));
end $$;
revoke all on function public.snow_room(text,text,uuid),public.snow_split(text,integer,uuid[],boolean,text),public.snow_real(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.snow_room(text,text,uuid),public.snow_split(text,integer,uuid[],boolean,text),public.snow_real(text,text,jsonb) to authenticated;
commit;
