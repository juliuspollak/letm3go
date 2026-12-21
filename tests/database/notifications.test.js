import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {beforeAll,afterAll,describe,expect,it} from 'vitest';
// Notifications and pokes (20261123000000): who is told about what, the unread
// inbox behind the profile badge, and the push outbox drained by the Edge Function.
const db=new PGlite();
const admin='11111111-1111-4111-8111-111111111111',ann='22222222-2222-4222-8222-222222222222',bob='33333333-3333-4333-8333-333333333333',stranger='44444444-4444-4444-8444-444444444444',moderator='55555555-5555-4555-8555-555555555555';
const annSession='a0000000-0000-4000-8000-00000000000a',annDevice='d0000000-0000-4000-8000-00000000000d';
async function as(role,user,sql,claims='{}'){
 await db.exec(`reset role;set role ${role};select set_config('request.jwt.claim.sub','${user}',false);select set_config('request.jwt.claims','${claims}',false);`);
 return db.query(sql);
}
const inbox=async user=>(await as('authenticated',user,'select kind,title,body,route,actor_id from public.notifications where read_at is null order by id')).rows;
const clear=async user=>as('authenticated',user,'select public.mark_notifications_read()');
async function befriend(a,b){
 const code=(await as('authenticated',a,'select public.create_friend_invite() as code')).rows[0].code;
 await as('authenticated',b,`select public.accept_friend_invite('${code}')`);
}
const feedback=async(user,title)=>(await as('authenticated',user,`select id from public.submit_feedback(gen_random_uuid(),'bug','${title}','It broke')`)).rows[0].id;
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb not null default '{}');
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade);
 insert into auth.users(id) values('${admin}'),('${ann}'),('${bob}'),('${stranger}'),('${moderator}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 grant usage on schema auth to anon,authenticated,service_role;
 grant execute on function auth.uid(),auth.jwt() to anon,authenticated,service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
 -- Stand-ins for Supabase Vault and pg_net: calls are recorded, not sent.
 create schema vault;create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
 create schema net;create table net.calls(id serial primary key,url text,body jsonb,headers jsonb);create table net.fail(on_ boolean);
 create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language plpgsql as $$
  begin if exists(select 1 from net.fail where on_) then raise exception 'network down'; end if;
  insert into net.calls(url,body,headers) values(url,body,headers); return currval('net.calls_id_seq'); end $$;`);
 for(const filename of (await readdir('supabase/migrations')).filter(x=>x.endsWith('.sql')).sort())
  await db.exec(await readFile('supabase/migrations/'+filename,'utf8'));
 await db.exec(`reset role;insert into public.profiles(id,display_name) values('${ann}','Ann'),('${bob}','Bob'),('${admin}','Julius') on conflict (id) do update set display_name=excluded.display_name;
  insert into public.app_admins(user_id) values('${admin}');insert into public.moderators(user_id) values('${moderator}');
  insert into auth.sessions(id,user_id) values('${annSession}','${ann}');`);
 await befriend(ann,bob);
},90000);
afterAll(()=>db.close());

it('new feedback notifies every admin, never the sender, and a sender reply notifies admins again',async()=>{
 const id=await feedback(ann,'Map crash');
 expect(await inbox(admin)).toEqual([expect.objectContaining({kind:'feedback_new',title:'New feedback',body:'Ann: Map crash',route:{screen:'feedback',id},actor_id:ann})]);
 expect(await inbox(ann)).toEqual([]);
 await clear(admin);
 await as('authenticated',ann,`select public.add_feedback_message('${id}','Still crashing')`);
 expect(await inbox(admin)).toEqual([expect.objectContaining({kind:'feedback_new',title:'New feedback reply',body:'Ann: Still crashing'})]);
 await clear(admin);
});

it('a staff reply and resolving the ticket notify the sender',async()=>{
 const id=await feedback(ann,'Slow list');await clear(admin);
 await as('authenticated',admin,`select public.admin_reply_feedback('${id}','Fixed in the next build')`);
 await as('authenticated',admin,`select public.admin_set_feedback_status('${id}','resolved')`);
 const rows=await inbox(ann);
 expect(rows.map(row=>[row.kind,row.title])).toEqual([['feedback_reply','Reply to your feedback'],['feedback_status','Your feedback was resolved']]);
 expect(rows[0].body).toBe('Fixed in the next build');
 expect(await inbox(admin)).toEqual([]);
 await clear(ann);
});

it('a published segment needs no review, while a submitted trail still notifies moderators and admins',async()=>{
 const geometry=JSON.stringify(Array.from({length:10},(_,i)=>[-34+i*0.0001,151]));
 await as('authenticated',ann,`select public.create_mtb_segment(p_client_id=>'e0000000-0000-4000-8000-000000000001',p_name=>'Warilla descent',p_geometry=>'${geometry}'::jsonb,p_distance_meters=>100)`);
 for(const reviewer of [admin,moderator])expect(await inbox(reviewer)).toEqual([]);
 expect((await as('authenticated',admin,'select count(*)::int n from public.mtb_moderation_queue()')).rows[0].n).toBe(0);
 const trail=(await as('authenticated',ann,`select public.create_mtb_trail('Warilla loop','${geometry}'::jsonb) as id`)).rows[0].id;
 await as('authenticated',ann,`select public.submit_mtb('trail','${trail}')`);
 for(const reviewer of [admin,moderator])expect(await inbox(reviewer)).toEqual([expect.objectContaining({kind:'segment_submitted',title:'New trail to review',body:'Warilla loop · Ann',route:{screen:'review'}})]);
 await clear(admin);await clear(moderator);
});

it('pokes reach friends only, are rate limited, and never reach strangers',async()=>{
 const message=(await as('authenticated',ann,`select public.send_poke('${bob}') as m`)).rows[0].m;
 expect(message).toMatch(/^Ann /);
 expect(await inbox(bob)).toEqual([expect.objectContaining({kind:'poke',title:'Poke',body:message,route:{screen:'home',from:ann}})]);
 await expect(as('authenticated',ann,`select public.send_poke('${bob}')`)).rejects.toThrow(/in a minute/);
 await expect(as('authenticated',ann,`select public.send_poke('${stranger}')`)).rejects.toThrow(/friends and household/);
 await expect(as('authenticated',ann,`select public.send_poke('${ann}')`)).rejects.toThrow(/Choose someone/);
 await expect(as('anon','',`select public.send_poke('${bob}')`)).rejects.toThrow();
});

it('the inbox is private, and marking read clears only the chosen kinds',async()=>{
 expect((await as('authenticated',ann,`select count(*)::int n from public.notifications where recipient_id<>'${ann}'`)).rows[0].n).toBe(0);
 await expect(as('authenticated',bob,`insert into public.notifications(event_key,recipient_id,kind,title,body) values('x:1','${bob}','poke','Fake','Fake')`)).rejects.toThrow();
 await expect(as('authenticated',bob,`select public.notify('x:2','${bob}',null,'poke','Fake','Fake')`)).rejects.toThrow();
 await feedback(ann,'Another');
 expect((await as('authenticated',admin,`select public.mark_notifications_read(array['poke']) as n`)).rows[0].n).toBe(0);
 expect((await inbox(admin)).length).toBe(1);
 await clear(admin);expect(await inbox(admin)).toEqual([]);
});

it('push fans out to a signed-in device once, carries the unread badge, and forgets dead tokens',async()=>{
 await expect(as('authenticated',ann,'select * from public.claim_push_deliveries(10)')).rejects.toThrow();
 await as('authenticated',ann,`select public.register_push_device('${annDevice}','${'a'.repeat(64)}','production','${ann}')`,`{"session_id":"${annSession}"}`);
 // What Ann already read in the app is never pushed afterwards.
 expect((await as('service_role','','select * from public.claim_push_deliveries(10)')).rows).toEqual([]);
 await as('authenticated',bob,`select public.send_poke('${ann}')`);
 const claimed=(await as('service_role','','select * from public.claim_push_deliveries(10)')).rows;
 expect(claimed).toEqual([expect.objectContaining({kind:'poke',apns_token:'a'.repeat(64),environment:'production',badge:1})]);
 expect((await as('service_role','','select * from public.claim_push_deliveries(10)')).rows).toEqual([]);
 expect((await as('service_role','',`select public.finish_push_delivery(${claimed[0].delivery_id},'${claimed[0].claim_token}','sent',200,'Success') as s`)).rows[0].s).toBe('sent');
 // A second finish with the same claim is stale and changes nothing.
 expect((await as('service_role','',`select public.finish_push_delivery(${claimed[0].delivery_id},'${claimed[0].claim_token}','failed',400,'x') as s`)).rows[0].s).toBeNull();
 await db.exec(`reset role;delete from public.pokes`);
 await as('authenticated',bob,`select public.send_poke('${ann}')`);
 const next=(await as('service_role','','select * from public.claim_push_deliveries(10)')).rows[0];
 expect(next.badge).toBe(2);
 await as('service_role','',`select public.finish_push_delivery(${next.delivery_id},'${next.claim_token}','invalid_token',410,'Unregistered')`);
 expect((await as('service_role','','select count(*)::int n from public.push_devices')).rows[0].n).toBe(0);
});

it('a device whose session ended receives nothing',async()=>{
 await as('authenticated',ann,`select public.register_push_device('${annDevice}','${'b'.repeat(64)}','production','${ann}')`,`{"session_id":"${annSession}"}`);
 await db.exec(`reset role;delete from auth.sessions where id='${annSession}';delete from public.pokes`);
 await as('authenticated',bob,`select public.send_poke('${ann}')`);
 expect((await as('service_role','','select * from public.claim_push_deliveries(10)')).rows).toEqual([]);
});

describe('push delivery lifecycle',()=>{
 const bobSession='b0000000-0000-4000-8000-00000000000b',bobSession2='b0000000-0000-4000-8000-00000000000c';
 const phone='d1000000-0000-4000-8000-000000000001',ipad='d1000000-0000-4000-8000-000000000002';
 const register=(user,session,installation,token)=>as('authenticated',user,`select public.register_push_device('${installation}','${token}','production','${user}')`,`{"session_id":"${session}"}`);
 const claim=async()=>(await as('service_role','','select * from public.claim_push_deliveries(50)')).rows;
 const finish=(row,status)=>as('service_role','',`select public.finish_push_delivery(${row.delivery_id},'${row.claim_token}','${status}',0,'test') as s`);
 const poke=async(from,to)=>{await db.exec('reset role;delete from public.pokes');await as('authenticated',from,`select public.send_poke('${to}')`);};
 beforeAll(async()=>{
  await db.exec(`reset role;delete from public.push_devices;insert into auth.sessions(id,user_id) values('${bobSession}','${bob}'),('${bobSession2}','${bob}'),('${annSession}','${ann}') on conflict do nothing`);
  await as('authenticated',bob,'select public.mark_notifications_read()');
 });
 it('fans one notification out to every signed-in device of the recipient, and only theirs',async()=>{
  await register(bob,bobSession,phone,'1'.repeat(64));await register(bob,bobSession2,ipad,'2'.repeat(64));
  await poke(ann,bob);
  const rows=await claim();
  expect(rows.map(row=>row.apns_token).sort()).toEqual(['1'.repeat(64),'2'.repeat(64)]);
  expect(new Set(rows.map(row=>row.notification_id)).size).toBe(1);
  for(const row of rows)await finish(row,'sent');
  await as('authenticated',bob,'select public.mark_notifications_read()');
 });
 it('switching account on one phone moves the device: the previous user gets nothing there',async()=>{
  await register(ann,annSession,phone,'1'.repeat(64));
  expect((await as('service_role','',`select owner_id from public.push_devices where installation_id='${phone}'`)).rows[0].owner_id).toBe(ann);
  await poke(ann,bob);
  expect((await claim()).map(row=>row.apns_token)).toEqual(['2'.repeat(64)]);
  await db.exec(`reset role;update public.notification_deliveries set status='sent',claim_token=null,lease_expires_at=null where status='sending'`);
  await as('authenticated',bob,'select public.mark_notifications_read()');
 });
 it('a temporary failure is retried with backoff and gives up after five attempts',async()=>{
  await poke(ann,bob);
  let [row]=await claim();
  for(let attempt=1;attempt<=5;attempt++){
   expect((await finish(row,'retry')).rows[0].s).toBe(attempt<5?'retry':'failed');
   if(attempt<5){
    expect(await claim()).toEqual([]); // backoff: not claimable straight away
    await db.exec(`reset role;update public.notification_deliveries set next_attempt_at=now() where id=${row.delivery_id}`);
    [row]=await claim();expect(row.delivery_id).toBeDefined();
   }
  }
  await db.exec(`reset role;update public.notification_deliveries set next_attempt_at=now() where id=${row.delivery_id}`);
  expect(await claim()).toEqual([]);
  await as('authenticated',bob,'select public.mark_notifications_read()');
 });
 it('a notification older than a day is never pushed',async()=>{
  await poke(ann,bob);
  await db.exec(`reset role;update public.notifications set created_at=now()-interval '25 hours' where push_processed_at is null`);
  expect(await claim()).toEqual([]);
 });
 it('a stuck send whose lease expired is reclaimed once, not duplicated',async()=>{
  await poke(ann,bob);
  const [row]=await claim();
  expect(await claim()).toEqual([]);
  await db.exec(`reset role;update public.notification_deliveries set lease_expires_at=now()-interval '1 second' where id=${row.delivery_id}`);
  const again=await claim();
  expect(again.map(r=>r.delivery_id)).toEqual([row.delivery_id]);
  expect(again[0].claim_token).not.toBe(row.claim_token);
  expect((await finish(row,'sent')).rows[0].s).toBeNull(); // the stale claim cannot complete it
 });
});

describe('server-side dispatch (20261124000000): pushes go out while every app is closed',()=>{
 const sql=async q=>{await db.exec('reset role');return db.query(q);};
 const calls=async()=>(await sql('select url,headers from net.calls order by id')).rows;
 const reset=()=>db.exec('reset role;delete from net.calls;delete from net.fail;delete from public.pokes');
 it('does nothing until the worker URL and secret are in Vault',async()=>{
  await reset();
  await as('authenticated',ann,`select public.send_poke('${bob}')`);
  expect(await calls()).toEqual([]);
 });
 it('one poke calls the worker once, with the secret, straight from the database',async()=>{
  await db.exec(`reset role;insert into vault.decrypted_secrets values('push_worker_url','https://example.supabase.co/functions/v1/send-push-notifications'),('push_worker_secret','s3cret') on conflict do nothing`);
  await reset();
  await as('authenticated',ann,`select public.send_poke('${bob}')`);
  expect(await calls()).toEqual([{url:'https://example.supabase.co/functions/v1/send-push-notifications',headers:{'Content-Type':'application/json',Authorization:'Bearer s3cret'}}]);
 });
 it('feedback to several admins is one statement and one worker call',async()=>{
  await db.exec(`reset role;insert into public.app_admins(user_id) values('${moderator}') on conflict do nothing`);
  await reset();
  await feedback(ann,'Two admins');
  expect((await sql(`select count(*)::int n from public.notifications where kind='feedback_new' and push_processed_at is null`)).rows[0].n).toBeGreaterThanOrEqual(2);
  expect(await calls()).toHaveLength(1);
 });
 it('a failed dispatch never undoes the poke; the recovery check picks it up',async()=>{
  await reset();await db.exec('insert into net.fail values(true)');
  await as('authenticated',ann,`select public.send_poke('${bob}')`);
  expect((await sql(`select count(*)::int n from public.pokes`)).rows[0].n).toBe(1);
  expect(await calls()).toEqual([]);
  await db.exec('delete from net.fail');
  expect((await sql('select public.dispatch_due_pushes() as due')).rows[0].due).toBe(true);
  expect(await calls()).toHaveLength(1);
 });
 it('the recovery check makes no request when nothing is due',async()=>{
  await db.exec(`reset role;update public.notifications set push_processed_at=now() where push_processed_at is null;update public.notification_deliveries set status='sent',claim_token=null,lease_expires_at=null where status<>'sent'`);
  await reset();
  expect((await sql('select public.dispatch_due_pushes() as due')).rows[0].due).toBe(false);
  expect(await calls()).toEqual([]);
 });
 it('only the database can dispatch',async()=>{
  for(const role of ['anon','authenticated'])await expect(as(role,ann,'select public.dispatch_push()')).rejects.toThrow();
  await expect(as('authenticated',ann,'select public.dispatch_due_pushes()')).rejects.toThrow();
 });
 it('fan-out marks only the batch it actually fanned out; the rest stay queued and due',async()=>{
  await db.exec(`reset role;update public.notifications set push_processed_at=now() where push_processed_at is null;
   insert into public.notifications(event_key,recipient_id,kind,title,body) select 'bulk:'||g,'${bob}','poke','Poke','Hi' from generate_series(1,501) g`);
  await db.exec('reset role');await db.query('select * from public.claim_push_deliveries(1)');
  expect((await sql(`select count(*)::int n from public.notifications where push_processed_at is null`)).rows[0].n).toBe(1);
  expect((await sql('select public.dispatch_due_pushes() as due')).rows[0].due).toBe(true);
  await db.exec(`reset role;update public.notifications set read_at=now() where event_key like 'bulk:%'`);
 });
 it('app roles cannot read the pg_net queue (where the worker secret waits) or call it; dispatch still works',async()=>{
  for(const role of ['anon','authenticated']){
   await expect(as(role,ann,'select * from net.calls')).rejects.toThrow();
   await expect(as(role,ann,`select net.http_post('https://example.com','{}'::jsonb,'{}'::jsonb,1)`)).rejects.toThrow();
  }
  // ...while the database's own dispatch still works.
  await reset();
  await as('authenticated',ann,`select public.send_poke('${bob}')`);
  expect(await calls()).toHaveLength(1);
 });
});


it('welcomes someone who joins through either invitation path to existing members only',async()=>{
 await as('authenticated',ann,"select * from public.create_household('Family')");
 const joined=async user=>(await inbox(user)).filter(note=>note.kind==='household_joined');
 expect(await joined(ann)).toEqual([]);
 const modern=(await as('authenticated',ann,'select public.create_household_friend_invite() as code')).rows[0].code;
 await as('authenticated',bob,`select public.accept_friend_invite('${modern}')`);
 await expect(as('authenticated',bob,`select public.accept_friend_invite('${modern}')`)).rejects.toThrow();
 expect(await joined(ann)).toEqual([{
  kind:'household_joined',title:'Your household has a new member',body:'Bob joined your household. Say hello! 👋',route:{screen:'household'},actor_id:bob,
 }]);
 expect(await joined(bob)).toEqual([]);
 const legacy=(await as('authenticated',ann,'select public.invite_to_household() as code')).rows[0].code;
 await as('authenticated',moderator,`select * from public.accept_household_invitation('${legacy}')`);
 expect((await joined(ann)).map(note=>note.actor_id)).toEqual([bob,moderator]);
 expect((await joined(bob)).map(note=>note.actor_id)).toEqual([moderator]);
 expect(await joined(moderator)).toEqual([]);
 expect(await joined(stranger)).toEqual([]);
});

it('snowball hits only notify a connected player once per cooldown',async()=>{
 const hit=id=>as('authenticated',ann,`select public.send_snowball('${id}')`);
 await expect(hit(ann)).rejects.toThrow();
 await expect(hit(stranger)).rejects.toThrow();
 await hit(bob);
 await expect(hit(bob)).rejects.toThrow(/cooldown/);
 expect((await inbox(bob)).filter(row=>row.kind==='snowball')).toEqual([
  expect.objectContaining({actor_id:ann,body:expect.stringContaining('Ann hit you'),route:{screen:'home'}})
 ]);
});

it('runs a private timed match with server scores, gift cooldowns and three-hit shields',async()=>{
 const room=async(user,action,code='',target=null)=>(await as('authenticated',user,
  `select public.snow_room('${action}','${code}',${target?"'"+target+"'":'null'}) as game`)).rows[0].game;
 const {code,id}=await room(ann,'create');
 await expect(room(stranger,'join',code)).rejects.toThrow(/invalid/);
 await expect(room(bob,'state',code)).rejects.toThrow();
 await expect(room(ann,'start',code)).rejects.toThrow(/Waiting/);
 expect((await room(bob,'join',code)).players.map(p=>p.shieldHP)).toEqual([3,3]);
 expect((await room(bob,'join',code)).players).toHaveLength(2);
 await expect(room(bob,'start',code)).rejects.toThrow();
 await expect(as('authenticated',ann,'update public.snow_players set points=200')).rejects.toThrow();
 await room(ann,'start',code);
 await expect(room(bob,'hit',code,ann)).rejects.toThrow(/live/);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '1 second' where id='${id}'`);
 await expect(room(ann,'hit',code,stranger)).rejects.toThrow();
 const gift=await room(bob,'gift',code);
 expect(gift.players.find(p=>p.userId===bob)).toMatchObject({points:50,shield:true,shieldHP:3});
 for(const hp of [2,1,0]){
  const impact=await room(ann,'hit',code,bob);
  expect(impact).toMatchObject({award:0,blocked:true});
  expect(impact.players.find(p=>p.userId===bob)).toMatchObject({shieldHP:hp,shield:hp>0});
  await db.exec(`reset role;update public.snow_players set last_shot=null where room='${id}'`);
 }
 await expect(room(bob,'gift',code)).rejects.toThrow(/gift/);
 expect(await room(ann,'hit',code,bob)).toMatchObject({award:10,blocked:false});
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '65 seconds' where id='${id}'`);
 await expect(room(ann,'hit',code,bob)).rejects.toThrow(/live/);
 await room(ann,'leave',code);
 expect((await room(bob,'state',code)).players).toHaveLength(2);
 const lobby=await room(ann,'create');
 await room(bob,'join',lobby.code);
 await room(ann,'leave',lobby.code);
 await expect(room(bob,'state',lobby.code)).rejects.toThrow();
});

it('limits a room to four unique players and checks private signal membership',async()=>{
 for(const player of [admin,moderator,stranger])await befriend(ann,player);
 const {code,id}=(await as('authenticated',ann,"select public.snow_room('create') as game")).rows[0].game;
 const join=async player=>(await as('authenticated',player,`select public.snow_room('join','${code}') as game`)).rows[0].game;
 const signal=async player=>(await as('authenticated',player,`select public.can_read_snow_topic('snow:${id}') as allowed`)).rows[0].allowed;
 expect(await signal(admin)).toBe(false);
 await join(admin);await join(bob);
 expect((await join(moderator)).players).toHaveLength(4);
 expect((await join(admin)).players).toHaveLength(4);
 expect(await signal(admin)).toBe(true);
 await expect(join(stranger)).rejects.toThrow(/full/);
 expect(await signal(stranger)).toBe(false);
 await as('authenticated',admin,`select public.snow_room('leave','${code}')`);
 expect(await signal(admin)).toBe(false);
 expect((await join(stranger)).players).toHaveLength(4);
 await as('authenticated',ann,`select public.snow_room('leave','${code}')`);
});

it('scores a mirror volley atomically and limits the shooter to one split per window',async()=>{
 const {code,id}=(await as('authenticated',ann,"select public.snow_room('create') as game")).rows[0].game;
 for(const user of [bob,admin,moderator]){
  const linked=(await as('authenticated',ann,`select user_id from public.my_friends() where user_id='${user}'`)).rows.length;
  if(!linked)await befriend(ann,user);
  await as('authenticated',user,`select public.snow_room('join','${code}')`);
 }
 const split=async(ids,gift=false,wave=0,user=ann)=>(await as('authenticated',user,
  `select public.snow_split('${code}',${wave},'{${ids.join(',')}}'::uuid[],${gift}) as game`)).rows[0].game;
 await expect(split([bob,admin])).rejects.toThrow(/expired/);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '1 second' where id='${id}'`);
 await expect(split([bob,admin],false,0,stranger)).rejects.toThrow(/invalid/);
 await expect(split([bob,bob])).rejects.toThrow(/targets/);
 await expect(split([bob,stranger])).rejects.toThrow(/targets/);
 await expect(split([ann,bob])).rejects.toThrow(/Invalid/);
 await expect(split([bob,admin,moderator],true)).rejects.toThrow(/Invalid/);
 await expect(split([bob],false,1)).rejects.toThrow(/expired/);
 await as('authenticated',bob,`select public.snow_room('gift','${code}')`);
 // Two exposed targets and one guarded target in the same volley.
 await db.exec(`reset role;update public.snow_players set shield=0 where room='${id}' and player in ('${admin}','${moderator}')`);
 const result=await split([bob,admin,moderator]);
 expect(result).toMatchObject({award:45,bonus:25,blocked:1});
 expect(result.scored.sort()).toEqual([admin,moderator].sort());
 expect(result.players.find(p=>p.userId===bob)).toMatchObject({shield:true,shieldHP:2});
 await expect(split([bob])).rejects.toThrow(/expired/);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '13 seconds' where id='${id}';update public.snow_players set last_shot=null where room='${id}'`);
 const triple=await split([admin,moderator],true,1);
 expect(triple).toMatchObject({award:130,bonus:60,blocked:0});
 expect(triple.players.find(p=>p.userId===ann)).toMatchObject({points:175,shield:true,shieldHP:3});
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '25 seconds' where id='${id}';update public.snow_players set last_shot=null,gift_at=null where room='${id}'`);
 const refresh=await split([admin],true,2,bob);
 expect(refresh.players.find(p=>p.userId===bob)).toMatchObject({shieldHP:3});
 const charged=async power=>(await as('authenticated',ann,
  `select public.snow_split('${code}',2,'{${bob},${moderator}}'::uuid[],false,'${power}') as game`)).rows[0].game;
 await expect(charged('invalid')).rejects.toThrow(/Invalid shot/);
 const impact=await charged('ice');
 expect(impact.players.find(p=>p.userId===bob)).toMatchObject({shieldHP:1,life:6});
 expect(impact.players.find(p=>p.userId===moderator)).toMatchObject({life:2});
 await as('authenticated',ann,`select public.snow_room('leave','${code}')`);
});

it('resolves charged frontal hits, rear hits, and elimination in a shared room',async()=>{
 const play=async(user,action,code='',target=null)=>(await as('authenticated',user,
  `select public.snow_room('${action}','${code}',${target?"'"+target+"'":'null'}) as game`)).rows[0].game;
 const {code,id}=await play(ann,'create');
 await play(bob,'join',code);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '1 second' where id='${id}'`);
 await play(bob,'gift',code);
 const fire=async action=>{
  await db.exec(`reset role;update public.snow_players set last_shot=null where room='${id}'`);
  return (await play(ann,action,code,bob)).players.find(p=>p.userId===bob);
 };
 await expect(fire('hit_perfect')).rejects.toThrow(/Charge/);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '5 seconds' where id='${id}'`);
 expect(await fire('hit_ice')).toMatchObject({life:6,shieldHP:1});
 await db.exec(`reset role;update public.snow_players set last_shot=now()-interval '1 second' where room='${id}'`);
 await expect(play(ann,'lob_perfect',code,bob)).rejects.toThrow(/Charge/);
 expect(await fire('lob_perfect')).toMatchObject({life:3,shieldHP:1});
 expect(await fire('hit_perfect')).toMatchObject({life:3,shieldHP:0});
 expect(await fire('hit_perfect')).toMatchObject({life:0,shieldHP:0});
 await expect(play(bob,'hit',code,ann)).rejects.toThrow(/out/);
 await expect(fire('gift')).rejects.toThrow(/over/);
});

it('locks uneven teams, requires current clients and prevents friendly fire and post-win shots',async()=>{
 const play=async(user,action,code='',target=null)=>(await as('authenticated',user,
  `select public.snow_room('${action}','${code}',${target?"'"+target+"'":'null'}) as game`)).rows[0].game;
 const {code,id,battle}=await play(ann,'battle_v2');
 expect(battle).toBe(true);
 await expect(play(bob,'join',code)).rejects.toThrow(/Update/);
 for(const user of [bob,admin,moderator])await play(user,'join_v2',code);
 await play(bob,'blue',code);await play(admin,'blue',code);
 await expect(play(moderator,'blue',code)).rejects.toThrow(/full/);
 await expect(play(ann,'start',code)).rejects.toThrow(/choose/);
 await play(moderator,'red',code);
 const match=await play(ann,'start_boost',code);
 expect(match.players.map(p=>p.side)).toEqual(['blue','blue','blue','red']);
 await expect(play(bob,'red',code)).rejects.toThrow(/locked/);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '4 seconds' where id='${id}'`);
 await expect(play(ann,'hit',code,bob)).rejects.toThrow(/server/);
 await expect(play(ann,'lob',code,moderator)).rejects.toThrow(/server/);
 await expect(as('authenticated',bob,`select public.snow_split('${code}',0,array['${ann}']::uuid[],false)`)).rejects.toThrow(/unavailable/);
 await expect(as('authenticated',bob,`select public.snow_room_core('hit','${code}','${ann}')`)).rejects.toThrow(/permission/);
 await expect(play(ann,'hit_perfect',code,moderator)).rejects.toThrow(/server/);
 const first=await frame(moderator,id);
 expect(first.players.find(p=>p.userId===moderator).spare).toBe(true);
 expect(first.players.filter(p=>p.userId!==moderator).map(p=>p.x).sort((a,b)=>a-b)).toEqual([90,180,270]);
 await play(ann,'leave',code);
 expect((await play(bob,'state',code)).players[0].life).toBe(0);
 await play(moderator,'leave',code);
 await expect(play(bob,'hit',code,moderator)).rejects.toThrow(/server/);
});

async function frame(user,id,token=null,input='move',x=180){
 return (await as('authenticated',user,`select public.snow_frame('${id}',${x},460,0,'${input}',${token?"'"+token+"'":'null'}) as f`)).rows[0].f;
}
it('resolves only acknowledged flights against moving defenders, charges by launch and expires stale pilots',async()=>{
 const play=async(user,action,code='')=>(await as('authenticated',user,
  `select public.snow_room('${action}','${code}') as game`)).rows[0].game;
 const {id,code}=await play(bob,'battle_v2');
 await play(ann,'join_v2',code);await play(ann,'red',code);await play(bob,'start',code);
 const sql=async statement=>db.exec('reset role;'+statement);
 const age=async(ms)=>sql(`update public.snow_players set frame_at=now()-interval '${ms} milliseconds' where room='${id}'`);
 await sql(`update public.snow_rooms set starts=now()-interval '4 seconds' where id='${id}'`);
 await expect(frame(stranger,id)).rejects.toThrow(/live/);
 let shooter=await frame(bob,id),defender=await frame(ann,id);
 const hp=f=>f.players.find(p=>p.userId===ann).shieldHP;
 await age(110);
 shooter=await frame(bob,id,shooter.receipt,'hold');
 await sql(`update public.snow_players set charging=now()-interval '2.5 seconds' where player='${bob}' and room='${id}'`);
 await age(110);
 shooter=await frame(bob,id,shooter.receipt,'fire');
 expect(shooter.balls[0].held).toBeGreaterThanOrEqual(2400);
 defender=await frame(ann,id,defender.receipt);
 expect(defender.balls).toHaveLength(1);
 const approaching=()=>sql(`update public.snow_flights set launched=now()-interval '1060 milliseconds' where room='${id}'`);
 await approaching();await age(180);
 defender=await frame(ann,id,defender.receipt);
 expect(hp(defender)).toBe(0);
 expect(defender.balls).toHaveLength(0);
 await age(120);
 shooter=await frame(bob,id,shooter.receipt,'fire');
 expect(shooter.balls).toHaveLength(0);
 await sql(`update public.snow_players set last_shot=null where room='${id}'`);
 await age(110);
 shooter=await frame(bob,id,shooter.receipt,'fire');
 expect(shooter.balls[0].held).toBe(0);
 await age(250);
 defender=await frame(ann,id,defender.receipt,'move',322);
 const moved=defender.players.find(p=>p.userId===ann).x;
 expect(moved).toBeGreaterThan(230);expect(moved).toBeLessThan(270);
 await sql(`update public.snow_flights set launched=now()-interval '1230 milliseconds' where room='${id}'`);
 await age(220);
 defender=await frame(ann,id,defender.receipt,'move',322);
 expect(defender.players.find(p=>p.userId===ann).life).toBe(6);
 await age(120);
 const lost=await frame(ann,id,null,'fire');
 expect(lost.accepted).toBe(false);expect(lost.balls).toHaveLength(1);
 await age(110);
 const recover=await frame(ann,id,lost.receipt,'fire');
 expect(recover.recovering).toBe(true);expect(recover.balls).toHaveLength(1);
 await expect(as('authenticated',bob,`select public.snow_room_v1('hit','${code}','${ann}')`)).rejects.toThrow(/permission/);
 await expect(as('authenticated',bob,'select * from public.snow_flights')).rejects.toThrow(/permission/);
 await sql(`update public.snow_players set confirmed_at=now()-interval '9 seconds' where room='${id}' and player='${ann}'`);
 await age(110);
 expect((await frame(bob,id,shooter.receipt)).players.find(p=>p.userId===ann).life).toBe(0);
});

it('isolates camera rooms, binds a paired rival and validates a single ballistic impact',async()=>{
 const real=async(user,action,code='',data={})=>(await as('authenticated',user,
  `select public.snow_real('${action}','${code}','${JSON.stringify(data)}') as game`)).rows[0].game;
 const key='A'.repeat(43)+'=';
 const {code,id,ticket}=await real(ann,'create','',{key});
 await expect(as('authenticated',bob,`select public.snow_room('join_v2','${code}')`)).rejects.toThrow(/Real/);
 await expect(as('authenticated',ann,`select public.snow_split('${code}',0,array['${bob}']::uuid[],false)`)).rejects.toThrow(/Real/);
 await expect(real(bob,'join',code,{})).rejects.toThrow(/key/);
 const guest=await real(bob,'join',code,{key:'B'.repeat(43)+'='});
 expect(guest.ticket).not.toBe(ticket);
 expect(JSON.stringify(guest.players)).not.toContain(ticket);
 expect(guest.players[0].peerKey).toBe(key);
 await expect(real(stranger,'state',code)).rejects.toThrow(/closed/);
 await real(ann,'start',code);
 await db.exec(`reset role;update public.snow_rooms set starts=now()-interval '4 seconds' where id='${id}'`);
 const shot=await real(ann,'throw',code,{held:2400,delta:[0,0,-3]});
 const hit={id:shot.id,center:[0,0,-2.9],age:.27,target:bob,ticket:guest.ticket};
 await expect(real(ann,'impact',code,{...hit,ticket})).rejects.toThrow(/paired/);
 await expect(real(ann,'impact',code,{...hit,center:[5,0,-2.9]})).rejects.toThrow(/missed/);
 const answer=await real(ann,'impact',code,hit);
 expect(answer.blocked).toBe(true);
 expect(answer.players[1].shieldHP).toBe(0);
 await expect(real(ann,'impact',code,hit)).rejects.toThrow(/expired/);
 await expect(real(ann,'throw',code,{held:2400,delta:[0,0,-3]})).rejects.toThrow(/next/);
 await real(ann,'leave',code);
 const classic=(await as('authenticated',bob,"select public.snow_room('create') as game")).rows[0].game;
 await expect(real(ann,'join',classic.code,{key})).rejects.toThrow(/Real/);
});
