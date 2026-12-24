// Talks to the Frost Siege submit function and its read-only RPCs. Submits go
// through the edge function so the server replays every run before it counts.
import {newUUID} from './uuid.js';
import {supabase} from './supabase.js';
import {offlineError} from './frostSiegeStore.js';

function statusOf(error){return error?.context?.status??error?.status??0;}

function signInError(){
 const error=new Error('Sign in to sync Frost Siege progress.');
 error.auth=true;
 return error;
}

export async function translateFunctionError(error){
 const status=statusOf(error);
 if(status===429||status===409)return offlineError('Frost Siege is busy. Progress will sync shortly.');
 if(status>=400&&status<500){
  let message='Run could not be saved.';
  try{const body=await error.context.json();message=body?.error||body?.message||message;}catch{/* body is optional */}
  const rejected=new Error(message);
  rejected.held=status===426;rejected.status=status;rejected.rejected=status===400||status===413||status===422;
  if(status===401||status===403){rejected.auth=true;rejected.message='Sign in to sync Frost Siege progress.';}
  return rejected;
 }
 return offlineError();
}

// Frost Siege knockouts can be switched off in Account & settings. The switch
// lives in the shared notification_settings row so the server can respect it
// before it writes anything to the inbox or the push outbox.
export async function loadFrostNotificationSetting(client=supabase,owner){
 if(!client||!owner)return true;
 const {data,error}=await client.from('notification_settings').select('frost_combat').eq('user_id',owner).maybeSingle();
 if(error)throw error;
 return data?.frost_combat!==false;
}

export async function saveFrostNotificationSetting(enabled,client=supabase,owner){
 if(!client||!owner)throw new Error('Sign in to change notification settings.');
 const {error}=await client.from('notification_settings').upsert({user_id:owner,frost_combat:enabled===true,updated_at:new Date().toISOString()});
 if(error)throw error;
}

export function createFrostApi(client=supabase,owner){
 const deviceKey='letm3go:frost-device:'+owner;
 let device;
 try{device=localStorage.getItem(deviceKey)||newUUID();localStorage.setItem(deviceKey,device);}
 catch{device??=newUUID();}
 const ready=async()=>{
  if(!client)throw offlineError('Frost Siege sync needs a connected account.');
  if(typeof navigator!=='undefined'&&navigator.onLine===false)throw offlineError();
  const {data,error}=await client.auth.getSession();
  if(error||!data?.session||(owner&&data.session.user?.id!==owner))throw signInError();
  return client;
 };
 // A missing migration is a service capability issue, not a device outage.
 // Avoid repeating unavailable requests for the rest of this game session.
 let missingSave=false,missingFamily=false;
 const rpc=async(name,args)=>{
  if(missingFamily)throw new Error('Family scores unavailable.');
  const c=await ready();
  const {data,error}=await c.rpc(name,args);
  if(error?.code==='PGRST202')missingFamily=true;
  if(error)throw await translateFunctionError(error);
  return data;
 };
 return {
  get device(){return device;},
  restoreDevice(saved){if(saved)device=saved;},
  async readSave(){
   if(missingSave)throw new Error('Campaign backup unavailable.');
   const c=await ready();
   const {data,error}=await c.from('frost_personal_saves').select('progress,revision,reset_at').eq('owner',owner).maybeSingle();
   if(error?.code==='PGRST205')missingSave=true;
   if(error)throw error;
   return data;
  },
  async writeSave(progress,revision){
   if(missingSave)throw new Error('Campaign backup unavailable.');
   const c=await ready();
   const table=c.from('frost_personal_saves');
   const values={progress,revision:revision+1};
   const write=revision?table.update(values).eq('owner',owner).eq('revision',revision):table.insert({...values,owner});
   const {error}=await write.select('revision').single();
   if(error?.code==='PGRST205')missingSave=true;
   if(error)throw error;
  },
  async fetchProfile(ids=[]){return rpc('frost_sync',{p_device:device,p_pending:ids});},
  async leaderboard(weekly=false){return rpc(weekly?'frost_weekly':'frost_leaderboard');},
  // Account-wide progress is deleted on the server; there is no offline
  // variant, so every failure surfaces to the caller as a failed reset.
  async resetProgress(){
   const c=await ready();
   const {data,error}=await c.rpc('frost_reset');
   if(error?.code==='PGRST202')throw new Error('Frost Siege reset is unavailable right now. Update the app and try again.');
   if(error)throw await translateFunctionError(error);
   if(!data?.profile)throw new Error('Frost Siege progress could not be reset.');
   return data;
  },
  async submitRun(payload){
   const c=await ready();
   if(payload.device&&payload.device!==device){
    const error=new Error('Saved replay belongs to another installation.');error.held=true;throw error;
   }
   const {data,error}=await c.functions.invoke('frost-siege',{body:{action:'submit',payload,device:payload.device||device}});
   if(error)throw await translateFunctionError(error);
   if(data?.error)throw new Error(data.error);
   if(!data?.profile)throw offlineError();
   return data;
  },
 };
}
