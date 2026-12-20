begin;
-- Existing shields start at full strength. Keep the boolean in the response
-- for older clients while exposing the remaining durability to new ones.
alter table public.snow_players alter column shield drop default;
alter table public.snow_players alter column shield type smallint
 using case when shield then 3 else 0 end;
alter table public.snow_players alter column shield set default 3,
 add column life smallint not null default 6 check (life between 0 and 6),
 add constraint snow_shield_range check (shield between 0 and 3);

create or replace function public.snow_room(p_action text,p_code text default '',p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 r public.snow_rooms%rowtype;
 player_row public.snow_players%rowtype;
 t timestamptz := clock_timestamp();
 award integer := 0;
 blocked boolean := false;
 changed boolean := false;
 damage integer := case when p_action in ('hit_perfect','lob_perfect') then 3
                        when p_action in ('hit_ice','lob_ice') then 2 else 1 end;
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
  elsif p_action in ('hit','gift','hit_ice','hit_perfect','lob','lob_ice','lob_perfect') then
   if player_row.life=0 then raise exception 'You are out.'; end if;
   if r.starts is null or t<r.starts or t>=r.starts+interval '60 seconds' then raise exception 'Round is not live.'; end if;
   if not exists(select 1 from public.snow_players where room=r.id and player<>me and life>0) then raise exception 'Match over.'; end if;
   if player_row.last_shot>t-interval '450 milliseconds' then raise exception 'Wait before throwing again.'; end if;
   if t-greatest(r.starts,player_row.last_shot)<(case damage when 3 then interval '2.4 seconds' when 2 then interval '1 second' else interval '0 seconds' end)
    then raise exception 'Charge the shot first.'; end if;
   -- The client detects contact. Only the server grants points and consumes shields.
   if p_action='gift' then
    if player_row.gift_at>t-interval '8 seconds' then raise exception 'Next gift is on its way.'; end if;
    award:=50;
    update public.snow_players set shield=3,gift_at=t where room=r.id and player=me;
   else
    if p_target is null or p_target=me then raise exception 'Choose an opponent.'; end if;
    select shield>0 and p_action not like 'lob%' into blocked
     from public.snow_players where room=r.id and player=p_target and life>0;
    if not found then raise exception 'Opponent left.'; end if;
    if blocked then
     update public.snow_players set shield=greatest(0,shield-damage) where room=r.id and player=p_target;
    else
     update public.snow_players set life=greatest(0,life-damage),
      shield=case when life<=damage then 0 else shield end where room=r.id and player=p_target;
     award:=10;
    end if;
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
    'points',points,'life',life,'shield',shield>0,'shieldHP',shield,'lastMirror',last_mirror,'giftAt',gift_at) order by joined,player) from public.snow_players where room=r.id));
end $$;
revoke all on function public.snow_room(text,text,uuid) from public,anon,authenticated;
grant execute on function public.snow_room(text,text,uuid) to authenticated;

-- Serialize a volley with ordinary throws on the same room lock.
drop function public.snow_split(text,integer,uuid[],boolean);
create function public.snow_split(p_code text,p_wave integer,p_targets uuid[],p_gift boolean,p_power text default 'snow')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 r public.snow_rooms%rowtype;
 shooter public.snow_players%rowtype;
 t timestamptz;
 elapsed numeric;
 scored uuid[];
 blocked integer;
 n integer;
 bonus integer;
 award integer;
 damage integer := case p_power when 'perfect' then 3 when 'ice' then 2 when 'snow' then 1 end;
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 select * into r from public.snow_rooms where code=upper(trim(p_code)) for update;
 select * into shooter from public.snow_players where room=r.id and player=me;
 if not found then raise exception 'Room closed or code invalid.' using errcode='42501'; end if;
 t:=clock_timestamp();
 if shooter.life=0 or damage is null then raise exception 'Invalid shot.'; end if;
 elapsed:=extract(epoch from t-r.starts);
 -- Allow for the last shot's flight and transit, never beyond the match clock.
 if elapsed is null or elapsed>=60 or p_wave is null or p_wave not between 0 and 4
    or elapsed<p_wave*12 or elapsed>p_wave*12+8 or shooter.last_mirror>=p_wave then
  raise exception 'Mirror expired.';
 end if;
 if not exists(select 1 from public.snow_players where room=r.id and player<>me and life>0) then raise exception 'Match over.'; end if;
 if shooter.last_shot>t-interval '450 milliseconds' then raise exception 'Wait before throwing again.'; end if;
   if t-greatest(r.starts,shooter.last_shot)<(case damage when 3 then interval '2.4 seconds' when 2 then interval '1 second' else interval '0 seconds' end)
    then raise exception 'Charge the shot first.'; end if;
 if p_targets is null or p_gift is null or cardinality(p_targets)+p_gift::int not between 1 and 3
    or me=any(p_targets) then raise exception 'Invalid split shot.'; end if;
 select coalesce(array_agg(player) filter(where shield=0),'{}'),count(*) filter(where shield>0)
 into scored,blocked from public.snow_players where room=r.id and player=any(p_targets) and life>0;
 -- Reject duplicate, missing, null and out-of-room IDs before touching shields.
 if cardinality(scored)+blocked<>cardinality(p_targets) then raise exception 'Invalid targets.'; end if;
 if p_gift and shooter.gift_at>t-interval '8 seconds' then raise exception 'Next gift is on its way.'; end if;
 n:=cardinality(scored)+p_gift::int;
 bonus:=case n when 3 then 60 when 2 then 25 else 0 end;
 award:=cardinality(scored)*10+p_gift::int*50+bonus;
 update public.snow_players set shield=greatest(0,shield-damage),
  life=case when shield>0 then life else greatest(0,life-damage) end
  where room=r.id and player=any(p_targets);
 update public.snow_players set points=points+award,last_shot=t,last_mirror=p_wave,
  shield=case when p_gift then 3 else shield end,gift_at=case when p_gift then t else gift_at end
  where room=r.id and player=me;
 update public.snow_rooms set revision=revision+1 where id=r.id;
 if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
  begin
   perform realtime.send('{}'::jsonb,'refresh','snow:'||r.id,true);
  exception when others then null;
  end;
 end if;
 return public.snow_room('state',r.code)||jsonb_build_object('award',award,'scored',scored,'blocked',blocked,'bonus',bonus);
end $$;
revoke all on function public.snow_split(text,integer,uuid[],boolean,text) from public,anon,authenticated;
grant execute on function public.snow_split(text,integer,uuid[],boolean,text) to authenticated;
commit;
