export const baseCamp={cover:6,hearts:3,wait:2,steps:0,wave:0,phase:'waiting',down:[],shooter:0,charges:0,crates:0,crateWait:0};
export function livingRaiders(camp){
 const count=1+camp.wave%3;
 return Array.from({length:count},(_,id)=>id).filter(id=>!camp.down.includes(id));
}
export function bonusPower(power,camp){
 let result=power;
 if(camp.blast||camp.charges&&camp.boost==='Blast')result={...result,blast:camp.crates>=2?116:88,radius:power.radius+9};
 if(camp.crates)result={...result,radius:result.radius+9,upgrade:(result.upgrade||0)+1};
 if(camp.charges&&camp.boost==='Turbo')result={...result,frameMs:power.frameMs*.67,upgrade:(result.upgrade||0)+2};
 return result;
}
export function supplyBox(size,camp){
 if(camp.crateWait||camp.crates>=2)return null;
 const {near,far}=fieldDepth(size.height);
 return {crate:true,x:size.width*(camp.crates?.89:.11),y:near-(near-far)*.18,radius:23};
}
export function attackDelay(steps,phase){
 if(phase==='waiting')return 4200;
 if(phase==='draw')return 1350;
 if(phase==='flight')return 470+steps*175;
 return 1450+steps*260;
}
export function aimPoint(camp,roll){
 const accuracy=[0,.76,.60,.44][camp.steps];
 if(roll>=accuracy)return {miss:true,x:(roll>(1+accuracy)/2?1:-1)*126,y:-83};
 const n=camp.cover-1;
 return n<0?{x:0,y:0}:{x:[-52,11,64,-64,-12,52][n],y:n>=3?-76:-52};
}
export function advanceAttack(camp,now,roll=.5){
 if(!camp.hearts)return camp;
 if(camp.phase==='waiting')return {...camp,steps:3,phase:'approach',since:now};
 if(camp.phase==='approach')return {...camp,phase:'draw',drawAt:now,aim:aimPoint(camp,roll)};
 if(camp.phase==='draw')return {...camp,phase:'flight',launched:now};
 const steps=Math.max(1,camp.steps-1);
 const hit=!camp.aim.miss;
 const alive=livingRaiders(camp);
 const shooter=alive[(alive.indexOf(camp.shooter)+1)%alive.length];
 return {...camp,steps,shooter,phase:'approach',since:camp.steps===1?camp.since:now,
  cover:Math.max(0,camp.cover-Number(hit)),hearts:camp.hearts-Number(hit&&!camp.cover),
  impact:{at:now,...camp.aim,shield:hit&&!!camp.cover,broken:hit&&!!camp.cover}};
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
 const count=1+camp.wave%3;
 return livingRaiders(camp).map(id=>{
  const target=forestTarget(size,{...camp,wave:camp.wave+id},still);
  const mini=p=>p&&({...p,radius:p.radius*(count===2?.76:.64),
   x:id===2?size.width*.5:p.x,y:id===2?p.y-size.height*.045:p.y});
  if(count===1)return {...target,id};
  return {...target,...mini(target),from:mini(target.from),id};
 });
}
export function defend(camp,hits,now){
 const killed=[...new Set(hits.filter(t=>t.forest).map(t=>t.id??0))];
 const cover=Math.min(6,camp.cover+Number(hits.some(t=>t.gift)));
 const next={...camp,cover,charges:Math.max(0,camp.charges-1)};
 const crate=hits.some(t=>t.crate);
 next.crateWait=crate?3:Math.max(0,camp.crateWait-1);
 if(crate)Object.assign(next,{crates:camp.crates+1,blast:true});
 const bonus=killed.length*30;
 if(killed.length){
  next.down=[...camp.down,...killed];
  const alive=livingRaiders(next);
  if(!alive.length){
   Object.assign(next,{steps:0,wave:camp.wave+1,phase:'waiting',wait:1,down:[],shooter:0,
    boost:camp.wave%2?'Turbo':'Blast',charges:camp.wave%2?3:0,blast:true});
  }else if(killed.includes(camp.shooter)){
   next.shooter=alive[0];
   next.phase='approach';
  }
 }else if(!camp.steps){
  next.wait=Math.max(0,camp.wait-1);
  if(!next.wait)Object.assign(next,{steps:3,phase:'approach',since:now});
 }
 const report=[crate?(camp.crates?'Wider blast unlocked':'Giant snowballs + blast unlocked'):'',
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
 const enemies=Array.isArray(enemy)?enemy:enemy?[enemy]:[];
 const hits=enemies.filter(target=>{
  const pos=forestPose(target,start+duration*power.frameMs);
  return Math.hypot(pos.x-end.x,pos.y-end.y)<=pos.radius+((!target.crate&&power.blast)||power.radius*frames.at(-1)[0].scale);
 });
 return {frames,end,hits,splitAt:-1,fromAbove:false};
}
