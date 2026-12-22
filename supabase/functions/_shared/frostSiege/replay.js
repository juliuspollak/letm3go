// Deterministic step driver. The game screen and the submit function advance
// the engine with the same fixed STEP_MS ticks and the same recorded inputs, so
// a submitted input log replays to exactly the run that happened on the phone.
import {createRun,fire,retreat,runSummary,tick} from './engine.js';
import {MAX_LEVEL,levelUnlocked,weaponUnlocked} from './profile.js';
import {WEAPON_IDS} from './defs.js';

export const STEP_MS=40;
export const REPLAY_VERSION=1;
export const MAX_STEPS=45000;
export const MAX_INPUTS=6000;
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
 if(Math.floor(Number(value.v))!==REPLAY_VERSION)throw new Error('Unsupported run version.');
 const id=String(value.id||'');
 if(!RUN_ID.test(id))throw new Error('Invalid run id.');
 const level=Math.floor(Number(value.level));
 if(!(level>=1&&level<=MAX_LEVEL))throw new Error('Invalid level.');
 const weapon=String(value.weapon||'');
 if(!WEAPON_IDS.includes(weapon))throw new Error('Unknown weapon.');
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
  const row=input&&typeof input==='object'?input:{};
  const step=Math.floor(Number(row.step));
  if(!Number.isInteger(step)||step<0||step>=steps)throw new Error('Invalid input step.');
  if(step<previous)throw new Error('Inputs out of order.');
  previous=step;
  if(row.retreat===true)return {step,retreat:true};
  return {step,x:number(row.x,-52,52),y:number(row.y,0,150),heldMs:number(row.heldMs,0,4000)};
 });
 const played=typeof value.playedAt==='string'?Date.parse(value.playedAt):NaN;
 const playedAt=Number.isFinite(played)?new Date(played).toISOString():null;
 return {v:REPLAY_VERSION,id,level,weapon,seed,steps,people,inputs,playedAt};
}

// One input per step happens in the browser, but the replay accepts any number
// of inputs sharing a step so older payloads stay replayable.
export function replayRun(payload){
 const run=validateRunPayload(payload);
 const state=createRun({level:run.level,weapon:run.weapon,seed:run.seed,people:run.people,
  playedAt:run.playedAt||undefined,id:run.id});
 const byStep=new Map();
 for(const input of run.inputs){
  const list=byStep.get(input.step);
  if(list)list.push(input);else byStep.set(input.step,[input]);
 }
 let step=0;
 while(step<run.steps&&state.status==='playing'){
  for(const input of byStep.get(step)||[]){
   if(state.status!=='playing')break;
   if(input.retreat)retreat(state);
   else fire(state,{x:input.x,y:input.y,heldMs:input.heldMs});
  }
  if(state.status==='playing')tick(state,STEP_MS);
  step+=1;
 }
 return {state,run,summary:runSummary(state),steps:step,finished:state.status!=='playing'};
}

// The summary is derived from the engine state, never from client claims.
export function buildRunPayload(state,{inputs=[],steps=0}={}){
 return {v:REPLAY_VERSION,id:state.runId,level:state.level,weapon:state.weapon,seed:state.seed,
  steps,people:(state.bonusTargets||[]).map(person=>({userId:String(person.userId||person.id||''),name:String(person.name||'Friend')})),
  inputs:inputs.map(input=>input.retreat?{step:input.step,retreat:true}:{step:input.step,x:input.x,y:input.y,heldMs:input.heldMs}),
  playedAt:state.playedAt};
}

export function verifyFinishedRun(payload){
 const replay=replayRun(payload);
 if(!replay.finished||replay.steps!==replay.run.steps)throw new Error('Run must end on its final recorded step.');
 return replay;
}

export function eligibleRun(profile,run){
 return levelUnlocked(profile,run.level)&&weaponUnlocked(profile,run.weapon);
}
