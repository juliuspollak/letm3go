import {useLayoutEffect,useRef,useState} from 'react';
import {ArrowRight, Bell, Snowflake, Timer} from 'lucide-react';

import {tourKey} from '../lib/featureTour.js';
const steps=[
 ['.mobile-nav-record .record-control',Snowflake,'Snowball fight','Hold the centre button on Home. Pull the snowball down, aim and release. A hit sends your friend a notification.'],
 ['.mobile-nav-record .record-control',Timer,'One tap still records','Tap to choose an activity. Start, Pause and Finish now stay within reach while you scroll.'],
 ['.header-avatar',Bell,'Clear your inbox in one tap','Open your profile and choose Mark all as read. You can replay this tour here too.']
];
export default function FeatureTour({owner,onClose}){
 const dialog=useRef(null),spot=useRef(null),card=useRef(null);
 const [step,setStep]=useState(0);
 const [selector,Icon,title,body]=steps[step];
 function finish(){
  try{localStorage.setItem(tourKey(owner),'done');}catch{/* Storage may be restricted. */}
  onClose();
 }
 useLayoutEffect(()=>{
  const element=dialog.current;
  element.showModal();
  return()=>element.close();
 },[]);
 useLayoutEffect(()=>{
  const target=document.querySelector(selector);
  function position(){
   const rect=target?.getBoundingClientRect();
   const visible=rect?.width>0&&rect.bottom>0&&rect.top<window.innerHeight;
   spot.current.hidden=!visible;
   if(visible)Object.assign(spot.current.style,{left:rect.left-6+'px',top:rect.top-6+'px',width:rect.width+12+'px',height:rect.height+12+'px'});
   card.current.style.top=visible&&rect.top<window.innerHeight/2?rect.bottom+24+'px':'auto';
   card.current.style.bottom=visible&&rect.top<window.innerHeight/2?'auto':(visible?window.innerHeight-rect.top+24:40)+'px';
  }
  const observer=new ResizeObserver(position);
  if(target)observer.observe(target);
  position();window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
  return()=>{observer.disconnect();window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);};
 },[selector]);
 return <dialog ref={dialog} className="release-tour" aria-label="What’s new" onCancel={finish}>
  <div ref={spot} className="tour-focus"/>
  <section ref={card} aria-live="polite">
   <div><Icon size={24}/> What’s new · {step+1} of {steps.length}</div>
   <h2>{title}</h2><p>{body}</p>
   <footer><button className="text-button" onClick={finish}>Skip</button>
    <button className="primary" onClick={()=>step+1===steps.length?finish():setStep(step+1)}>{step+1===steps.length?'Done':'Next'} <ArrowRight size={16}/></button>
   </footer>
  </section>
 </dialog>;
}
