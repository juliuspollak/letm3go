import {snowCanvas} from '../lib/snowCanvas.js';
import {useEffect,useLayoutEffect,useRef} from 'react';
import fallback from '../assets/snowball/explorer.webp';

export default function Explorer({x,y,firing,still}){
 const canvas=useRef(null),pose=useRef({}),paint=useRef(null);
 useLayoutEffect(()=>{
  const release=firing&&!pose.current.firing?performance.now():pose.current.release;
  pose.current={x,y,firing,still,release};
  if(still)paint.current?.(performance.now());
 },[x,y,firing,still]);
 useEffect(()=>{
  if(!window.WebGL2RenderingContext)return;
  const surface=canvas.current;
  let model,frame,closed=false,last=-Infinity;
  function render(now){
   if(document.hidden)return;
   const {x,y,firing,release}=pose.current;
   const kick=firing&&!still?Math.max(0,1-(now-release)/340)**2:0;
   model.draw(still?0:now,x,y,firing,kick);
   last=now;
  }
  function animate(now){
   if(closed||document.hidden)return;
   const {x,y,release}=pose.current;
   if(now-last>=((x||y||now-release<340)?30:63))render(now);
   if(!still)frame=requestAnimationFrame(animate);
  }
  function resume(){
   cancelAnimationFrame(frame);
   last=-Infinity;
   if(!document.hidden)animate(performance.now());
  }
  import('../lib/slingPilot.js').then(({createPilot})=>{
   if(closed)return;
   const repaint=()=>{if(!closed)render(performance.now());};
   model=snowCanvas(surface,createPilot(surface,repaint),'ready',repaint);
   paint.current=render;
   document.addEventListener('visibilitychange',resume);
   resume();
  }).catch(()=>{ /* Leave the illustrated fallback visible without WebGL. */ });
  return ()=>{
   closed=true;paint.current=null;cancelAnimationFrame(frame);
   document.removeEventListener('visibilitychange',resume);
   model?.dispose();
  };
 },[still]);
 return <div className="sling-pilot" aria-hidden="true">
  <img src={fallback} alt="" draggable="false"/>
  <canvas ref={canvas} key={String(still)}/>
 </div>;
}
