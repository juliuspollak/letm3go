import {replayRun,verifyFinishedRun,eligibleRun} from '../../src/lib/frostSiegeReplay.js';
import {emptyProfile,applyRun,cloudProfile} from '../../src/lib/frostSiegeProfile.js';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {beforeAll,afterAll,expect,it} from 'vitest';
const db=new PGlite();
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333';
async function as(role,user,sql){
 await db.exec(`reset role;set role ${role};select set_config('request.jwt.claim.sub','${user}',false);select set_config('request.jwt.claims','{}',false);`);
 return db.query(sql);
}
beforeAll(async()=>{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb not null default '{}');
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade);
 insert into auth.users(id) values('${a}'),('${b}'),('${c}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 grant usage on schema auth to anon,authenticated,service_role;
 grant execute on function auth.uid(),auth.jwt() to anon,authenticated,service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;`);
 for(const filename of (await readdir('supabase/migrations')).filter(x=>x.endsWith('.sql')).sort())
  await db.exec(await readFile('supabase/migrations/'+filename,'utf8'));
},60000);
afterAll(()=>db.close());

const q=value=>`'${JSON.stringify(value).replaceAll("'","''")}'::jsonb`;
const commit=(owner,run,revision,profile,periods)=>`select public.frost_run_commit('${owner}',${q(run)},${revision},${q(profile)},${q(periods)}) as out`;
const run=(id,overrides={})=>({id,level:1,weapon:'slingshot',seed:7,steps:240,score:400,waves:4,stars:2,victory:true,durationMs:4800,...overrides});
const progress=(overrides={})=>({revision:0,xp:120,highestLevel:2,weapon:'slingshot',
 levels:{1:{cleared:true,stars:2,bestScore:400,plays:1,bestWeapon:'slingshot',clearedAt:null}},
 counters:{runs:1,waves:4,score:400,bestScore:400,streak:3},...overrides});
const periods={daily:{period:'2026-12-21',counters:{score:400,enemies:12},awarded:['intercept5']},weekly:{period:'2026-W52',counters:{enemies:150},awarded:['weeklyEnemies150']}};

it('commits a verified run once, ignores repeats and refuses stale revisions',async()=>{
 const first=(await as('service_role','',commit(a,run('fs-first-00001'),0,progress(),periods))).rows[0].out;
 expect(first).toMatchObject({duplicate:false,conflict:false});
 expect(first.profile).toMatchObject({revision:1,xp:120,highestLevel:2});
 expect(first.periods.daily).toMatchObject({period:'2026-12-21',awarded:['intercept5']});
 expect(first.periods.weekly.awarded).toEqual(['weeklyEnemies150']);
 expect((await as('authenticated',a,'select public.frost_profile_state() as state')).rows[0].state).toMatchObject({periods});
 const rollup=(await as('authenticated',a,'select * from public.frost_leaderboard()')).rows[0];
 expect(rollup).toMatchObject({user_id:a,xp:120,highest_level:2,stars:2,cleared:1,best_score:400,runs:1});
 const repeat=(await as('service_role','',commit(a,run('fs-first-00001'),0,progress({xp:999}),periods))).rows[0].out;
 expect(repeat).toMatchObject({duplicate:true,conflict:false});
 expect(repeat.profile.xp).toBe(120);
 const stale=(await as('service_role','',commit(a,run('fs-second-0002'),0,progress({xp:999}),periods))).rows[0].out;
 expect(stale).toMatchObject({duplicate:false,conflict:true});
 expect(stale.profile.xp).toBe(120);
 const next=(await as('service_role','',commit(a,run('fs-second-0002',{score:900,waves:6}),1,progress({xp:300,highestLevel:3}),periods))).rows[0].out;
 expect(next).toMatchObject({duplicate:false,conflict:false});
 expect(next.profile).toMatchObject({revision:2,xp:300,highestLevel:3});
 expect((await as('authenticated',a,'select * from public.frost_leaderboard()')).rows[0].best_score).toBe(900);
},30000);



it('bounds every stored number and keeps strangers out of progress and rankings',async()=>{
 const wild=(await as('service_role','',commit(b,run('fs-wild-000001',{score:9e12,waves:-4,stars:99,weapon:'railgun',seed:1e18}),
  0,progress({xp:8e12,highestLevel:5000,levels:{1:{cleared:true,stars:42,bestScore:9e12,plays:-1},'2x':{cleared:true},x:{cleared:true}},
   counters:{runs:9e12,unknown:5}}),{daily:{period:'not-a-period',counters:{}},monthly:{period:'2026-12-21'}}))).rows[0].out;
 expect(wild.profile.xp).toBe(2000000000);
 expect(wild.profile.highestLevel).toBe(999);
 expect(wild.profile.levels['1']).toMatchObject({stars:3,bestScore:2000000000,plays:0});
 expect(Object.keys(wild.profile.levels)).toEqual(['1']);
 expect(wild.profile.counters).toMatchObject({runs:2000000000});
 expect(wild.profile.counters.unknown).toBeUndefined();
 expect(wild.periods).toEqual({});
 const stored=(await as('service_role',b,"select weapon,seed,stars,waves from public.frost_runs where run_id='fs-wild-000001'")).rows[0];
 expect(stored).toMatchObject({weapon:'slingshot',seed:4294967295,stars:3,waves:0});
 const strangers=(await as('authenticated',c,'select * from public.frost_leaderboard()')).rows;
 expect(strangers.map(row=>row.user_id)).toEqual([c]);
 expect(strangers[0]).toMatchObject({xp:0,stars:0,cleared:0,best_score:0,runs:0});
 expect((await as('authenticated',c,'select * from public.frost_profiles')).rows).toHaveLength(0);
 for(const role of ['anon','authenticated']){
  await expect(as(role,c,commit(c,run('fs-direct-01'),0,progress(),periods))).rejects.toThrow(/permission denied/);
  await expect(as(role,c,`select public.frost_state_for('${a}')`)).rejects.toThrow(/permission denied/);
 }

 await expect(as('authenticated',c,`insert into public.frost_profiles(owner) values('${c}')`)).rejects.toThrow();
 await expect(as('anon','','select public.frost_profile_state()')).rejects.toThrow();
},30000);

it('shows household and mutual friends on the leaderboard only',async()=>{
 await as('authenticated',a,"select * from public.create_household('Family')");
 const invite=(await as('authenticated',a,'select public.invite_to_household() as code')).rows[0].code;
 await as('authenticated',b,`select * from public.accept_household_invitation('${invite}')`);
 const ids=(await as('authenticated',a,'select user_id from public.frost_leaderboard() order by user_id')).rows.map(row=>row.user_id);
 expect(new Set(ids)).toEqual(new Set([a,b]));
 const friend=(await as('authenticated',a,'select public.create_friend_invite() as code')).rows[0].code;
 await as('authenticated',c,`select public.accept_friend_invite('${friend}')`);
 expect((await as('authenticated',a,'select user_id from public.frost_leaderboard()')).rows.map(row=>row.user_id)).toContain(c);
 expect((await as('authenticated',b,'select user_id from public.frost_leaderboard()')).rows.map(row=>row.user_id)).not.toContain(c);
 await as('authenticated',b,'select public.leave_household()');
 expect((await as('authenticated',b,'select user_id from public.frost_leaderboard()')).rows.map(row=>row.user_id)).toEqual([b]);
},30000);

it('round-trips a completed replay with real counters and both mission periods',async()=>{
 const owner='44444444-4444-4444-8444-444444444444';
 await db.exec(`reset role; insert into auth.users(id) values('${owner}')`);
 const payload={v:1,id:'fs-complete-01',level:1,weapon:'slingshot',seed:7,steps:45000,inputs:[]};
 const {steps}=replayRun(payload);
 const {run:verified,summary}=verifyFinishedRun({...payload,steps});
 const base=emptyProfile();
 expect(eligibleRun(base,verified)).toBe(true);
 const {profile}=applyRun(base,summary,{now:new Date('2026-12-21T10:00:00Z')});
 const row={...summary,seed:verified.seed,steps,durationMs:Math.round(summary.durationMs)};
 const saved=(await as('service_role','',commit(owner,row,0,{...cloudProfile(profile),weapon:profile.weapon},profile.periods))).rows[0].out;
 const read=(await as('authenticated',owner,'select public.frost_profile_state() as state')).rows[0].state;
 expect(read.profile).toEqual(saved.profile);
 expect(read.profile.counters).toEqual(profile.counters);
 for(const kind of ['daily','weekly']){
  const {period,counters,awarded}=profile.periods[kind];
  expect(read.periods[kind]).toEqual({period,counters,awarded});
 }
});

it('isolates device reservations and commits each offline result exactly once with durable stats',async()=>{
 const owner='55555555-5555-4555-8555-555555555555';
 await db.exec(`reset role;insert into auth.users(id) values('${owner}')`);
 const sync=async(device,ids=[],day='current_date')=>(await as('authenticated',owner,
  `select public.frost_sync('${device}',array[${ids.map(id=>"'"+id+"'").join(',')}]::text[],${day}) as state`)).rows[0].state;
 const first=await sync(a),second=await sync(b);
 expect(first.tickets).toHaveLength(64);
 expect(second.tickets.some(t=>first.tickets.some(other=>t.id===other.id))).toBe(false);
 const ticket=first.tickets[0];
 await db.exec(`reset role;update public.frost_tickets set issued=now()-interval '14 days' where owner='${owner}'`);
 const profile={...progress(),arsenal:{rifle:{shots:20,hits:18,kills:6,runs:1,best:600}},achievements:{first_snow:'2026-12-20T00:00:00Z'},combo:9};
 const submit=(t,who=owner,rev=0)=>`select public.frost_verified_commit('${who}',${q(run(t.id,{seed:t.seed,earned:120}))},${rev},${q(profile)},${q(periods)},now()) as result`;
 for(const role of ['anon','authenticated']){
  await expect(as(role,owner,submit(ticket))).rejects.toThrow(/permission denied/);
  await expect(as(role,owner,'select * from public.frost_tickets')).rejects.toThrow(/permission denied/);
 }
 for(const sql of [submit(ticket,c),submit({...ticket,seed:ticket.seed+1})]){
  expect((await as('service_role','',sql)).rows[0].result.invalid).toBe(true);
 }
 expect((await as('service_role','',submit(ticket))).rows[0].result.profile.revision).toBe(1);
 expect((await as('service_role','',submit(ticket))).rows[0].result.duplicate).toBe(true);
 expect((await as('service_role','',submit(first.tickets[1],owner,1))).rows[0].result.invalid).toBe(true);
 const result=await sync(b,[ticket.id],"'2026-12-21'");
 expect(result.accepted).toEqual([ticket.id]);
 expect(result.profile).toMatchObject({achievements:profile.achievements,arsenal:profile.arsenal,combo:9});
 expect(result.periods.weekly.awarded).toEqual(['weeklyEnemies150']);
 const board=(await as('authenticated',owner,'select * from public.frost_weekly()')).rows;
 expect(board).toHaveLength(1);
 expect(board[0]).toMatchObject({user_id:owner,xp:120,runs:1,best_score:400});
});

it('reclaims abandoned tickets, keeps the upload grace period and scopes read-only verification',async()=>{
 const owner='66666666-6666-4666-8666-666666666666';
 await db.exec(`reset role;insert into auth.users(id) values('${owner}')`);
 const reserve=async()=>(await as('authenticated',owner,`select frost_sync('${a}') s`)).rows[0].s.tickets;
 const [ticket]=await reserve();
 const lookup=async device=>(await as('authenticated',owner,
  `select frost_submission('${device}','${ticket.id}',now()-interval '10 days',false) s`)).rows[0].s;
 expect(ticket.device).toBe(a);
 expect((await lookup(b)).unavailable).toBe(true);
 await expect(as('authenticated',a,`select frost_snapshot('${owner}',current_date)`)).rejects.toThrow(/permission denied/);
 await db.exec(`reset role;update frost_tickets set issued=now()-interval '32 days' where owner='${owner}'`);
 expect((await lookup(a)).seed).toBe(ticket.seed);
 const count=async()=>{await db.exec('reset role');return (await db.query(`select count(*)::int n from frost_tickets where owner='${owner}'`)).rows[0].n;};
 expect(await count()).toBe(64);
 expect(await reserve()).toHaveLength(64);
 expect(await count()).toBe(128);
 await db.exec(`update frost_tickets set issued=now()-interval '121 days' where owner='${owner}'`);
 expect((await lookup(a)).unavailable).toBe(true);
 await reserve();
 expect(await count()).toBe(64);
 await db.exec(`insert into account_deletion_requests(owner_id) values('${owner}')`);
 await expect(reserve()).rejects.toThrow(/Active session/);
 await expect(lookup(a)).rejects.toThrow(/Active session/);
 expect((await as('authenticated',owner,'select * from frost_leaderboard()')).rows).toEqual([]);
 await db.exec(`reset role;delete from account_deletion_requests where owner_id='${owner}';delete from auth.users where id='${owner}'`);
 expect(await count()).toBe(0);
});

it('resets one player back to level one without touching anyone else',async()=>{
 const owner='88888888-8888-4888-8888-888888888888';
 const other='99999999-9999-4999-8999-999999999999';
 await db.exec(`reset role;insert into auth.users(id) values('${owner}'),('${other}')`);
 const sync=async(who,device,ids=[],day='current_date')=>(await as('authenticated',who,
  `select public.frost_sync('${device}',array[${ids.map(id=>"'"+id+"'").join(',')}]::text[],${day}) as state`)).rows[0].state;
 await as('service_role','',commit(owner,run('fs-reset-00001'),0,progress({xp:4200,highestLevel:12,weapon:'avalanche'}),periods));
 await as('service_role','',commit(other,run('fs-other-00001'),0,progress({xp:900,highestLevel:3}),periods));
 const before=await sync(owner,a);
 expect(before.tickets).toHaveLength(64);
 expect(before.profile).toMatchObject({revision:1,xp:4200,highestLevel:12,weapon:'avalanche'});
 await as('authenticated',owner,`insert into public.frost_personal_saves values('${owner}',3,'{"xp":4200,"cursors":{}}')`);
 await as('authenticated',other,`insert into public.frost_personal_saves values('${other}',2,'{"xp":900}')`);

 const rows=async(sql)=>{await db.exec('reset role');return (await db.query(sql)).rows;};

 const reset=(await as('authenticated',owner,'select public.frost_reset() as out')).rows[0].out;
 expect(reset.profile).toMatchObject({revision:2,xp:0,highestLevel:0,weapon:'slingshot',levels:{},
  counters:{},achievements:{},arsenal:{},combo:0});
 expect(reset.periods).toEqual({});
 const after=await sync(owner,a);
 expect(after.resetAt).toBe(reset.resetAt);
 expect(after.profile).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',levels:{},counters:{}});
 expect(after.periods).toEqual({});
 // Reservations made before the reset are gone; the device is issued new ones.
 expect(after.tickets).toHaveLength(64);
 expect(after.tickets.some(ticket=>before.tickets.some(old=>old.id===ticket.id))).toBe(false);
 expect((await rows(`select
  (select count(*) from public.frost_runs where owner='${owner}')::int runs,
  (select count(*) from public.frost_periods where owner='${owner}')::int periods,
  (select count(*) from public.frost_calendar where owner='${owner}')::int calendar,
  (select count(*) from public.frost_tickets where owner='${owner}')::int tickets`))[0])
  .toEqual({runs:0,periods:0,calendar:0,tickets:64});
 const save=(await rows(`select revision,progress,reset_at from public.frost_personal_saves where owner='${owner}'`))[0];
 expect(save.progress).toMatchObject({xp:0,highestLevel:0});
 expect(save.revision).toBe(4);
 expect(save.reset_at).not.toBeNull();
 const board=(await as('authenticated',owner,'select * from public.frost_leaderboard()')).rows;
 expect(board).toHaveLength(1);
 expect(board[0]).toMatchObject({user_id:owner,xp:0,highest_level:0,stars:0,cleared:0,best_score:0,runs:0});
 expect((await as('authenticated',owner,'select * from public.frost_weekly()')).rows[0])
  .toMatchObject({user_id:owner,xp:0,highest_level:0,stars:0,cleared:0,best_score:0,runs:0});

 // The other player keeps their campaign, runs, periods and save throughout.
 expect((await as('authenticated',other,'select public.frost_profile_state() as state')).rows[0].state)
  .toMatchObject({profile:{xp:900,highestLevel:3},periods});
 expect((await rows(`select
  (select count(*) from public.frost_runs where owner='${other}')::int runs,
  (select revision from public.frost_personal_saves where owner='${other}')::int revision`))[0])
  .toEqual({runs:1,revision:2});
 expect((await as('authenticated',other,'select * from public.frost_leaderboard()')).rows[0])
  .toMatchObject({user_id:other,xp:900,highest_level:3,best_score:400,runs:1});

 // A second reset on another player still clears only that player.
 const otherReset=(await as('authenticated',other,'select public.frost_reset() as out')).rows[0].out;
 expect(otherReset).toMatchObject({profile:{xp:0,highestLevel:0,weapon:'slingshot'},periods:{}});
 expect((await as('authenticated',owner,'select public.frost_profile_state() as state')).rows[0].state)
  .toMatchObject({profile:{xp:0,highestLevel:0},periods:{}});
 expect((await rows(`select revision,progress->>'xp' xp from public.frost_personal_saves where owner='${owner}'`))[0])
  .toMatchObject({revision:4,xp:'0'});

 await expect(as('anon','','select public.frost_reset()')).rejects.toThrow(/permission denied/);
 await db.exec(`reset role;insert into public.account_deletion_requests(owner_id) values('${owner}')`);
 await expect(as('authenticated',owner,'select public.frost_reset()')).rejects.toThrow(/Active session/);
 await db.exec(`reset role;delete from public.account_deletion_requests where owner_id='${owner}';
  delete from auth.users where id in('${owner}','${other}')`);
},30000);

// Rivalry and knockout alerts (20261225090000). A verified commit records the
// friend bubbles it knocked out, tells only friends and household members once
// per half hour, and resets clear the player's own knockouts.
const pair={ann:'ab000001-0000-4000-8000-000000000001',bob:'ab000002-0000-4000-8000-000000000002',
 carol:'ab000003-0000-4000-8000-000000000003',eve:'ab000004-0000-4000-8000-000000000004'};
async function register(entries){
 const ids=entries.map(([id])=>`'${id}'`).join(',');
 await db.exec(`reset role;delete from auth.users where id in(${ids});insert into auth.users(id) values ${entries.map(([id])=>`('${id}')`).join(',')} on conflict(id) do nothing;`);
 for(const [id,display] of entries)
  await db.exec(`reset role;insert into public.profiles(id,display_name) values('${id}','${display}')
   on conflict(id) do update set display_name=excluded.display_name;`);
}
async function befriend(first,second){
 const code=(await as('authenticated',first,'select public.create_friend_invite() as code')).rows[0].code;
 await as('authenticated',second,`select public.accept_friend_invite('${code}')`);
}
async function reserve(owner){
 const state=(await as('authenticated',owner,`select public.frost_sync('${a}') as state`)).rows[0].state;
 const ticket=state.tickets[0];
 await db.exec(`reset role;update public.frost_tickets set issued=now()-interval '14 days' where id='${ticket.id}'`);
 return ticket;
}
const revisionOf=async owner=>(await as('authenticated',owner,'select public.frost_profile_state() as s')).rows[0].s.profile.revision;
let finished=0;
// Each verified run finishes ten seconds after the previous one, so the
// no-overlapping-runs check never rejects a test sequence.
const finishedAt=()=>`now()-interval '${1200-(finished+=1)*10} seconds'`;
const combatProfile=()=>({...progress(),achievements:{},arsenal:{},combo:0});
async function verified(owner,runRow,revision){
 const rev=revision===undefined?await revisionOf(owner):revision;
 return (await as('service_role','',
  `select public.frost_verified_commit('${owner}',${q(runRow)},${rev},${q(combatProfile())},${q(periods)},${finishedAt()}) as result`)).rows[0].result;
}
async function knock(owner,knockouts){
 const ticket=await reserve(owner);
 return verified(owner,run(ticket.id,{seed:ticket.seed,earned:120,knockouts}));
}
const inboxOf=async user=>(await as('authenticated',user,
 "select id,kind,title,body,route,actor_id,read_at from public.notifications where recipient_id='"+user+"' order by id")).rows;
const knockoutsOf=async()=>{await db.exec('reset role');return (await db.query('select attacker,victim,count,notify_base from public.frost_knockouts order by attacker,victim')).rows;};
// Active accounts can read their own inbox; deleting accounts are hidden by RLS,
// so a count from the service side proves nothing was delivered.
const alertCount=async user=>{await db.exec('reset role');return (await db.query(
 "select count(*)::int as n from public.notifications where recipient_id='"+user+"' and kind='snowball'")).rows[0].n;};
const rivalsOf=async user=>(await as('authenticated',user,`select public.frost_sync('${a}') as state`)).rows[0].state.rivals;
const setFrost=async(user,on)=>as('authenticated',user,
 `insert into public.notification_settings(user_id,frost_combat) values('${user}',${on})
  on conflict(user_id) do update set frost_combat=excluded.frost_combat,updated_at=now()`);

it('records friend knockouts once, groups repeats into one alert and never notifies twice',async()=>{
 await register([[pair.ann,'Ann'],[pair.bob,'Bob'],[pair.carol,'Carol']]);
 await befriend(pair.ann,pair.bob);
 // Strangers, the attacker and junk entries are ignored; the friend is counted.
 const first=await knock(pair.ann,[{userId:pair.bob,count:2},{userId:pair.carol,count:1},{userId:pair.ann,count:1},
  {userId:'not-a-uuid',count:5},null,'nope']);
 expect(first).toMatchObject({duplicate:false,conflict:false});
 expect(await knockoutsOf()).toEqual([{attacker:pair.ann,victim:pair.bob,count:2,notify_base:0}]);
 const alerts=await inboxOf(pair.bob);
 expect(alerts).toHaveLength(1);
 expect(alerts[0]).toMatchObject({kind:'snowball',title:'Frost Siege knockout! ❄️',actor_id:pair.ann,route:{screen:'frost'},read_at:null});
 expect(alerts[0].body).toBe('Ann knocked out your bubble ×2 in Frost Siege. Tap ❄ Play and hit back!');
 expect(await inboxOf(pair.carol)).toEqual([]);
 expect(await inboxOf(pair.ann)).toEqual([]);
 // A second run inside the half hour updates that one alert, and posting the
 // very same run again changes nothing at all.
 const ticket=await reserve(pair.ann);
 const runRow=()=>run(ticket.id,{seed:ticket.seed,earned:120,knockouts:[{userId:pair.bob,count:2}]});
 const rev=await revisionOf(pair.ann);
 expect(await verified(pair.ann,runRow(),rev)).toMatchObject({duplicate:false,conflict:false});
 const grouped=await inboxOf(pair.bob);
 expect(grouped).toHaveLength(1);
 expect(grouped[0].id).toBe(alerts[0].id);
 expect(grouped[0].body).toBe('Ann knocked out your bubble ×4 in Frost Siege. Tap ❄ Play and hit back!');
 const repeat=await verified(pair.ann,runRow(),rev);
 expect(repeat).toMatchObject({duplicate:true});
 expect((await inboxOf(pair.bob))[0]).toEqual(grouped[0]);
 expect((await knockoutsOf())[0]).toEqual({attacker:pair.ann,victim:pair.bob,count:4,notify_base:0});
 // More knockouts still inside the window grow the same alert.
 await knock(pair.ann,[{userId:pair.bob,count:3}]);
 const grown=await inboxOf(pair.bob);
 expect(grown).toHaveLength(1);
 expect(grown[0].body).toBe('Ann knocked out your bubble ×7 in Frost Siege. Tap ❄ Play and hit back!');
 expect((await knockoutsOf())[0].count).toBe(7);
 // Once the recipient has read it, further knockouts inside the cooldown send
 // nothing new (rate limit) but are still counted.
 await as('authenticated',pair.bob,'select public.mark_notifications_read()');
 await knock(pair.ann,[{userId:pair.bob,count:1}]);
 expect((await inboxOf(pair.bob)).filter(row=>!row.read_at)).toEqual([]);
 expect((await knockoutsOf())[0].count).toBe(8);
 // After the cooldown a fresh alert covers what the last one never reported.
 await db.exec(`reset role;update public.frost_knockouts set notified_at=now()-interval '45 minutes' where attacker='${pair.ann}' and victim='${pair.bob}'`);
 await knock(pair.ann,[{userId:pair.bob,count:2}]);
 const later=(await inboxOf(pair.bob)).filter(row=>!row.read_at);
 expect(later).toHaveLength(1);
 expect(later[0].id).not.toBe(alerts[0].id);
 expect(later[0].body).toBe('Ann knocked out your bubble ×3 in Frost Siege. Tap ❄ Play and hit back!');
 expect((await knockoutsOf())[0]).toEqual({attacker:pair.ann,victim:pair.bob,count:10,notify_base:7});
 await db.exec(`reset role;delete from auth.users where id in('${pair.ann}','${pair.bob}','${pair.carol}')`);
},30000);

it('only tells current friends and household members who want Frost alerts',async()=>{
 await register([[pair.ann,'Ann'],[pair.bob,'Bob'],[pair.carol,'Carol'],[pair.eve,'Eve']]);
 // Ann and Bob share a household; Ann and Eve are mutual friends; Carol is a stranger.
 await as('authenticated',pair.ann,"select * from public.create_household('Rivals')");
 const home=(await as('authenticated',pair.ann,'select public.invite_to_household() as code')).rows[0].code;
 await as('authenticated',pair.bob,`select * from public.accept_household_invitation('${home}')`);
 await befriend(pair.ann,pair.eve);
 // Eve switches Frost alerts off.
 await setFrost(pair.eve,false);
 expect(await knock(pair.ann,[{userId:pair.bob,count:1},{userId:pair.carol,count:2},{userId:pair.eve,count:3}]))
  .toMatchObject({duplicate:false,conflict:false});
 expect(await knockoutsOf()).toEqual([
  {attacker:pair.ann,victim:pair.bob,count:1,notify_base:0},
  {attacker:pair.ann,victim:pair.eve,count:3,notify_base:0}]);
 expect((await inboxOf(pair.bob)).map(row=>row.body))
  .toEqual(['Ann knocked out your bubble in Frost Siege. Tap ❄ Play and hit back!']);
 expect(await inboxOf(pair.carol)).toEqual([]);
 expect(await inboxOf(pair.eve)).toEqual([]);
 // Turning alerts back on delivers the next knockout, covering the earlier one.
 await setFrost(pair.eve,true);
 await knock(pair.ann,[{userId:pair.eve,count:1}]);
 const eveAlerts=await inboxOf(pair.eve);
 expect(eveAlerts).toHaveLength(1);
 expect(eveAlerts[0]).toMatchObject({kind:'snowball',actor_id:pair.ann,route:{screen:'frost'}});
 expect(eveAlerts[0].body).toBe('Ann knocked out your bubble ×4 in Frost Siege. Tap ❄ Play and hit back!');
 // An account on its way out is neither counted nor told.
 await db.exec(`reset role;insert into public.account_deletion_requests(owner_id) values('${pair.eve}')`);
 await knock(pair.ann,[{userId:pair.eve,count:5}]);
 expect((await knockoutsOf()).find(row=>row.victim===pair.eve).count).toBe(4);
 expect(await alertCount(pair.eve)).toBe(1);
 await db.exec(`reset role;delete from public.account_deletion_requests where owner_id='${pair.eve}'`);
 // A friend who mutes alerts still has knockouts counted but gets no update.
 await setFrost(pair.bob,false);
 await knock(pair.ann,[{userId:pair.bob,count:2}]);
 expect((await knockoutsOf()).find(row=>row.victim===pair.bob).count).toBe(3);
 expect((await inboxOf(pair.bob))[0].body)
  .toBe('Ann knocked out your bubble in Frost Siege. Tap ❄ Play and hit back!');
 // Recording knockouts is service-side only.
 await expect(as('authenticated',pair.ann,
  `select public.frost_knockouts_record('${pair.ann}','[{"userId":"${pair.bob}","count":50}]'::jsonb)`)).rejects.toThrow(/permission denied/);
 await db.exec(`reset role;delete from auth.users where id in('${pair.ann}','${pair.bob}','${pair.carol}','${pair.eve}')`);
},30000);

it('caps knockout alerts per recipient each hour but keeps counting',async()=>{
 await register([[pair.ann,'Ann'],[pair.bob,'Bob']]);
 await befriend(pair.ann,pair.bob);
 await knock(pair.ann,[{userId:pair.bob,count:1}]);
 await db.exec(`reset role;update public.frost_knockouts set notified_at=now()-interval '45 minutes' where attacker='${pair.ann}' and victim='${pair.bob}'`);
 await db.exec(`reset role;insert into public.notifications(event_key,recipient_id,actor_id,kind,title,body,route)
  select 'frost-cap-'||n,'${pair.bob}','${pair.ann}','snowball','Cap','Cap','{}'::jsonb from generate_series(1,9) n`);
 await knock(pair.ann,[{userId:pair.bob,count:1}]);
 expect((await inboxOf(pair.bob)).filter(row=>row.title==='Frost Siege knockout! ❄️')).toHaveLength(1);
 expect((await knockoutsOf())[0]).toMatchObject({count:2,notify_base:0});
 // Once the hour's quota frees up the next knockout is reported again.
 await db.exec(`reset role;delete from public.notifications where event_key like 'frost-cap-%'`);
 await knock(pair.ann,[{userId:pair.bob,count:1}]);
 const alerts=(await inboxOf(pair.bob)).filter(row=>row.title==='Frost Siege knockout! ❄️');
 expect(alerts).toHaveLength(2);
 expect(alerts[1].body).toBe('Ann knocked out your bubble ×2 in Frost Siege. Tap ❄ Play and hit back!');
 expect((await knockoutsOf())[0]).toMatchObject({count:3,notify_base:1});
 await db.exec(`reset role;delete from auth.users where id in('${pair.ann}','${pair.bob}')`);
},30000);

it('reports compact rivalry stats, hides former friends and resets only the player',async()=>{
 await register([[pair.ann,'Ann'],[pair.bob,'Bob'],[pair.carol,'Carol'],[pair.eve,'Eve']]);
 // Ann-Bob and Ann-Eve are friends; Ann and Carol share a household.
 await befriend(pair.ann,pair.bob);
 await befriend(pair.ann,pair.eve);
 await as('authenticated',pair.ann,"select * from public.create_household('Rivals')");
 const home=(await as('authenticated',pair.ann,'select public.invite_to_household() as code')).rows[0].code;
 await as('authenticated',pair.carol,`select * from public.accept_household_invitation('${home}')`);
 // Trade knockouts in both directions.
 await knock(pair.ann,[{userId:pair.bob,count:3},{userId:pair.eve,count:4}]);
 await knock(pair.bob,[{userId:pair.ann,count:1}]);
 await knock(pair.carol,[{userId:pair.ann,count:2}]);
 await knock(pair.eve,[{userId:pair.ann,count:5}]);
 // Ann sees every current rival, most contested first.
 expect(await rivalsOf(pair.ann)).toEqual([
  {userId:pair.eve,name:'Eve',wins:4,losses:5},
  {userId:pair.bob,name:'Bob',wins:3,losses:1},
  {userId:pair.carol,name:'Carol',wins:0,losses:2}]);
 // The other side sees the same contests mirrored; strangers stay out.
 expect(await rivalsOf(pair.bob)).toEqual([{userId:pair.ann,name:'Ann',wins:1,losses:3}]);
 expect(await rivalsOf(pair.carol)).toEqual([{userId:pair.ann,name:'Ann',wins:2,losses:0}]);
 // Unfriending hides the history on both sides without deleting it.
 await as('authenticated',pair.ann,`select public.remove_friend('${pair.eve}')`);
 expect((await rivalsOf(pair.ann)).map(row=>row.userId)).toEqual([pair.bob,pair.carol]);
 expect((await rivalsOf(pair.eve)).map(row=>row.userId)).not.toContain(pair.ann);
 expect((await knockoutsOf()).some(row=>row.attacker===pair.eve||row.victim===pair.eve)).toBe(true);
 // Ann starts over: her own knockouts are cleared, everyone else's records
 // and progression stay exactly as they were.
 const bobBefore=(await as('authenticated',pair.bob,'select public.frost_profile_state() as s')).rows[0].s.profile;
 const reset=(await as('authenticated',pair.ann,'select public.frost_reset() as out')).rows[0].out;
 expect(reset.profile).toMatchObject({xp:0,highestLevel:0});
 expect(reset.rivals).toEqual([
  {userId:pair.carol,name:'Carol',wins:0,losses:2},
  {userId:pair.bob,name:'Bob',wins:0,losses:1}]);
 await db.exec('reset role');
 expect((await db.query(`select attacker,victim,count from public.frost_knockouts where attacker='${pair.ann}'`)).rows)
  .toEqual([]);
 expect((await db.query(`select attacker,victim,count from public.frost_knockouts where victim='${pair.ann}' order by attacker`)).rows)
  .toEqual([
   {attacker:pair.bob,victim:pair.ann,count:1},
   {attacker:pair.carol,victim:pair.ann,count:2},
   {attacker:pair.eve,victim:pair.ann,count:5}]);
 const bobAfter=(await as('authenticated',pair.bob,'select public.frost_profile_state() as s')).rows[0].s.profile;
 expect(bobAfter).toEqual(bobBefore);
 expect(bobAfter.xp).toBeGreaterThan(0);
 expect(await rivalsOf(pair.bob)).toEqual([{userId:pair.ann,name:'Ann',wins:1,losses:0}]);
 await db.exec(`reset role;delete from auth.users where id in('${pair.ann}','${pair.bob}','${pair.carol}','${pair.eve}')`);
},30000);
it('keeps personal saves private, revision checked and independent of family scores',async()=>{
 const owner='77777777-7777-4777-8777-777777777777';
 await db.exec(`reset role;insert into auth.users(id) values('${owner}')`);
 const insert=`insert into frost_personal_saves values('${owner}',1,'{"xp":1000}')`;
 await expect(as('anon','',insert)).rejects.toThrow();
 await expect(as('authenticated',a,insert)).rejects.toThrow();
 await as('authenticated',owner,insert);
 expect((await as('authenticated',a,'select * from frost_personal_saves')).rows).toEqual([]);
 const update="update frost_personal_saves set revision=2 where revision=1 returning revision";
 expect((await as('authenticated',owner,update)).rows).toHaveLength(1);
 expect((await as('authenticated',owner,update)).rows).toHaveLength(0);
 expect((await as('authenticated',owner,'select xp from frost_leaderboard()')).rows[0].xp).toBe(0);
 await db.exec(`reset role;insert into account_deletion_requests(owner_id) values('${owner}')`);
 expect((await as('authenticated',owner,'select * from frost_personal_saves')).rows).toEqual([]);
 await db.exec(`reset role;delete from account_deletion_requests where owner_id='${owner}';delete from auth.users where id='${owner}'`);
 expect((await db.query('select * from frost_personal_saves')).rows).toEqual([]);
});
