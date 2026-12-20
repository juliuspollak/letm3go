import {useEffect,useRef} from 'react';
import {NAV_ITEMS} from '../lib/navigation.js';
import NavButton from './NavButton.jsx';
import RecordControl from './RecordControl.jsx';

// The record destination is a raised circular control rather than a fifth icon:
// it is the primary action, and it also shows the live recording state from any
// screen. A short tap always navigates. Only idle Home accepts a long press. Icons are
// label-free on the compact iPhone tab bar; every control carries an `aria-label`.
export default function MobileNav({tab,onSelect,recordState='idle',onPlay}){
 const timer=useRef(null),held=useRef(false),origin=useRef(null);
 const canPlay=tab==='Home'&&recordState==='idle'&&Boolean(onPlay);
 function cancel(){clearTimeout(timer.current);origin.current=null;}
 useEffect(()=>cancel,[canPlay]);
 function begin(e){
  if(!canPlay||e.button!==0)return;
  cancel();held.current=false;origin.current={x:e.clientX,y:e.clientY};
  timer.current=setTimeout(()=>{held.current=true;onPlay();},550);
 }
 function move(e){
  const start=origin.current;
  if(start&&Math.hypot(start.x-e.clientX,start.y-e.clientY)>12)cancel();
 }
 const status=recordState==='recording'?'Recording in progress':recordState==='paused'?'Recording paused':recordState==='auto'?'Automatic journey in progress':'';
 return <nav className={`mobile-nav${tab==='Trips'?' mobile-nav--activity':''}`} aria-label="Sections">
  {status&&<span className="sr-only" role="status">{status}</span>}
  {NAV_ITEMS.map(({name})=>name==='Record'
   ?<div onPointerDown={begin} onPointerMove={move} onPointerCancel={cancel} onPointerUp={cancel} onPointerLeave={cancel}
      onContextMenu={e=>{if(canPlay)e.preventDefault();}} className={`mobile-nav-record${canPlay?' can-throw':''}${tab===name?' is-current':''}`} key={name}>
     <RecordControl variant="nav" state={recordState} current={tab===name} label="Record" title={recordState==='recording'?'Recording — open the record screen':recordState==='auto'?'Automatic journey active — open the record screen':recordState==='elsewhere'?'Recording on your Apple Watch — open the record screen':'Record'} onClick={event=>{
       if(held.current&&event.detail!==0){held.current=false;return;}
       onSelect(name);
      }}/>
    </div>
   :<NavButton key={name} name={name} active={tab===name} onSelect={()=>onSelect(name)}/>)}
 </nav>;
}
