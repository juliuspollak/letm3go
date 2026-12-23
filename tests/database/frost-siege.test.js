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
