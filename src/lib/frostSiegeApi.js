// Talks to the Frost Siege submit function and its read-only RPCs. Submits go
// through the edge function so the server replays every run before it counts.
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
  rejected.status=status;rejected.rejected=status===400||status===422;
  if(status===401||status===403){rejected.auth=true;rejected.message='Sign in to sync Frost Siege progress.';}
  return rejected;
 }
 return offlineError();
}

export function createFrostApi(client=supabase,owner){
 const ready=async()=>{
  if(!client)throw offlineError('Frost Siege sync needs a connected account.');
  if(typeof navigator!=='undefined'&&navigator.onLine===false)throw offlineError();
  const {data,error}=await client.auth.getSession();
  if(error||!data?.session||(owner&&data.session.user?.id!==owner))throw signInError();
  return client;
 };
 const rpc=async(name)=>{
  const c=await ready();
  const {data,error}=await c.rpc(name);
  if(error)throw await translateFunctionError(error);
  return data;
 };
 return {
  async fetchProfile(){return rpc('frost_profile_state');},
  async leaderboard(){return rpc('frost_leaderboard');},
  async submitRun(payload){
   const c=await ready();
   const {data,error}=await c.functions.invoke('frost-siege',{body:{action:'submit',payload}});
   if(error)throw await translateFunctionError(error);
   if(data?.error)throw new Error(data.error);
   if(!data?.profile)throw offlineError();
   return data;
  },
 };
}
