import {useLayoutEffect,useRef,useState} from 'react';
import {tourKey} from '../lib/featureTour.js';

const tips=[
 {selector:'.mobile-nav-record .record-control',title:'Play with friends',body:'Hold to start a snowball fight. Tap once to record as usual.'},
 {selector:'.header-avatar',title:'Your notifications',body:'Mark all as read or replay these tips from your profile.'},
];

function visibleTarget({selector}){
 const target=document.querySelector(selector);
 const rect=target?.getBoundingClientRect();
 return rect?.width>0&&rect.height>0&&rect.bottom>0&&rect.top<window.innerHeight&&rect.right>0&&rect.left<window.innerWidth?target:null;
}

export default function FeatureTour({owner,onClose,canPlay=true}){
 const steps=canPlay?tips:tips.slice(1);
 const dialog=useRef(null),spot=useRef(null),tip=useRef(null);
 const [positionIndex,setIndex]=useState(0);
 const index=Math.min(positionIndex,steps.length-1);
 const step=steps[index];
 function finish(){
  try{localStorage.setItem(tourKey(owner),'done');}catch{/* Storage may be restricted. */}
  onClose();
 }
 useLayoutEffect(()=>{
  const element=dialog.current;
  element.showModal();
  tip.current.focus({preventScroll:true});
  return()=>element.close();
 },[]);
 useLayoutEffect(()=>{
  const element=dialog.current,card=tip.current,ring=spot.current;
  function position(){
   const target=visibleTarget(step);
   if(!target){
    if(index+1<steps.length)setIndex(index+1);
    else onClose();
    return;
   }
   const rect=target.getBoundingClientRect();
   const center=rect.left+rect.width/2;
   const left=Math.max(12,Math.min(center-card.offsetWidth/2,element.clientWidth-card.offsetWidth-12));
   const below=rect.top<element.clientHeight-rect.bottom;
   const space=below?element.clientHeight-rect.bottom:rect.top;
   Object.assign(ring.style,{left:rect.left-6+'px',top:rect.top-6+'px',width:rect.width+12+'px',height:rect.height+12+'px'});
   card.dataset.side=below?'below':'above';
   card.style.setProperty('--pointer',Math.max(18,Math.min(center-left,card.offsetWidth-18))+'px');
   Object.assign(card.style,{left:left+'px',top:below?rect.bottom+22+'px':'auto',
    bottom:below?'auto':element.clientHeight-rect.top+22+'px',maxHeight:Math.max(0,space-34)+'px'});
  }
  const observer=new ResizeObserver(position);
  const target=visibleTarget(step);
  if(target)observer.observe(target);
  observer.observe(element);
  position();
  window.addEventListener('scroll',position,true);
  return()=>{observer.disconnect();window.removeEventListener('scroll',position,true);};
 },[step,index,steps.length,onClose]);
 const last=index===steps.length-1;
 return <dialog ref={dialog} className="release-tour" aria-label="What’s new" aria-describedby="tour-description" onCancel={finish}>
  <div ref={spot} className="tour-focus" aria-hidden="true"/>
  <section ref={tip} tabIndex={-1} aria-live="polite">
   <div className="tour-copy" id="tour-description"><strong>{step.title}</strong><p>{step.body}</p></div>
   <footer>
    <button type="button" className="tour-skip" onClick={finish}>Skip</button>
    <span className="tour-progress" aria-label={`Tip ${index+1} of ${steps.length}`} role="img">
     {steps.map((item,i)=><i key={item.selector} className={i===index?'current':''}/>)}
    </span>
    <button type="button" className="tour-next" onClick={()=>last?finish():setIndex(index+1)}>{last?'Done':'Next'}</button>
   </footer>
  </section>
 </dialog>;
}
