import {expect,it} from 'vitest';
import {emptyProfile} from './frostSiegeProfile.js';
import {
 adoptCloud,flushOutbox,loadProfile,normalizeProfile,offlineError,pendingRuns,recordRun,saveProfile,
 storageKey,syncProfile,reconcileSync,nextTicket,queuePending,saveCampaign,syncFamily,MAX_PENDING_SAVES,
} from './frostSiegeStore.js';

const NOW=new Date('2026-12-21T10:00:00.000Z');

function summaryFor(id,overrides={}){
 return {id,level:1,weapon:'slingshot',victory:true,stars:2,score:600,waves:3,durationMs:30000,
  shots:12,hits:9,enemiesDefeated:10,longestStreak:4,accuracy:.75,endless:false,counters:{},...overrides};
}

function payloadFor(id){
 return {v:1,id,level:1,weapon:'slingshot',seed:11,steps:40,people:[],inputs:[{step:3,x:0,y:60,heldMs:0}]};
}

function fakeApi({online=true,reject}={}){
 const submitted=[];
 let xp=0;
 const cloud=()=>({profile:{revision:submitted.length,xp,highestLevel:0,levels:{}},periods:{}});
 return {
  submitted,
  async submitRun(payload){
   if(!online)throw offlineError();
   if(reject?.(payload)){
    const error=new Error('Run rejected by the server.');
    error.status=400;error.rejected=true;
    throw error;
   }
   submitted.push(payload);
   xp+=90;
   return cloud();
  },
  async fetchProfile(){
   if(!online)throw offlineError();
   return cloud();
  },
 };
}

function queued(ids,profile=emptyProfile()){
 let current=profile;
 for(const id of ids)current=recordRun(current,{summary:summaryFor(id),payload:payloadFor(id),now:NOW}).profile;
 return current;
}

it('queues finished runs in order and ignores duplicate ids',()=>{
 const profile=queued(['fs-run-1','fs-run-2']);
 expect(pendingRuns(profile)).toBe(2);
 expect(profile.outbox.map(entry=>entry.payload.id)).toEqual(['fs-run-1','fs-run-2']);
 expect(profile.outbox[0].queuedAt).toBe(NOW.toISOString());
 const again=recordRun(profile,{summary:summaryFor('fs-run-1'),payload:payloadFor('fs-run-1'),now:NOW}).profile;
 expect(again.outbox.map(entry=>entry.payload.id)).toEqual(['fs-run-1','fs-run-2']);
 expect(again.levels['1'].plays).toBe(2);
});

it('flushes the queue, adopts the server profile and empties the outbox',async()=>{
 const api=fakeApi();
 const profile=queued(['fs-run-1','fs-run-2']);
 const outcome=await flushOutbox({profile,api,now:NOW});
 expect(api.submitted.map(payload=>payload.id)).toEqual(['fs-run-1','fs-run-2']);
 expect(outcome.sent).toBe(2);
 expect(outcome.errors).toEqual([]);
 expect(outcome.profile.outbox).toEqual([]);
 expect(outcome.profile.xp).toBe(180);
 expect(outcome.profile.revision).toBe(2);
});

it('keeps queued runs when the device is offline',async()=>{
 const api=fakeApi({online:false});
 const profile=queued(['fs-run-1']);
 const outcome=await flushOutbox({profile,api,now:NOW});
 expect(outcome.sent).toBe(0);
 expect(outcome.errors).toHaveLength(1);
 expect(outcome.errors[0]).toMatch(/offline/i);
 expect(outcome.profile.outbox.map(entry=>entry.payload.id)).toEqual(['fs-run-1']);
 await expect(syncProfile({profile,api,now:NOW})).rejects.toMatchObject({offline:true});
});

it('drops a rejected run but still submits the ones behind it',async()=>{
 const api=fakeApi({reject:payload=>payload.id==='fs-run-1'});
 const profile=queued(['fs-run-1','fs-run-2']);
 const outcome=await flushOutbox({profile,api,now:NOW});
 expect(api.submitted.map(payload=>payload.id)).toEqual(['fs-run-2']);
 expect(outcome.sent).toBe(1);
 expect(outcome.errors).toEqual(['Run rejected by the server.']);
 expect(outcome.profile.outbox).toEqual([]);
});

it('stops flushing on a sign-in error so nothing is lost',async()=>{
 const api={submitted:[],async submitRun(){const error=new Error('Sign in to sync.');error.auth=true;throw error;}};
 const profile=queued(['fs-run-1','fs-run-2']);
 const outcome=await flushOutbox({profile,api,now:NOW});
 expect(outcome.sent).toBe(0);
 expect(outcome.profile.outbox).toHaveLength(2);
});

it('syncs by flushing the outbox, then adopting the authoritative server profile',async()=>{
 const api=fakeApi();
 api.fetchProfile=async()=>({
  profile:{revision:3,xp:900,highestLevel:1,levels:{'1':{cleared:true,stars:2,bestScore:900}},counters:{shot:1}},
  periods:{daily:{period:'2026-12-21',counters:{spiders:3},awarded:[]}},
 });
 const profile={...queued(['fs-run-1','fs-run-2']),weapon:'rifle',settings:{sound:false,haptics:true}};
 const outcome=await syncProfile({profile,api,now:NOW});
 expect(api.submitted.map(payload=>payload.id)).toEqual(['fs-run-1','fs-run-2']);
 expect(outcome.sent).toBe(2);
 expect(outcome.profile).toMatchObject({revision:3,xp:900,highestLevel:1,weapon:'rifle',settings:{sound:false,haptics:true}});
 // A cloud profile that outranks the equipped weapon unlocks it; a stale rank keeps the fallback.
 expect(adoptCloud({profile:{revision:1,xp:10,levels:{}}},{...emptyProfile(),weapon:'rifle'}).weapon).toBe('slingshot');
 expect(outcome.profile.outbox).toEqual([]);
 expect(outcome.profile.levels['1']).toMatchObject({cleared:true,stars:2,bestScore:900});
 expect(outcome.profile.periods.daily.counters.spiders).toBe(3);
});


it('round-trips through storage and repairs malformed profiles',()=>{
 const store=new Map();
 const storage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
 expect(saveProfile(queued(['fs-run-1'],emptyProfile()),'u1',storage)).toBe(true);
 const loaded=loadProfile('u1',storage);
 expect(loaded.outbox).toHaveLength(1);
 expect(loaded.outbox[0].payload.id).toBe('fs-run-1');
 expect(storageKey('u1')).toBe('letm3go:frost-siege:v1:u1');
 expect(loadProfile('missing',storage).xp).toBe(0);

 storage.setItem(storageKey('broken'),'{not json');
 expect(loadProfile('broken',storage)).toMatchObject(emptyProfile());

 const repaired=normalizeProfile({xp:-50,weapon:'laser',levels:{'1':{cleared:true,stars:99},bad:null},
  outbox:[{payload:{id:''}},{payload:payloadFor('fs-ok-1')},{payload:payloadFor('fs-ok-1')}],settings:{sound:false}});
 expect(repaired.xp).toBe(0);
 expect(repaired.weapon).toBe('slingshot');
 expect(repaired.levels['1']).toMatchObject({cleared:true,stars:3});
 expect(repaired.outbox.map(entry=>entry.payload.id)).toEqual(['fs-ok-1']);
 expect(repaired.settings).toEqual({sound:false,haptics:true});

 // A save from before the loadout was trimmed can still name a retired weapon;
 // it must never come back as the weapon in hand.
 const retired=normalizeProfile({xp:9000,weapon:'nuke'});
 expect(retired.weapon).toBe('slingshot');
 expect(adoptCloud({profile:{revision:1,xp:9000,levels:{}}},{...emptyProfile(),xp:9000,weapon:'nuke'}).weapon)
  .toBe('slingshot');
 expect(adoptCloud({profile:{revision:1,xp:9000,levels:{}}},{...emptyProfile(),xp:9000,weapon:'avalanche'}).weapon)
  .toBe('avalanche');
});

it('merges a cloud profile without losing local settings or queue',()=>{
 const local={...queued(['fs-run-1']),weapon:'rifle',settings:{sound:false,haptics:true},achievements:{first_snow:NOW.toISOString()}};
 const merged=adoptCloud({profile:{revision:4,xp:900,highestLevel:2,
  levels:{'1':{cleared:true,stars:3,bestScore:700},'2':{cleared:false,stars:0}},counters:{shots:40,hits:30}},
  periods:{daily:{period:'2026-12-21',counters:{spiders:4},awarded:[]}}},local);
 expect(merged).toMatchObject({revision:4,xp:900,highestLevel:2,weapon:'rifle',settings:{sound:false,haptics:true}});
 expect(merged.levels['1']).toMatchObject({cleared:true,stars:3,bestScore:700});
 expect(merged.periods.daily).toMatchObject({period:'2026-12-21'});
 expect(merged.periods.daily.counters.spiders).toBe(4);
 expect(merged.outbox).toHaveLength(1);
 expect(merged.achievements.first_snow).toBe(NOW.toISOString());
});



it.each([409,429,503,0])('keeps the entire queue after a transient HTTP %i failure',async status=>{
 const {translateFunctionError}=await import('./frostSiegeApi.js');
 const error=await translateFunctionError({context:{status}});
 const profile=queued(['fs-run-1','fs-run-2']);
 const outcome=await flushOutbox({profile,api:{async submitRun(){throw error;}}});
 expect(outcome.profile.outbox).toEqual(profile.outbox);
 expect(outcome.rejected).toEqual([]);
});

it('preserves new runs and preferences changed during a pending sync',async()=>{
 const profile=queued(['fs-run-1']);
 const api=fakeApi();
 api.fetchProfile=async()=>({profile:{revision:1,xp:900,counters:{runs:1}}});
 const pending=syncProfile({profile,api,now:NOW});
 const local={...queued(['fs-run-2'],profile),weapon:'rifle',settings:{sound:false,haptics:true}};
 const merged=reconcileSync(local,await pending,NOW);
 expect(merged.outbox.map(entry=>entry.id)).toEqual(['fs-run-2']);
 expect(merged.counters.runs).toBe(2);
 expect(merged.recent).toEqual(local.recent);
 expect(merged.weapon).toBe('rifle');
 expect(merged.settings).toEqual(local.settings);
});

it('keeps offline runs beyond one sync batch in their original order',async()=>{
 const ids=Array.from({length:26},(_,i)=>'fs-run-'+i);
 const profile=normalizeProfile(queued(ids));
 expect(profile.outbox.map(entry=>entry.id)).toEqual(ids);
 const api=fakeApi();
 const first=await syncProfile({profile,api,now:NOW});
 expect(first.profile.outbox.map(entry=>entry.id)).toEqual(ids.slice(24));
 const last=await syncProfile({profile:first.profile,api,now:NOW});
 expect(last.profile.outbox).toEqual([]);
 expect(api.submitted.map(entry=>entry.id)).toEqual(ids);
});

it('does not reapply a committed run whose HTTP response was lost',async()=>{
 const profile=queued(['fs-run-1']);
 const api={async submitRun(){throw offlineError();},async fetchProfile(ids){
  return {profile:{...profile,revision:1},periods:profile.periods,accepted:ids};
 }};
 const result=await syncProfile({profile,api,now:NOW});
 expect(result.profile.outbox).toEqual([]);
 expect(result.profile.xp).toBe(profile.xp);
 expect(result.profile.counters.runs).toBe(1);
});

it('keeps the accepted prefix and pending suffix when the final read fails',async()=>{
 const profile=queued(['fs-run-1','fs-run-2']);
 const api=fakeApi();
 const submit=api.submitRun;
 api.submitRun=async payload=>{if(payload.id==='fs-run-2')throw offlineError();return submit(payload);};
 api.fetchProfile=async()=>{throw offlineError();};
 const result=await syncProfile({profile,api,now:NOW});
 expect(result.profile.revision).toBe(1);
 expect(result.profile.outbox.map(r=>r.id)).toEqual(['fs-run-2']);
});

it('pins abandoned attempts and excludes foreign, expired, pending and retired reservations',()=>{
 const pin={id:'pinned',device:'a',seed:73};
 const tickets=[{id:'old',expires:NOW.toISOString()},{id:'foreign',device:'b'},{id:'used'},{id:'queued'},{id:'fresh'},pin];
 const local={...queued(['queued']),device:'a',reservation:pin,tickets,retired:['used']};
 expect(nextTicket(normalizeProfile(local),'a',+NOW)).toEqual(pin);
 const next=reconcileSync(local,{cloud:{device:'a',profile:{revision:2},tickets,accepted:['pinned']}},NOW);
 expect(nextTicket(next,'a',+NOW).id).toBe('fresh');
 expect(next.tickets.map(t=>t.id)).not.toContain('queued');
 const stale=reconcileSync(next,{cloud:{profile:{revision:1,xp:99},tickets}},NOW);
 expect(stale.revision).toBe(2);
 expect(stale.tickets).toEqual(next.tickets);
 expect(reconcileSync(next,{cloud:{device:'b',accepted:['queued']}})).toBe(next);
});

it('rolls back a refusal after a failed read while retaining a later offline completion',async()=>{
 const baseline={...emptyProfile(),revision:5,xp:321};
 const profile=queued(['invalid','valid'],baseline);
 const api={async submitRun(p){
  if(p.id==='invalid')throw Object.assign(new Error('Declined'),{rejected:true});
  throw offlineError();
 },async fetchProfile(){throw offlineError();}};
 const result=await syncProfile({profile,api,now:NOW});
 expect(result.profile.xp).toBe(queued(['valid'],baseline).xp);
 expect(result.profile.confirmed.profile.xp).toBe(321);
 expect(result.profile.outbox.map(e=>e.id)).toEqual(['valid']);
 expect(result.profile.counters.runs).toBe(1);
});

it('awards XP and unlocks the next level without a reservation, network or replay',async()=>{
 const {profile,events}=recordRun(emptyProfile(),{summary:summaryFor('offline'),now:NOW});
 expect(events.unlockedLevel).toBe(2);
 expect(profile.xp).toBeGreaterThan(0);
 expect(profile.outbox).toHaveLength(0);
 const local=normalizeProfile(JSON.parse(JSON.stringify(profile)));
 expect(local.highestLevel).toBe(1);
 const update=await syncFamily(local,{fetchProfile:async()=>({profile:{xp:0,highestLevel:0,revision:0}})});
 expect(update(local)).toMatchObject({xp:profile.xp,highestLevel:1});
});

it('keeps personal rewards when family verification declines a replay',async()=>{
 const profile=queued(['declined']);
 const update=await syncFamily(profile,fakeApi({reject:()=>true}));
 expect(update(profile)).toMatchObject({xp:profile.xp,highestLevel:1,outbox:[]});
});

it('rebases a personal save after a concurrent device write and a lost response without double rewards',async()=>{
 const summary=summaryFor('local');
 const local={...recordRun(emptyProfile(),{summary,now:NOW}).profile,pending:[{summary,at:NOW.toISOString()}]};
 let row=null;
 const api={device:'phone',readSave:async()=>row,async writeSave(progress,revision){
  if(!row){
   row={revision:1,progress:recordRun(emptyProfile(),{summary:summaryFor('remote'),now:NOW}).profile};
   throw Object.assign(new Error('Race'),{code:'23505'});
  }
  expect(revision).toBe(1);
  row={revision:2,progress};
  throw offlineError();
 }};
 await expect(saveCampaign(local,api)).rejects.toMatchObject({offline:true});
 const recover=await saveCampaign(local,api);
 const later={...local,pending:[...local.pending,{summary:summaryFor('later')}]};
 expect(recover(later)).toBe(later);
 const restored=recover(local);
 expect(restored.pending).toHaveLength(0);
 expect(restored.counters.runs).toBe(2);
 expect(restored.xp).toBeGreaterThan(local.xp);
 expect(row.progress).not.toHaveProperty('outbox');
});

it('sanitizes the unsaved summary window and carries legacy outbox runs over',()=>{
 const legacy=JSON.parse(JSON.stringify(queued(['legacy-one','legacy-two'])));
 delete legacy.pending;
 const migrated=normalizeProfile(legacy);
 expect(migrated.pending.map(entry=>entry.summary.id)).toEqual(['legacy-one','legacy-two']);
 expect(migrated.pending[0].at).toBe(NOW.toISOString());
 const sanitized=normalizeProfile({...legacy,pending:[
  {summary:summaryFor('kept'),at:NOW.toISOString()},
  {summary:summaryFor('kept'),at:'not a date'},
  {summary:{score:10},at:NOW.toISOString()},
  null,
  {summary:summaryFor('undated'),at:'not a date'},
 ]});
 expect(sanitized.pending.map(entry=>entry.summary.id)).toEqual(['kept','undated']);
 expect(sanitized.pending[1].at).toBeNull();
});

it('keeps only the newest unsaved summaries',()=>{
 let pending=[];
 for(let index=0;index<MAX_PENDING_SAVES+3;index+=1)pending=queuePending(pending,summaryFor(`window-${index}`),NOW.toISOString());
 expect(pending).toHaveLength(MAX_PENDING_SAVES);
 expect(pending[0].summary.id).toBe('window-3');
 expect(pending[MAX_PENDING_SAVES-1].summary.id).toBe(`window-${MAX_PENDING_SAVES+2}`);
 expect(normalizeProfile({pending}).pending).toHaveLength(MAX_PENDING_SAVES);
 expect(queuePending(null,{id:'bare'},'nonsense')).toEqual([{summary:{id:'bare'},at:null}]);
});

it('empties the queue when this device is ahead of its own save slot',async()=>{
 const summary=summaryFor('local');
 const local={...recordRun(emptyProfile(),{summary,now:NOW}).profile,pending:[{summary,at:NOW.toISOString()}]};
 const remote=recordRun(emptyProfile(),{summary:summaryFor('remote'),now:NOW}).profile;
 let writes=0;
 const api={device:'phone',readSave:async()=>({revision:1,progress:remote}),
  writeSave:async()=>{writes+=1;}};
 const update=await saveCampaign(local,api);
 expect(writes).toBe(1);
 const ahead={...local,xp:local.xp+100000};
 const next=update(ahead);
 expect(next).toMatchObject({xp:ahead.xp,pending:[]});
 await saveCampaign(next,api);
 expect(writes).toBe(1);
});

const RESET_AT='2026-12-24T09:00:00.000Z';
const memoryStorage=()=>{
 const store=new Map();
 return {getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
};
const clearedCloud=(overrides={})=>({profile:{revision:42,xp:0,highestLevel:0,weapon:'slingshot',levels:{},counters:{}},
 periods:{},resetAt:RESET_AT,tickets:[],targets:['friend-1'],device:'phone',...overrides});

it('drops this device campaign once the account was reset elsewhere',()=>{
 const local={...queued(['fs-run-1']),device:'phone',xp:4200,highestLevel:12,weapon:'avalanche',
  settings:{sound:false,haptics:true},tickets:[{id:'stale-ticket',seed:3}],reservation:{id:'stale-ticket'},
  retired:['used'],pending:[{summary:summaryFor('fs-run-1'),at:NOW.toISOString()}],targets:['friend-1'],
  levels:{'1':{cleared:true,stars:3,bestScore:900}},confirmed:{profile:{revision:41,xp:4200}}};
 const cloud=clearedCloud();
 const next=reconcileSync(local,{cloud},NOW);
 expect(next).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',levels:{},revision:42,resetAt:RESET_AT,
  settings:{sound:false,haptics:true},device:'phone',targets:['friend-1']});
 expect(next.counters.runs).toBe(0);
 expect(next.outbox).toEqual([]);
 expect(next.pending).toEqual([]);
 expect(next.recent).toEqual([]);
 expect(next.retired).toEqual([]);
 expect(next.tickets).toEqual([]);
 expect(next.reservation).toBeNull();
 expect(next.confirmed.profile).toMatchObject({revision:42,xp:0,highestLevel:0});
 // A reconnect that cannot reach the server keeps the cleared campaign.
 expect(reconcileSync(next,{cloud:null},NOW)).toMatchObject({xp:0,highestLevel:0,resetAt:RESET_AT});
 // Syncing again against the same reset leaves the cleared campaign alone.
 expect(reconcileSync(next,{cloud},NOW)).toMatchObject({xp:0,highestLevel:0,resetAt:RESET_AT});
});

it('discards a campaign saved before the reset instead of writing it back',async()=>{
 const summary=summaryFor('local');
 const local={...recordRun(emptyProfile(),{summary,now:NOW}).profile,device:'phone',highestLevel:6,xp:5200,
  pending:[{summary,at:NOW.toISOString()}],outbox:[{id:'local',payload:payloadFor('local'),summary,queuedAt:NOW.toISOString()}],
  settings:{sound:false,haptics:true}};
 let writes=0;
 const api={device:'phone',readSave:async()=>({revision:4,reset_at:RESET_AT,
  progress:{xp:0,highestLevel:0,counters:{},levels:{},periods:{},cursors:{}}}),
  writeSave:async()=>{writes+=1;}};
 const update=await saveCampaign(local,api);
 expect(writes).toBe(0);
 // A run finished while the response was in flight is not thrown away.
 expect(update({...local,pending:[{summary:summaryFor('during'),at:NOW.toISOString()}]}).pending).toHaveLength(1);
 const next=update(local);
 expect(next).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',resetAt:RESET_AT,
  settings:{sound:false,haptics:true},pending:[],outbox:[]});
 expect(next.confirmed.profile.xp).toBe(0);
 // From here the device carries the reset stamp, so its own slot syncs normally.
 const kept=await saveCampaign(next,api);
 expect(writes).toBe(0);
 expect(kept(next)).toMatchObject({xp:0,highestLevel:0,resetAt:RESET_AT});
});

it('adopts the cleared account from the family sync and survives a restart',async()=>{
 const local={...queued(['fs-run-1']),device:'phone',xp:900,highestLevel:4,weapon:'rifle',
  settings:{sound:false,haptics:true}};
 const cloud=clearedCloud({revision:7,tickets:[{id:'fresh-ticket',seed:5}],accepted:[]});
 const api={device:'phone',async submitRun(){throw Object.assign(new Error('Reservation unavailable.'),{held:true});},
  async fetchProfile(){return cloud;}};
 const update=await syncFamily(local,api);
 const next=update(local);
 expect(next).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',resetAt:RESET_AT,
  settings:{sound:false,haptics:true}});
 expect(next.outbox).toEqual([]);
 expect(next.tickets.map(ticket=>ticket.id)).toEqual(['fresh-ticket']);
 const storage=memoryStorage();
 expect(saveProfile(next,'reset-owner',storage)).toBe(true);
 const loaded=loadProfile('reset-owner',storage);
 expect(loaded).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',resetAt:RESET_AT,
  settings:{sound:false,haptics:true}});
 expect(loaded.confirmed.profile.xp).toBe(0);
 // Another device that still holds the old campaign clears on its next sync,
 // while the device that reset keeps its cleared profile.
 expect(reconcileSync(loaded,{cloud},NOW)).toMatchObject({xp:0,highestLevel:0});
});
