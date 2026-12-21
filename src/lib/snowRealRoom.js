import {roomRequest} from './snowRoom.js';
import {supabase} from './supabase.js';
import {snowballAR} from './snowballAR.js';

// Only relative vectors cross the database boundary. No camera frames, world
// map, device position or peer signing key are uploaded.
export async function realRoom(action,code='',payload={},client=supabase){
 if(!client)throw Error('Sign in to play online.');
 if(action==='join'||action==='create')payload=await snowballAR.identityKey();
 const before=Date.now();
 const {data,error}=await roomRequest(client.rpc('snow_real',{p_action:action,p_code:code,p_data:payload}));
 if(error)throw Error(error.code==='P0001'?error.message:'Could not sync the Real room. Check your connection.');
 return data?.now?{...data,offset:Date.parse(data.now)-(before+Date.now())/2}:data;
}

const relative=(point,origin)=>point.map((n,i)=>n-origin[i]);
export function registerThrow(code,ball,request=realRoom){
 const delta=relative(ball.aim,ball.origin);
 const held=ball.power.charge*3600;
 // Capture an immediate failure even if the throw ends on a wall.
 const pending=request('throw',code,{delta,held}).catch(error=>({error}));
 return async(target,ticket)=>{
  const center=relative(target.center,ball.origin),age=ball.age;
  const shot=await pending;
  if(shot.error)throw shot.error;
  return request('impact',code,{id:shot.id,target:target.userId,ticket,center,age});
 };
}
