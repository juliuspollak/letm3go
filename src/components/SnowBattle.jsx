import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {buzz,shieldImpact} from '../lib/snowFeedback.js';
import {X,Smartphone,LocateFixed} from 'lucide-react';
import {approach,clamp,syncBattle,spawn,steer,unpack,tiltVector,flightPosition} from '../lib/snowBattle.js';
import {chargedPull} from '../lib/snowball.js';
import PersonAvatar from './PersonAvatar.jsx';

const place=p=>({left:p.x/3.6+'%',top:p.y/6+'%'});
const tint=held=>held>=2400?'#ffcd43':held>=1000?'#65eeff':'white';
function resetInput(world,self,drag){
 drag.current=null;
 world.pending=null;
 world.touch=null;
 world.steering=null;
 self.held=0;
 self.dx=0;
}
function applyVitals(p,row,self,now){
 const refill=p.spare&&row.spare===false;
 const damaged=p.shieldHP>row.shieldHP||refill;
 if(p.life>row.life||damaged){
  p.hitUntil=now+380;
  if(p===self){
   if(damaged)shieldImpact(row.shieldHP===0||!!refill);
   else buzz(35);
  }
 }
 p.life=row.life;
 p.shieldHP=row.shieldHP;
 if(row.spare!==undefined)p.spare=row.spare;
}
function aim(drag,now){
 if(!drag)return {held:0,dx:0};
 const held=clamp(now-drag.start,1,3600);
 if(drag.y<10)return {held,dx:0};
 const pull=chargedPull(drag,held,drag.reduce);
 return {held,dx:clamp(-pull.x/Math.max(42,pull.y),-1.6,1.6)};
}

export default function SnowBattle({room,me,seconds,photos,setRoom,onClose,error}){
 const dialog=useRef(null),zero=useRef(null),drag=useRef(null),motion=useRef(null);
 const [tilt,setTilt]=useState(false),[message,setMessage]=useState(''),[connected,setConnected]=useState(false);
 const watching=me.life===0;
 const [initial]=useState(()=>({
  revision:room.revision,
  pilots:Object.fromEntries(room.players.map(p=>{
   const pos=unpack({...spawn(room.players,p),dx:0,held:0},p.side!==me.side);
   return [p.userId,{...pos,userId:p.userId,side:p.side,life:p.life,shieldHP:p.shieldHP,spare:p.spare}];
  })),balls:[],lastShot:-Infinity
 }));
 const [view,setView]=useState(initial);
 const simulation=useRef(null);
 useLayoutEffect(()=>{
  simulation.current=structuredClone(initial);
  // The arena is mounted once per match. The simulation publishes immutable frames.
 },[initial]);
 // A room poll can arrive before the frame that caused the damage.
 useLayoutEffect(()=>{
  const world=simulation.current;
  if(room.revision==null||room.revision<=world.revision)return;
  const self=world.pilots[me.userId];
  world.revision=room.revision;
  for(const row of room.players){
   const p=world.pilots[row.userId];
   if(p)applyVitals(p,row,self,performance.now());
  }
  if(!self.life)resetInput(world,self,drag);
 },[room.revision,room.players,me.userId]);
 useLayoutEffect(()=>{
  const node=dialog.current;
  node.showModal();
  return ()=>node.close();
 },[]);
 useEffect(()=>{
  const world=simulation.current;
  const self=world.pilots[me.userId];
  function offline(){
   world.ready=false;resetInput(world,self,drag);
   setConnected(false);
  }
  return syncBattle(room.id,()=>{
   const fire=world.pending;
   world.pending=null;
   return {x:self.x,y:self.y,dx:fire?.dx??self.dx,input:fire?'fire':self.held?'hold':'move'};
  },(data,lag)=>{
   const now=performance.now();
   if(document.hidden){offline();return;}
   if(data.revision<world.revision)return;
   world.revision=data.revision;
   if(!data.accepted)offline();
   world.ready=data.accepted;
   self.recovering=data.recovering;
   setConnected(world.ready);
   world.updated=now-lag;
   world.balls=data.balls;
   for(const row of data.players){
    const p=world.pilots[row.userId];
    if(!p)continue;
    const pos=unpack(row,p.side!==me.side);
    applyVitals(p,row,self,now);
    p.online=row.online;
    if(p!==self)p.goal=pos;
    else {
     if(!row.life||data.recovering)resetInput(world,self,drag);
     p.charge=pos.held;
     if(!world.ready||!p.life||Math.hypot(pos.x-p.x,pos.y-p.y)>55)Object.assign(p,{...pos,held:0,dx:0});
    }
   }
   // Keep slow room polls from overwriting newer authoritative damage.
   setRoom(old=>{
    if(!old||old.id!==room.id||old.revision>=data.revision)return old;
    const players=old.players.map(p=>{
     const row=data.players.find(q=>q.userId===p.userId);
     if(!row)return p;
     return {...p,points:row.points,life:row.life,shieldHP:row.shieldHP,shield:row.shieldHP>0,spare:row.spare};
    });
    return {...old,players,revision:data.revision};
   });
  },offline);
 },[room.id,me.userId,me.side,setRoom]);
 useEffect(()=>{
  if(!tilt||watching)return;
  zero.current=null;
  function orient(e){
   if(![e.gamma,e.beta].every(Number.isFinite))return;
   const rotation=window.screen.orientation?.angle??window.orientation??0;
   if(zero.current?.rotation!==rotation)zero.current={x:e.gamma,y:e.beta,rotation};
   motion.current=tiltVector(e.gamma-zero.current.x,e.beta-zero.current.y,rotation);
  }
  window.addEventListener('deviceorientation',orient);
  const timer=setTimeout(()=>{if(!zero.current){setTilt(false);setMessage('No motion signal. Drag to steer.');}},2200);
  return ()=>{clearTimeout(timer);motion.current=null;window.removeEventListener('deviceorientation',orient);};
 },[tilt,watching]);
 async function toggle(){
  setMessage('');
  if(tilt){setTilt(false);return;}
  try{
   const sensor=window.DeviceOrientationEvent;
   if(!sensor||(sensor.requestPermission&&await sensor.requestPermission()!=='granted'))throw Error();
   setTilt(true);
  }catch{setMessage('Motion unavailable. Drag to steer.');}
 }
 useEffect(()=>{
  const world=simulation.current,self=world.pilots[me.userId];
  let frame,prev=performance.now();
  function tick(now){
   if(document.hidden)return;
   frame=requestAnimationFrame(tick);
   const dt=Math.min(now-prev,70);
   if(dt<16)return;
   prev=now;
   const pilots=Object.values(world.pilots);
   for(const p of pilots){
    if(!p.goal)continue;
    const {x,y,dx,held}=p.goal;
    p.x+=(x-p.x)*dt/90;p.y+=(y-p.y)*dt/90;p.held=held;p.dx=dx;
   }
   if(world.ready&&self.life>0){
    const move=motion.current;
    const goal=world.touch||(move&&{x:self.x+move.x*dt*.24,y:self.y+move.y*dt*.24});
    if(goal)Object.assign(self,approach(self,goal,dt,pilots.filter(p=>p!==self&&p.side===self.side&&p.life>0)));
    if(world.touch&&Math.hypot(self.x-goal.x,self.y-goal.y)<1)world.touch=null;
    Object.assign(self,aim(drag.current,now));
   }
   const balls=world.balls.map(b=>flightPosition(b,self.side,now-world.updated))
    .filter(b=>b.x>=0&&b.x<=360&&b.y>=0&&b.y<=600);
   setView({pilots:Object.fromEntries(pilots.map(p=>[p.userId,{...p,hit:p.hitUntil>now}])),balls});
  }
  function resume(){
   cancelAnimationFrame(frame);
   prev=performance.now();
   if(!document.hidden)frame=requestAnimationFrame(tick);
  }
  document.addEventListener('visibilitychange',resume);
  resume();
  return ()=>{document.removeEventListener('visibilitychange',resume);cancelAnimationFrame(frame);};
 },[me.userId]);
 useEffect(()=>{
  const world=simulation.current,self=world.pilots[me.userId];
  function cancel(){
   resetInput(world,self,drag);
   motion.current=null;
   zero.current=null;
  }
  function visibility(){if(document.hidden)cancel();}
  function release(e){
   if(drag.current?.id===e.pointerId){
    drag.current=null;
    self.held=0;
    self.dx=0;
   }
   if(world.steering===e.pointerId){
    world.steering=null;
    world.touch=null;
   }
  }
  window.addEventListener('blur',cancel);
  window.addEventListener('pagehide',cancel);
  document.addEventListener('visibilitychange',visibility);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,release);
  return ()=>{
   window.removeEventListener('blur',cancel);
   window.removeEventListener('pagehide',cancel);
   document.removeEventListener('visibilitychange',visibility);
   for(const type of ['pointerup','pointercancel','lostpointercapture'])window.removeEventListener(type,release);
  };
 },[me.userId]);
 function pointer(e){
  const world=simulation.current,self=world.pilots[me.userId];
  if(!world.ready||!self.life)return;
  const box=e.currentTarget.getBoundingClientRect();
  const x=(e.clientX-box.left)*360/box.width,y=(e.clientY-box.top)*600/box.height;
  if(e.type==='pointerdown'){
   if(e.button!==0||document.hidden)return;
   try{e.currentTarget.setPointerCapture(e.pointerId);}catch{return;}
   if(!drag.current&&Math.hypot(x-self.x,y-self.y)<48){
    if(self.recovering||world.pending)return;
    drag.current={id:e.pointerId,start:performance.now(),ox:x,oy:y,x:0,y:0,reduce:matchMedia('(prefers-reduced-motion:reduce)').matches};
    setMessage('');
   }
  }
  const d=drag.current;
  if(d?.id!==e.pointerId){
   if((e.type==='pointerdown'||world.steering===e.pointerId)&&e.buttons&&y>300){
    world.touch=steer(x,y);world.steering=e.pointerId;
   }else if(world.steering===e.pointerId){world.touch=null;world.steering=null;}
   return;
  }
  d.x=x-d.ox;d.y=y-d.oy;
  if(e.type==='pointermove'||e.type==='pointerdown')return;
  drag.current=null;
  self.held=0;self.dx=0;
  const now=performance.now(),shot=aim(d,now);
  if(e.type!=='pointerup'||d.y<10||!connected||!shot.held||now-world.lastShot<500)return;
  world.pending=shot;
  world.lastShot=now;
 }
 const pilot=view.pilots[me.userId];
 return <dialog ref={dialog} className="snow-game battle" aria-label="Team battle" onCancel={onClose}>
  <header><strong>{['blue','red'].map(side=><span key={side} className={side}>{side} {room.players.filter(p=>p.side===side).reduce((n,p)=>n+p.points,0)}</span>)}</strong><span>{seconds}s</span>
   {!watching&&<button aria-pressed={tilt} onClick={toggle}><Smartphone size={16}/>Tilt</button>}
   {!watching&&tilt&&<button aria-label="Recenter tilt" onClick={()=>{zero.current=null;motion.current=null;}}><LocateFixed size={18}/></button>}
   <button aria-label="Leave battle" onClick={onClose}><X/></button></header>
  <div className="battle-field" onPointerDown={pointer} onPointerMove={pointer} onPointerUp={pointer} onPointerCancel={pointer} onContextMenu={e=>e.preventDefault()}>
   <div className="battle-line"><span>{error||message||(!connected?'Syncing…':watching?'Spectating':pilot.recovering?'Reconnected · Reloading…':pilot.spare?'Spare shield ready':tilt?'Tilt to dodge':'Drag to dodge')}</span></div>
   <svg className="battle-guide" viewBox="0 0 360 600" preserveAspectRatio="none" aria-hidden="true">
    {!watching&&pilot.held>0&&<path d={`M${pilot.x} ${pilot.y} l${pilot.dx*140} -140`} strokeDasharray="3 6" strokeWidth="3" stroke="white"/>}
   </svg>
   {room.players.filter(p=>p.life>0).map(p=>{
    const pos=view.pilots[p.userId],own=me.userId===p.userId,enemy=p.side!==me.side;
    const stretch=Math.min(18,pos.held/100);
    return <div className={'pilot '+p.side+(enemy?' enemy':'')+(own?' local':'')} key={p.userId} data-hit={pos.hit} data-away={pos.online===false} style={place(pos)}>
     <PersonAvatar {...p} photos={photos}/>
     <span><b>{own?'You':p.name}</b>{pos.online===false?'Away':'♥'+p.life}</span>
     <svg viewBox="-50 -50 100 100">
      {p.shieldHP>0&&<path d="M-31 -19 Q0 -49 31 -19" fill="none" stroke="#b1faff" strokeWidth="7" strokeDasharray={p.shieldHP===3?'none':p.shieldHP===2?'13 5':'6 10'}/>}
      <path d="M-13 -32 L0 -17 L13 -32 M0 -17 V-10" stroke="#ffd292" strokeWidth="5" fill="none"/>
      <path d={`M-13 -32 L${-pos.dx*stretch} ${-30+stretch} L13 -32`} stroke="white" strokeWidth="2" fill="none"/>
      <circle cx={-pos.dx*stretch} cy={-30+stretch} r={6+stretch/3} fill={tint(own?Math.min(pos.charge??0,pos.held):pos.held)}/>
     </svg>
    </div>;
   })}
   {view.balls.map(b=><i className="battle-shot" key={b.id} style={{...place(b),background:tint(b.held)}}/>)}
  </div>
  <p>{watching?'You’re out · Watching the battle':tilt?'Tap the crosshair to recenter · Pull down to fire':'Pull down on your bubble to fire · Hold for ice or gold'}</p>
 </dialog>;
}
