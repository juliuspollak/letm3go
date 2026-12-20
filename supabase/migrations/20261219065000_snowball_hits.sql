begin;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
 'feedback_new','feedback_reply','feedback_status','segment_submitted','poke',
 'segment_completed','segment_pb','segment_record','segment_changed','segment_removed','household_joined','snowball'));

-- Only the signed-in player can initiate a hit. The client supplies no notification text or sender.
create function public.send_snowball(p_to uuid) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid := auth.uid();
begin
 if me is null or not public.account_is_active() or p_to is null or me=p_to then
  raise exception 'Choose a friend to play.' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('snowball:'||me,0));
 if not exists(select 1 from public.friend_connections where user_low=least(me,p_to) and user_high=greatest(me,p_to))
 and not exists(select 1 from public.household_memberships a join public.household_memberships b using(household_id)
                where a.user_id=me and b.user_id=p_to) then
  raise exception 'Friends and household only.' using errcode='42501';
 end if;
 if exists(select 1 from public.notifications where actor_id=me and recipient_id=p_to and kind='snowball' and created_at>now()-interval '1 minute')
 or (select count(*) from public.notifications where actor_id=me and kind='snowball' and created_at>now()-interval '1 hour')>=20 then
  raise exception 'Snowball cooldown' using errcode='P0001';
 end if;
 perform public.notify('snowball:'||gen_random_uuid(),p_to,me,'snowball','Snowball hit! ❄️',
   public.display_name_of(me)||' hit you with a snowball! Hold Record on Home to play.',
   jsonb_build_object('screen','home'));
end $$;
revoke all on function public.send_snowball(uuid) from public,anon,authenticated;
grant execute on function public.send_snowball(uuid) to authenticated;
create index notifications_snowball_sender on public.notifications(actor_id,created_at desc) where kind='snowball';
commit;
