import {snowLanding} from './forestEffects.js';
import {forestPose} from './snowDefense.js';
// Work in CSS pixels. Scale launch velocity and gravity to the available field
// so the same pull reaches the top on both a small phone and a tall one.
export const frameMs=11;
export const maxChargeMs=3600;
const snow={kind:'snow',frameMs,radius:13,points:10};
const ice={kind:'ice',frameMs:8,radius:21,points:20};
const perfect={...ice,kind:'perfect',points:30};

export function snowPower(heldMs){
 const charge=Math.max(0,Math.min(1,heldMs/maxChargeMs));
 const tier=heldMs<1000?snow:heldMs<2400?ice:perfect;
 return {...tier,charge,frameMs:frameMs-5*charge};
}

// Use the same pull for the rubber band, guide and collision simulation.
// Lateral movement leaves the pull strength unchanged.
export function chargedPull(pull,heldMs,reducedMotion=false){
 if(reducedMotion||heldMs<=450||pull.y<12)return pull;
 const t=(heldMs-450)/1000;
 const level=Math.min(1,t/(maxChargeMs/1000-.45));
 const phase=7*t*(1+.9*level);
 const swing=.72*Math.sin(phase)+.28*Math.sin(phase*2.17);
 return {...pull,x:pull.x+level*27*swing};
}

export function snowReward(power,streak){
 const multiplier=Math.min(5,streak+1);
 return {multiplier,points:power.points*multiplier,freeze:power.kind==='perfect'};
}

// Five circuits per one-minute match. Equal spacing on the same loop gives
// every rival the same exposure to the centre and separates crossing paths.
export const circuitMs=12000;
// Reserve the nameplate, ice shield and crawler silhouette below the loop.
export function compactSky(height){
 return height*.414-112<194;
}
export function skyRoute(size,index,count,still,turn){
 const {height,width}=size;
 if(still||compactSky(height)){
  const slot=playerRoute(size,index,count,true,turn);
  const y=Math.max(48,Math.min(slot.y,height*.414-100));
  if(still||height<400)return {...slot,y};
  return {...slot,y,drift:Math.min(16,Math.max(0,width/6-46)),bob:5,rate:.85,phase:index*2*Math.PI/count};
 }
 const route=playerRoute(size,index,count);
 const top=Math.max(86,height*.06+46);
 const bottom=Math.min(height*.414-112,top+152);
 return {...route,y:(top+bottom)/2,bob:(bottom-top)/2};
}
export function playerRoute({width,height},index,count,still=false,turn=0){
 const radius=width<380||height<340?23:29;
 if(still||height<400){
  const slots=Math.max(3,count);
  const slot=(index*(count===2?2:1)+(count===1?1:0)+turn)%slots;
  return {radius,x:width*(slot+.5)/slots,y:Math.max(75,Math.min(210,height*(slot===1?.20:.24)))};
 }
 const top=Math.min(Math.max(92,height*.06+72),height*.24);
 const bottom=Math.min(height*.46,top+174,height-174);
 const rise=Math.max(0,(bottom-top)/2);
 return {radius,x:width/2,y:top+rise,orbit:true,drift:Math.max(0,width/2-Math.max(46,width*.125+5)),
  bob:rise,phase:2*Math.PI*index/count};
}

export function targetPosition(target,ms){
 if(!target.drift)return target;
 if(target.orbit){
  const angle=ms*2*Math.PI/circuitMs+target.phase;
  return {x:target.x+target.drift*Math.sin(angle),y:target.y-target.bob*Math.cos(angle)};
 }
 const t=ms/1000*target.rate+target.phase;
 return {x:target.x+target.drift*Math.sin(t),y:target.y+target.bob*Math.sin(t*1.4)};
}

export function ballScale(y,height){
 return .44+.56*Math.min(1,Math.max(0,y/Math.max(1,height-108)));
}

// A wall of ice spans the lower edge of each avatar. Only a ball coming
// down onto the exposed upper half can bypass it.
function impactAt(target,x,y,ms,radius,falling){
 if(target.life===0||target.forest&&target.steps===3&&ms+(target.clockOffset||0)<target.since)return null;
 const pos=target.forest?forestPose(target,ms+(target.clockOffset||0)):targetPosition(target,ms),dx=Math.abs(x-pos.x),dy=y-pos.y;
 const body=Math.hypot(dx,dy)<=(pos.radius??target.radius)+radius;
 if(target.crate||target.forest||target.gift||target.mirror)return body?'object':null;
 if(falling&&dy<0&&body)return 'above';
 if(target.hp){
  const edgeX=Math.max(0,dx-target.radius*1.14);
  const edgeY=Math.max(0,Math.abs(dy-target.radius)-target.radius*.55);
  return Math.hypot(edgeX,edgeY)<=radius?'shield':null;
 }
 return body?'player':null;
}

export function snowPath({width,height},pull,targets,startMs=0,power=snow){
 const start={x:width/2,y:height-108};
 const points=[];
 // One trajectory at every strength. Keep the apex on screen so a missed
 // shot can come back down through the moving targets.
 const speed=pull.y/67;
 const crestFactor=height/(4*Math.max(1,start.y-14));
 const gravity=Math.max(Math.min(.42,(78/67)**2*crestFactor),speed*speed*crestFactor);
 for(let frame=0;frame<=190;frame++){
  const t=frame/60;
  const x=start.x-pull.x*5*t;
  const y=start.y+height*(gravity*t*t-speed*t);
  const falling=targets.length>0&&frame>0&&y>points.at(-1).y;
  points.push({x,y});
  const radius=targets.length?power.radius*ballScale(y,height):0;
  for(const target of targets){
   const impact=impactAt(target,x,y,startMs+frame*power.frameMs,radius,falling);
   if(impact)return {points,hit:target,fromAbove:impact==='above'};
  }
  if(y>height||x<0||x>width)break;
 }
 return {points,hit:null};
}

// The mirror is a point of contact, not an automatic hit. Aim off centre
// to steer all three shards. The shards keep falling under gravity.
export function mirrorFor({width,height},wave){
 if(wave==null||height<310)return null;
 const side=[0,-1,1][wave%3];
 return {mirror:true,x:width*(.5+side*.105),y:Math.min(height*.56,height-163),radius:24};
}

// Keep only transitions during one flight. A delayed frame can span several
// enemy phases, and separate shards can land on either side of a transition.
export function shotHistory(initial){
 const changes=[{at:-Infinity,targets:initial}];
 return {
  record(at,targets){changes.push({at,targets});},
  at(time){
   let i=changes.length-1;
   while(i>0&&changes[i].at>time)i--;
   return changes[i].targets;
  }
 };
}

export function validContacts(hits,roster){
 return hits.filter(t=>t.forest||t.crate||roster.some(p=>t.gift?p.gift:p.userId===t.userId&&p.life!==0));
}

// Advance through every physics sample, even if the display dropped a frame.
// Only the launch and mirror are fixed. Each tick supplies the current targets.
export function createVolley(size,pull,startMs,power,mirror,ground=false){
 const {width,height}=size;
 const arc=snowPath(size,pull,[],startMs,power).points;
 const landing=ground?snowLanding(arc.map(p=>[p]),size):null;
 const frames=[],hits=[],impacts=[];
 let branches,splitAt=-1,finished=false,fromAbove=false;
 function contact(target,time){
  if(hits.some(t=>t===target||(target.forest&&t.forest&&t.id===target.id)||
    (target.userId&&t.userId===target.userId)||(target.gift&&t.gift)||
    (target.crate&&t.crate&&!!target.repair===!!t.repair)))return;
  hits.push(target);
  if(target.forest||target.crate){
   const pos=target.forest?forestPose(target,time+(target.clockOffset||0)):target;
   impacts.push({x:pos.x,y:pos.y,at:time+(target.clockOffset||0)});
  }
 }
 function advance(index,source){
  while(!finished&&frames.length<=index){
   const n=frames.length,time=startMs+n*power.frameMs;
   const targets=typeof source==='function'?source(time):source;
   if(!branches){
    const point=arc[n],{x,y}=point;
    const falling=n>0&&y>arc[n-1].y;
    const radius=power.radius*ballScale(y,height);
    frames.push([point]);
    const hit=targets.find(t=>impactAt(t,x,y,time,radius,falling));
    if(hit){
     contact(hit,time);
     fromAbove=impactAt(hit,x,y,time,radius,falling)==='above';
     finished=true;
    }else if(mirror&&impactAt(mirror,x,y,time,radius,falling)){
     splitAt=n+1;
     const offset=(x-mirror.x)/mirror.radius;
     const count=targets.filter(t=>!t.gift&&!t.forest&&!t.crate).length;
     const spread=count===1?Math.max(54,width*.145):width*(count===2?.26:.34);
     branches=[-1,0,1].map(side=>({dx:side*spread+offset*width*.09-pull.x*.45,alive:true}));
    }else if(landing?.index===n){
     frames[n]=[landing];
     impacts.push({...landing,at:time});
     finished=true;
    }else finished=n===arc.length-1;
    continue;
   }
   const origin=arc[splitAt-1],i=n-splitAt+1,t=i/34,frame=[];
   for(const branch of branches){
    if(!branch.alive)continue;
    const x=origin.x+branch.dx*t;
    const y=origin.y-(origin.y-height*.20)*t-height*.10*t*(1-t);
    if(x<0||x>width||y<0){branch.alive=false;continue;}
    frame.push({x,y});
    const hit=targets.find(target=>impactAt(target,x,y,time,power.radius*ballScale(y,height),false));
    if(hit){contact(hit,time);branch.alive=false;}
   }
   frames.push(frame);
   finished=i===62||!branches.some(b=>b.alive);
  }
  return {frames,hits,splitAt,fromAbove,impacts,finished};
 }
 return advance;
}

export function snowVolley(size,pull,targets,startMs,power,mirror){
 return createVolley(size,pull,startMs,power,mirror)(Infinity,targets);
}

export function comboBonus(count){
 return count>=3?60:count===2?25:0;
}

export const challenges=[
 {label:'Hit two targets in one throw',complete:({count})=>count>=2},
 {label:'Break a shield with ice',complete:({broken,kind})=>broken>0&&kind!=='snow'},
 {label:'Catch the flying gift',complete:({gift})=>gift},
 {label:'Land a perfect hit',complete:({count,kind})=>count>0&&kind==='perfect'},
];

export const shieldStrength=3;
export function shieldHealth(player){
 return player.shieldHP??(player.shield?1:0);
}

export const maxLife=6;
export const shotDamage=kind=>kind==='perfect'?3:kind==='ice'?2:1;

export function soloVolley(hits,launch,streak,shields,challenge,health={},fromAbove=false){
 const reward=snowReward(launch,streak);
 const gift=hits.some(t=>t.gift);
 const life={...health},next={...shields},damage=shotDamage(launch.kind)+(launch.upgrade??0);
 const players=hits.filter(t=>!t.gift&&health[t.userId]!==0);
 const scored=[];
 let broken=0;
 for(const player of players){
  const id=player.userId;
  if(!fromAbove&&shields[id]){
   if(shields[id]<=damage){delete next[id];broken++;}
   else next[id]-=damage;
   continue;
  }
  scored.push(player);
  life[id]=Math.max(0,(health[id]??maxLife)-damage);
  if(!life[id])delete next[id];
 }
 // A gift chips other shields, never the same target twice.
 if(gift)for(const id of Object.keys(shields)){
  if(players.some(t=>t.userId===id))continue;
  if(--next[id]===0)delete next[id];
 }
 const count=scored.length+Number(gift);
 const blocked=players.length-scored.length;
 const bonus=comboBonus(count);
 const completed=challenges[challenge%challenges.length].complete({count,broken,gift,kind:launch.kind});
 return {
  scored,blocked,broken,gift,bonus,completed,
  award:reward.points*scored.length+(gift?50:0)+bonus+(completed?40:0),
  shields:next,life,
  multiplier:count?reward.multiplier:0,
  perHit:reward.points,
 };
}
