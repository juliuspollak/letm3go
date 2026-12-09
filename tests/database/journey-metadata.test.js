import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { beforeAll, afterAll, expect, it } from 'vitest';
const db = new PGlite();
const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
const session = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
async function as(role, user, sql) {
  await db.exec(`reset role; set role ${role}; select set_config('request.jwt.claim.sub','${user}',false); select set_config('request.jwt.claims','${JSON.stringify({ session_id: session })}',false);`);
  return db.query(sql);
}
// The payloads are exactly what src/lib/journeyMetadata.js queues: record values
// keyed by domain, plus the once-per-account enrichment cutoff.
const snapshot = owner => `select public.journey_metadata_snapshot('${owner}') as data`;
const revision = owner => `select public.journey_metadata_revision('${owner}') as revision`;
const apply = (owner, changes, expected = 'null') =>
  `select public.journey_apply_changes('${owner}',$journey$${JSON.stringify(changes)}$journey$,${expected}) as data`;
const mine = (user, changes, expected = 'null') => as('authenticated', user, apply(user, changes, expected));
const read = async (user = a) => (await as('authenticated', user, snapshot(user))).rows[0].data;
// The pull answer carries the cloud revision next to the grouping; the app drops the
// bookkeeping keys before validating, so the test does the same.
const grouping = data => {
  const copy = { ...data };
  delete copy.revision;
  delete copy.updatedAt;
  return copy;
};
beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,raw_user_meta_data jsonb not null default '{}');
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade);
    insert into auth.users values('${a}','{}'),('${b}','{}'); insert into auth.sessions values('${session}','${a}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on function auth.uid(),auth.jwt() to anon,authenticated,service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;`);
  for (const name of (await readdir('supabase/migrations')).filter(n => n.endsWith('.sql')).sort()) await db.exec(await readFile(`supabase/migrations/${name}`, 'utf8'));
}, 30000);
afterAll(() => db.close());

const journey = {
  enrichFrom: 1700000000000,
  activities: [
    { ref: 'a', title: 'Morning drive', type: 'Driving', manualTags: ['work', 'early'], hiddenTags: [], enrichedAt: 1700000100000 },
    { ref: 'b', title: null, type: 'Walking', manualTags: [], hiddenTags: ['internal'], enrichedAt: null },
  ],
  // Reversed on purpose: a merge is the same record whichever side it is sent from.
  pairs: [
    { relation: 'link', left: 'b', right: 'a' },
    { relation: 'cut', left: 'a', right: 'c' },
    { relation: 'source', left: 'b', right: 'd' },
  ],
  stops: [
    { ref: 'dwell:a:1700000000', name: 'Cafe Anna', tags: ['coffee'], replaceTags: true },
    { ref: 'native:c:1700000600', ignored: true },
  ],
  places: [{ ref: '52.5163,13.3777', lookup: { nearbyName: 'Brandenburg Gate', categories: ['park'] } }],
  roads: [{ ref: 'a:1700000000:1700000060', record: { version: 2, status: 'route', distanceMeters: 800, line: 'abc' } }],
  summaries: [{ ref: 'a', snapshot: { distanceMeters: 1200, pointCount: 340 } }],
};

it('hands back an empty grouping before anything is stored', async () => {
  const data = await read();
  expect(data).toMatchObject({ version: 1, owner: a, links: [], cuts: [], sourceLinks: [], history: [],
    titles: {}, types: {}, manualTags: {}, hiddenTags: {}, enriched: {}, places: {}, roads: {},
    stopEdits: {}, distanceSummaries: {}, enrichFrom: null, revision: null, updatedAt: null });
  expect((await as('authenticated', a, revision(a))).rows[0].revision).toBeNull();
  const parsed = await import('../../src/lib/journeyGrouping.js');
  expect(parsed.validateGrouping(grouping(data), a)).not.toBeNull();
});

it('stores every decision and derived answer as one record each', async () => {
  expect((await mine(a, journey)).rows[0].data.revision).toBe(1);
  const data = await read();
  expect(data).toMatchObject({
    titles: { a: 'Morning drive' }, types: { a: 'Driving', b: 'Walking' },
    manualTags: { a: ['work', 'early'] }, hiddenTags: { b: ['internal'] },
    enriched: { a: 1700000100000 },
    links: ['["a","b"]'], cuts: ['["a","c"]'], sourceLinks: [['b', 'd']],
    stopEdits: { 'dwell:a:1700000000': { name: 'Cafe Anna', tags: ['coffee'], replaceTags: true },
      'native:c:1700000600': { ignored: true } },
    enrichFrom: 1700000000000, revision: 1,
  });
  expect(data.places['52.5163,13.3777']).toEqual({ nearbyName: 'Brandenburg Gate', categories: ['park'] });
  expect(data.roads['a:1700000000:1700000060'].distanceMeters).toBe(800);
  expect(data.distanceSummaries.a.pointCount).toBe(340);
  expect(Number.isFinite(Date.parse(data.updatedAt))).toBe(true);
  // The same answer the app validates locally, so a pull needs no translation.
  const parsed = await import('../../src/lib/journeyGrouping.js');
  expect(parsed.validateGrouping(grouping(data), a)).toMatchObject({ owner: a, titles: { a: 'Morning drive' } });
  const counts = await as('authenticated', a, `select
    (select count(*) from public.journey_activity_metadata where owner_id='${a}') as activities,
    (select count(*) from public.journey_pair_metadata where owner_id='${a}') as pairs,
    (select count(*) from public.journey_stop_metadata where owner_id='${a}') as stops`);
  expect(counts.rows[0]).toMatchObject({ activities: 2, pairs: 3, stops: 2 });
});

it('re-sends a value without duplicating it and refuses a stale write', async () => {
  // A retried request is the same records: one row, one more revision.
  expect((await mine(a, { activities: [journey.activities[0]] }, 1)).rows[0].data.revision).toBe(2);
  expect((await as('authenticated', a, `select count(*) as total from public.journey_activity_metadata where owner_id='${a}'`)).rows[0].total).toBe(2);
  await expect(mine(a, { activities: [{ ref: 'a', title: 'Stale' }] }, 1)).rejects.toThrow('conflict');
  expect((await read()).titles.a).toBe('Morning drive');
  expect((await mine(a, { activities: [{ ref: 'a', title: 'Renamed' }] }, 2)).rows[0].data.revision).toBe(3);
  expect((await read()).titles.a).toBe('Renamed');
});

it('writes nothing at all when one record in a batch is refused', async () => {
  await expect(mine(a, { activities: [{ ref: 'e', title: 'New' }], places: [{ ref: '0,0', lookup: 'nonsense' }] }, 3))
    .rejects.toThrow('Invalid place answer');
  const data = await read();
  expect(data.titles.e).toBeUndefined();
  expect(data.revision).toBe(3);
});

it('removes what the user undid and leaves everything else alone', async () => {
  expect((await mine(a, {
    activities: [{ ref: 'a', delete: true }],
    pairs: [{ relation: 'link', left: 'a', right: 'b', delete: true }],
    stops: [{ ref: 'dwell:a:1700000000', name: null }],
    roads: [{ ref: 'a:1700000000:1700000060', delete: true }],
  }, 3)).rows[0].data.revision).toBe(4);
  const data = await read();
  expect(data.titles.a).toBeUndefined();
  expect(data.links).toEqual([]);
  expect(data.cuts).toEqual(['["a","c"]']);
  expect(data.stopEdits['dwell:a:1700000000']).toBeUndefined();
  expect(data.roads).toEqual({});
  // Domains the batch did not mention keep their answers.
  expect(data.distanceSummaries.a).toEqual({ distanceMeters: 1200, pointCount: 340 });
  expect(data.places['52.5163,13.3777'].nearbyName).toBe('Brandenburg Gate');
});

it('decides the enrichment cutoff once per account', async () => {
  expect((await mine(a, { enrichFrom: 1800000000000 }, 4)).rows[0].data.revision).toBe(5);
  expect((await read()).enrichFrom).toBe(1700000000000);
  expect((await mine(b, { enrichFrom: 1900000000000 })).rows[0].data.revision).toBe(1);
  expect((await read(b)).enrichFrom).toBe(1900000000000);
});

it('refuses another account and hides its records', async () => {
  await expect(as('authenticated', a, snapshot(b))).rejects.toThrow('owner mismatch');
  await expect(as('authenticated', a, apply(b, { activities: [{ ref: 'x', title: 'Hijack' }] }))).rejects.toThrow();
  await expect(as('authenticated', a, revision(b))).rejects.toThrow('owner mismatch');
  expect((await as('authenticated', b, `select count(*) as total from public.journey_activity_metadata where owner_id='${a}'`)).rows[0].total).toBe(0);
  expect((await as('authenticated', b, `select count(*) as total from public.journey_metadata_state where owner_id='${a}'`)).rows[0].total).toBe(0);
  await expect(as('anon', '', snapshot(a))).rejects.toThrow(/owner mismatch|permission denied/);
  await expect(as('anon', '', `select count(*) from public.journey_activity_metadata`)).rejects.toThrow();
});

it('refuses changes the grouping screen could not have produced', async () => {
  await expect(mine(a, { history: [] })).rejects.toThrow('Unsupported journey change domain');
  await expect(mine(a, { titles: {} })).rejects.toThrow('Unsupported journey change domain');
  await expect(mine(a, { activities: 'nope' })).rejects.toThrow('must be lists');
  await expect(mine(a, { activities: [{ ref: 'a', type: 'Teleporting' }] })).rejects.toThrow('activity type');
  await expect(mine(a, { activities: [{ ref: 'x'.repeat(81), title: 'Long' }] })).rejects.toThrow('Invalid activity reference');
  await expect(mine(a, { activities: [{ ref: 'a', title: 'x'.repeat(151) }] })).rejects.toThrow('Invalid journey title');
  await expect(mine(a, { activities: [{ ref: 'a', manualTags: Array.from({ length: 21 }, (_, index) => `t${index}`) }] }))
    .rejects.toThrow('Too many journey tags');
  await expect(mine(a, { pairs: [{ relation: 'link', left: 'a', right: 'a' }] })).rejects.toThrow('Invalid journey pair');
  await expect(mine(a, { pairs: [{ relation: 'merge', left: 'a', right: 'b' }] })).rejects.toThrow('pair relation');
  await expect(mine(a, { stops: [{ ref: 'nope', name: 'x'.repeat(101) }] })).rejects.toThrow('Invalid stop name');
  await expect(mine(a, { summaries: [{ ref: 'a', snapshot: [] }] })).rejects.toThrow('Invalid distance summary answer');
  expect((await read()).revision).toBe(5);
});

it('reports a record it replaced instead of replacing it silently', async () => {
  // Two devices answer the same question at the same time. The later write still wins,
  // because a record is a value, but its answer names what it replaced.
  expect((await mine(a, { activities: [{ ref: 'a', title: 'Renamed on the iPhone' }] }, 5)).rows[0].data)
    .toEqual({ revision: 6, overwritten: [] });
  const second = (await mine(a, { activities: [{ ref: 'a', title: 'Renamed on the iPad' }] }, 6)).rows[0].data;
  expect(second.revision).toBe(7);
  expect(second.overwritten).toEqual([{ domain: 'activities', ref: 'a' }]);
  // Re-sending the value the cloud already holds is not an overwrite.
  expect((await mine(a, { activities: [{ ref: 'a', title: 'Renamed on the iPad' }] }, 7)).rows[0].data)
    .toEqual({ revision: 8, overwritten: [] });
  // Stop corrections and derived answers report the same way, in the order they land.
  expect((await mine(a, {
    stops: [{ ref: 'native:c:1700000600', name: 'Supermarket' }],
    places: [{ ref: '52.5163,13.3777', lookup: { nearbyName: 'Pariser Platz' } }],
  }, 8)).rows[0].data.overwritten).toEqual([
    { domain: 'stops', ref: 'native:c:1700000600' },
    { domain: 'places', ref: '52.5163,13.3777' },
  ]);
});

it('removes every record with the account', async () => {
  const c = '33333333-3333-4333-8333-333333333333';
  await db.exec(`reset role; insert into auth.users values('${c}','{}')`);
  await mine(c, { activities: [{ ref: 'z', title: 'Last drive' }], places: [{ ref: '1,2', lookup: { kind: 'park' } }] });
  expect((await as('service_role', '', `select count(*) as total from public.journey_activity_metadata where owner_id='${c}'`)).rows[0].total).toBe(1);
  await db.exec(`reset role; delete from auth.users where id='${c}'`);
  const left = await as('service_role', '', `select
    (select count(*) from public.journey_metadata_state where owner_id='${c}') as state,
    (select count(*) from public.journey_activity_metadata where owner_id='${c}') as activities,
    (select count(*) from public.journey_place_metadata where owner_id='${c}') as places`);
  expect(left.rows[0]).toEqual({ state: 0, activities: 0, places: 0 });
});

// End-to-end application reducers -> real SQL -> validation -> app reducers.
it('round trips merges, splits, source links, stop edits and reloads through SQL',async()=>{
 const {emptyGrouping,changeGrouping,buildJourneys}=await import('../../src/lib/journeyGrouping.js');
 const {groupingChanges}=await import('../../src/lib/journeyMetadata.js');
 const {validateGrouping}=await import('../../src/lib/journeyGrouping.js');
 const loadSnapshot=async()=>({metadata:validateGrouping(grouping(await read(owner)),owner)});
 const owner='44444444-4444-4444-8444-444444444444';
 await db.exec(`reset role; insert into auth.users values('${owner}','{}')`);
 const client={async rpc(name,args){try{
  const data=name==='journey_metadata_snapshot'?await read(owner):(await mine(owner,args.p_changes,args.p_expected_revision??'null')).rows[0].data;
  return {data,error:null};
 }catch(error){return {data:null,error:{message:error.message}};}}};
 const point=(latitude,timestamp)=>({latitude,longitude:151.2,timestamp,accuracy:5,speed:2,segment:0});
 const activities=[0,1,2].map((n)=>({id:['z','a','b'][n],ownerID:owner,source:'device',state:'finished',activity:'Walking',title:`Leg ${n}`,startedAt:10000+n*400,endedAt:10300+n*400,durationSeconds:300,distanceMeters:400,points:[point(-33.86+n*.001,10000+n*400),point(-33.859+n*.001,10300+n*400)],details:{tags:[]}}));
 const context={owner,activities,vehicles:[],places:[]};
 let local=emptyGrouping(owner),rev=null;
 const roundTrip=async action=>{
  const next=changeGrouping(local,action,context);
  rev=(await mine(owner,groupingChanges(local,next),rev??'null')).rows[0].data.revision;
  local=(await loadSnapshot(client,owner)).metadata;return local;
 };
 // Older accounts still hold links and cuts: they are stored and read back, and no longer group anything.
 const edit=async change=>{const next={...local,...change};rev=(await mine(owner,groupingChanges(local,next),rev??'null')).rows[0].data.revision;local=(await loadSnapshot(client,owner)).metadata;return local;};
 await edit({links:['["a","b"]','["a","z"]']});
 expect(local.links).toEqual(['["a","b"]','["a","z"]']);
 expect(buildJourneys(activities,{...context,metadata:local}).journeys).toHaveLength(3);
 await roundTrip({type:'stop',id:'["a","z"]',name:'Cafe',tags:['coffee'],replaceTags:true});
 expect(local.stopEdits['["a","z"]']).toEqual({name:'Cafe',tags:['coffee'],replaceTags:true});
 await edit({links:['["a","b"]'],cuts:['["a","z"]']});
 expect(local.links).toEqual(['["a","b"]']);expect(local.cuts).toEqual(['["a","z"]']);
 const next={...local,sourceLinks:[['linked:z','z']]};
 await mine(owner,groupingChanges(local,next),rev);
 const reloaded=(await loadSnapshot(client,owner)).metadata;
 expect(reloaded.sourceLinks).toEqual([['linked:z','z']]);
 expect(reloaded.cuts.every(pair=>typeof pair==='string'&&Array.isArray(JSON.parse(pair)))).toBe(true);
 expect(reloaded.stopEdits).toEqual(local.stopEdits);
});

// A client for the app's journey store that runs each RPC as the signed-in person against real SQL.
const sqlClient=(owner,calls=[])=>({rpc:async(name,args)=>{calls.push({name,args});try{
 return {data:(await as('authenticated',owner,`select public.${name}(${Object.entries(args).map(([key,value])=>`${key}=>${key==='p_changes'?`$json$${JSON.stringify(value)}$json$::jsonb`:sqlValue(value)}`).join(',')}) as data`)).rows[0].data};
}catch(error){return {error:{message:error.message}};}}});
const memoryDevice=async(createJourneySync,owner)=>{let rows={};const device=createJourneySync({owner,preferences:{},savePreferences:async()=>{},storage:{read:async()=>structuredClone(rows),commit:async ops=>{const next=structuredClone(rows);for(const op of ops)if(op.remove)delete next[op.key];else next[op.key]=structuredClone(op.value);rows=next;}}});await device.ready();return device;};

it('two phones editing online with real revision checks: each edit builds on Supabase current state, so nothing is lost or duplicated',async()=>{
 const {createJourneySync,commitJourneyChanges,refreshJourneyMetadata}=await import('../../src/lib/journeyMetadataStore.js');
 const owner='55555555-5555-4555-8555-555555555555',id=selectiveID(7100);
 await db.exec(`reset role; insert into auth.users values('${owner}','{}');insert into public.activities(id,owner_id,title,activity,recording_mode,started_at,ended_at,duration_seconds,distance_meters,route_points) values('${id}','${owner}','Original','Walking','manual','2026-11-08T00:00:00Z','2026-11-08T01:00:00Z',3600,100,'[]')`);
 const calls=[],client=sqlClient(owner,calls);
 const one=await memoryDevice(createJourneySync,owner),two=await memoryDevice(createJourneySync,owner);
 one.configureScope([id]);two.configureScope([id]);
 const context=device=>({client,owner,read:device.read,write:device.write,ready:device.ready,scope:device.scope});
 await refreshJourneyMetadata(context(one));await refreshJourneyMetadata(context(two));
 await commitJourneyChanges(context(one),base=>({...base,titles:{...base.titles,[id]:'From A'}}));
 // B returns to the app and sees A's title; it never had a copy of its own to reconcile.
 await refreshJourneyMetadata(context(two));
 expect(two.read().metadata.titles[id]).toBe('From A');
 // Both then edit different fields of the same journey. B's edit reads Supabase first, so A's title survives.
 await commitJourneyChanges(context(one),base=>({...base,titles:{...base.titles,[id]:'A second title'}}));
 await commitJourneyChanges(context(two),base=>({...base,manualTags:{...base.manualTags,[id]:['B tag']}}));
 expect(await read(owner)).toMatchObject({titles:{[id]:'A second title'},manualTags:{[id]:['B tag']}});
 // The same field: the later confirmed edit is the one Supabase holds, and A adopts it on refresh.
 await commitJourneyChanges(context(one),base=>({...base,titles:{...base.titles,[id]:'A competing title'}}));
 await commitJourneyChanges(context(two),base=>({...base,titles:{...base.titles,[id]:'B competing title'}}));
 expect((await read(owner)).titles[id]).toBe('B competing title');
 await refreshJourneyMetadata(context(one));
 expect(one.read().metadata.titles[id]).toBe('B competing title');
 expect(one.read().metadata.manualTags[id]).toEqual(['B tag']);
 // The server itself refuses a write built on a stale revision, without storing any of it.
 await expect(mine(owner,{activities:[{ref:'untouched',title:'stale'}]},1)).rejects.toThrow('conflict');
 expect((await read(owner)).titles.untouched).toBeUndefined();
});

it('can reapply the unshipped migration without losing existing records',async()=>{
 const before=await read();
 await db.exec(`reset role`);
 await db.exec(await readFile('supabase/migrations/20261120000000_journey_metadata_records.sql','utf8'));
 expect(await read()).toEqual(before);
});

it('preserves a large reconstructed route and all 60 legacy hidden tags',async()=>{
 const owner='66666666-6666-4666-8666-666666666666';
 await db.exec(`reset role; insert into auth.users values('${owner}','{}')`);
 const hiddenTags=Array.from({length:60},(_,i)=>`hidden ${i}`),line='abc'.repeat(180000);
 await mine(owner,{activities:[{ref:'large',hiddenTags}],roads:[{ref:'large:10:20',record:{version:1,status:'route',line,distanceMeters:1000}}]});
 const result=await read(owner);
 expect(result.hiddenTags.large).toEqual(hiddenTags);expect(result.roads['large:10:20'].line).toBe(line);
});

it('does not erase the only legacy cloud copy during an ordinary settings backup',async()=>{
 const owner='77777777-7777-4777-8777-777777777777',fingerprint='1'.repeat(64),next='2'.repeat(64);
 await db.exec(`reset role; insert into auth.users values('${owner}','{}')`);
 const legacy=JSON.stringify({version:1,owner,titles:{a:'Legacy title'},links:[],cuts:[],history:[],places:{},stopEdits:{}});
 await as('authenticated',owner,`select public.backup_account_settings('${owner}',$payload$${JSON.stringify({displayName:'Old',journeyGrouping:legacy})}$payload$,'${fingerprint}',null)`);
 await as('authenticated',owner,`select public.backup_account_settings('${owner}','{"displayName":"New settings"}','${next}',1)`);
 const stored=(await as('authenticated',owner,`select payload from public.account_settings where owner_id='${owner}'`)).rows[0].payload;
 expect(stored.displayName).toBe('New settings');expect(stored.journeyGrouping).toBe(legacy);
});

it('a merge and a later split of the same pair leave one confirmed choice',async()=>{
 const {emptyGrouping}=await import('../../src/lib/journeyGrouping.js');
 const {groupingChanges}=await import('../../src/lib/journeyMetadata.js');
 const owner='88888888-8888-4888-8888-888888888888';
 await db.exec(`reset role; insert into auth.users values('${owner}','{}')`);
 const before=emptyGrouping(owner),merge={...before,links:['["a","b"]']},split={...before,cuts:['["a","b"]']};
 await mine(owner,groupingChanges(before,merge));
 expect((await read(owner)).links).toEqual(['["a","b"]']);
 await mine(owner,groupingChanges(merge,split));
 const stored=await read(owner);
 expect(stored.links).toEqual([]);expect(stored.cuts).toEqual(['["a","b"]']);
});

const selectiveOwner='99999999-9999-4999-8999-999999999999';
const selectiveID=i=>`d${String(i).padStart(7,'0')}-0000-4000-8000-000000000000`;
const sqlValue=value=>value===null?'null':Array.isArray(value)?`array[${value.map(sqlValue).join(',')}]::text[]`:typeof value==='string'?`'${value.replaceAll("'","''")}'`:String(value);
const selectiveRPC=async (args,owner=selectiveOwner)=> (await as('authenticated',owner,`select public.${Object.hasOwn(args,'p_journal_dates')?'journey_metadata_date_page':'journey_metadata_snapshot'}(${Object.entries({p_owner:owner,...args}).map(([key,value])=>`${key}=>${sqlValue(value)}`).join(',')}) as data`)).rows[0].data;
it('selectively lists a 5000-activity account without downloading historical geometry',async()=>{
 await db.exec(`reset role; insert into auth.users values('${selectiveOwner}','{}');
  insert into public.journey_metadata_state(owner_id,enrich_from,revision) values('${selectiveOwner}',1700000000000,1);
  alter table public.activities disable trigger journey_activity_change;
  insert into public.activities(id,owner_id,title,activity,recording_mode,started_at,ended_at,distance_meters,duration_seconds,route_points)
   select ('d'||lpad(i::text,7,'0')||'-0000-4000-8000-000000000000')::uuid,'${selectiveOwner}','Walk '||i,'Walking','manual',
    '2026-11-08T10:00:00Z'::timestamptz-i*interval '1 day','2026-11-08T11:00:00Z'::timestamptz-i*interval '1 day',1000,3600,
    '[{"latitude":-34,"longitude":151,"timestamp":1},{"latitude":-34.01,"longitude":151.01,"timestamp":2}]'::jsonb from generate_series(0,4999) i;
  alter table public.activities enable trigger journey_activity_change;
  insert into public.journey_activity_metadata(owner_id,ref,enriched_at) select '${selectiveOwner}',id::text,1700000000001 from public.activities where owner_id='${selectiveOwner}';
  insert into public.journey_road_metadata(owner_id,ref,record) select '${selectiveOwner}',id::text||':1:2',jsonb_build_object('line',repeat('x',2000),'distanceMeters',2000,'status','route','version',1) from public.activities where owner_id='${selectiveOwner}';`);
 const today=await selectiveRPC({p_refs:[],p_list:true,p_from:'2026-11-08T00:00:00Z',p_to:'2026-11-09T00:00:00Z'});
 expect(today.pageRefs).toEqual([selectiveID(0)]);expect(today.activityRows).toHaveLength(1);
 expect(today.activityRows[0].route_points).toBeNull();expect(today.roads).toEqual({});expect(today.places).toEqual({});
 expect(JSON.stringify(today).length).toBeLessThan(10000);
 const first=await selectiveRPC({p_refs:[],p_list:true});
 expect(first.pageRefs).toHaveLength(50);expect(first.activityRows).toHaveLength(50);expect(first.nextActivity.id).toBe(selectiveID(49));
 const second=await selectiveRPC({p_refs:[],p_list:true,p_before:first.nextActivity.at,p_before_id:first.nextActivity.id,p_before_metric:first.nextActivity.metric});
 expect(second.pageRefs[0]).toBe(selectiveID(50));expect(second.pageRefs).toHaveLength(50);
 const detail=await selectiveRPC({p_refs:[selectiveID(4999)],p_detail_refs:[selectiveID(4999)],p_geometry:true});
 expect(Object.keys(detail.roads)).toEqual([selectiveID(4999)+':1:2']);expect(detail.activityRows[0].route_points).toHaveLength(2);
 expect(detail.scope).toEqual([selectiveID(4999)]);
},30000);

it('returns cursor-paged invalidations and retains deletion tombstones without historical payloads',async()=>{
 const before=(await selectiveRPC({p_refs:[]})).revision;
 await mine(selectiveOwner,{activities:[{ref:selectiveID(0),title:'Changed on A'},{ref:selectiveID(1),title:'Second rename'}]},before);
 let first=await selectiveRPC({p_refs:[],p_since_revision:before,p_limit:1});
 expect(first.invalidations).toHaveLength(1);expect(first.next).toBeTruthy();expect(first.activityRows).toEqual([]);expect(first.roads).toEqual({});
 const second=await selectiveRPC({p_refs:[],p_since_revision:before,p_limit:1,p_at_revision:first.atRevision,p_cursor:first.next});
 expect(second.invalidations).toHaveLength(1);expect(second.next).toBeNull();
 await mine(selectiveOwner,{roads:[{ref:selectiveID(0)+':1:2',delete:true}]},first.revision);
 first=await selectiveRPC({p_refs:[],p_since_revision:first.revision});
 expect(first.invalidations).toMatchObject([{domain:'roads',deleted:true}]);expect(JSON.stringify(first).length).toBeLessThan(2000);
});

it('closes merged/split/source context across dates and page boundaries',async()=>{
 const revision=(await selectiveRPC({p_refs:[]})).revision;
 await mine(selectiveOwner,{pairs:[{relation:'link',left:selectiveID(49),right:selectiveID(50)},{relation:'source',left:selectiveID(50),right:selectiveID(51)},{relation:'cut',left:selectiveID(51),right:selectiveID(52)}],stops:[{ref:JSON.stringify([selectiveID(49),selectiveID(50)]),name:'Across dates'}]},revision);
 const scoped=await selectiveRPC({p_refs:[selectiveID(49)]});
 expect(new Set(scoped.scope)).toEqual(new Set([selectiveID(49),selectiveID(50),selectiveID(51)]));
 expect(scoped.activityRows).toHaveLength(3);expect(scoped.links).toEqual([JSON.stringify([selectiveID(49),selectiveID(50)])]);
 expect(scoped.cuts).toEqual([JSON.stringify([selectiveID(51),selectiveID(52)])]);
 expect(scoped.stopEdits[JSON.stringify([selectiveID(49),selectiveID(50)])].name).toBe('Across dates');
 await expect(selectiveRPC({p_refs:[selectiveID(0)]},a)).resolves.toMatchObject({activityRows:[],roads:{}});
 await expect(as('authenticated',a,`select public.journey_metadata_snapshot('${selectiveOwner}',array['${selectiveID(0)}'])`)).rejects.toThrow('owner mismatch');
});

it('publishes idempotent segments from a private activity without revealing the activity',async()=>{
 const id='e0000000-0000-4000-8000-000000000001';
 const geometry=JSON.stringify(Array.from({length:10},(_,i)=>[-34+i*0.0001,151]));
 const proposal=`select public.create_mtb_segment(p_client_id=>'${id}',p_name=>'Shared selected descent',p_geometry=>'${geometry}'::jsonb,p_distance_meters=>100) as id`;
 expect((await as('authenticated',a,proposal)).rows[0].id).toBe(id);
 expect((await as('authenticated',a,proposal)).rows[0].id).toBe(id);
 // Published at once: no moderation step.
 expect((await as('authenticated',a,`select status,visibility from public.mtb_segments where id='${id}'`)).rows[0]).toEqual({status:'approved',visibility:'public'});
 expect((await as('authenticated',b,`select id from public.mtb_segments where id='${id}'`)).rows).toEqual([{id}]);
 await expect(as('authenticated',b,proposal)).rejects.toThrow('another creator');
 await expect(as('anon','',proposal)).rejects.toThrow();
 // A replacement client and another ordinary user discover the same permanent row.
 const publicRows=(await as('authenticated',selectiveOwner,`select * from public.mtb_segments_in_bbox(-34.1,-33.9,150.9,151.1)`)).rows;
 expect(publicRows.some(row=>row.id===id&&row.status==='approved'&&row.visibility==='public')).toBe(true);
 const shared=publicRows.find(row=>row.id===id);
 expect(shared.geometry).toEqual(JSON.parse(geometry));
 expect(JSON.stringify(shared)).not.toMatch(/route_points|heartRate|energy|timestamp|privateActivity/);
 expect((await as('authenticated',selectiveOwner,`select id from public.activities where owner_id='${a}'`)).rows).toEqual([]);
 expect((await as('authenticated',a,proposal)).rows[0].id).toBe(id);
 // The creator renaming on the device edits the same segment; the route is unchanged.
 expect((await as('authenticated',a,proposal.replace('Shared selected descent','Renamed descent'))).rows[0].id).toBe(id);
 expect((await as('authenticated',b,`select name from public.mtb_segments where id='${id}'`)).rows[0].name).toBe('Renamed descent');
 expect(Number((await as('service_role','',`select count(*) from public.mtb_segment_geometry where segment_id='${id}'`)).rows[0].count)).toBe(1);
});

it('cleans metadata only for an actual cloud recording deletion and journals all removed records',async()=>{
 const id=selectiveID(49),peer=selectiveID(50);
 await mine(selectiveOwner,{activities:[{ref:id,title:'Delete me'}],roads:[{ref:`${id}:1:2`,record:{line:'saved'}}],summaries:[{ref:id,snapshot:{pointCount:2}}],stops:[{ref:`native:${id}:1`,name:'Stop'}],pairs:[{relation:'source',left:id,right:peer}]});
 const before=(await as('authenticated',selectiveOwner,revision(selectiveOwner))).rows[0].revision;
 await as('authenticated',selectiveOwner,`delete from public.activities where id='${id}'`);
 const scoped=await selectiveRPC({p_refs:[id],p_detail_refs:[id]});
 expect(scoped.unavailableRefs).toContain(id);expect(scoped.titles[id]).toBeUndefined();expect(scoped.roads[`${id}:1:2`]).toBeUndefined();expect(scoped.distanceSummaries[id]).toBeUndefined();expect(scoped.stopEdits[`native:${id}:1`]).toBeUndefined();
 const changed=await selectiveRPC({p_refs:[],p_since_revision:before});
 expect(changed.invalidations).toContainEqual(expect.objectContaining({domain:'activityRows',ref:id,deleted:true}));
 expect(changed.invalidations).toContainEqual(expect.objectContaining({domain:'activities',ref:id,deleted:true}));
});

it('reapplies selective/cache and segment migrations without removing saved records',async()=>{
 await as('service_role','',`select 1`);
 const before=(await db.query(`select count(*) from public.journey_road_metadata`)).rows;
 await db.exec('reset role');
 for(const file of ['20261121000000_selective_journey_cache.sql','20261122000000_mtb_segment_persistence.sql'])await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
 expect((await db.query(`select count(*) from public.journey_road_metadata`)).rows).toEqual(before);
});

it('refreshing from real SQL: an idle phone asks only for the revision, and a change elsewhere is read as an invalidation',async()=>{
 const {createJourneySync,commitJourneyChanges,refreshJourneyMetadata}=await import('../../src/lib/journeyMetadataStore.js');
 const owner='85858585-8585-4585-8585-858585858585',id=selectiveID(7000),calls=[];
 await db.exec(`reset role;insert into auth.users values('${owner}','{}');insert into public.activities(id,owner_id,title,activity,recording_mode,started_at,ended_at,duration_seconds,distance_meters,route_points) values('${id}','${owner}','Original','Walking','manual','2026-11-08T00:00:00Z','2026-11-08T01:00:00Z',3600,100,'[]')`);
 const client=sqlClient(owner,calls);
 const A=await memoryDevice(createJourneySync,owner),B=await memoryDevice(createJourneySync,owner);A.configureScope([id]);B.configureScope([id]);
 const context=device=>({client,owner,read:device.read,write:device.write,ready:device.ready,scope:device.scope});
 expect((await refreshJourneyMetadata(context(A))).state).toBe('active');expect((await refreshJourneyMetadata(context(B))).state).toBe('active');
 await commitJourneyChanges(context(A),base=>({...base,titles:{...base.titles,[id]:'From A'}}));
 await refreshJourneyMetadata(context(B));
 expect(B.read().metadata.titles[id]).toBe('From A');
 expect(calls.filter(call=>call.name==='journey_metadata_snapshot').every(call=>Array.isArray(call.args.p_refs))).toBe(true);
 // Settled, a refresh needs only the revision: no snapshot, no write.
 await refreshJourneyMetadata(context(B));calls.length=0;await refreshJourneyMetadata(context(B));
 expect(calls.map(call=>call.name)).toEqual(['journey_metadata_revision']);
});

it('invalidates saved home places and private photo descriptors independently of local activity edits',async()=>{
 const id=selectiveID(0),place='c1000000-0000-4000-8000-000000000001',photo='c2000000-0000-4000-8000-000000000001';
 const before=(await as('authenticated',selectiveOwner,revision(selectiveOwner))).rows[0].revision;
 await as('authenticated',selectiveOwner,`insert into public.saved_places(id,owner_id,name,kind,latitude,longitude,radius) values('${place}','${selectiveOwner}','My home','home',-34,151,100)`);
 await as('service_role','',`insert into public.media_assets(id,owner_id,activity_id,object_key,byte_size,mime_type) values('${photo}','${selectiveOwner}','${id}','${selectiveOwner}/${id}/${photo}.jpg',100,'image/jpeg')`);
 const changed=await selectiveRPC({p_refs:[],p_since_revision:before});
 // Saving a place touches every activity's updated_at; that must not journal the whole history.
 expect(changed.revision-before).toBeLessThan(5);expect(changed.invalidations.length).toBeLessThan(5);
 expect(changed.invalidations).toContainEqual(expect.objectContaining({domain:'savedPlaces',ref:place}));
 expect(changed.invalidations).toContainEqual(expect.objectContaining({domain:'activityRows',ref:id}));
 expect((await selectiveRPC({p_refs:[]})).savedPlaces).toContainEqual(expect.objectContaining({id:place,name:'My home'}));
 expect((await selectiveRPC({p_refs:[id],p_detail_refs:[id],p_geometry:true})).activityRows[0].photos).toContainEqual(expect.objectContaining({id:photo}));
 await expect(selectiveRPC({p_refs:[],p_since_revision:0,p_limit:null})).rejects.toThrow('scope is too large');
},30000);

it('syncs a private Gym classification and preserves owner access',async()=>{
 await db.exec('reset role');
 await db.exec(await readFile('supabase/migrations/20261128000000_gym_activity.sql','utf8'));
 await mine(a,{activities:[{ref:'gym-session',title:'Gym cardio',type:'Gym'}]});
 expect((await as('authenticated',a,"select type from public.journey_activity_metadata where ref='gym-session'")).rows).toEqual([{type:'Gym'}]);
 expect((await as('authenticated',b,"select type from public.journey_activity_metadata where ref='gym-session'")).rows).toEqual([]);
});

it('syncs a private Rope skipping classification through the same function, and still refuses unknown types',async()=>{
 await db.exec('reset role');
 await db.exec(await readFile('supabase/migrations/20261214010000_rope_skipping_journey_type.sql','utf8'));
 await mine(a,{activities:[{ref:'rope-session',title:'Skipping',type:'Rope skipping'},{ref:'gym-again',type:'Gym'}]});
 expect((await as('authenticated',a,"select ref,type from public.journey_activity_metadata where ref in ('rope-session','gym-again') order by ref")).rows).toEqual([{ref:'gym-again',type:'Gym'},{ref:'rope-session',type:'Rope skipping'}]);
 await expect(mine(a,{activities:[{ref:'nope',type:'Underwater basket weaving'}]})).rejects.toThrow('Unsupported journey activity type');
 expect((await as('authenticated',b,"select type from public.journey_activity_metadata where ref='rope-session'")).rows).toEqual([]);
});

it('syncs private Pilates and Strength training classifications and preserves existing activity types',async()=>{
 await db.exec('reset role');
 await db.exec(await readFile('supabase/migrations/20261214020000_pilates_journey_type.sql','utf8'));
 await mine(a,{activities:[{ref:'pilates-session',type:'Pilates'},{ref:'rope-session',type:'Rope skipping'},{ref:'strength-session',type:'Strength training'}]});
 expect((await as('authenticated',a,"select ref,type from public.journey_activity_metadata where ref in ('pilates-session','rope-session','strength-session') order by ref")).rows).toEqual([{ref:'pilates-session',type:'Pilates'},{ref:'rope-session',type:'Rope skipping'},{ref:'strength-session',type:'Strength training'}]);
 expect((await as('authenticated',b,"select type from public.journey_activity_metadata where ref='pilates-session'")).rows).toEqual([]);
});

it('filters manual and historical activities by local start-day bounds before advancing the cloud cursor',async()=>{
 const owner='4b74c551-b63e-44d8-ab10-55a56d51c7aa';
 await db.exec(`reset role;insert into auth.users values('${owner}','{}');
  insert into public.activities(id,owner_id,title,activity,recording_mode,started_at,ended_at,distance_meters,duration_seconds)
   select ('e'||lpad(i::text,7,'0')||'-0000-4000-8000-000000000000')::uuid,'${owner}','Walk '||i,'Walking',
    case when i=0 then 'automatic' when i%3=0 then 'watch' when i%3=1 then 'historical' else 'manual' end,
    case when i>60 then '2026-10-03T13:59Z'::timestamptz else '2026-10-03T14:00Z'::timestamptz end + i*interval '1 second'
     - case when i>60 then interval '1 hour' else interval '0 seconds' end,
    '2026-10-05T18:00Z',1000,3600 from generate_series(0,120) i;`);
 // Start of Sydney's 23-hour spring-forward day.
 const ids=page=>page.pageRefs;
 const filter={p_refs:[],p_list:true,p_journal_dates:true,p_from:'2026-10-03T14:00Z',p_to:'2026-10-04T13:00Z'};
 const first=await selectiveRPC({...filter,p_sort:'distance'},owner);
 expect(ids(first)).toHaveLength(50);
 expect(ids(first)[0]).toBe(selectiveID(60).replace(/^d/,'e'));
 const {at,id,metric}=first.nextActivity;
 const second=await selectiveRPC({...filter,p_sort:'distance',p_before:at,p_before_id:id,p_before_metric:metric},owner);
 expect(ids(second)).toHaveLength(11);
 expect(second.nextActivity).toBeNull();
 const next=await selectiveRPC({...filter,p_from:filter.p_to,p_to:'2026-10-05T13:00Z'},owner);
 expect(ids(next)).toEqual([selectiveID(0).replace(/^d/,'e')]);
 const map=await selectiveRPC({...filter,p_journal_dates:false,p_from:filter.p_to,p_to:'2026-10-05T13:00Z'},owner);
 expect(ids(map)).toHaveLength(50);
});
