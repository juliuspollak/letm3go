// Local persistence and cloud sync for Frost Siege. Everything here is pure
// except the storage and api objects passed in, so the offline queue and
// recovery paths are unit-testable without a network or a browser.
import {COUNTER_KEYS,COUNTER_MODES,WEAPON_IDS} from './frostSiegeDefs.js';
import {
 MAX_LEVEL,SYNC_BATCH_SIZE,MAX_RECENT,PROFILE_VERSION,applyRun,emptyProfile,zeroCounters,weaponUnlocked,
} from './frostSiegeProfile.js';

export const STORAGE_PREFIX='letm3go:frost-siege:v1:';

export function storageKey(owner){return `${STORAGE_PREFIX}${owner||'guest'}`;}

function browserStorage(){
 try{
  if(typeof localStorage==='undefined')return null;
  const probe='__frost_probe__';
  localStorage.setItem(probe,'1');localStorage.removeItem(probe);
  return localStorage;
 }catch{return null;}
}

const int=(value,min,max,fallback=0)=>{
 const parsed=Math.floor(Number(value));
 return Number.isFinite(parsed)?Math.max(min,Math.min(max,parsed)):fallback;
};
const iso=value=>{
 const parsed=typeof value==='string'?Date.parse(value):NaN;
 return Number.isFinite(parsed)?new Date(parsed).toISOString():null;
};

export function sanitizeLevels(raw){
 const levels={};
 const source=raw&&typeof raw==='object'?raw:{};
 for(const [key,row] of Object.entries(source)){
  const level=int(key,0,MAX_LEVEL);
  if(!level||!row||typeof row!=='object')continue;
  levels[String(level)]={cleared:row.cleared===true,stars:int(row.stars,0,3),
   bestScore:int(row.bestScore,0,2e9),plays:int(row.plays,0,1e6),
   bestWeapon:WEAPON_IDS.includes(row.bestWeapon)?row.bestWeapon:null,clearedAt:iso(row.clearedAt)};
 }
 return levels;
}
export function sanitizeCounters(raw){
 const counters=zeroCounters();
 for(const key of COUNTER_KEYS)counters[key]=int(raw?.[key],0,COUNTER_MODES[key]==='max'?2e9:1e11);
 return counters;
}
export function sanitizePeriods(raw){
 const periods={};
 for(const kind of ['daily','weekly']){
  const row=raw?.[kind];
  if(!row||typeof row!=='object'||typeof row.period!=='string'||row.period.length>16)continue;
  periods[kind]={kind,period:row.period,counters:sanitizeCounters(row.counters),
   awarded:Array.isArray(row.awarded)?row.awarded.filter(id=>typeof id==='string'&&id.length<=40).slice(0,8):[]};
 }
 return periods;
}
function sanitizeOutbox(raw){
 const list=[];
 for(const entry of Array.isArray(raw)?raw:[]){
  if(!entry||typeof entry!=='object')continue;
  const payload=entry.payload;
  if(!payload||typeof payload!=='object'||typeof payload.id!=='string'||!payload.id)continue;
  if(list.some(other=>other.payload.id===payload.id))continue;
  list.push({id:payload.id,payload,summary:entry.summary&&typeof entry.summary==='object'?entry.summary:null,
   queuedAt:iso(entry.queuedAt)||new Date(0).toISOString()});
 }
 return list;
}

export function normalizeProfile(raw){
 const base=emptyProfile();
 if(!raw||typeof raw!=='object')return base;
 const achievements={};
 for(const [id,at] of Object.entries(raw.achievements&&typeof raw.achievements==='object'?raw.achievements:{})){
  const stamp=iso(at);
  if(stamp&&id.length<=40)achievements[id]=stamp;
 }
 return {
  ...base,v:PROFILE_VERSION,
  revision:int(raw.revision,0,1e9),
  xp:int(raw.xp,0,2e9),
  highestLevel:int(raw.highestLevel,0,MAX_LEVEL),
  levels:sanitizeLevels(raw.levels),
  counters:sanitizeCounters(raw.counters),
  periods:sanitizePeriods(raw.periods),
  achievements,arsenal:raw.arsenal||{},combo:int(raw.combo,0,2e9),targets:raw.targets||[],tickets:Array.isArray(raw.tickets)?raw.tickets:[],
  weapon:WEAPON_IDS.includes(raw.weapon)?raw.weapon:'slingshot',
  recent:(Array.isArray(raw.recent)?raw.recent:[]).filter(row=>row&&typeof row==='object').slice(0,MAX_RECENT),
  outbox:sanitizeOutbox(raw.outbox),
  settings:{sound:raw.settings?.sound!==false,haptics:raw.settings?.haptics!==false},
 };
}

export function loadProfile(owner,storage=browserStorage()){
 if(!storage)return emptyProfile();
 try{return normalizeProfile(JSON.parse(storage.getItem(storageKey(owner))||'null'));}
 catch{return emptyProfile();}
}

export function saveProfile(profile,owner,storage=browserStorage()){
 if(!storage)return false;
 try{storage.setItem(storageKey(owner),JSON.stringify(profile));return true;}
 catch{return false;}
}

// Applies a finished run locally and queues it for the submit function. The
// queue is what lets a whole play session happen offline and sync later.
export function recordRun(profile,{summary,payload,now=new Date()}={}){
 if(payload&&profile.outbox.some(row=>row.id===payload.id))return {profile,events:{}};
 const applied=applyRun(profile,summary,{now});
 if(!payload||typeof payload!=='object')return {profile:applied.profile,events:applied.events};
 const entry={id:payload.id,payload,summary,queuedAt:new Date(now).toISOString()};
 const outbox=[...applied.profile.outbox.filter(row=>row.id!==entry.id),entry];
 return {profile:{...applied.profile,outbox},events:applied.events};
}

export function pendingRuns(profile){return (profile?.outbox||[]).length;}

// The server profile is authoritative, but any queued run is re-applied on top
// of it so the screen never shows less progress than the player has earned.
export function adoptCloud(cloud,local){
 const base=emptyProfile();
 const row=cloud?.profile&&typeof cloud.profile==='object'?cloud.profile:(cloud||{});
 return {...base,
  revision:int(row.revision,0,1e9),
  xp:int(row.xp,0,2e9),
  highestLevel:int(row.highestLevel,0,MAX_LEVEL),
  levels:sanitizeLevels(row.levels),
  counters:sanitizeCounters(row.counters),
  periods:sanitizePeriods(cloud?.periods),
  weapon:weaponUnlocked(row,local?.weapon)?local.weapon:base.weapon,
  achievements:{...(row.achievements??local?.achievements??{})},arsenal:row.arsenal||{},combo:row.combo||0,
  tickets:cloud.tickets??local.tickets??[],targets:cloud.targets??local.targets??[],
  recent:[...(local?.recent||[])],
  settings:{...base.settings,...(local?.settings||{})},
  outbox:[...(local?.outbox||[])],
 };
}

export function rebuildFromOutbox(profile,{now=new Date()}={}){
 const pending=[...(profile?.outbox||[])];
 if(!pending.length)return profile;
 let next={...profile,outbox:[]};
 for(const entry of pending){
  if(!entry.summary)continue;
  try{next=applyRun(next,entry.summary,{now:entry.payload.completedAt||entry.queuedAt||now}).profile;}
  catch{/* keep the queue even when one summary cannot be replayed */}
 }
 return {...next,outbox:pending,recent:profile.recent,
  weapon:weaponUnlocked(next,profile.weapon)?profile.weapon:'slingshot'};
}


export function offlineError(message='You are offline. Progress will sync when you reconnect.'){
 const error=new Error(message);
 error.offline=true;
 return error;
}

// Pushes queued runs oldest first. Accepted runs adopt the returned cloud
// profile; a run the server refuses is dropped from the queue because retrying
// it forever would block every later run. Network failures stop the flush so
// the queue survives to the next attempt.
export async function flushOutbox({profile,api,now=new Date(),limit=SYNC_BATCH_SIZE}={}){
 let sent=0,cloud=null;
 const errors=[],resolved=[],rejected=[],rewards={};
 for(const entry of profile.outbox){
  if(resolved.length>=limit)break;
  try{
   cloud=await api.submitRun(entry.payload);
   rewards[entry.id]=cloud.rewards;
   sent+=1;
  }catch(error){
   errors.push(error?.message||'Run could not be saved.');
   if(!error?.rejected)break;
   rejected.push(entry.id);
  }
  resolved.push(entry.id);
 }
 const result={sent,errors,resolved,rejected,cloud,rewards};
 return {...result,profile:reconcileSync(profile,result,now)};
}

// Only remove IDs resolved by this request. A new run, weapon selection or
// settings change may have been saved locally while the request was in flight.
export function reconcileSync(local,{cloud,resolved,rejected=[]},now=new Date()){
 const outbox=local.outbox.filter(entry=>!resolved.includes(entry.id)&&!cloud?.accepted?.includes(entry.id));
 if(!cloud)return {...local,outbox};
 const confirmedRecent=local.recent.filter(r=>!rejected.includes(r.id));
 const base=adoptCloud(cloud,{...local,outbox,recent:confirmedRecent});
 const next=rebuildFromOutbox(base,{now});
 return {...next,weapon:weaponUnlocked(next,local.weapon)?local.weapon:'slingshot'};
}

export async function syncProfile({profile,api,now=new Date()}){
 const pushed=await flushOutbox({profile,api,now});
 let cloud;
 try{cloud=await api.fetchProfile(profile.outbox.map(e=>e.id));}
 catch(error){
  // An acknowledged post is authoritative even when the following read fails.
  if(!pushed.cloud)throw error;
  cloud={...pushed.cloud,tickets:(profile.tickets||[]).filter(t=>!pushed.resolved.includes(t.id))};
  pushed.errors.push(error.message);
 }
 const result={...pushed,cloud};
 return {...result,profile:reconcileSync(profile,result,now)};
}

export function runHeadline(summary){
 if(!summary)return '';
 return `${summary.outcome==='victory'?'Cleared':'Ended'} · wave ${summary.waves} · ${summary.score} pts`;
}
