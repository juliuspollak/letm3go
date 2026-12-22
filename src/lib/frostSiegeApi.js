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
 const rpc=async(name,args)=>{
  const c=await ready();
  const {data,error}=await c.rpc(name,args);
  if(error)throw await translateFunctionError(error);
  return data;
 };
 return {
  get device(){return device;},
  restoreDevice(saved){if(saved)device=saved;},
  async fetchProfile(ids=[]){return rpc('frost_sync',{p_device:device,p_pending:ids});},
  async leaderboard(weekly=false){return rpc(weekly?'frost_weekly':'frost_leaderboard');},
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
