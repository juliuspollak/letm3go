import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,Snowflake,X} from 'lucide-react';
import PersonAvatar from './PersonAvatar.jsx';
import {frameMs,snowPath,targetPosition} from '../lib/snowball.js';
import {sendSnowball} from '../lib/notifications.js';
import './snowball.css';

const rest={x:0,y:0};
export default function SnowballGame({people,photos,onClose}){
 const modal=useRef(null),field=useRef(null),drag=useRef(null),animation=useRef(0),shot=useRef(0);
 const [size,setSize]=useState({width:320,height:480});
 const [pull,setPull]=useState(rest),[flight,setFlight]=useState(null),[hit,setHit]=useState(null);
 const [page,setPage]=useState(0),[score,setScore]=useState(0),[message,setMessage]=useState('');
 const [still,setStill]=useState(()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
 const players=people.length?people:[{name:'Practice',userId:null}];
 const pages=Math.ceil(players.length/3),current=page%pages;
 const group=players.slice(current*3,current*3+3);
 const {width,height}=size,origin={x:width/2,y:height-108};
 const lane=width/group.length;
 const targets=group.map((person,i)=>({...person,radius:height<340?23:29,
  x:lane*(i+.5),y:Math.max(46,Math.min(165,height*(i%2?.265:.145))),
  drift:still?0:Math.max(0,Math.min(75,lane/2-36)),bob:Math.min(18,height*.035),
  phase:i*2,rate:1.05+i*.16}));
 // Keep the guide independent of the moving players. Lead the target to hit it.

 const path=snowPath(size,pull,[]);
 const ball=flight||{x:origin.x+pull.x,y:origin.y+pull.y};
 useLayoutEffect(()=>{
  const dialog=modal.current,area=field.current;
  dialog.showModal();
  const resize=()=>setSize({width:area.clientWidth,height:area.clientHeight});
  resize();
  if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
   const sources=Array.from(document.querySelectorAll('.people-grid [data-player]'));
   for(const node of area.querySelectorAll('.snow-target')){
    const from=sources.find(el=>el.dataset.player===node.dataset.player)?.querySelector('.person-avatar')?.getBoundingClientRect();
    const x=from?from.left+from.width/2-area.getBoundingClientRect().left:area.clientWidth/2;
    const y=from?from.top+from.height/2-area.getBoundingClientRect().top:area.clientHeight*.6;
    node.animate([{transform:`translate(-50%,-50%) translate(${x-area.clientWidth*Number(node.dataset.fraction)}px,${y-area.clientHeight*Number(node.dataset.row)}px) scale(.72)`,opacity:.35},
     {transform:'translate(-50%,-50%)',opacity:1}],{duration:520,easing:'cubic-bezier(.2,.8,.25,1)'});
   }
  }
  const observer=new ResizeObserver(resize);observer.observe(area);
  return()=>{observer.disconnect();dialog.close();};
 },[]);
 useEffect(()=>{
  const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const update=()=>setStill(media.matches);
  media?.addEventListener('change',update);
  return()=>media?.removeEventListener('change',update);
 },[]);
 useLayoutEffect(()=>{
  const nodes=field.current.querySelectorAll('.snow-target');
  let token;
  function move(now){
   targets.forEach((target,i)=>{
    const pos=targetPosition(target,now);
    nodes[i].style.translate=`${pos.x-target.x}px ${pos.y-target.y}px`;
   });
   if(!still)token=requestAnimationFrame(move);
  }
  move(performance.now());
  return()=>cancelAnimationFrame(token);
 });
 useEffect(()=>()=>{cancelAnimationFrame(animation.current);shot.current++;},[]);
 function aim(x,y){
  setMessage('');setHit(null);
  setPull({x:Math.max(-70,Math.min(70,x)),y:Math.max(0,Math.min(78,y))});
 }
 function fire(){
  drag.current=null;
  setPull(rest);
  if(pull.y<12||flight)return;
  const id=++shot.current;
  const start=performance.now(),{points,hit:target}=snowPath(size,pull,targets,start);
  function step(now){
   const index=Math.floor((now-start)/frameMs);
   if(index<points.length){
    setFlight(points[Math.max(0,index)]);
    animation.current=requestAnimationFrame(step);return;
   }
   setFlight(null);
   if(!target){setMessage('Missed! Pull down a little further or change your angle.');return;}
   setHit(target);setScore(n=>n+1);
   if(!target.userId){setMessage('Bullseye! Add friends to play together.');return;}
   setMessage('Direct hit! Sending…');
   void sendSnowball(target.userId).then(result=>{
    if(shot.current!==id)return;
    setMessage(result==='sent'?'Snowball sent to '+target.name+'!':result==='cooldown'?'Hit! Notifications are cooling down.':'Hit! Couldn’t send the notification.');
   });
  }
  setFlight(origin);animation.current=requestAnimationFrame(step);
 }
 function changePage(delta){
  setPage((current+delta+pages)%pages);setPull(rest);setMessage('');setHit(null);shot.current++;
 }
 return <dialog className="snow-game" ref={modal} aria-label="Snowball slingshot" onCancel={onClose}>
  <header><Snowflake/><strong>Snowball fight</strong><span>{score} hits</span><button aria-label="Close game" onClick={onClose}><X/></button></header>
  <div className="snow-message" role="status">{message||(people.length?'Pull down, aim and release. A hit notifies your friend.':'Practice round · Pull down and release to throw.')}</div>
  <div className="snow-field" ref={field}>
   {targets.map(target=><div className="snow-target" data-player={target.userId} data-fraction={target.x/width} data-row={target.y/height} key={target.userId||'practice'} style={{left:target.x,top:target.y}}>
    <PersonAvatar name={target.name} userId={target.userId} photos={photos} size="lg"/>
    <span>{target.name}</span>
    {hit&&hit.userId===target.userId&&<b className="snow-splat" aria-hidden="true">❄</b>}
   </div>)}
   {pages>1&&<div className="snow-pages"><button disabled={!!flight} aria-label="Previous friends" onClick={()=>changePage(-1)}><ChevronLeft/></button>
    {current+1} / {pages}<button disabled={!!flight} aria-label="Next friends" onClick={()=>changePage(1)}><ChevronRight/></button></div>}
   <svg className="snow-sling" width="100%" height="100%" aria-hidden="true">
    <g transform={`translate(${origin.x} ${origin.y})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
     <path d="M-62 -8 Q-52 42 0 48 Q52 42 62 -8 M0 48 V125" stroke="#633928" strokeWidth="22"/>
     <path d="M-62 -8 Q-52 42 0 48 Q52 42 62 -8 M0 48 V125" stroke="#e99c50" strokeWidth="14"/>
     <path d={`M-62 0 L${pull.x} ${pull.y} L62 0`} stroke="#563769" strokeWidth="7"/>
     <path d="M-68 -5 h12 M56 -5 h12 M-67 3 h12 M55 3 h12" stroke="#ff6774" strokeWidth="5"/>
    </g>
    {pull.y>=12&&path.points.slice(0,26).filter((_,i)=>i%4===0).map(({x,y},i)=><circle key={i} cx={x} cy={y} r="3" fill="white"/>)}
   </svg>
   <button className="snow-ball" style={{left:ball.x,top:ball.y}} aria-label="Snowball. Pull down to aim or use arrow keys and Enter" aria-disabled={!!flight}
    onPointerDown={event=>{
     if(flight||drag.current||event.button!==0)return;
     event.currentTarget.setPointerCapture(event.pointerId);
     drag.current={id:event.pointerId,x:event.clientX,y:event.clientY};aim(0,0);
    }}
    onPointerMove={event=>{const d=drag.current;if(d?.id===event.pointerId)aim(event.clientX-d.x,event.clientY-d.y);}}
    onPointerUp={event=>{if(drag.current?.id===event.pointerId)fire();}}
    onLostPointerCapture={()=>{if(drag.current){drag.current=null;setPull(rest);}}}
    onKeyDown={e=>{
     if(flight)return;
     const delta={ArrowLeft:[-3,0],ArrowRight:[3,0],ArrowDown:[0,4],ArrowUp:[0,-4]}[e.key];
     if(delta){e.preventDefault();aim(pull.x+delta[0],pull.y+delta[1]);}
     if(e.key==='Enter'||e.key===' '){e.preventDefault();fire();}
    }}><Snowflake/></button>
  </div>
 </dialog>;
}
