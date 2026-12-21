import {snowCanvas} from '../lib/snowCanvas.js';
import {memo,useEffect,useLayoutEffect,useRef} from 'react';
import {forestPose} from '../lib/snowDefense.js';

export default memo(function ForestCrawler({clock,target,still,phase,drawAt,launched}){
 const node=useRef(null),view=useRef(null),model=useRef(null),refresh=useRef(null);
 useEffect(()=>{
  if(!window.WebGL2RenderingContext)return;
  let closed=false;
  const canvas=view.current;
  import('../lib/frostCrawler.js').then(({createCrawler})=>{
   if(closed)return;
   const repaint=()=>refresh.current?.(performance.now());
   model.current=snowCanvas(canvas,createCrawler(canvas),'loaded',repaint);
   repaint();
  }).catch(()=>{ /* Retain the illustrated target on devices without WebGL. */ });
  return ()=>{closed=true;model.current?.dispose();model.current=null;};
 },[]);
 const {x,y,radius,steps,side,since,from}=target||{};
 const fx=from?.x,fy=from?.y,fr=from?.radius;
 useLayoutEffect(()=>{
  if(!steps)return;
  let token,last=-Infinity;
  const pose={x,y,radius,since,from:fx==null?null:{x:fx,y:fy,radius:fr}};
  function render(stamp){
    if(document.hidden||clock?.paused)return;
    const now=clock?clock.time(stamp):stamp;
    const p=forestPose(pose,now);
    node.current.style.transform=`translate3d(${p.x}px,${p.y}px,0) scale(${p.radius/36})`;
    const draw=phase==='draw'?(still?1:Math.min(1,Math.max(0,now-drawAt)/1200)):0;
    const recoil=phase==='flight'&&!still?Math.max(0,1-(now-launched)/320):0;
    model.current?.draw(now,now-since,side,draw,recoil,phase==='flight',still);
    last=stamp;
  }
  refresh.current=render;
  function draw(now){
   if(document.hidden)return;
   const time=clock?clock.time(now):now;
   const moving=phase==='draw'||time-since<950||(phase==='flight'&&time-launched<320);
   if(now-last>=(moving?30:63))render(now);
   if(!still)token=requestAnimationFrame(draw);
  }
  function resume(){
   cancelAnimationFrame(token);
   last=-Infinity;
   draw(performance.now());
  }
  document.addEventListener('visibilitychange',resume);
  draw(performance.now());
  return ()=>{
   document.removeEventListener('visibilitychange',resume);
   refresh.current=null;
   cancelAnimationFrame(token);
  };
 },[clock,x,y,radius,steps,side,since,fx,fy,fr,still,phase,drawAt,launched]);
 return <div className="crawler" hidden={!target} role="img" aria-label={!target?undefined:target.wound?`Forest raider · ${target.wound.health} HP`:'Forest raider'} ref={node}>
  {target?.wound&&<>
   <span className="crawler-health"><i style={{width:target.wound.health+'%'}}/></span>
   {!still&&<b key={target.wound.at} className="crawler-damage">−{target.wound.amount}</b>}
  </>}
  <canvas ref={view} aria-hidden="true"/>
  <svg viewBox="0 0 100 80" aria-hidden="true">
   <path d="M4 38 19 16 48 45 81 16 96 38M6 65 19 34 50 50 81 34 94 65M21 76 30 46H70L79 76" fill="none" stroke="#14274f" strokeWidth="8"/>
   <path d="M20 20 37 27 50 2 63 27 80 20 71 53 50 66 29 53Z" fill="#77a8e4" stroke="#77eeff" strokeWidth="4"/>
   <path d="M31 35 45 41M69 35 55 41" stroke="#37efff" strokeWidth="7"/>
  </svg>
 </div>;
});
