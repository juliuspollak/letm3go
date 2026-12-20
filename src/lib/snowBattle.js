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
export function advance(ball,ms,targets){
 const dy=(ball.down?1:-1)*ms*(.51+ball.held*.000045);
 const x=ball.x+ball.dx*Math.abs(dy),y=ball.y+dy;
 // Sweep the segment so low frame rates cannot skip a bubble.
 let hit=null,first=Infinity;
 for(const p of targets){
  const t=clamp(((p.x-ball.x)*(x-ball.x)+(p.y-ball.y)*dy)/((x-ball.x)**2+dy**2||1),0,1);
  if(t<first&&Math.hypot(p.x-ball.x-(x-ball.x)*t,p.y-ball.y-dy*t)<=33){
   first=t;hit=p;
  }
 }
 return {hit,ball:hit||x<0||x>360||y<0||y>600?null:{...ball,x,y}};
}

export function pilotStreams(id,ids,me,receive,status,client=supabase){
 let closed=false;
 const channels=new Map(),ready=new Set();
 void client.realtime.setAuth().then(()=>{
  if(closed)return;
  for(const uid of ids){
   const ch=client.channel('pilot:'+id+':'+uid,{config:{private:true}});
   channels.set(uid,ch);
   ch.on('broadcast',{event:'move'},({payload})=>{
    if(!closed&&uid!==me)receive(uid,payload);
   }).subscribe(state=>{
    if(closed)return;
    if(state==='SUBSCRIBED')ready.add(uid);else ready.delete(uid);
    status(ready.size===ids.length);
   });
  }
 }).catch(()=>{if(!closed)status(false);});
 return {
  send(payload){
   if(!closed&&ready.has(me))void channels.get(me).send({type:'broadcast',event:'move',payload}).catch(()=>{});
  },
  close(){closed=true;for(const ch of channels.values())void client.removeChannel(ch);}
 };
}
