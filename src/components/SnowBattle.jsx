import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {X,Smartphone} from 'lucide-react';
import {advance,clamp,pilotStreams,spawn,steer,unpack} from '../lib/snowBattle.js';
import {chargedPull,snowPower} from '../lib/snowball.js';
import PersonAvatar from './PersonAvatar.jsx';

const place=p=>({left:p.x/3.6+'%',top:p.y/6+'%'});
const tint=held=>held>=2400?'#ffcd43':held>=1000?'#65eeff':'white';
function aim(drag,now){
 if(!drag||drag.y<10)return {held:0,dx:0};
 const held=clamp(now-drag.start,1,3600);
 const pull=chargedPull(drag,held,drag.reduce);
 return {held,dx:clamp(-pull.x/Math.max(42,pull.y),-1.6,1.6)};
}

export default function SnowBattle({room,me,seconds,photos,contact,onClose,error}){
 const dialog=useRef(null),stream=useRef(null),drag=useRef(null),motion=useRef(null);
 const [tilt,setTilt]=useState(false),[message,setMessage]=useState(''),[connected,setConnected]=useState(false);
 const [initial]=useState(()=>({
  pilots:Object.fromEntries(room.players.map(p=>{
   const pos=unpack({...spawn(room.players,p),dx:0,held:0},p.side!==me.side);
   return [p.userId,{...pos,userId:p.userId,side:p.side}];
  })),balls:[],lastShot:-Infinity
 }));
 const [view,setView]=useState(initial);
 const simulation=useRef(null);
 useLayoutEffect(()=>{
  simulation.current=structuredClone(initial);
  // The arena is mounted once per match. The simulation publishes immutable frames.
 },[initial]);
 useLayoutEffect(()=>{
  const node=dialog.current;
  node.showModal();
  return ()=>node.close();
 },[]);
 useEffect(()=>{
  const world=simulation.current;
  const link=pilotStreams(room.id,Object.keys(world.pilots),me.userId,(uid,data)=>{
   const p=world.pilots[uid],enemy=p.side!==me.side;
   const pos=unpack(data,enemy);
   if(!pos)return;
   p.goal=pos;
   if(data.fire===true&&performance.now()-(p.lastFire??-Infinity)>300){
    p.lastFire=performance.now();
    world.balls.push({...pos,down:enemy,uid});
    p.goal.held=0;
   }
  },setConnected);
  stream.current=link;
  return ()=>link.close();
 },[room.id,me.userId,me.side]);
 useEffect(()=>{
  if(!tilt)return;
  let zero;
  function orient(e){
   if(![e.gamma,e.beta].every(Number.isFinite))return;
   zero??={x:e.gamma,y:e.beta};
   motion.current={x:e.gamma-zero.x,y:e.beta-zero.y};
  }
  window.addEventListener('deviceorientation',orient);
  const timer=setTimeout(()=>{if(!zero){setTilt(false);setMessage('No motion signal. Drag to steer.');}},2200);
  return ()=>{clearTimeout(timer);motion.current=null;window.removeEventListener('deviceorientation',orient);};
 },[tilt]);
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
   frame=requestAnimationFrame(tick);
   const dt=Math.min(now-prev,70);
   if(dt<16)return;
   prev=now;
   const move=motion.current;
   if(move){
    const speed=v=>Math.abs(v)<2?0:clamp(v,-22,22)*dt*.011;
    Object.assign(self,steer(self.x+speed(move.x),self.y+speed(move.y)));
   }
   Object.assign(self,aim(drag.current,now));
   const moving=self.held||world.last?.held||self.x!==world.last?.x||self.y!==world.last?.y;
   if(connected&&now-(world.sent??-Infinity)>(moving?125:750)){
    world.last={x:self.x,y:self.y,held:self.held};
    stream.current.send({x:self.x,y:self.y,held:self.held,dx:self.dx});world.sent=now;
   }
   const live=room.players.filter(p=>p.life>0).map(p=>world.pilots[p.userId]);
   for(const p of live){
    if(!p.goal)continue;
    const {x,y,dx,held}=p.goal;
    p.x+=(x-p.x)*dt/90;p.y+=(y-p.y)*dt/90;p.held=held;p.dx=dx;
   }
   world.balls=world.balls.flatMap(b=>{
    const targets=live.filter(p=>p.side!==world.pilots[b.uid].side);
    const {hit,ball}=advance(b,dt,targets);
    if(hit&&b.uid===me.userId&&connected){
     contact([hit],null,snowPower(b.held).kind,false).catch(e=>setMessage(e.message));
    }
    return ball?[ball]:[];
   });
   setView({pilots:Object.fromEntries(Object.entries(world.pilots).map(([id,p])=>[id,{...p}])),balls:[...world.balls]});
  }
  frame=requestAnimationFrame(tick);
  return ()=>cancelAnimationFrame(frame);
 },[connected,room.players,me.userId,contact]);
 function pointer(e){
  const world=simulation.current,self=world.pilots[me.userId];
  const box=e.currentTarget.getBoundingClientRect();
  const x=(e.clientX-box.left)*360/box.width,y=(e.clientY-box.top)*600/box.height;
  if(e.type==='pointerdown'){
   e.currentTarget.setPointerCapture(e.pointerId);
   if(!drag.current&&Math.hypot(x-self.x,y-self.y)<48){
    drag.current={id:e.pointerId,start:performance.now(),ox:x,oy:y,x:0,y:0,reduce:matchMedia('(prefers-reduced-motion:reduce)').matches};
    setMessage('');
   }
  }
  const d=drag.current;
  if(d?.id!==e.pointerId){
   if(e.buttons&&y>300)Object.assign(self,steer(x,y));
   return;
  }
  d.x=x-d.ox;d.y=y-d.oy;
  if(e.type==='pointermove'||e.type==='pointerdown')return;
  drag.current=null;
  const now=performance.now(),shot=aim(d,now);
  if(e.type!=='pointerup'||!connected||!shot.held||now-world.lastShot<500)return;
  const payload={...shot,x:self.x,y:self.y,fire:true};
  world.lastShot=now;
  world.balls.push({...payload,uid:me.userId});
  stream.current.send(payload);
 }
 const pilot=view.pilots[me.userId];
 return <dialog ref={dialog} className="snow-game battle" aria-label="Team battle" onCancel={onClose}>
  <header><strong>{me.side==='blue'?'Blue':'Red'} · {room.players.filter(p=>p.side===me.side).reduce((n,p)=>n+p.points,0)} pts</strong><span>{seconds}s</span>
   <button aria-pressed={tilt} onClick={toggle}><Smartphone size={16}/>Tilt</button>
   <button aria-label="Leave battle" onClick={onClose}><X/></button></header>
  <div className="battle-field" onPointerDown={pointer} onPointerMove={pointer} onPointerUp={pointer} onPointerCancel={pointer} onContextMenu={e=>e.preventDefault()}>
   <div className="battle-line"><span>{error||message||(!connected?'Connecting…':tilt?'Tilt to dodge':'Drag to dodge')}</span></div>
   <svg className="battle-guide" viewBox="0 0 360 600" preserveAspectRatio="none" aria-hidden="true">
    {pilot.held>0&&<path d={`M${pilot.x} ${pilot.y} l${pilot.dx*140} -140`} strokeDasharray="3 6" strokeWidth="3" stroke="white"/>}
   </svg>
   {room.players.filter(p=>p.life>0).map(p=>{
    const pos=view.pilots[p.userId],own=me.userId===p.userId,enemy=p.side!==me.side;
    const stretch=Math.min(18,pos.held/100);
    return <div className={'pilot '+p.side+(enemy?' enemy':'')+(own?' local':'')} key={p.userId} style={place(pos)}>
     <PersonAvatar {...p} photos={photos}/>
     <span>{own?'You':p.name} · ♥{p.life}</span>
     <svg viewBox="-50 -50 100 100">
      {p.shieldHP>0&&<path d="M-31 -19 Q0 -49 31 -19" fill="none" stroke="#b1faff" strokeWidth="7" strokeDasharray={p.shieldHP===3?'none':p.shieldHP===2?'13 5':'6 10'}/>}
      <path d="M-13 -32 L0 -17 L13 -32 M0 -17 V-10" stroke="#ffd292" strokeWidth="5" fill="none"/>
      <path d={`M-13 -32 L${-pos.dx*stretch} ${-30+stretch} L13 -32`} stroke="white" strokeWidth="2" fill="none"/>
      <circle cx={-pos.dx*stretch} cy={-30+stretch} r={6+stretch/3} fill={tint(pos.held)}/>
     </svg>
    </div>;
   })}
   {view.balls.map((b,i)=><i className="battle-shot" key={i} style={{...place(b),background:tint(b.held)}}/>)}
  </div>
  <p>Pull down on your bubble to fire · Hold for ice or gold</p>
 </dialog>;
}
