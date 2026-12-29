import {useEffect,useLayoutEffect,useRef} from 'react';
import {NAV_ITEMS} from '../lib/navigation.js';
import NavButton from './NavButton.jsx';
import RecordControl from './RecordControl.jsx';

// The record destination is a raised circular control rather than a fifth icon:
// it is the primary action, and it also shows the live recording state from any
// screen. A short tap always navigates. Only idle Home accepts a long press. Icons are
// label-free on the compact iPhone tab bar; every control carries an `aria-label`.
export default function MobileNav({tab,onSelect,recordState='idle',onPlay}){
 const capsule=useRef(null);
 const slot=NAV_ITEMS.findIndex(item=>item.name===tab);
 const lastSlot=useRef(slot);
 useLayoutEffect(()=>{
  const previous=lastSlot.current;
  lastSlot.current=slot;
  const node=capsule.current;
  if(previous===slot||!node.animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const start=getComputedStyle(node).transform;
  node.getAnimations().forEach(animation=>animation.cancel());
  node.animate([
   {transform:start},
   {transform:'scaleX(1.13)',offset:.3},
   {transform:'scaleX(.975)',offset:.78},
   {transform:'scaleX(1)'}
  ],{duration:360,easing:'ease-out'});
 },[slot]);
 const timer=useRef(null),held=useRef(false),origin=useRef(null);
 const canPlay=tab==='Home'&&recordState==='idle'&&Boolean(onPlay);
 function cancel(){clearTimeout(timer.current);origin.current=null;}
 useEffect(()=>cancel,[canPlay]);
 function begin(e){
  if(e.button!==0||origin.current)return;
  held.current=false;
  if(!canPlay)return;
  // Capture on the button itself so releasing still generates a normal tap.
  const button=e.target.closest('button');
  try{button?.setPointerCapture?.(e.pointerId);}catch{/* A native gesture may have taken over. */}
  cancel();origin.current={x:e.clientX,y:e.clientY,id:e.pointerId};
  timer.current=setTimeout(()=>{held.current=true;onPlay();},550);
 }
 function move(e){
  const start=origin.current;
  if(start&&start.id===e.pointerId&&Math.hypot(start.x-e.clientX,start.y-e.clientY)>18){
   held.current=true;cancel();
  }
 }
 const status=recordState==='recording'?'Recording in progress':recordState==='paused'?'Recording paused':recordState==='auto'?'Automatic journey in progress':'';
 return <nav className={`mobile-nav${tab==='Trips'?' mobile-nav--activity':''}`} aria-label="Sections">
  <span className="mobile-nav-slider" aria-hidden="true" style={{transform:`translateX(${slot*100}%)`}}><span className="mobile-nav-capsule" ref={capsule}/></span>
  {status&&<span className="sr-only" role="status">{status}</span>}
  {NAV_ITEMS.map(({name})=>name==='Record'
   ?<div onPointerDown={begin} onPointerMove={move} onPointerCancel={cancel} onPointerUp={cancel} onLostPointerCapture={cancel} onPointerLeave={e=>{if(!e.currentTarget.querySelector('button')?.hasPointerCapture?.(e.pointerId))cancel();}}
      onContextMenu={e=>{if(canPlay)e.preventDefault();}} className={`mobile-nav-record${canPlay?' can-throw':''}${tab===name?' is-current':''}`} key={name}>
     <RecordControl variant="nav" state={recordState} current={tab===name} label="Record" title={recordState==='recording'?'Recording — open the record screen':recordState==='auto'?'Automatic journey active — open the record screen':recordState==='elsewhere'?'Recording on your Apple Watch — open the record screen':'Record'} onClick={event=>{
       if(held.current&&(event.detail!==0||event.nativeEvent.pointerType)){held.current=false;return;}
       onSelect(name);
      }}/>
    </div>
   :<NavButton key={name} name={name} active={tab===name} onSelect={()=>onSelect(name)}/>)}
 </nav>;
}
