// Local persistence and cloud sync for Frost Siege. Everything here is pure
// except the storage and api objects passed in, so the offline queue and
// recovery paths are unit-testable without a network or a browser.
import {ALL_WEAPON_IDS,COUNTER_KEYS,COUNTER_MODES,WEAPON_IDS} from './frostSiegeDefs.js';
import {
 MAX_LEVEL,SYNC_BATCH_SIZE,MAX_RECENT,PROFILE_VERSION,applyRun,emptyProfile,zeroCounters,selectedWeapon,weaponSelectable,
} from './frostSiegeProfile.js';
import {sanitizeRivals} from './frostSiegeRivals.js';

export const STORAGE_PREFIX='letm3go:frost-siege:v1:';

export function storageKey(owner){return `${STORAGE_PREFIX}${owner||'guest'}`;}

function browserStorage(){
 try{
  if(typeof localStorage==='undefined')return null;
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
   bestWeapon:ALL_WEAPON_IDS.includes(row.bestWeapon)?row.bestWeapon:null,clearedAt:iso(row.clearedAt)};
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
  list.push({id:payload.id,payload,held:entry.held===true,summary:entry.summary&&typeof entry.summary==='object'?entry.summary:null,
   queuedAt:iso(entry.queuedAt)||new Date(0).toISOString()});
 }
 return list;
}

// Unsaved summaries exist only so a device can rebase its own runs onto the
// private save slot. Keeping the newest window bounds the stored profile.
export const MAX_PENDING_SAVES=64;
function sanitizePending(raw){
 const list=[];
 for(const entry of Array.isArray(raw)?raw:[]){
  const summary=entry?.summary;
  if(!summary||typeof summary!=='object'||typeof summary.id!=='string'||!summary.id)continue;
  if(list.some(other=>other.summary.id===summary.id))continue;
  list.push({summary,at:iso(entry.at)});
 }
 return list.slice(-MAX_PENDING_SAVES);
}
// Profiles written before the private save slot existed already paid out their
// queued replays locally. Carry those runs over so the first save includes them.
function legacyPending(outbox){
 return sanitizePending(outbox.filter(entry=>entry.summary).map(entry=>({
  summary:entry.summary,at:entry.payload?.completedAt||entry.queuedAt})));
}

export function normalizeProfile(raw){
 const base=emptyProfile();
 if(!raw||typeof raw!=='object')return base;
 const outbox=sanitizeOutbox(raw.outbox);
 const achievements={};
 for(const [id,at] of Object.entries(raw.achievements&&typeof raw.achievements==='object'?raw.achievements:{})){
  const stamp=iso(at);
  if(stamp&&id.length<=40)achievements[id]=stamp;
 }
 return {
  ...base,v:PROFILE_VERSION,confirmed:raw.confirmed||null,device:raw.device||null,
  pending:raw.pending===undefined?legacyPending(outbox):sanitizePending(raw.pending),
  heldIds:raw.heldIds||[],reservation:raw.reservation||null,retired:raw.retired||[],
  resetAt:iso(raw.resetAt),
  revision:int(raw.revision,0,1e9),
  xp:int(raw.xp,0,2e9),
  highestLevel:int(raw.highestLevel,0,MAX_LEVEL),
  levels:sanitizeLevels(raw.levels),
  counters:sanitizeCounters(raw.counters),
  periods:sanitizePeriods(raw.periods),
  achievements,arsenal:raw.arsenal||{},combo:int(raw.combo,0,2e9),targets:raw.targets||[],
  rivals:sanitizeRivals(raw.rivals),tickets:Array.isArray(raw.tickets)?raw.tickets:[],
  weapon:WEAPON_IDS.includes(raw.weapon)?raw.weapon:'slingshot',
  recent:(Array.isArray(raw.recent)?raw.recent:[]).filter(row=>row&&typeof row==='object').slice(0,MAX_RECENT),
  outbox,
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
 return {profile:{...applied.profile,outbox,reservation:null,
  confirmed:profile.confirmed||(!profile.outbox.length?snapshot(profile):null)},events:applied.events};
}

// An abandoned attempt reuses its existing seed. Only a finished run
// advances the queue. Offline expiry cannot remove a completed log.
export function nextTicket(profile,device,now=Date.now()){
 const blocked=new Set([...profile.outbox.map(e=>e.id),...(profile.retired||[])]);
 return [profile.reservation,...(profile.tickets||[])].find(t=>t?.id&&!blocked.has(t.id)
  &&(!t.device||t.device===device)&&(!t.expires||Date.parse(t.expires)>now));
}

function snapshot(profile){
 const {revision,xp,highestLevel,levels,counters,arsenal,combo,achievements,periods}=profile;
 return {profile:{revision,xp,highestLevel,levels,counters,arsenal,combo,achievements},periods};
}

export function pendingRuns(profile){return (profile?.outbox||[]).length;}

// Remembers the summaries this device still has to fold into its private save
// slot. The oldest entries drop out once the window is full.
export function queuePending(pending,summary,at){
 return sanitizePending([...(pending||[]),{summary,at:at||new Date().toISOString()}]);
}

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
  weapon:weaponSelectable(row,local?.weapon)?local.weapon:base.weapon,
  achievements:{...(row.achievements??local?.achievements??{})},arsenal:row.arsenal||{},combo:row.combo||0,
  tickets:cloud?.tickets??local.tickets??[],targets:cloud?.targets??local.targets??[],
  // The rivalry list travels with the server snapshot. When a response does not
  // carry it (a personal save, an older cached profile) the local copy stays.
  rivals:cloud?.rivals!==undefined?sanitizeRivals(cloud.rivals):sanitizeRivals(local?.rivals),
  recent:[...(local?.recent||[])],
  settings:{...base.settings,...(local?.settings||{})},
  resetAt:iso(cloud?.resetAt)??iso(local?.resetAt),
  outbox:[...(local?.outbox||[])],
 };
}

// The account reset time is the only marker that moves a campaign backwards.
// A device whose own stamp is missing or older than the server's holds progress
// from before the reset, so it discards that campaign instead of syncing it back.
export function resetSince(local,cloud){
 const stamp=iso(cloud?.resetAt);
 return !!stamp&&stamp!==iso(local?.resetAt);
}

// Clears this device's campaign while keeping its preferences and the family
// circle it can draw on. `base` is the server's own post-reset state when the
// caller has one. The confirmed baseline is reset with it, so an offline or
// failed read can never resurrect the deleted campaign.
function clearedProfile(local,{resetAt,base}={}){
 const merged={...emptyProfile(),...base,
  settings:{...emptyProfile().settings,...(local?.settings||{}),...(base?.settings||{})}};
 const next={...merged,pending:[],heldIds:[],retired:[],reservation:null,recent:[],outbox:[],
  device:local?.device||base?.device||null,resetAt:iso(resetAt)??iso(local?.resetAt),
  tickets:[...(base?.tickets||[])],targets:[...(base?.targets?.length?base.targets:local?.targets||[])],
  // A reset drops the cached rivalry list; the server's own answer (which keeps
  // other players' records) arrives with the reset response or the next sync.
  rivals:[...(base?.rivals||[])]};
 next.weapon=selectedWeapon(next);
 next.confirmed=snapshot(next);
 return next;
}

export function rebuildFromOutbox(profile,{now=new Date()}={}){
 const pending=[...(profile?.outbox||[])];
 if(!pending.length)return profile;
 let next={...profile,outbox:[]};
 for(const entry of pending){
  if(entry.held||!entry.summary)continue;
  try{next=applyRun(next,entry.summary,{now:entry.payload.completedAt||entry.queuedAt||now}).profile;}
  catch{/* keep the queue even when one summary cannot be replayed */}
 }
 return {...next,outbox:pending,recent:profile.recent,
  weapon:selectedWeapon(next)};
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
 const errors=[],resolved=[],rejected=[],held=[],rewards={};
 for(const entry of profile.outbox){
  if(entry.held)continue;
  if(resolved.length+held.length>=limit)break;
  try{
   cloud=await api.submitRun(entry.payload);
   rewards[entry.id]=cloud.rewards;
   sent+=1;
  }catch(error){
   errors.push(error?.message||'Run could not be saved.');
   if(error?.held){held.push(entry.id);continue;}
   if(!error?.rejected)break;
   rejected.push(entry.id);
  }
  resolved.push(entry.id);
 }
 const result={sent,errors,resolved,rejected,held,cloud,rewards};
 return {...result,profile:reconcileSync(profile,result,now)};
}

// Only remove IDs resolved by this request. A new run, weapon selection or
// settings change may have been saved locally while the request was in flight.
export function reconcileSync(local,{cloud,resolved=[],rejected=[],held=[]},now=new Date()){
 if(cloud?.device&&local.device&&cloud.device!==local.device)return local;
 // A reset replaces the whole campaign, including anything still queued here:
 // the reservations those runs were recorded against are gone.
 if(resetSince(local,cloud))return clearedProfile(local,{resetAt:cloud.resetAt,base:adoptCloud(cloud,{settings:local.settings})});
 const acknowledged=new Set([...(cloud?.accepted||[]),...resolved]);
 const outbox=local.outbox.filter(entry=>!acknowledged.has(entry.id))
  .map(entry=>held.includes(entry.id)?{...entry,held:true}:entry);
 // A stale response can acknowledge its own posts but cannot roll back the
 // last confirmed revision, replace reservations, or undo another device.
 const current=cloud&&(cloud.profile?.revision??0)>=local.revision?cloud:null;
 const confirmed=current||local.confirmed;
 if(!confirmed&&!acknowledged.size&&!held.length)return local;
 const recent=local.recent.filter(r=>!rejected.includes(r.id)&&!held.includes(r.id));
 const base=adoptCloud(confirmed||snapshot(emptyProfile()),{...local,outbox,recent});
 const pending=new Set(outbox.map(e=>e.id));
 const retired=new Set([...(local.retired||[]),...acknowledged]);
 const tickets=base.tickets.filter(t=>!pending.has(t.id)&&!retired.has(t.id));
 const reservation=local.reservation;
 const valid=reservation&&!pending.has(reservation.id)&&!retired.has(reservation.id)
  &&(!current?.tickets||tickets.some(t=>t.id===reservation.id));
 const next=rebuildFromOutbox(base,{now});
 return {...next,tickets,device:local.device||current?.device,reservation:valid?reservation:null,
  retired:[...retired].slice(-128),confirmed:snapshot(base),
  weapon:weaponSelectable(next,local.weapon)?local.weapon:'slingshot'};
}

export async function syncProfile({profile,api,now=new Date()}){
 // Legacy saves held only a provisional total. Establish its verified
 // baseline before processing any rejection or incompatible replay.
 let accepted=[];
 if(profile.outbox.length&&!profile.confirmed){
  const initial=await api.fetchProfile(profile.outbox.map(e=>e.id));
  profile=reconcileSync(profile,{cloud:initial},now);
  accepted=initial.accepted||[];
 }
 const pushed=await flushOutbox({profile,api,now});
 pushed.resolved.push(...accepted);
 let cloud;
 try{cloud=await api.fetchProfile(profile.outbox.map(e=>e.id));}
 catch(error){
  // An acknowledged post is authoritative even when the following read fails.
  if(!pushed.cloud){
   if(pushed.rejected.length||pushed.held.length||accepted.length){
    return {...pushed,cloud:profile.confirmed};
   }
   throw error;
  }
  cloud={...pushed.cloud,tickets:(profile.tickets||[]).filter(t=>!pushed.resolved.includes(t.id))};
  pushed.errors.push(error.message);
 }
 if((pushed.cloud?.profile?.revision||0)>(cloud?.profile?.revision||0))cloud=pushed.cloud;
 const result={...pushed,cloud};
 return {...result,profile:reconcileSync(profile,result,now)};
}

export function runHeadline(summary){
 if(!summary)return '';
 return `${summary.outcome==='victory'?'Cleared':'Ended'} · wave ${summary.waves} · ${summary.score} pts`;
}

// The server stores a private save slot, never the player's replay or contacts.
// Concurrent devices rebase only their own unsaved summaries onto that slot.
export async function saveCampaign(local,api,retry=true){
 const row=await api.readSave();
 // The save slot was reset after this device last synced. Its own campaign is
 // older than that reset, so it is discarded instead of written back over the
 // slot — the oldest device to sync cannot reopen the old campaign.
 const resetAt=iso(row?.reset_at);
 if(resetAt&&resetAt!==iso(local.resetAt)){
  return current=>current.pending===local.pending?clearedProfile(current,{resetAt}):current;
 }
 const pending=local.pending||[];
 if(!row&&!local.counters.runs&&!local.xp&&!local.highestLevel)return null;
 const cursors=row?.progress?.cursors||{};
 const last=pending.findIndex(e=>e.summary.id===cursors[api.device]);
 const unsaved=pending.slice(last+1);
 let progress=local;
 if(row){
  progress=normalizeProfile(row.progress);
  for(const entry of unsaved)progress=applyRun(progress,entry.summary,{now:entry.at||new Date()}).profile;
 }
 const {xp,highestLevel,counters,levels,achievements,arsenal,combo,periods}=progress;
 const save={xp,highestLevel,counters,levels,achievements,arsenal,combo,periods};
 if(!row||unsaved.length){
  const latest=pending[pending.length-1]?.summary.id;
  try{
   await api.writeSave({...save,cursors:latest?{...cursors,[api.device]:latest}:cursors},row?.revision||0);
  }catch(error){
   // Another device inserted the first save or advanced its revision.
   if(retry&&['23505','PGRST116'].includes(error.code))return saveCampaign(local,api,false);
   throw error;
  }
 }
 return current=>{
  // A later completion schedules another sync. Don't overwrite it.
  if(current.pending!==local.pending)return current;
  // The write is acknowledged, so the queue empties even when this device is
  // still ahead of the slot; retrying would never converge.
  if(current.highestLevel>highestLevel||current.xp>xp)return {...current,pending:[]};
  return {...current,...save,pending:[]};
 };
}

// Only the optional leaderboard consumes reservations. Verification never
// replaces the personal XP, unlocks, missions or weapon selection.
export async function syncFamily(local,api){
 const outcome=await flushOutbox({profile:local,api});
 const cloud=await api.fetchProfile(local.outbox.map(e=>e.id));
 if(cloud.device&&cloud.device!==api.device)return null;
 return current=>{
  const synced=reconcileSync(current,{...outcome,cloud});
  // A reset replaces the whole campaign. Everything else travels as the
  // reservations and confirmed baseline only, so family verification never
  // overwrites personal progress.
  if(resetSince(current,cloud))return synced;
  const {tickets,targets,retired,reservation,outbox,confirmed,revision,rivals}=synced;
  return {...current,tickets,targets,retired,reservation,outbox,confirmed,revision,rivals};
 };
}
