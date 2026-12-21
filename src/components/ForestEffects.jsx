import {memo,useEffect,useRef} from 'react';

const pines=[.025,.135,.255,.745,.865,.975];
function Pine({x,index,wave,impact,still}){
 const tree=useRef(null);
 const outer=index===0||index===5;
 const side=x<.5?-1:1;
 const shaken=impact?.tree&&Math.abs(impact.x-x)<.16;
 const emerging=wave!=null&&side===(wave%2?1:-1);
 const event=emerging?'walk'+wave:shaken?'shot'+impact.id:null;
 const strength=emerging?1:shaken?impact.scale:0;
 useEffect(()=>{
  if(!event||still||!tree.current.animate)return;
  const animations=Array.from(tree.current.children).map((part,i)=>{
   const bend=side*strength*(i?12+i*2:6);
   return part.animate([0,bend,-bend*.58,bend*.32,-bend*.11,0].map(a=>({transform:'rotate('+a+'deg)'})),
    {duration:950+i*68,delay:(outer?0:115)+i*22,easing:'ease-in-out'});
  });
  return ()=>animations.forEach(a=>a.cancel());
 },[event,outer,side,still,strength]);
 return <div className="camp-pine" data-edge={outer} style={{left:x*100+'%',bottom:outer?'48%':index===1||index===4?'55%':'56%',width:outer?'21%':'14%'}}>
  <svg ref={tree} viewBox="0 0 80 150" aria-hidden="true">
   <path d="M36 148 40 12 45 148Z" fill="#243355"/>
   {[0,1,2,3].map(i=><g key={i} style={{transformOrigin:'40px '+(33+22*i)+'px'}}>
    <g transform={`translate(40 ${32+i*24}) scale(${.43+i*.18})`}>
     <path d="M0-40Q-16 4-40 24L-15 19-21 28 0 20 29 28 23 19 40 22Q11-4 0-40" fill="#15294d"/>
     <path d="M0-40-29 13-10 6-14 16 4 5 29 10Z" fill="#4977ac"/>
     <path d="M0-40Q-12-7-34 11L-11 3-14 9 0 2 17 9 14 4 33 11Q12-9 0-40" fill="#a6d6ff"/>
     <path d="M0-40-22 0-6-7-7-3 5-9 15-4Z" fill="#f1fbff"/>
    </g>
   </g>).reverse()}
  </svg>
  {event&&!still&&<div key={event} className="pine-snow">{Array.from({length:14},(_,i)=>
   <i key={i} style={{left:50+Math.sin(i*7.6)*34+'%',top:22+(i*13%55)+'%','--drift':(Math.cos(i*3.5)*26+side*9)+'px',animationDelay:90+i*24+'ms'}}/>)}</div>}
 </div>;
}

function Powder({impact}){
 const {x,y,scale,kind,burst}=impact;
 return <div className="camp-powder" data-kind={kind} data-burst={burst}
  style={{left:x*100+'%',top:y*100+'%',transform:'scale('+scale+')'}}>

  <div className="snow-shock"/>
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
  for(const {x,y,scale,burst} of impacts.slice(start)){
   ctx.save();
   ctx.translate(x*canvas.width,y*canvas.height);
   ctx.scale(scale,scale*.39);
   const r=burst?62:42;
   const shadow=ctx.createRadialGradient(0,0,0,0,0,r);
   shadow.addColorStop(0,'#87abd4');shadow.addColorStop(.58,'#6489b6');
   shadow.addColorStop(.77,'#accff1');shadow.addColorStop(.87,'#f7ffff');shadow.addColorStop(1,'#ffffff00');
   ctx.fillStyle=shadow;
   ctx.fillRect(-r,-r,2*r,2*r);
   if(burst){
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
  {impacts.map(impact=><Powder key={impact.id} impact={impact}/>)}
 </div>;
});
