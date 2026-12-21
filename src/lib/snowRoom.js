import {supabase} from './supabase.js';

// Bound a dropped connection so room refresh and pending throws can recover.
// Never retry a scoring request, as it may already have reached the server.
export async function roomRequest(request){
 const controller=new AbortController();
 // Token refresh happens before fetch observes the abort signal.
 let timer;
 const timeout=new Promise((_,reject)=>{
  timer=setTimeout(()=>{
   reject(Object.assign(Error('Connection interrupted. Checking room state…'),{timedOut:true}));
   controller.abort();
  },8000);
 });
 try{return await Promise.race([request.abortSignal(controller.signal),timeout]);}
 finally{clearTimeout(timer);}
}

export async function snowRoom(action,code='',target=null,client=supabase){
 if(!client)throw new Error('Sign in to play online.');
 const sent=Date.now();
 const {data,error}=await roomRequest(client.rpc('snow_room',{p_action:action,p_code:code,p_target:target}));
 if(error){
  if(error.code==='PGRST202')throw new Error('Online matches aren’t available on this server yet.');
  if(['P0001','42501'].includes(error.code))throw new Error(error.message);
  throw new Error('Connection interrupted. Check your network.');
 }
 if(!data)return null;
 return {...data,offset:Date.parse(data.now)-(sent+Date.now())/2};
}

export function matchTime(room,now=Date.now()){
 if(!room?.starts)return {phase:'lobby'};
 const elapsed=now+room.offset-Date.parse(room.starts);
 if(elapsed<0)return {phase:'countdown',seconds:Math.ceil(-elapsed/1000)};
 if(elapsed>=60000)return {phase:'finished'};
 return {phase:'live',seconds:Math.ceil((60000-elapsed)/1000)};
}

// A private broadcast carries no player information. Fetch a fresh, authorized
// snapshot on receipt, on resume and periodically if Realtime drops out.
export function followRoom(id,refresh,client=supabase){
 let channel,closed=false;
 const sync=()=>{if(!closed&&!document.hidden)refresh();};
 const timer=setInterval(sync,2500);
 document.addEventListener('visibilitychange',sync);
 void client.realtime.setAuth().then(()=>{
  if(closed)return;
  channel=client.channel('snow:'+id,{config:{private:true}})
   .on('broadcast',{event:'refresh'},sync)
   .subscribe(status=>{if(status==='SUBSCRIBED')sync();});
 }).catch(()=>{/* Polling remains available. */});
 return ()=>{
  closed=true;clearInterval(timer);
  document.removeEventListener('visibilitychange',sync);
  if(channel)void client.removeChannel(channel);
 };
}

const roomKey=owner=>'letm3go:snow-room:'+owner;
export function previousRoom(owner){
 if(!owner)return null;
 try{
  const saved=JSON.parse(localStorage.getItem(roomKey(owner)));
  return saved?.until>Date.now()&&/^[A-F0-9]{6}$/.test(saved.code)?saved.code:null;
 }catch{return null;}
}

export function rememberRoom(owner,code){
 if(!owner)return;
 try{
  if(code)localStorage.setItem(roomKey(owner),JSON.stringify({code,until:Date.now()+1800000}));
  else localStorage.removeItem(roomKey(owner));
 }catch{/* Joining by code still works when storage is unavailable. */}
}

// Five shared six-second opportunities in each one-minute game.
export function mirrorWindow(seconds){
 const elapsed=60-seconds;
 return elapsed>=0&&elapsed<60&&elapsed%12<6?Math.floor(elapsed/12):null;
}

export function availableMirror(seconds,player){
 // Older room servers only implement direct shots and single-hit shields.
 const wave=mirrorWindow(seconds);
 return Number.isInteger(player?.shieldHP)&&wave!==null&&wave>(player.lastMirror??-1)?wave:null;
}

export function newerSnapshot(old,next){
 if(!old||next.id!==old.id||next.revision<old.revision)return old;
 if(next.revision===old.revision&&Date.parse(next.now)<Date.parse(old.now))return old;
 return next;
}

export async function splitShot(code,hits,wave,client=supabase,power=null){
 const sent=Date.now();
 const {data,error}=await roomRequest(client.rpc('snow_split',{
  ...(power?{p_power:power}:{}),p_code:code,p_wave:wave,p_targets:hits.filter(t=>!t.gift).map(t=>t.userId),p_gift:hits.some(t=>t.gift)
 }));
 if(error)throw new Error(error.code==='P0001'?error.message:'Split shot could not be scored.');
 return {...data,offset:Date.parse(data.now)-(sent+Date.now())/2};
}
