export const baseCamp={wounds:{},cover:6,hearts:3,wait:2,steps:0,wave:0,phase:'waiting',down:[],shooter:0,charges:0,crates:0,crateWait:0};
export function packSize(wave){
 return Math.min(4,2+wave);
}
export function livingRaiders(camp){
 const count=packSize(camp.wave);
 return Array.from({length:count},(_,id)=>id).filter(id=>!camp.down.includes(id));
}
export function bonusPower(power,camp){
 let result=power;
 if(camp.blast||camp.charges&&camp.boost==='Blast')result={...result,blast:camp.crates>=2?116:88,radius:power.radius+9};
 if(camp.crates)result={...result,radius:result.radius+9,upgrade:(result.upgrade||0)+1};
 if(camp.charges&&camp.boost==='Turbo')result={...result,frameMs:power.frameMs*.67,upgrade:(result.upgrade||0)+2};
 return result;
}
function crateAt(size,right){
 const {near,far}=fieldDepth(size.height);
 return {crate:true,x:size.width*(right?.89:.11),y:near-(near-far)*.18,radius:23};
}
export function supplyBox(size,camp){
 if(camp.crateWait||camp.crates>=2)return null;
 return crateAt(size,camp.crates===1);
}
export function repairBox(size,camp){
 if(!camp.repairReady||camp.cover>=wallCentres.length)return null;
 return {...crateAt(size,camp.crates!==1),repair:true};
}
export function attackDelay(steps,phase){
 if(phase==='waiting')return 4200;
 if(phase==='draw')return 1350;
 if(phase==='flight')return 470+steps*175;
 return 1450+steps*260;
}
export const wallCentres=[[-52,-52],[11,-52],[64,-52],[-64,-76],[-12,-76],[52,-76]];
export function wallBlocks(camp){
 return camp.blocks??wallCentres.map((_,i)=>i).slice(0,camp.cover);
}
export function aimPoint(camp,roll){
 const accuracy=camp.lastMiss?1:Math.min(.94,[0,.90,.78,.62][camp.steps]+camp.wave*.03);
 if(roll>=accuracy)return {miss:true,x:(roll>(1+accuracy)/2?1:-1)*126,y:-83};
 const block=wallBlocks(camp).at(-1);
 if(block===undefined)return {x:0,y:0};
 const [x,y]=wallCentres[block];
 return {x,y,block};
}
export function advanceAttack(camp,now,roll=.5){
 if(!camp.hearts)return camp;
 if(camp.phase==='waiting')return {...camp,steps:3,phase:'approach',since:now};
 if(camp.phase==='approach')return {...camp,phase:'draw',drawAt:now,aim:aimPoint(camp,roll)};
 if(camp.phase==='draw')return {...camp,phase:'flight',launched:now};
 const steps=Math.max(1,camp.steps-1);

 const alive=livingRaiders(camp);
 const shooter=alive[(alive.indexOf(camp.shooter)+1)%alive.length];
 return {...camp,steps,shooter,phase:'approach',since:camp.steps===1?camp.since:now,
  lastMiss:!!camp.aim.miss,...incomingDamage(camp,camp.aim,now)};
}
export function incomingDamage(camp,aim,now){
 const before=wallBlocks(camp);
 const blocks=aim.miss?before:before.filter(id=>id!==aim.block);
 const broken=blocks.length<before.length;
 const hurt=!aim.miss&&aim.block===undefined&&!before.length;
 return {blocks,cover:blocks.length,hearts:Math.max(0,camp.hearts-Number(hurt)),
  impact:{at:now,...aim,shield:aim.block!==undefined,broken}};
}
const weapons=[
 {name:'Sling',color:'#e99c50'},
 {name:'Frost',color:'#54eaff'},
 {name:'Storm',color:'#cc94ff'},
 {name:'Nova',color:'#ffcd45'},
];
export function sling(streak){
 const level=streak>=5?3:Math.floor(streak/2);
 return {...weapons[level],level};
}
// Keep the snowfield in front of the barricade on short phones.
function fieldDepth(height){
 const near=Math.min(height*.715,Math.max(height*.42,height-216));
 return {near,far:Math.min(near-height*.07,height*.414)};
}
export function forestTarget({width,height},{steps,wave,since},still=false){
 if(!steps)return null;
 const side=wave%2?1:-1;
 const progress=(3-steps)/2;
 const {near,far}=fieldDepth(height);
 const point=p=>({radius:(26+17*p)*Math.min(1,width/360),x:width*(.5+side*(.32-.10*p)),
  y:far+(near-far)*(.07+.664*p)});
 return {forest:true,...point(progress),since,steps,side,
  from:still||since==null?null:steps===3?{x:width*(.5+side*.398),y:far-4,radius:12}:point(progress-.5)};
}
export function forestPack(size,camp,still){
 if(!camp.steps)return [];
 const count=packSize(camp.wave);
 return livingRaiders(camp).map(id=>{
  const target={...forestTarget(size,{...camp,wave:camp.wave+id},still),wound:camp.wounds[id]};
  // Fixed lanes keep survivors in place when a neighbour is eliminated.
  const mini=p=>{
   if(!p)return null;
   const inner=id>=2;
   const distance=Math.abs(p.x/size.width-.5);
   const spread=count===4?Math.min(.36,distance+.09)/(inner?3:1):inner?0:distance;
   return {...p,radius:p.radius*(count===2?.76:count===3?.64:.56),
    x:size.width*(.5+target.side*spread),
    y:p.y+(inner?Math.min(size.height*.035,18):0)};
  };
  return {...target,...mini(target),from:mini(target.from),id};
 });
}
// Measure from the creature's body edge. Multiple mirror impacts in a
// single volley only apply the strongest shock to each surviving crawler.
export function shockwave(points,pack,hits,power,now,targetsAt){
 const inner=power.blast||0;
 const radius=inner+(power.kind==='perfect'?92:power.kind==='ice'?78:65);
 const damage={},times={};
 for(const t of pack){
  if(hits.some(h=>h.forest&&h.id===t.id))continue;
  let gap=Infinity;
  for(const q of points){
   const at=q.at??now;
   const enemy=targetsAt?targetsAt(at).find(e=>e.forest&&e.id===t.id):t;
   if(!enemy||enemy.steps===3&&at<enemy.since)continue;
   const p=forestPose(enemy,at);
   const distance=Math.hypot(q.x-p.x,q.y-p.y)-p.radius;
   if(distance<gap){gap=distance;times[t.id]=at;}
  }
  if(gap>=radius)continue;
  const strength=1-Math.max(0,gap-inner)/(radius-inner);
  damage[t.id]=Math.round(6+strength*(power.blast?35:27));
 }
 return {radius,damage,times};
}
// Resolve contact, splash damage and rewards from the same impact-time snapshot.
// Crawler IDs are local to a wave, so an old projectile cannot hit replacements.
export function resolveDefense(camp,wave,size,still,points,hits,launch,now,targetsAt){
 if(camp.wave!==wave)return {next:camp,bonus:0,report:'Wave cleared',radius:0,stale:true};
 const contacts=hits.filter(t=>!t.forest||!camp.down.includes(t.id));
 const pack=forestPack(size,camp,still);
 const shock=shockwave(points,pack,contacts,launch,now,targetsAt);
 return {...defend(camp,contacts,now,shock.damage,shock.times),radius:shock.radius,contact:contacts.length>0};
}
export function defend(camp,hits,now,damage={},times={}){
 const aliveIds=livingRaiders(camp);
 const killed=[...new Set(hits.filter(t=>t.forest).map(t=>t.id??0).filter(id=>aliveIds.includes(id)))];
 const blocks=wallBlocks(camp);
 const pickup=camp.repairReady&&hits.some(t=>t.repair);
 const repair=pickup||hits.some(t=>t.gift)?wallCentres.findIndex((_,i)=>!blocks.includes(i)):-1;
 const repaired=repair<0?blocks:[...blocks,repair].sort((a,b)=>a-b);
 const cover=repaired.length;
 const next={...camp,blocks:repaired,cover,charges:Math.max(0,camp.charges-1)};
 next.wounds={...camp.wounds};
 let chipped=0;
 for(const [key,amount] of Object.entries(damage)){
  const id=Number(key);
  if(killed.includes(id)||!aliveIds.includes(id))continue;
  const health=Math.max(0,(camp.wounds[id]?.health??100)-amount);
  if(!health)killed.push(id);
  else{
   next.wounds[id]={health,amount,at:times[id]??now};
   chipped+=amount;
  }
 }
 const crate=hits.some(t=>t.crate&&!t.repair);
 if(pickup||cover===wallCentres.length)next.repairReady=false;
 next.crateWait=crate?3:Math.max(0,camp.crateWait-1);
 if(crate)Object.assign(next,{crates:camp.crates+1,blast:true});
 const bonus=killed.length*30;
 if(killed.length){
  next.down=[...camp.down,...killed];
  const alive=livingRaiders(next);
  if(!alive.length){
   Object.assign(next,{steps:0,wave:camp.wave+1,phase:'waiting',wait:1,down:[],shooter:0,wounds:{},
    boost:camp.wave%2?'Turbo':'Blast',charges:camp.wave%2?3:0,blast:true});
  }else if(killed.includes(camp.shooter)){
   next.shooter=alive[0];
   next.phase='approach';
  }
 }else if(!camp.steps){
  next.wait=Math.max(0,camp.wait-1);
  if(!next.wait)Object.assign(next,{steps:3,phase:'approach',since:now});
 }
 const report=[chipped?'Shockwave · −'+chipped+' HP':'',crate?(camp.crates?'Wider blast unlocked':'Giant snowballs + blast unlocked'):'',
  bonus?(next.steps?'Raider down!':next.boost==='Turbo'?'Turbo · 3 shots':'Blast unlocked')+' +'+bonus:'',
  cover>camp.cover?'Wall repaired!':''].filter(Boolean).join(' · ');
 return {next,report,bonus};
}

// World depth is measured along the snowfield, from the sling to the tree line.
export function forestPose(target,now){
 const t=Math.max(0,Math.min(1,(now-target.since)/950));
 if(!target.from||t>=1)return target;
 const u=t*t*(3-2*t);
 const mix=k=>target.from[k]+(target[k]-target.from[k])*u;
 return {x:mix('x'),y:mix('y'),radius:mix('radius')};
}
export function groundShot({width,height},pull,enemy,start,power){
 const depth=(pull.y-12)/31;
 const {near,far}=fieldDepth(height);
 const end={x:width*(.5-pull.x/140),y:near+(far-near)*depth};
 const duration=Math.round(31+depth*25);
 const frames=[];
 for(let i=0;i<=duration;i++){
  const t=i/duration;
  // Perspective projection of forward travel with a shallow ballistic arc.
  const scale=1/(1+t*(1.3+depth*1.8));
  const u=t*(2.3+depth*1.8)*scale;
  const x=width/2+(end.x-width/2)*u;
  const ground=height-108+(end.y-height+108)*u;
  const y=ground-55*t*(1-t)*scale;
  frames.push([{x,y,scale,ground}]);
 }
 const hits=groundContacts(frames,enemy,start,power);
 return {frames,end,hits,splitAt:-1,fromAbove:false};
}
export function groundContacts(frames,enemy,start,power){
 const enemies=Array.isArray(enemy)?enemy:enemy?[enemy]:[];
 const end=frames.at(-1)[0],duration=frames.length-1;
 return enemies.filter(target=>{
  if(target.steps===3&&start+duration*power.frameMs<target.since)return false;
  const pos=forestPose(target,start+duration*power.frameMs);
  return Math.hypot(pos.x-end.x,pos.y-end.y)<=pos.radius+((!target.crate&&power.blast)||power.radius*frames.at(-1)[0].scale);
 });
}
