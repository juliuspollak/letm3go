begin;

-- Short lived, private matches. Only the host's friends or household can use
-- the invitation code. All game writes are serialized on the room row.
create table public.snow_rooms (
 id uuid primary key default gen_random_uuid(),
 code text unique not null,
 host uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 starts timestamptz,
 revision integer not null default 0
);
create index snow_rooms_created on public.snow_rooms(created_at);
create table public.snow_players (
 room uuid not null references public.snow_rooms(id) on delete cascade,
 player uuid not null references auth.users(id) on delete cascade,
 joined timestamptz not null default now(),
 points integer not null default 0,
 shield boolean not null default false,
 last_shot timestamptz,
 gift_at timestamptz,
 primary key(room,player)
);
alter table public.snow_rooms enable row level security;
alter table public.snow_players enable row level security;
revoke all on public.snow_rooms,public.snow_players from public,anon,authenticated;

create function public.snow_room(p_action text,p_code text default '',p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 r public.snow_rooms%rowtype;
 player_row public.snow_players%rowtype;
 t timestamptz := clock_timestamp();
 award integer := 0;
 blocked boolean := false;
 changed boolean := false;
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 if p_action='create' then
  perform pg_advisory_xact_lock(hashtextextended('snow-room:'||me,0));
  delete from public.snow_rooms where created_at<t-interval '30 minutes';
  if (select count(*) from public.snow_rooms where host=me and (starts is null or starts+interval '60 seconds'>t))>=5 then
   raise exception 'Close an earlier room first.';
  end if;
  insert into public.snow_rooms(host,code) values(me,upper(left(gen_random_uuid()::text,6))) returning * into r;
  insert into public.snow_players(room,player) values(r.id,me);
 else
  select * into r from public.snow_rooms where code=upper(trim(p_code)) and created_at>t-interval '30 minutes' for update;
  if not found then raise exception 'Room closed or code invalid.'; end if;
  t:=clock_timestamp();
  select * into player_row from public.snow_players where room=r.id and player=me;
  if player_row.player is null then
   if p_action is distinct from 'join' or not (
    exists(select 1 from public.friend_connections where user_low=least(me,r.host) and user_high=greatest(me,r.host))
    or exists(select 1 from public.household_memberships a join public.household_memberships b using(household_id)
              where a.user_id=me and b.user_id=r.host)
   ) then raise exception 'Room closed or code invalid.' using errcode='42501'; end if;
   if r.starts is not null or r.created_at<t-interval '25 minutes' then raise exception 'Room no longer accepting players.'; end if;
   if (select count(*) from public.snow_players where room=r.id)>=4 then raise exception 'Room is full.'; end if;
   insert into public.snow_players(room,player) values(r.id,me);
   changed:=true;
  elsif p_action='leave' then
   -- Preserve everyone's final standings even if the host closes first.
   if t>=r.starts+interval '60 seconds' then return null; end if;
   if me=r.host then delete from public.snow_rooms where id=r.id;
   else
    delete from public.snow_players where room=r.id and player=me;
    update public.snow_rooms set revision=revision+1 where id=r.id;
   end if;
   return null;
  elsif p_action='start' then
   if me<>r.host or r.starts is not null or r.created_at<t-interval '25 minutes' then raise exception 'Cannot start this room.'; end if;
   if (select count(*) from public.snow_players where room=r.id)<2 then raise exception 'Waiting for another player.'; end if;
   update public.snow_rooms set starts=t+interval '3 seconds' where id=r.id returning * into r;
   changed:=true;
  elsif p_action in ('hit','gift') then
   if r.starts is null or t<r.starts or t>=r.starts+interval '60 seconds' then raise exception 'Round is not live.'; end if;
   if player_row.last_shot>t-interval '450 milliseconds' then raise exception 'Wait before throwing again.'; end if;
   -- The client detects contact. Only the server grants points and consumes shields.
   if p_action='gift' then
    if player_row.gift_at>t-interval '8 seconds' then raise exception 'Next gift is on its way.'; end if;
    award:=50;
    update public.snow_players set shield=true,gift_at=t where room=r.id and player=me;
   else
    if p_target is null or p_target=me then raise exception 'Choose an opponent.'; end if;
    select shield into blocked from public.snow_players where room=r.id and player=p_target;
    if not found then raise exception 'Opponent left.'; end if;
    if blocked then update public.snow_players set shield=false where room=r.id and player=p_target;
    else award:=10; end if;
   end if;
   update public.snow_players set points=points+award,last_shot=t where room=r.id and player=me;
   changed:=true;
  elsif p_action is null or p_action not in ('join','state') then raise exception 'Unknown action.'; end if;
 end if;
 if changed then
  update public.snow_rooms set revision=revision+1 where id=r.id returning * into r;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
   begin
    perform realtime.send('{}'::jsonb,'refresh','snow:'||r.id,true);
   exception when others then null;
   end;
  end if;
 end if;
 return jsonb_build_object('id',r.id,'code',r.code,'host',r.host,'me',me,'now',t,'starts',r.starts,
  'revision',r.revision,'award',award,'blocked',blocked,
  'players',(select jsonb_agg(jsonb_build_object('userId',player,'name',public.display_name_of(player),
    'points',points,'shield',shield,'giftAt',gift_at) order by joined,player) from public.snow_players where room=r.id));
end $$;
revoke all on function public.snow_room(text,text,uuid) from public,anon,authenticated;
grant execute on function public.snow_room(text,text,uuid) to authenticated;

create function public.can_read_snow_topic(topic text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.snow_players p join public.snow_rooms r on r.id=p.room
  where p.player=auth.uid() and topic='snow:'||r.id and r.created_at>now()-interval '30 minutes')
$$;
revoke all on function public.can_read_snow_topic(text) from public,anon,authenticated;
grant execute on function public.can_read_snow_topic(text) to authenticated;
do $$
begin
 if to_regclass('realtime.messages') is not null then
  create policy snow_room_signals on realtime.messages for select to authenticated
   using (extension='broadcast' and public.can_read_snow_topic((select realtime.topic())));
 end if;
end $$;
commit;
