begin;
alter table public.snow_players add column last_mirror integer not null default -1;

-- Serialize a volley with ordinary throws on the same room lock.
create function public.snow_split(p_code text,p_wave integer,p_targets uuid[],p_gift boolean)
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
begin
 if me is null or not public.account_is_active() then raise exception 'Sign in to play.' using errcode='42501'; end if;
 select * into r from public.snow_rooms where code=upper(trim(p_code)) for update;
 select * into shooter from public.snow_players where room=r.id and player=me;
 if not found then raise exception 'Room closed or code invalid.' using errcode='42501'; end if;
 t:=clock_timestamp();
 elapsed:=extract(epoch from t-r.starts);
 -- Allow for the last shot's flight and transit, never beyond the match clock.
 if elapsed is null or elapsed>=60 or p_wave is null or p_wave not between 0 and 4
    or elapsed<p_wave*12 or elapsed>p_wave*12+8 or shooter.last_mirror>=p_wave then
  raise exception 'Mirror expired.';
 end if;
 if shooter.last_shot>t-interval '450 milliseconds' then raise exception 'Wait before throwing again.'; end if;
 if p_targets is null or p_gift is null or cardinality(p_targets)+p_gift::int not between 1 and 3
    or me=any(p_targets) then raise exception 'Invalid split shot.'; end if;
 select coalesce(array_agg(player) filter(where not shield),'{}'),count(*) filter(where shield)
 into scored,blocked from public.snow_players where room=r.id and player=any(p_targets);
 -- Reject duplicate, missing, null and out-of-room IDs before touching shields.
 if cardinality(scored)+blocked<>cardinality(p_targets) then raise exception 'Invalid targets.'; end if;
 if p_gift and shooter.gift_at>t-interval '8 seconds' then raise exception 'Next gift is on its way.'; end if;
 n:=cardinality(scored)+p_gift::int;
 bonus:=case n when 3 then 60 when 2 then 25 else 0 end;
 award:=cardinality(scored)*10+p_gift::int*50+bonus;
 update public.snow_players set shield=false where room=r.id and player=any(p_targets) and shield;
 update public.snow_players set points=points+award,last_shot=t,last_mirror=p_wave,
  shield=shield or p_gift,gift_at=case when p_gift then t else gift_at end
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
revoke all on function public.snow_split(text,integer,uuid[],boolean) from public,anon,authenticated;
grant execute on function public.snow_split(text,integer,uuid[],boolean) to authenticated;
commit;
