begin;
-- Inputs and short-lived projectiles are private to the simulation RPC.
alter table public.snow_players
 add column px float8 not null default 180, add column py float8 not null default 460,
 add column aim float8 not null default 0, add column charging timestamptz,
 add column frame_at timestamptz, add column confirmed_at timestamptz,
 add column resume_at timestamptz, add column receipt uuid, add column spare boolean not null default false;
create table public.snow_flights(
 id uuid primary key default gen_random_uuid(),
 room uuid not null references public.snow_rooms on delete cascade,
 pilot uuid not null, side text not null, x float8 not null,y float8 not null,
 dx float8 not null,held int not null, launched timestamptz not null
);
create index snow_flights_room on public.snow_flights(room,launched);
alter table public.snow_flights enable row level security;
revoke all on public.snow_flights from public,anon,authenticated;
-- No client broadcast can create a projectile.
do $$ begin
 if to_regclass('realtime.messages') is not null then
  drop policy if exists snow_pilot_send on realtime.messages;
  drop policy if exists snow_pilot_read on realtime.messages;
 end if;
end $$;
drop function public.snow_stream_allowed(text,boolean);
alter function public.snow_room(text,text,uuid) rename to snow_room_v1;
revoke all on function public.snow_room_v1(text,text,uuid) from public,anon,authenticated;

create function public.snow_room(p_action text,p_code text default '',p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.snow_rooms%rowtype;
 result jsonb;
begin
 if auth.uid() is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 if p_action='battle_v2' then return public.snow_room_v1('battle'); end if;
 if p_action='battle' then raise exception 'Update the app to play team battles.'; end if;
 if p_action='create' then return public.snow_room_v1('create'); end if;
 select * into r from public.snow_rooms where code=upper(trim(p_code)) for update;
 if not found then raise exception 'Room closed or code invalid.'; end if;
 if r.battle then
  if p_action='join' then
   -- Preserve the normal invitation checks. Raising rolls back any new seat.
   perform public.snow_room_v1('join',p_code);
   raise exception 'Update the app to join team battles.';
  end if;
  if p_action is null or p_action not in ('join_v2','state','blue','red','start','start_boost','leave') then
   raise exception 'Team hits are resolved by the server.';
  end if;
 end if;
 result:=public.snow_room_v1(case when p_action='join_v2' then 'join'
  when r.battle and p_action='start_boost' then 'start' else p_action end,p_code,p_target);
 if r.battle and p_action in ('start','start_boost') then
  with slots as (select player,row_number() over(partition by side order by joined,player) as n,
   count(*) over(partition by side) as size,count(*) over() as total from public.snow_players where room=r.id)
  update public.snow_players p set px=360.0*s.n/(s.size+1),
   spare=p_action='start_boost' and s.total=4 and s.size=1
   from slots s where p.room=r.id and p.player=s.player;
 end if;
 return result;
end $$;

create function public.snow_frame(p_room uuid,p_x float8,p_y float8,p_dx float8,p_input text,p_receipt uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 r public.snow_rooms%rowtype;
 m public.snow_players%rowtype;
 f public.snow_flights%rowtype;
 me uuid:=auth.uid();
 t timestamptz;
 valid boolean;
 elapsed float8;
 nx float8; ny float8; scale float8;
 x0 float8;y0 float8;vx float8;vy float8;u float8;speed float8;
 a float8;b float8; damage int;power int;
 changed boolean:=false;
 token uuid:=gen_random_uuid();
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 if p_x is null or p_y is null or p_dx is null or p_input is null or
    p_x not between 38 and 322 or p_y not between 365 and 520 or abs(p_dx)>1.6
    or p_input not in ('move','hold','fire') then raise exception 'Invalid input.'; end if;
 select * into r from public.snow_rooms where id=p_room and battle for update;
 t:=clock_timestamp();
 select * into m from public.snow_players where room=r.id and player=me;
 if not found or r.starts is null or t<r.starts or t>=r.starts+interval '60 seconds' then
  raise exception 'Round is not live.';
 end if;
 if m.frame_at>t-interval '45 milliseconds' then raise exception 'Frame too early.'; end if;
 valid:=coalesce(m.receipt=p_receipt and m.frame_at>t-interval '450 milliseconds',false);
 -- A lost response gets a fresh snapshot but cannot move, fire or take damage.
 -- A missing acknowledgement cannot indefinitely protect a live player.
 if (select count(distinct side) from public.snow_players where room=r.id and life>0)=2 then
  update public.snow_players set life=0,shield=0,charging=null where room=r.id and life>0
    and coalesce(confirmed_at,r.starts)<t-interval '8 seconds';
  changed:=found;
 end if;
 if m.life>0 and valid and (select count(distinct side) from public.snow_players where room=r.id and life>0)=2 then
  elapsed:=extract(epoch from t-m.frame_at)*1000;
  scale:=least(1,0.24*least(elapsed,350)/greatest(0.001,sqrt((p_x-m.px)^2+(p_y-m.py)^2)));
  nx:=m.px+(p_x-m.px)*scale;ny:=m.py+(p_y-m.py)*scale;
  if exists(select 1 from public.snow_players where room=r.id and player<>me and side=m.side and life>0
    and (px-nx)^2+(py-ny)^2<60^2) then nx:=m.px;ny:=m.py; end if;
  -- Intersect the shot against the defender's entire movement segment.
  -- Only test launches included in a previously acknowledged frame. The
  -- 300 ms launch cue gives the next frame time to reach the defender.
  for f in select * from public.snow_flights where room=r.id and side<>m.side
   and launched<=m.frame_at and launched>t-interval '2 seconds' order by launched loop
   speed:=0.37+f.held*0.00003;
   a:=greatest(0,extract(epoch from m.frame_at-f.launched)*1000-300);
   b:=greatest(0,extract(epoch from t-f.launched)*1000-300);
   if b=0 then continue; end if;
   x0:=f.x+f.dx*speed*a-m.px;y0:=600-f.y+speed*a-m.py;
   vx:=f.dx*speed*(b-a)-(nx-m.px);vy:=speed*(b-a)-(ny-m.py);
   u:=greatest(0,least(1,-(x0*vx+y0*vy)/greatest(.000001,vx*vx+vy*vy)));
   if (x0+u*vx)^2+(y0+u*vy)^2<=33^2 then
    delete from public.snow_flights where id=f.id;
    damage:=case when f.held>=2400 then 3 when f.held>=1000 then 2 else 1 end;
    if m.shield>0 then
     m.shield:=greatest(0,m.shield-damage);
     if m.shield=0 and m.spare then m.shield:=3;m.spare:=false;end if;
    else
     m.life:=greatest(0,m.life-damage);
     update public.snow_players set points=points+10 where room=r.id and player=f.pilot;
    end if;
    changed:=true;
    exit when m.life=0;
   end if;
  end loop;
  if p_input='fire' and m.life>0 and coalesce(m.resume_at,t)<=t and (m.last_shot is null or m.last_shot<=t-interval '500 milliseconds') then
   power:=least(3600,coalesce(floor(extract(epoch from t-m.charging)*1000),0));
   insert into public.snow_flights(room,pilot,side,x,y,dx,held,launched)
    values(r.id,me,m.side,nx,ny,p_dx,power,t);
   m.last_shot:=t;
  end if;
  update public.snow_players set px=nx,py=ny,aim=p_dx,life=m.life,shield=m.shield,spare=m.spare,
   charging=case when p_input='hold' and m.life>0 then coalesce(m.charging,t) end,
   last_shot=m.last_shot,confirmed_at=t where room=r.id and player=me;
 else
  -- After losing an established connection, require a full flight of
  -- continuous updates before allowing another shot.
  update public.snow_players set charging=null,
   resume_at=case when m.receipt is not null and m.life>0 then t+interval '2 seconds' else resume_at end
   where room=r.id and player=me;
 end if;
 update public.snow_players set frame_at=t,receipt=token where room=r.id and player=me;
 delete from public.snow_flights where room=r.id and launched<=t-interval '2 seconds';
 if changed then update public.snow_rooms set revision=revision+1 where id=r.id returning * into r;end if;
 return jsonb_build_object('receipt',token,'revision',r.revision,'accepted',valid,
  'recovering',coalesce(m.resume_at>t,false),
  'players',(select jsonb_agg(jsonb_build_object('userId',player,'x',px,'y',py,'dx',aim,
   'held',coalesce(extract(epoch from t-charging)*1000,0),'life',life,'shieldHP',shield,'spare',spare,
   'points',points,'online',coalesce(confirmed_at>t-interval '1 second',false))) from public.snow_players where room=r.id),
  'balls',coalesce((select jsonb_agg(jsonb_build_object('id',id,'x',x,'y',y,'dx',dx,'held',held,
    'side',side,'age',extract(epoch from t-launched)*1000)) from public.snow_flights where room=r.id),'[]'::jsonb));
end $$;
revoke all on function public.snow_room(text,text,uuid),public.snow_frame(uuid,float8,float8,float8,text,uuid) from public,anon,authenticated;
grant execute on function public.snow_room(text,text,uuid),public.snow_frame(uuid,float8,float8,float8,text,uuid) to authenticated;
commit;
