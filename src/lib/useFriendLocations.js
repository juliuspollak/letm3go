import {stampPosition} from './householdLocation.js';
import {useCallback,useEffect,useRef,useState} from 'react';
import {supabase} from './supabase.js';
import {keepIfSame} from './sameData.js';
import {recorder,recorderAvailable} from './recorder.js';
import {config} from './config.js';
import {sharedPosition} from './sharedPosition.js';

// Only friends see location, only after explicit consent. Locations are visible for up to 30 minutes with timestamps.
const revokeKey=owner=>`letm3go-friend-revoke:${owner}`;
const hasPendingRevoke=owner=>{try{return localStorage.getItem(revokeKey(owner))==='1';}catch{return false;}};
const setPendingRevoke=(owner,on)=>{try{on?localStorage.setItem(revokeKey(owner),'1'):localStorage.removeItem(revokeKey(owner));}catch{return;}};
export function useFriendLocations(owner,online){
 const [people,setPeople]=useState([]),[enabled,setEnabled]=useState(false),[error,setError]=useState('');
 const [revokePending,setRevokePending]=useState(()=>hasPendingRevoke(owner));
 const enabledRef=useRef(false);useEffect(()=>{enabledRef.current=enabled;},[enabled]);
 // True once the server has answered, so the switch never shows Off before the
 // real setting is known. Display only; sharing itself is unchanged.
 const [ready,setReady]=useState(false);
 // When a position was last accepted by the server from this app, so the UI
 // never treats the sharing setting alone as live delivery. Display only.
 const [lastSentAt,setLastSentAt]=useState(0);
 const refreshSequence=useRef({latest:0});
 const refresh=useCallback(async({reportFailure=false}={})=>{
  if(!owner||!online||!supabase)return;
  const sequence=++refreshSequence.current.latest;
  try{
   const [setting,locations]=await Promise.all([supabase.rpc('my_friend_location_setting'),supabase.rpc('my_friend_locations')]);
   if(sequence!==refreshSequence.current.latest)return;
   if(setting.error||locations.error)throw Error('Friend locations are unavailable until the database migration is applied.');
   setEnabled(setting.data===true&&!hasPendingRevoke(owner));setPeople(previous=>keepIfSame((locations.data||[]).map(row=>{
    const cached=previous.find(old=>old.user_id===row.user_id&&old.updated_at===row.updated_at);
    const stamped=stampPosition(row);
    return cached?{...cached,...row,workoutReceivedMonotonicMs:stamped.workoutReceivedMonotonicMs}:stamped;
   }))(previous));setError('');setReady(true);
  }catch(e){
   if(sequence!==refreshSequence.current.latest)return;
   setError(e.message);
   if(reportFailure)throw e;
  }
 },[owner,online]);
 useEffect(()=>{if(!online)return;const sequence=refreshSequence.current;const initial=setTimeout(()=>void refresh(),0);const timer=setInterval(()=>{if(document.visibilityState==='visible')void refresh();},15000);const visible=()=>{if(document.visibilityState==='visible')void refresh();};document.addEventListener('visibilitychange',visible);return()=>{sequence.latest++;clearTimeout(initial);clearInterval(timer);document.removeEventListener('visibilitychange',visible);};},[online,refresh]);
 const sendInFlight=useRef(false);
 const send=useCallback(async()=>{
  if(!enabled||!online||!recorderAvailable()||!supabase||sendInFlight.current)return;
  sendInFlight.current=true;
  try{
   const fix=await recorder.currentPosition({allowStationary:true,publisher:'friend'});
   if(!Number.isFinite(fix?.latitude)||!Number.isFinite(fix?.longitude)||!Number.isFinite(fix?.accuracy)||fix.accuracy<0||fix.accuracy>100||!Number.isFinite(fix.timestamp)||Math.abs(Date.now()/1000-fix.timestamp)>30)return;
   if(fix.devicePublisherOwnsFix||!enabledRef.current||hasPendingRevoke(owner))return;
   const {error:e}=await supabase.rpc('set_friend_location',{p_enabled:true,p_latitude:fix.latitude,p_longitude:fix.longitude,p_accuracy:fix.accuracy});
   if(e)throw e;setError('');setLastSentAt(Date.now());
  }catch{setError('Could not update friend location. Check location permission and connection.');}
  finally{sendInFlight.current=false;}
 },[enabled,online,owner]);
 useEffect(()=>{if(!enabled||!online)return;const initial=setTimeout(()=>void send(),0);const timer=setInterval(()=>{if(document.visibilityState==='visible')void send();},30000);const visible=()=>{if(document.visibilityState==='visible')void send();};document.addEventListener('visibilitychange',visible);return()=>{clearTimeout(initial);clearInterval(timer);document.removeEventListener('visibilitychange',visible);};},[enabled,online,send]);
 useEffect(()=>{
  if(!owner||!recorderAvailable())return;
  let alive=true;
  const arm=async()=>{
   // "Off" before the server setting has loaded is only the default; do not
   // tear down native sharing a relaunched phone is still publishing.
   if(!ready)return;
   if(!enabled||!online||!supabase){
    await recorder.configureLiveSharing({enabled:false,channel:'friends'}).catch(()=>{});
    return;
   }
   try{
    // Preferred: a device credential that keeps a closed or relaunched phone
    // publishing. Reissued only when the phone lacks one or it expires within a week.
    const native=(await recorder.getState({omitTrips:true}).catch(()=>null))?.nativeFamilySharing;
    if(!alive)return;
    if(native?.friendArmed&&native.friendMode==='device'&&native.friendTokenExpiresAt>Date.now()/1000+7*86400)return;
    const issued=await supabase.rpc('issue_my_friend_location_token');
    if(!alive)return;
    const credential=issued.data?.[0];
    if(!issued.error&&credential?.publish_token){
     await recorder.configureLiveSharing({
      enabled:true,channel:'friends',publishToken:credential.publish_token,
      expiresAt:Date.parse(credential.valid_until)/1000,
      endpoint:config.url+'/rest/v1/rpc/publish_friend_location',apiKey:config.key
     });
     return;
    }
    // The database is not migrated yet: fall back to the one-hour session token.
    if(issued.error&&!(issued.error.code==='PGRST202'||/could not find the function|does not exist/i.test(issued.error.message||'')))return;
    const {data:{session},error:e}=await supabase.auth.getSession();
    if(!alive||e||session?.user?.id!==owner||!session?.expires_at)return;
    await recorder.configureLiveSharing({
     enabled:true,channel:'friends',accessToken:session.access_token,
     expiresAt:session.expires_at,endpoint:config.url+'/rest/v1/rpc/set_friend_location',
     apiKey:config.key
    });
   }catch{if(alive)setError('Background friend location could not be enabled. Foreground updates remain available.');}
  };
  void arm();
  const interval=setInterval(()=>void arm(),120000);
  const visible=()=>{if(document.visibilityState==='visible')void arm();};
  document.addEventListener('visibilitychange',visible);
  return()=>{alive=false;clearInterval(interval);document.removeEventListener('visibilitychange',visible);};
 },[owner,online,enabled,ready]);
 const setSharing=async next=>{
  if(!next){
   // Privacy first, exactly as household sharing: stop native friend
   // publishing even when the server cannot be reached.
   setEnabled(false);enabledRef.current=false;setLastSentAt(0);setPendingRevoke(owner,true);setRevokePending(true);
   await recorder.configureLiveSharing({enabled:false,channel:'friends'}).catch(()=>{});
   let failure;
   if(online&&supabase){try{({error:failure}=await supabase.rpc('set_friend_location',{p_enabled:false}));}catch(e){failure=e;}}
   else failure=new Error('The server revoke will retry when you are online.');
   if(!failure){setPendingRevoke(owner,false);setRevokePending(false);}
   await refresh();
   if(failure)throw failure;
   return;
  }
  if(!supabase||!online)throw Error('Connect to change friend sharing.');
  const fix=await sharedPosition();
  const {error:e}=await supabase.rpc('set_friend_location',{p_enabled:true,p_latitude:fix.latitude,p_longitude:fix.longitude,p_accuracy:fix.accuracy});if(e)throw e;
  setLastSentAt(Date.now());
  setPendingRevoke(owner,false);setRevokePending(false);
  setEnabled(true);await refresh();
 };
 // Retry an offline friend revoke while the local switch is still off.
 useEffect(()=>{
  if(!owner||!online||!supabase||!revokePending||enabledRef.current)return;
  let alive=true;
  const retry=async()=>{
   if(!alive||enabledRef.current)return;
   const {error}=await supabase.rpc('set_friend_location',{p_enabled:false});
   if(!alive||error)return;
   setPendingRevoke(owner,false);setRevokePending(false);await refresh();
  };
  void retry();
  const timer=setInterval(()=>void retry(),30000);
  window.addEventListener('online',retry);
  return()=>{alive=false;clearInterval(timer);window.removeEventListener('online',retry);};
 },[owner,online,revokePending,refresh]);
 return {people,enabled,ready,lastSentAt,error,setSharing,refresh};
}
