-- Retires the Classic, Online, Team Battle and Real snowball modes. Letm3go now
-- ships Frost Siege alone, whose tables, RPCs and policies are untouched.
--
-- Dropped: every multiplayer room, fight and camera RPC, the private broadcast
-- topic policy, and the snowball notification RPC and its sender index.
-- Retained: snow_rooms, snow_players and snow_flights with their rows. They keep
-- RLS enabled, carry no policies and no grants, so no client can read or write
-- them; a later migration can drop them once the retained data is no longer
-- wanted. Existing notifications keep kind 'snowball', so that value stays in
-- notifications_kind_check.
--
-- Older installed clients still show the retired modes and call these RPCs. They
-- now receive the ordinary "function does not exist" error and their Play button
-- keeps opening Frost Siege, which talks only to the frost_* RPCs.
begin;
do $$
begin
 if to_regclass('realtime.messages') is not null then
  drop policy if exists snow_room_signals on realtime.messages;
  drop policy if exists snow_pilot_read on realtime.messages;
  drop policy if exists snow_pilot_send on realtime.messages;
 end if;
end $$;
drop function if exists public.snow_real(text,text,jsonb);
drop function if exists public.snow_frame(uuid,float8,float8,float8,text,uuid);
drop function if exists public.snow_split(text,integer,uuid[],boolean,text);
drop function if exists public.snow_room(text,text,uuid);
drop function if exists public.snow_split_modes(text,integer,uuid[],boolean,text);
drop function if exists public.snow_split_core(text,integer,uuid[],boolean,text);
drop function if exists public.snow_room_modes(text,text,uuid);
drop function if exists public.snow_room_v1(text,text,uuid);
drop function if exists public.snow_room_core(text,text,uuid);
drop function if exists public.can_read_snow_topic(text);
drop function if exists public.send_snowball(uuid);
drop index if exists public.notifications_snowball_sender;
commit;
