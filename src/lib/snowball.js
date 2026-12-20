// Work in CSS pixels. Scale launch velocity and gravity to the available field
// so the same pull reaches the top on both a small phone and a tall one.
export const frameMs=11;
export const iceMs=1200, perfectEndMs=1650;
const snow={kind:'snow',frameMs,radius:13,points:10};
const ice={kind:'ice',frameMs:8,radius:21,points:20};
const perfect={...ice,kind:'perfect',points:30};

export function snowPower(heldMs){
 return heldMs<iceMs?snow:heldMs<perfectEndMs?perfect:ice;
}

export function snowReward(power,streak){
 const multiplier=Math.min(5,streak+1);
 return {multiplier,points:power.points*multiplier,freeze:power.kind==='perfect'};
}

export function targetPosition(target,ms){
 if(!target.drift)return target;
 const t=ms/1000*target.rate+target.phase;
 return {x:target.x+target.drift*Math.sin(t),y:target.y+target.bob*Math.sin(t*1.4)};
}

export function snowPath({width,height},pull,targets,startMs=0,power=snow){
 const start={x:width/2,y:height-108};
 const points=[];
 for(let frame=0;frame<=120;frame++){
  const t=frame/60;
  const x=start.x-pull.x*5*t;
  const y=start.y+height*(0.42*t*t-pull.y*t/67);
  points.push({x,y});
  const hit=targets.find(target=>{
   const pos=targetPosition(target,startMs+frame*power.frameMs);
   return Math.hypot(pos.x-x,pos.y-y)<=target.radius+power.radius;
  });
  if(hit)return {points,hit};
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

export function snowVolley(size,pull,targets,startMs,power,mirror){
 const first=snowPath(size,pull,mirror?[...targets,mirror]:targets,startMs,power);
 if(!first.hit?.mirror)return {frames:first.points.map(point=>[point]),hits:first.hit?[first.hit]:[],splitAt:-1};
 const {width,height}=size;
 const contact=first.points.at(-1);
 const frames=first.points.map(point=>[point]),splitAt=frames.length;
 const offset=(contact.x-mirror.x)/mirror.radius;
 const opponents=targets.filter(t=>!t.gift).length;
 const spread=opponents===1?Math.max(54,width*.145):width*(opponents===2?.26:.34);
 const branches=[-1,0,1].map(side=>({dx:side*spread+offset*width*.09-pull.x*.45,alive:true}));
 const hits=new Set();
 for(let i=1;i<=62&&branches.some(b=>b.alive);i++){
  const t=i/34;
  const frame=[];
  for(const branch of branches){
   if(!branch.alive)continue;
   const x=contact.x+branch.dx*t;
   const y=contact.y-(contact.y-height*.20)*t-height*.10*t*(1-t);
   if(x<0||x>width||y<0){branch.alive=false;continue;}
   frame.push({x,y});
   const hit=targets.find(target=>{
    const pos=targetPosition(target,startMs+frames.length*power.frameMs);
    return Math.hypot(pos.x-x,pos.y-y)<=target.radius+power.radius;
   });
   if(hit){hits.add(hit);branch.alive=false;}
  }
  frames.push(frame);
 }
 return {frames,hits:[...hits],splitAt};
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

export function soloVolley(hits,launch,streak,shields,challenge){
 const reward=snowReward(launch,streak);
 const gift=hits.some(t=>t.gift);
 const players=hits.filter(t=>!t.gift);
 const scored=players.filter(t=>!shields[t.userId]);
 const broken=players.filter(t=>shields[t.userId]===1).length;
 const next={...shields};
 // An impact spends only one layer, including when the same volley hits
 // a gift. Solo gifts also chip the other existing shields.
 const damaged=new Set(players.map(t=>t.userId));
 if(gift)for(const id of Object.keys(shields))damaged.add(id);
 for(const id of damaged){
  if(shields[id]>1)next[id]--;
  else if(shields[id]===1)delete next[id];
  else next[id]=shieldStrength;
 }
 const count=scored.length+Number(gift);
 const blocked=players.length-scored.length;
 const bonus=comboBonus(count);
 const completed=challenges[challenge%challenges.length].complete({count,broken,gift,kind:launch.kind});
 return {
  scored,blocked,broken,gift,bonus,completed,
  award:reward.points*scored.length+(gift?50:0)+bonus+(completed?40:0),
  shields:next,
  multiplier:count?reward.multiplier:0,
  perHit:reward.points,
 };
}
