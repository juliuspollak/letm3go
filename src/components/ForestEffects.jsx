import {memo,useEffect,useRef} from 'react';

const pines=[.08,.22,.78,.92];
function Pine({x,index,wave,impact,still}){
 const tree=useRef(null);
 const outer=index===0||index===3;
 const side=x<.5?-1:1;
 const shaken=impact?.tree&&Math.abs(impact.x-x)<.16;
 const emerging=wave!=null&&side===(wave%2?1:-1);
 const event=emerging?'walk'+wave:shaken?'shot'+impact.id:null;
 const strength=emerging?1:shaken?impact.scale:0;
 useEffect(()=>{
  if(!event||still||!tree.current.animate)return;
  const sway=side*strength*(outer?2.5:1.6);
  const animation=tree.current.animate([0,sway,-sway*.58,sway*.32,-sway*.11,0].map(a=>({transform:'rotate('+a+'deg)'})),
   {duration:1150,delay:outer?0:100,easing:'ease-in-out'});
  return ()=>animation.cancel();
 },[event,outer,side,still,strength]);
 return <div className="camp-pine" aria-hidden="true" style={{'--pine-x':x*100+'%'}}>
  <div ref={tree} className="pine-canopy"/>
  {event&&!still&&<div key={event} className="pine-snow">{Array.from({length:14},(_,i)=>
   <i key={i} style={{left:50+Math.sin(i*7.6)*34+'%',top:22+(i*13%55)+'%','--drift':(Math.cos(i*3.5)*26+side*9)+'px',animationDelay:90+i*24+'ms'}}/>)}</div>}
 </div>;
}

function Powder({impact}){
 const {x,y,scale,kind,burst}=impact;
 return <div className="camp-powder" data-kind={kind} data-burst={burst}
  style={{left:x*100+'%',top:y*100+'%',transform:'scale('+scale+')'}}>

  <div className="snow-shock" style={{'--reach':impact.radius/scale+'px'}}/>
  {Array.from({length:burst?26:17},(_,i)=>{
   const dx=Math.sin(i*2.4)*(20+i%5*11);
   const dy=13+(i*19%42);
   return <i key={i} style={{'--x':dx+'px','--y':-dy+'px','--fall':(i%5-2)*4+'px',
    animationDuration:380+dy*6+'ms',animationDelay:(i%5)*12+'ms'}}/>;
  })}
 </div>;
}

// Keep a single snow surface for the round. Particle nodes can be recycled
// without removing old dents or accumulating one DOM node per throw.
function SnowSurface({impacts}){
 const surface=useRef(null),previous=useRef(null);
 useEffect(()=>{
  if(!window.CanvasRenderingContext2D)return;
  const canvas=surface.current,ctx=canvas.getContext('2d');
  if(!ctx)return;
  if(!impacts.length)ctx.clearRect(0,0,canvas.width,canvas.height);
  const start=impacts.indexOf(previous.current)+1;
  for(const {x,groundY,depth,scale,burst} of impacts.slice(start)){
   ctx.save();
   ctx.translate(x*canvas.width,groundY*canvas.height);
   const size=scale*(.45+.55*depth);
   ctx.scale(size,size*(.26+.13*depth));
   ctx.globalAlpha=.38+.62*depth;
   const r=burst?62:42;
   const shadow=ctx.createRadialGradient(0,0,0,0,0,r);
   shadow.addColorStop(0,'#87abd4');shadow.addColorStop(.58,'#6489b6');
   shadow.addColorStop(.77,'rgba(172,207,241,'+depth+')');
   shadow.addColorStop(.87,'rgba(247,255,255,'+depth+')');
   shadow.addColorStop(1,'#ffffff00');
   ctx.fillStyle=shadow;
   ctx.fillRect(-r,-r,2*r,2*r);
   if(burst&&depth>.5){
    ctx.globalAlpha*=2*depth-1;
    ctx.strokeStyle='#5775a3aa';ctx.lineWidth=2;
    for(let i=0;i<9;i++){
     ctx.rotate(2.4);ctx.beginPath();ctx.moveTo(r*.58,0);ctx.lineTo(r*.97,6);
     ctx.lineTo(r*(1.11+i%3*.1),-6);ctx.stroke();
    }
   }
   ctx.restore();
  }
  previous.current=impacts.at(-1);
 },[impacts]);
 return <canvas className="camp-surface" ref={surface} width="800" height="1400"/>;
}

export default memo(function ForestEffects({wave,impacts,still,shotId}){
 const last=impacts.at(-1);
 return <div aria-hidden="true" className="forest-effects">
  <SnowSurface impacts={impacts}/>
  {pines.map((x,i)=><Pine key={i} x={x} index={i} wave={wave} impact={last?.id===shotId?last:null} still={still}/>)}
  {!still&&impacts.map(impact=><Powder key={impact.id} impact={impact}/>)}
 </div>;
});
