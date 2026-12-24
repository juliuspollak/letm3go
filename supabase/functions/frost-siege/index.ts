// Frost Siege submit function. A run only counts once it has been replayed
// tick-for-tick from the input log the phone recorded, and the profile written
// to storage is always derived from that replayed summary.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { boundedJSON } from '../_shared/media.js';
import { verifyFinishedRun, eligibleRun, supportedVersion } from '../_shared/frostSiege/replay.js';
import { applyRun, cloudProfile, emptyProfile } from '../_shared/frostSiege/profile.js';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const MAX_BODY=1800000;
const ATTEMPTS=3;
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response(null,{headers});if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_ANON_KEY')!;
 const caller=createClient(url,key,{global:{headers:{Authorization:request.headers.get('Authorization')||''}},auth:{persistSession:false}});
 const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  const {data,error}=await caller.auth.getUser();if(error||!data.user)return reply({error:'Sign in to sync Frost Siege progress.'},401);
  const owner=data.user.id;
  const body=await boundedJSON(request,MAX_BODY).catch(()=>null);
  if(body?.action!=='submit')return reply({error:'Unsupported action.'},400);
  const payload=body.payload,completed=new Date(payload?.completedAt);
  const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  // Pre-reservation clients used version 1 too, but had no ticket or
  // completion timestamp. Never interpret instant-hit runs as projectile runs.
  // The accepted list lives beside the replay driver, so a new rules version is
  // added in one place and every earlier version keeps verifying.
  if(!supportedVersion(payload?.v)||!uuid.test(payload.id)||!uuid.test(body.device)||!payload.completedAt)
   return reply({error:'This replay needs a compatible version. Keep the saved run and update the app.'},426);
  if(!Number.isFinite(+completed)||+completed>Date.now()+30000)return reply({error:'Check device time and retry.'},409);
  const args={p_device:body.device,p_id:payload.id,p_completed:completed.toISOString(),p_targets:!!payload.people?.length};
  let summary,run;
  for(let attempt=0;attempt<ATTEMPTS;attempt+=1){
   const {data:state,error:stateError}=await caller.rpc('frost_submission',args);if(stateError)throw stateError;
   if(state.duplicate)return reply({...state,accepted:[payload.id]});
   if(state.unavailable)return reply({error:'The reservation is unavailable on this device. Replay saved for recovery.'},426);
   if(state.seed!==payload.seed)return reply({error:'Invalid reservation seed.'},422);
   if(!run){
    const {data:budget,error:budgetError}=await admin.rpc('consume_operation',{p_key:`frost-siege:${owner}`,p_max:90});
    if(budgetError)throw budgetError;
    if(!budget)return reply({error:'Too many runs submitted. Try again shortly.'},429);
    if(!Array.isArray(payload.people))return reply({error:'Invalid player list.'},422);
    if(payload.people.length){
     const ids=new Set(state.targets);
     if(payload.people.length>8||
      payload.people.some((p:{userId:string})=>!p?.userId||p.userId===owner||!ids.delete(p.userId)))
      return reply({error:'Invalid bonus player.'},422);
    }
    try{
     const replay=verifyFinishedRun(payload);
     run=replay.run;summary=replay.summary;
    }catch(problem){return reply({error:String((problem as Error).message)},422);}
   }
   if(!summary)throw new Error('Missing summary');
   const stored=state?.profile||{};
   const base={...emptyProfile(),...stored,revision:Number(stored.revision)||0,xp:Number(stored.xp)||0,
    highestLevel:Number(stored.highestLevel)||0,weapon:stored.weapon||'slingshot',
    levels:stored.levels||{},counters:{...emptyProfile().counters,...(stored.counters||{})},periods:state?.periods||{}};
   if(!eligibleRun(base,run))return reply({error:'Level or weapon is locked.'},422);
   const applied=applyRun(base,summary,{now:completed});
   // Knockouts come from the replayed summary, never from the phone, and the
   // commit records them only once per run id, so a duplicate or rejected
   // submission can never send a second notification.
   const knockouts=Array.isArray((summary as {knockouts?:unknown}).knockouts)?(summary as {knockouts:{userId:string,count:number}[]}).knockouts:[];
   const {data:result,error:commitError}=await admin.rpc('frost_verified_commit',{p_completed:completed.toISOString(),
    p_owner:owner,
    p_run:{earned:applied.events.xp+applied.events.missionXp,id:run.id,level:summary.level,weapon:summary.weapon,seed:run.seed,steps:run.steps,
     score:summary.score,waves:summary.waves,stars:summary.stars,victory:summary.victory,
     durationMs:Math.round(summary.durationMs),knockouts},
    p_base_revision:base.revision,
    p_profile:{...cloudProfile(applied.profile),weapon:applied.profile.weapon},
    p_periods:{daily:applied.profile.periods.daily,weekly:applied.profile.periods.weekly},
   });
   if(commitError)throw commitError;
   if(result?.invalid)return reply({error:'Invalid or overlapping run.'},422);
   if(result?.conflict||result?.duplicate)continue;
   return reply({ok:true,duplicate:false,profile:{...cloudProfile(applied.profile),...result.profile},periods:result?.periods||{},
    rewards:{newBest:applied.events.newBest,xp:applied.events.xp,missionXp:applied.events.missionXp,missions:applied.events.missions,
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
