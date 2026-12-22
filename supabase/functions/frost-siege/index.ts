// Frost Siege submit function. A run only counts once it has been replayed
// tick-for-tick from the input log the phone recorded, and the profile written
// to storage is always derived from that replayed summary.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { boundedJSON } from '../_shared/media.js';
import { verifyFinishedRun, eligibleRun } from '../_shared/frostSiege/replay.js';
import { applyRun, cloudProfile, emptyProfile } from '../_shared/frostSiege/profile.js';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const MAX_BODY=400000;
const ATTEMPTS=3;
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response(null,{headers});if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_ANON_KEY')!;
 const caller=createClient(url,key,{global:{headers:{Authorization:request.headers.get('Authorization')||''}},auth:{persistSession:false}});
 const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  const {data,error}=await caller.auth.getUser();if(error||!data.user)return reply({error:'Sign in to sync Frost Siege progress.'},401);
  const owner=data.user.id,body=await boundedJSON(request,MAX_BODY);
  if(body?.action!=='submit')return reply({error:'Unsupported action.'},400);
  const {data:budget}=await admin.rpc('consume_operation',{p_key:`frost-siege:${owner}`,p_max:600});if(!budget)return reply({error:'Too many runs submitted. Try again shortly.'},429);
  let run,summary;
  try{
   const replayed=verifyFinishedRun(body.payload);
   run=replayed.run;summary=replayed.summary;
  }catch(problem){
   return reply({error:String((problem as Error)?.message||'Run could not be verified.')},400);
  }
  for(let attempt=0;attempt<ATTEMPTS;attempt+=1){
   const {data:state,error:stateError}=await caller.rpc('frost_profile_state');if(stateError)throw stateError;
   const stored=state?.profile||{};
   const base={...emptyProfile(),revision:Number(stored.revision)||0,xp:Number(stored.xp)||0,
    highestLevel:Number(stored.highestLevel)||0,weapon:stored.weapon||'slingshot',
    levels:stored.levels||{},counters:{...emptyProfile().counters,...(stored.counters||{})},periods:state?.periods||{}};
   if(!eligibleRun(base,run))return reply({error:'Level or weapon is locked.'},422);
   const applied=applyRun(base,summary,{now:new Date()});
   const {data:result,error:commitError}=await admin.rpc('frost_run_commit',{
    p_owner:owner,
    p_run:{id:run.id,level:summary.level,weapon:summary.weapon,seed:run.seed,steps:run.steps,
     score:summary.score,waves:summary.waves,stars:summary.stars,victory:summary.victory,
     durationMs:Math.round(summary.durationMs)},
    p_base_revision:base.revision,
    p_profile:{...cloudProfile(applied.profile),weapon:applied.profile.weapon},
    p_periods:{daily:applied.profile.periods.daily,weekly:applied.profile.periods.weekly},
   });
   if(commitError)throw commitError;
   if(result?.conflict)continue;
   return reply({ok:true,duplicate:result?.duplicate===true,profile:result?.profile,periods:result?.periods||{},
    rewards:result?.duplicate?null:{xp:applied.events.xp,missionXp:applied.events.missionXp,missions:applied.events.missions,
     achievements:applied.events.achievements,firstClear:applied.events.firstClear,
     stars:applied.events.stars,rank:applied.events.rankAfter,rankUp:applied.events.rankUp,
     weaponsUnlocked:applied.events.weaponsUnlocked,unlockedLevel:applied.events.unlockedLevel}});
  }
  return reply({error:'Progress changed while this run was saving. Please try again.'},409);
 }catch(problem){
  console.error('frost-siege submit failed',(problem as Error)?.message);
  return reply({error:'Frost Siege progress could not be saved right now.'},503);
 }
});
