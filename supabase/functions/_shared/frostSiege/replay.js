// Deterministic step driver. The game screen and the submit function advance
// the engine with the same fixed STEP_MS ticks and the same recorded inputs, so
// a submitted input log replays to exactly the run that happened on the phone.
import {createRun,equipWeapon,fire,retreat,runSummary,tick} from './engine.js';
import {MAX_LEVEL,levelUnlocked,weaponUnlocked} from './profile.js';
import {RUN_LIMIT_MS,WEAPON_IDS,ALL_WEAPON_IDS} from './defs.js';

export const STEP_MS=40;
// Rules version 7: supplies open only to the player's own shot (a blast or an
// avalanche wrecks one), the supply picker reads the weapon in hand, emergency
// drops reach a camp on its last heart or block, the Frost Nuke catches friend
// bubbles, Overcharge carries into splash damage and friend bubbles, and its
// window lasts fifteen seconds. Version 6 (three-weapon loadout, pressure-aware
// supply drops, the shoot-to-detonate Frost Nuke) keeps its original rules, so
// ticketed runs recorded by the v6 build still verify to the same result, and
// versions 1-5 keep theirs.
export const REPLAY_VERSION=7;
// Rules that still carried the six-weapon arsenal.
const LEGACY_ARSENAL_VERSION=5;
// Rules that trimmed the loadout to the three weapons the app still ships.
const THREE_WEAPON_VERSION=6;
// Every rules version the submit function accepts, oldest first.
export const SUPPORTED_VERSIONS=[1,2,3,4,LEGACY_ARSENAL_VERSION,THREE_WEAPON_VERSION,REPLAY_VERSION];
export function supportedVersion(v){
 return SUPPORTED_VERSIONS.includes(v);
}
export const MAX_STEPS=RUN_LIMIT_MS/STEP_MS;
export const MAX_INPUTS=MAX_STEPS;
export const MAX_PEOPLE=8;
const RUN_ID=/^[a-z0-9][a-z0-9-]{7,63}$/;

export function newSeed(now=Date.now()){
 return (Math.imul(Math.floor(now)%4294967296,2654435761)>>>0)||1;
}
export function newRunId(now=Date.now(),random=Math.random){
 return `fs-${Math.floor(now).toString(36)}-${Math.floor(random()*0xffffffff).toString(36)}`;
}

const number=(value,min,max,fallback=0)=>{
 const parsed=Number(value);
 if(!Number.isFinite(parsed))return fallback;
 return Math.max(min,Math.min(max,parsed));
};

// Accepts only the compact run description the game screen produces. Anything
// outside the engine's own limits is rejected before a single tick is spent.
export function validateRunPayload(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid run payload.');
 if(!supportedVersion(value.v))throw new Error('Unsupported run version.');
 // Rules v6 trimmed the loadout to three weapons; older rules keep their six.
 const arsenal=value.v>=THREE_WEAPON_VERSION?WEAPON_IDS:ALL_WEAPON_IDS;
 // v5 restores the classic pouch: the drag is bounded to the sling's draw.
 const pullX=value.v>=5?70:52,pullY=value.v>=5?78:150;
 const id=String(value.id||'');
 if(!RUN_ID.test(id))throw new Error('Invalid run id.');
 const level=Math.floor(Number(value.level));
 if(!(level>=1&&level<=MAX_LEVEL))throw new Error('Invalid level.');
 const weapon=String(value.weapon||'');
 if(!arsenal.includes(weapon))throw new Error('Unknown weapon.');
 const seed=Number(value.seed);
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error('Invalid seed.');
 const steps=Math.floor(Number(value.steps));
 if(!(steps>=1&&steps<=MAX_STEPS))throw new Error('Invalid run length.');
 const people=(Array.isArray(value.people)?value.people:[]).slice(0,MAX_PEOPLE).map(person=>{
  const row=person&&typeof person==='object'?person:{};
  const userId=String(row.userId||row.id||'').slice(0,64);
  return userId?{userId,name:String(row.name||'Friend').slice(0,60)}:null;
 }).filter(Boolean);
 const rawInputs=Array.isArray(value.inputs)?value.inputs:[];
 if(rawInputs.length>MAX_INPUTS)throw new Error('Too many inputs.');
 let previous=-1;
 const inputs=rawInputs.map(input=>{
  const row=Array.isArray(input)?{step:input[0],x:input[1],y:input[2],heldMs:input[3],direct:input[4]===1}:input||{};
  const step=Math.floor(Number(row.step));
  if(!Number.isInteger(step)||step<0||step>=steps)throw new Error('Invalid input step.');
  if(step<=previous)throw new Error('Inputs out of order.');
  const elapsed=(step-Math.max(0,previous))*STEP_MS;
  previous=step;
  if(row.equip){
   if(!arsenal.includes(row.equip))throw new Error('Invalid switch.');
   return {step,equip:row.equip};
  }
  if(row.direct)return {step,direct:true,x:number(row.x,0,360),y:number(row.y,14,390),heldMs:0};
  const charge=Number(row.heldMs??0);
  if(!Number.isInteger(charge)||charge<0||charge%STEP_MS!==0||charge>elapsed||charge>3600)throw new Error('Invalid charge duration.');
  if(row.retreat===true)return {step,retreat:true};
  return {step,x:number(row.x,-pullX,pullX),y:number(row.y,0,pullY),heldMs:number(row.heldMs,0,4000)};
 });
 const played=typeof value.playedAt==='string'?Date.parse(value.playedAt):NaN;
 const playedAt=Number.isFinite(played)?new Date(played).toISOString():null;
 return {v:value.v,id,level,weapon,seed,steps,people,inputs,playedAt};
}

// The browser consumes at most one command per simulation tick.
export function replayRun(payload){
 const run=validateRunPayload(payload);
 const state=createRun({version:run.v,level:run.level,weapon:run.weapon,seed:run.seed,people:run.people,
  playedAt:run.playedAt||undefined,id:run.id});
 let step=0,cursor=0;
 while(step<run.steps&&state.status==='playing'){
  const input=run.inputs[cursor];
  if(input?.step===step){
   cursor+=1;
   if(input.equip){
    if(!equipWeapon(state,input.equip))throw new Error('Invalid weapon change.');
   }else if(input.retreat){
    if(!retreat(state).ok)throw new Error('Cannot bank this wave.');
   }
   else {
    if(Boolean(input.direct)===Boolean(state.weaponDef.charge))throw new Error('Invalid weapon input.');
    fire(state,input);
   }
  }
  if(state.status==='playing')tick(state,STEP_MS);
  step+=1;
 }
 return {state,run,summary:runSummary(state),steps:step,finished:state.status!=='playing'};
}

// The summary is derived from the engine state, never from client claims.
export function buildRunPayload(state,{inputs=[],steps=0}={}){
 return {v:state.version,id:state.runId,level:state.level,weapon:state.startWeapon||state.weapon,seed:state.seed,
  steps,people:(state.bonusTargets||[]).map(person=>({userId:String(person.userId||person.id||''),name:String(person.name||'Friend')})),
  inputs:inputs.map(i=>i.equip||i.retreat?i:[i.step,i.x,i.y,i.heldMs,i.direct?1:0]),
  playedAt:state.playedAt};
}

export function verifyFinishedRun(payload){
 const replay=replayRun(payload);
 if(!replay.finished||replay.steps!==replay.run.steps)throw new Error('Run must end on its final recorded step.');
 return replay;
}

// Rules v6 and later must use an unlocked weapon from the three-weapon loadout.
// Runs recorded under the older six-weapon rules still verify against the
// profile that recorded them, including the weapons retired in v6.
export function eligibleRun(profile,run){
 const legacy=(Number(run?.v)||0)<THREE_WEAPON_VERSION;
 const allowed=id=>(legacy?ALL_WEAPON_IDS.includes(id):WEAPON_IDS.includes(id))&&weaponUnlocked(profile,id);
 return levelUnlocked(profile,run.level)&&allowed(run.weapon)&&(run.inputs||[]).every(i=>!i.equip||allowed(i.equip));
}
