// Progression rules for Frost Siege: XP, level records, counters, period
// missions and achievements. Pure functions shared by the client store and the
// Supabase submit function, so both always compute the same profile from a run.
import {
 ACHIEVEMENTS,ALL_WEAPON_IDS,COUNTER_KEYS,COUNTER_MODES,ENDLESS_FROM,RANKS,WEAPON_IDS,
 missionsFor,periodSpec,rankForXp,runXp,unlockedWeaponIds,weaponById,
} from './defs.js';

export const PROFILE_VERSION=1;
export const MAX_LEVEL=ENDLESS_FROM;
export const MAX_RECENT=12;
export const SYNC_BATCH_SIZE=24;

export function zeroCounters(){
 return Object.fromEntries(COUNTER_KEYS.map(key=>[key,0]));
}

export function emptyProfile(){
 return {v:PROFILE_VERSION,revision:0,xp:0,highestLevel:0,levels:{},counters:zeroCounters(),
  weapon:'slingshot',periods:{},arsenal:{},combo:0,achievements:{},outbox:[],recent:[],rivals:[],
  settings:{sound:true,haptics:true}};
}

export function clampLevel(level){
 const value=Math.floor(Number(level)||1);
 return Math.max(1,Math.min(MAX_LEVEL,value));
}
export function levelUnlocked(profile,level){
 const n=Math.floor(Number(level)||1);
 if(n<1)return false;
 if(n===1)return true;
 return (Number(profile?.highestLevel)||0)>=n-1;
}
// A retired weapon is only ever referenced by a replay recorded before v6;
// eligibility for it follows the rank that unlocked it back then. The live
// loadout only offers the unlocked weapons in WEAPON_IDS.
export function weaponUnlocked(profile,id){
 const def=weaponById(id);
 if(!def||def.id!==id)return false;
 const rank=rankForXp(profile?.xp).rank;
 return def.legacy?rank>=def.unlockRank:unlockedWeaponIds(rank).includes(id);
}
// A weapon the player can actually equip and carry into a level. Weapons retired
// in v6 stay eligible for the replays that recorded them, but they can never be
// selected, shown as equipped or handed to the engine as the current loadout.
export function weaponSelectable(profile,id){
 return WEAPON_IDS.includes(id)&&weaponUnlocked(profile,id);
}
// The weapon the next run will start with, resolving anything stale or retired
// back to the slingshot that every profile owns.
export function selectedWeapon(profile){
 const id=profile?.weapon;
 return weaponSelectable(profile,id)?id:'slingshot';
}

// Summed metrics accumulate across runs; max metrics keep the best single run.
export function mergeCounters(target,delta){
 const next={...target};
 for(const key of COUNTER_KEYS){
  const value=Math.max(0,Math.round(Number(delta?.[key])||0));
  if(COUNTER_MODES[key]==='max')next[key]=Math.max(Math.max(0,Math.round(Number(next[key])||0)),value);
  else next[key]=Math.max(0,Math.round(Number(next[key])||0))+value;
 }
 return next;
}

// A run summary only carries the counters the engine tracks; runs, shots, hits,
// play time and Endless wins are added here so every period metric has a source.
export function runCounters(summary){
 return {...(summary?.counters||{}),
  runs:1,
  shots:Math.max(0,Math.round(Number(summary?.shots)||0)),
  hits:Math.max(0,Math.round(Number(summary?.hits)||0)),
  playMs:Math.max(0,Math.round(Number(summary?.durationMs)||0)),
  survivalMs:Math.max(0,Math.round(Number(summary?.durationMs)||0)),
  endlessWins:summary?.victory&&summary?.endless?1:0,
 };
}

export function periodState(profile,kind,date=new Date()){
 const spec=periodSpec(kind,date);
 const stored=profile?.periods?.[kind];
 if(stored&&stored.period===spec.period){
  return {kind,period:spec.period,counters:{...(stored.counters||{})},awarded:[...(stored.awarded||[])]};
 }
 return {kind,period:spec.period,counters:{},awarded:[]};
}

export function missionStates(profile,kind,date=new Date()){
 const state=periodState(profile,kind,date);
 return missionsFor(kind,date).map(mission=>({
  ...mission,
  progress:Math.min(mission.target,Math.max(0,Math.round(Number(state.counters[mission.metric])||0))),
  done:state.awarded.includes(mission.id)||Math.round(Number(state.counters[mission.metric])||0)>=mission.target,
  awarded:state.awarded.includes(mission.id),
 }));
}

export function achievementInputs(profile){
 const counters=profile?.counters||{};
 const shots=Math.max(0,Number(counters.shots)||0),hits=Math.max(0,Number(counters.hits)||0);
 return {
  highestLevel:Number(profile?.highestLevel)||0,endlessWins:Number(counters.endlessWins)||0,
  bosses:Number(counters.bosses)||0,ufos:Number(counters.ufos)||0,
  bombsIntercepted:Number(counters.bombsIntercepted)||0,flawless:Number(counters.flawless)||0,
  streak:Number(counters.streak)||0,shots,hits,accuracy:shots?hits/shots:0,
  survivalMs:Number(counters.survivalMs)||0,
  weaponsUnlocked:unlockedWeaponIds(rankForXp(profile?.xp).rank).length,
 };
}
export function achievementStates(profile){
 const inputs=achievementInputs(profile);
 return ACHIEVEMENTS.map(definition=>{
  const value=Math.min(definition.goal,Math.max(0,Number(definition.value(inputs))||0));
  return {...definition,value,unlocked:!!profile.achievements?.[definition.id]||value>=definition.goal,
   unlockedAt:profile?.achievements?.[definition.id]||null};
 });
}

export function totalStars(profile){
 return Object.values(profile?.levels||{}).reduce((sum,row)=>sum+(Number(row?.stars)||0),0);
}
export function clearedLevels(profile){
 return Object.values(profile?.levels||{}).filter(row=>row?.cleared).length;
}
export function profileProgress(profile){
 const rank=rankForXp(profile?.xp);
 return {rank,stars:totalStars(profile),cleared:clearedLevels(profile),
  weapons:unlockedWeaponIds(rank.rank),bestLevel:Number(profile?.highestLevel)||0};
}

export function cloudProfile(profile){
 return {achievements:profile.achievements||{},arsenal:profile.arsenal||{},combo:profile.combo||0,revision:Math.max(0,Math.floor(Number(profile?.revision)||0)),
  xp:Math.max(0,Math.round(Number(profile?.xp)||0)),
  highestLevel:Math.max(0,Math.floor(Number(profile?.highestLevel)||0)),
  levels:{...(profile?.levels||{})},counters:{...(profile?.counters||{})}};
}

export function rankTable(){
 return RANKS;
}

function cleanLevelRecord(previous,summary,date){
 const best=Math.max(0,Math.round(Number(previous?.bestScore)||0));
 const score=Math.max(0,Math.round(Number(summary.score)||0));
 const record={
  cleared:!!(previous?.cleared||summary.victory),
  stars:Math.max(Math.floor(Number(previous?.stars)||0),Math.floor(Number(summary.stars)||0)),
  bestScore:Math.max(best,score),
  plays:Math.max(0,Math.floor(Number(previous?.plays)||0))+1,
  bestWeapon:previous?.bestWeapon||null,
  clearedAt:previous?.clearedAt||null,
 };
 if(score>best)record.bestWeapon=weaponById(summary.weapon).id;
 if(summary.victory&&!record.clearedAt)record.clearedAt=date.toISOString();
 return record;
}

// Applies one finished run. `now` decides which daily/weekly missions the run
// counts towards, so the server can evaluate it with its own clock.
export function applyRun(profile,summary,{now=new Date()}={}){
 if(!summary||typeof summary!=='object')throw new Error('Missing run summary.');
 const base=profile||emptyProfile();
 const date=now instanceof Date?now:new Date(now);
 const level=clampLevel(summary.level);
 const victory=summary.victory===true;
 const stars=victory?Math.max(0,Math.min(3,Math.floor(Number(summary.stars)||0))):0;
 const score=Math.max(0,Math.round(Number(summary.score)||0));
 const waves=Math.max(0,Math.floor(Number(summary.waves)||0));
 const normalized={...summary,level,victory,stars,score,waves};
 const previous=base.levels?.[String(level)]||null;
 const firstClear=victory&&!previous?.cleared;
 const xpRun=runXp({score,waves,stars,victory,firstClear});
 const rankBefore=rankForXp(base.xp);
 const delta=runCounters(normalized);
 const next={
  ...base,v:PROFILE_VERSION,
  levels:{...(base.levels||{})},
  counters:mergeCounters(base.counters||zeroCounters(),delta),
  periods:{...(base.periods||{})},
  achievements:{...(base.achievements||{})},
  recent:[...(base.recent||[])],
  outbox:[...(base.outbox||[])],
  settings:{sound:true,haptics:true,...(base.settings||{})},
  weapon:base.weapon||'slingshot',
 };
 next.combo=Math.max(base.combo||0,summary.maxCombo||0);
 next.arsenal={...base.arsenal};
 // Historical weapon records are kept: a retired weapon's runs still count.
 for(const id of ALL_WEAPON_IDS){
  const usage=summary.weaponStats?.[id];
  if(!usage?.shots)continue;
  const prior=base.arsenal?.[id]||{};
  next.arsenal[id]={runs:(prior.runs||0)+1,shots:(prior.shots||0)+usage.shots,
   hits:(prior.hits||0)+usage.hits,kills:(prior.kills||0)+usage.kills,
   best:Math.max(prior.best||0,usage.score)};
 }
 const record=cleanLevelRecord(previous,normalized,date);
 next.levels[String(level)]=record;
 const previousHighest=Math.max(0,Math.floor(Number(base.highestLevel)||0));
 next.highestLevel=victory?Math.max(previousHighest,level):previousHighest;

 let missionXp=0;
 const missions=[];
 for(const kind of ['daily','weekly']){
  const state=periodState(next,kind,date);
  state.counters=mergeCounters(state.counters,delta);
  for(const mission of missionsFor(kind,date)){
   const progress=Math.round(Number(state.counters[mission.metric])||0);
   if(progress>=mission.target&&!state.awarded.includes(mission.id)){
    state.awarded.push(mission.id);
    missionXp+=mission.xp;
    missions.push({kind,period:state.period,id:mission.id,title:mission.title,xp:mission.xp});
   }
  }
  next.periods[kind]=state;
 }
 next.xp=Math.max(0,Math.round(Number(base.xp)||0))+xpRun+missionXp;
 // The equipped weapon follows the new rank only once the run's XP is banked.
 const rankAfter=rankForXp(next.xp);
 if(WEAPON_IDS.includes(summary.weapon)&&unlockedWeaponIds(rankAfter.rank).includes(summary.weapon))next.weapon=summary.weapon;
 const unlocked=[];
 for(const definition of ACHIEVEMENTS){
  if(next.achievements[definition.id])continue;
  if((Number(definition.value(achievementInputs(next)))||0)>=definition.goal){
   next.achievements[definition.id]=date.toISOString();
   unlocked.push(definition.id);
  }
 }
 next.recent=[{id:summary.id||null,level,weapon:weaponById(summary.weapon).id,victory,stars,score,waves,
  xp:xpRun+missionXp,at:date.toISOString()},...next.recent].slice(0,MAX_RECENT);
 const events={
  xp:xpRun,missionXp,missions,achievements:unlocked,firstClear,
  newBest:record.bestScore>Math.max(0,Math.round(Number(previous?.bestScore)||0)),
  stars,victory,level,
  unlockedLevel:victory&&next.highestLevel>previousHighest&&next.highestLevel<MAX_LEVEL?next.highestLevel+1:null,
  rankBefore,rankAfter,rankUp:rankAfter.rank>rankBefore.rank,
  weaponsUnlocked:unlockedWeaponIds(rankAfter.rank).filter(id=>!unlockedWeaponIds(rankBefore.rank).includes(id)),
 };
 return {profile:next,events};
}

export function levelStates(profile){
 const rows=[];
 for(let level=1;level<=MAX_LEVEL;level+=1){
  rows.push({level,unlocked:levelUnlocked(profile,level),record:(profile?.levels||{})[String(level)]||null});
 }
 return rows;
}
