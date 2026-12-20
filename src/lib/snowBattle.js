import {supabase} from './supabase.js';

export const sides=['blue','red'];
export const readyTeams=players=>players.every(p=>p.side)&&sides.every(side=>players.some(p=>p.side===side));
export function teamResult(players,finished){
 const [blue,red]=sides.map(side=>{
  const team=players.filter(p=>p.side===side);
  return team.some(p=>p.life>0)?team.reduce((sum,p)=>sum+p.points,0):-1;
 });
 if(!finished&&Math.min(blue,red)>=0)return null;
 return blue===red?'Draw':blue>red?'Blue wins!':'Red wins!';
}

// Every sender uses the lower half of a 360 × 600 field. Reflect only the
// vertical axis for opponents so lateral aim is identical on every phone.
export const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
export const steer=(x,y)=>({x:clamp(x,38,322),y:clamp(y,365,520)});
export function spawn(players,p){
 const team=players.filter(q=>q.side===p.side);
 return steer(360*(team.findIndex(q=>q.userId===p.userId)+1)/(team.length+1),460);
}
export function unpack(data,enemy){
 if(!data||![data.x,data.y,data.dx,data.held].every(Number.isFinite))return null;
 const {x,y}=steer(data.x,data.y);
 return {x,y:enemy?600-y:y,dx:clamp(data.dx,-1.6,1.6),held:clamp(data.held,0,3600)};
}

// Same field speed for full tilt and a touch destination, including diagonals.
export function approach(p,goal,dt,allies=[]){
 const dx=goal.x-p.x,dy=goal.y-p.y;
 const k=Math.min(1,.24*dt/(Math.hypot(dx,dy)||1));
 const next=steer(p.x+dx*k,p.y+dy*k);
 if(allies.some(q=>Math.hypot(q.x-next.x,q.y-next.y)<60))return {x:p.x,y:p.y};
 return next;
}
export function tiltVector(gamma,beta,rotation){
 const rad=rotation*Math.PI/180;
 const axis=v=>Math.abs(v)<2?0:clamp(v,-22,22)/22;
 return {x:axis(gamma*Math.cos(rad)+beta*Math.sin(rad)),y:axis(beta*Math.cos(rad)-gamma*Math.sin(rad))};
}
export function flightPosition(f,side,elapsed){
 const distance=Math.max(0,f.age+elapsed-300)*(.37+f.held*.00003);
 const y=f.y-distance;
 return {...f,x:f.x+distance*f.dx,y:f.side===side?y:600-y};
}

// One request in flight. A response token binds the next input to the
// snapshot delivered to this phone. Never replay a fire after a timeout.
export function syncBattle(id,read,receive,offline,client=supabase){
 let closed=false,timer,request,receipt=null;
 async function step(){
  const start=performance.now();
  if(!document.hidden){
   request=new AbortController();
   const timeout=setTimeout(()=>request.abort(),1200);
   try{
    const {x,y,dx,input}=read();
    const {data,error}=await client.rpc('snow_frame',{p_room:id,p_x:x,p_y:y,p_dx:dx,
     p_input:input,p_receipt:receipt}).abortSignal(request.signal);
    if(error||!data)throw Error();
    if(closed)return;
    receive(data,Math.min(150,(performance.now()-start)/2));
    receipt=data.receipt;
   }catch{
    receipt=null;
    if(!closed)offline();
   }finally{clearTimeout(timeout);}
  }else{receipt=null;offline();}
  if(!closed)timer=setTimeout(step,Math.max(50,135-(performance.now()-start)));
 }
 void step();
 return ()=>{closed=true;clearTimeout(timer);request?.abort();};
}
