import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {beforeAll,afterAll,expect,it} from 'vitest';
// Retiring Classic, Online, Team Battle and Real snowball (20261223090000): the
// room RPCs and the private broadcast policy are gone, the room tables keep
// their rows but stay unreachable, and Frost Siege's own RPCs are untouched.
const db=new PGlite();
const ann='22222222-2222-4222-8222-222222222222',bob='33333333-3333-4333-8333-333333333333';
const room='99999999-9999-4999-8999-999999999999';
const legacy=[
 'public.snow_room(text,text,uuid)','public.snow_room_v1(text,text,uuid)',
 'public.snow_room_modes(text,text,uuid)','public.snow_room_core(text,text,uuid)',
 'public.snow_split(text,integer,uuid[],boolean,text)','public.snow_split_modes(text,integer,uuid[],boolean,text)',
 'public.snow_split_core(text,integer,uuid[],boolean,text)',
 'public.snow_real(text,text,jsonb)','public.snow_frame(uuid,float8,float8,float8,text,uuid)',
 'public.can_read_snow_topic(text)','public.send_snowball(uuid)',
];
async function as(role,user,sql){
 await db.exec(`reset role;set role ${role};select set_config('request.jwt.claim.sub','${user}',false);select set_config('request.jwt.claims','{}',false);`);
 return db.query(sql);
}
const registered=async signature=>(await db.query(`select to_regprocedure('${signature}') as found`)).rows[0].found;
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb not null default '{}');
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade);
 insert into auth.users(id) values('${ann}'),('${bob}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 grant usage on schema auth to anon,authenticated,service_role;
 grant execute on function auth.uid(),auth.jwt() to anon,authenticated,service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;`);
 for(const filename of (await readdir('supabase/migrations')).filter(x=>x.endsWith('.sql')).sort())
  await db.exec(await readFile('supabase/migrations/'+filename,'utf8'));
 // A room, a member and a throw left behind by the last installed multiplayer client.
 await db.exec(`reset role;
  insert into public.snow_rooms(id,code,host) values('${room}','OLD1','${ann}');
  insert into public.snow_players(room,player) values('${room}','${ann}');
  insert into public.snow_flights(room,pilot,side,x,y,dx,held,launched) values('${room}','${bob}','blue',180,460,0,100,now());`);
},90000);
afterAll(()=>db.close());

it('removes every retired RPC while keeping Frost Siege progress and submissions',async()=>{
 for(const signature of legacy) expect(await registered(signature)).toBeNull();
 for(const signature of ['public.frost_sync(uuid,text[],date)','public.frost_submission(uuid,uuid,timestamp with time zone,boolean)',
  'public.frost_profile_state()','public.frost_leaderboard()'])
  expect(await registered(signature)).not.toBeNull();
 const state=(await as('authenticated',ann,'select public.frost_profile_state() as state')).rows[0].state;
 expect(state.profile.revision).toBe(0);
});

it('keeps the retired room tables and their rows but denies every client access',async()=>{
 await db.exec('reset role');
 expect((await db.query('select count(*)::int as rows from public.snow_rooms')).rows[0].rows).toBe(1);
 expect((await db.query('select count(*)::int as rows from public.snow_players')).rows[0].rows).toBe(1);
 expect((await db.query('select count(*)::int as rows from public.snow_flights')).rows[0].rows).toBe(1);
 for(const table of ['snow_rooms','snow_players','snow_flights'])
  expect((await db.query(`select has_table_privilege('authenticated','public.${table}','select,insert,update,delete') as allowed`)).rows[0].allowed).toBe(false);
 await expect(as('authenticated',ann,'select * from public.snow_rooms')).rejects.toThrow(/permission denied/);
 await expect(as('authenticated',ann,`insert into public.snow_players(room,player) values('${room}','${bob}')`)).rejects.toThrow(/permission denied/);
 await expect(as('authenticated',ann,"select public.snow_room('create')")).rejects.toThrow(/does not exist/);
});

it('keeps previously sent snowball notifications readable',async()=>{
 await db.exec(`reset role;insert into public.notifications(event_key,recipient_id,actor_id,kind,title,body,created_at)
  values('retired-snow-check','${bob}','${ann}','snowball','Snowball hit','Ann hit you',now()-interval '1 day')`);
 const inbox=(await as('authenticated',bob,"select kind,title from public.notifications where kind='snowball'")).rows;
 expect(inbox).toEqual([{kind:'snowball',title:'Snowball hit'}]);
});
