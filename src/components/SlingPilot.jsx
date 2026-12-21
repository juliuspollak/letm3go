import {useEffect,useLayoutEffect,useRef} from 'react';

export default function SlingPilot({x,y,firing,still}){
 const canvas=useRef(null),model=useRef(null),pose=useRef([0,0,0,false]);
 useLayoutEffect(()=>{
  let frame;
  const start=performance.now();
  function draw(now){
   const kick=firing&&!still?Math.max(0,1-(now-start)/230):0;
   pose.current=[x,y,kick,firing];
   model.current?.draw(x,y,kick,firing);
   if(kick)frame=requestAnimationFrame(draw);
  }
  draw(start);
  return ()=>cancelAnimationFrame(frame);
 },[x,y,firing,still]);
 useEffect(()=>{
  if(!window.WebGL2RenderingContext)return;
  let closed=false;
  import('../lib/slingPilot.js').then(({createPilot})=>{
   if(closed)return;
   model.current=createPilot(canvas.current);model.current.draw(...pose.current);
  }).catch(()=>{ /* Keep the sling playable without WebGL. */ });
  return ()=>{closed=true;model.current?.dispose();model.current=null;};
 },[]);
 return <canvas ref={canvas} className="sling-pilot" aria-hidden="true"/>;
}
