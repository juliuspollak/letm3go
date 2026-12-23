-- Starting the campaign over is a server event. The reset clears the verified
-- profile, the verified runs, the mission periods, every outstanding
-- reservation and the private save slot in one transaction, and stamps the slot
-- so a device that was synced earlier can tell its campaign predates the reset.
begin;
alter table public.frost_personal_saves add column reset_at timestamptz;

-- Same projection as before, plus the reset stamp. Only the owner's own row is
-- read and the caller already enforces ownership for frost_sync and
-- frost_submission.
create or replace function public.frost_snapshot(me uuid,day date) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'profile',coalesce((select jsonb_build_object(
    'revision',revision,'xp',xp,'highestLevel',highest_level,'weapon',weapon,
    'levels',levels,'counters',counters,'achievements',achievements,'arsenal',arsenal,'combo',combo)
    from public.frost_profiles where owner=me),
    '{"revision":0,"xp":0,"highestLevel":0,"weapon":"slingshot","levels":{},"counters":{}}'::jsonb),
  'resetAt',(select reset_at from public.frost_personal_saves where owner=me),
  'periods',jsonb_strip_nulls(jsonb_build_object(
    'daily',(select progress from public.frost_calendar where owner=me and period=to_char(day,'YYYY-MM-DD')),
    'weekly',(select progress from public.frost_calendar where owner=me and period=to_char(day,'IYYY-"W"IW')))))
$$;

-- The revision only ever moves forward, so a device holding an older campaign
-- cannot mistake the cleared profile for a stale response and write its own
-- progress back. The save slot is replaced rather than deleted for the same
-- reason: an insert from another device would restart at revision 1.
create function public.frost_reset() returns jsonb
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
 insert into public.frost_personal_saves(owner,revision,progress,reset_at)
  values(me,1,
   '{"xp":0,"highestLevel":0,"counters":{},"levels":{},"achievements":{},"arsenal":{},"combo":0,"periods":{},"cursors":{}}'::jsonb,
   stamp)
  on conflict(owner) do update set revision=public.frost_personal_saves.revision+1,
   progress=excluded.progress,reset_at=excluded.reset_at;
 return public.frost_snapshot(me,(stamp at time zone 'UTC')::date);
end $$;

revoke all on function public.frost_reset() from public,anon,authenticated;
grant execute on function public.frost_reset() to authenticated;
commit;
