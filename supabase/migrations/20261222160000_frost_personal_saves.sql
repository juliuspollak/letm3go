-- Private campaign backups never contribute to verified family rankings.
begin;
create table public.frost_personal_saves (
 owner uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null check (revision > 0),
 progress jsonb not null check (jsonb_typeof(progress)='object' and octet_length(progress::text)<=128000)
);
alter table public.frost_personal_saves enable row level security;
revoke all on public.frost_personal_saves from public, anon, authenticated;
grant select, insert, update on public.frost_personal_saves to authenticated;
create policy own_campaign on public.frost_personal_saves for all to authenticated
 using (owner=(select auth.uid()) and (select public.account_is_active()))
 with check (owner=(select auth.uid()) and (select public.account_is_active()));
commit;
