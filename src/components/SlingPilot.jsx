import fork from '../assets/snowball/walnut-fork.png';

export default function SlingPilot({x,y,firing,still,weapon,boost,solo}){
 // Pivot the fork around the glove. Project the pouch into that local
 // frame so the bands remain attached to the ball at every pull angle.
 const angle=still?0:(x*.038-y*.046);
 const a=-angle*Math.PI/180;
 const px=(x+34)*Math.cos(a)-(y-23)*Math.sin(a)-34;
 const py=(x+34)*Math.sin(a)+(y-23)*Math.cos(a)+23;
 const colour=boost==='Turbo'?'#af69ff':boost?'#ffc348':weapon.color;
 return <>
  {solo&&<ellipse cx="-80" cy="102" rx="59" ry="5" fill="#173567" opacity=".28"/>}
  <g transform={`rotate(${angle} -34 23)`}>
  <image href={fork} x="-59" y="-10" width="118" height="102" preserveAspectRatio="none" className="sling-fork"/>
  {[-1,1].map(side=>{
   const start=side*46;
   const taut=Math.min(1,Math.hypot(px-start,py)/85);
   const path=`M${start} 0 Q${(start+px)/2} ${py/2+4*(1-taut)} ${px} ${py}`;
   return <g key={side}>
    {(weapon.level>0||boost)&&<circle cx={start} cy="-6" r={3+weapon.level*.5} fill={colour} stroke="#fff" strokeWidth=".8" style={{filter:'drop-shadow(0 0 4px '+colour+')'}}/>}
    <g className={firing&&!still?'band-release':''} style={{transformOrigin:start+'px 0px'}}>
     <path d={path} stroke="#421218" strokeWidth={6-2*taut}/>
     <path d={path} stroke="#a52d29" strokeWidth={4-1.7*taut}/>
     <path d={path} transform="translate(0 -1)" stroke="#ee8460" strokeWidth=".8"/>
    </g>
   </g>;
  })}
  </g>
 </>;
}
