// Reproducible balance smoke test. Simulated reaction time and pointing error
// are deliberately independent of the engine's seeded wave generation.
import {createRun,fire,fireBlock,tick,equipWeapon,canRetreat,retreat} from '../src/lib/frostSiegeEngine.js';
import {seededRandom} from '../src/lib/frostSiegeDefs.js';
import {snowArc} from '../supabase/functions/_shared/frostSiege/trajectory.js';
const paths=[];
for(let x=-52;x<=52;x+=4)for(let y=26;y<=140;y+=8){
 const pull={x,y};
 for(const pt of snowArc({width:360,height:520},pull).filter((_,i)=>i%4===0))paths.push({...pt,pull});
}
const cache=new Map();
function aim(x,y){
 const key=Math.round(x/8)*100+Math.round(y/8);
 if(!cache.has(key)){
  let best=Infinity,result;
  for(const p of paths){
   const dist=(x-p.x)**2+(y-p.y)**2;
   if(dist<best){best=dist;result=p.pull;}
  }
  cache.set(key,result);
 }
 return cache.get(key);
}
function simulate(level,weapon,seed,delay,error){
 const state=createRun({level,weapon,seed}),random=seededRandom(seed+42);
 let ready=0;
 while(state.status==='playing'){
  if(canRetreat(state)){retreat(state);break;}
  if(state.time>=ready){
   const targets=[...state.enemies,...state.objects.filter(o=>['plug','bomb','bolt'].includes(o.kind))]
    .filter(o=>!o.dead&&o.y>=15&&o.x>0&&o.x<360).sort((a,b)=>b.y-a.y);
   const target=targets[0];
   if(fireBlock(state)==='empty')equipWeapon(state,'slingshot');
   if(target&&!fireBlock(state)){
    const x=target.x+(random()-.5)*error,y=target.y+(random()-.5)*error;
    const sling=state.weapon==='slingshot';
    fire(state,sling?aim(x,y):{direct:true,x,y});
    ready=state.time+(sling?delay*1.8:delay);
   }
  }
  tick(state,40);
 }
 return state.status==='victory';
}
for(const [delay,error] of [[640,65],[360,36],[160,12]]){
 for(const weapon of ['slingshot','rifle','breaker','avalanche','cryo','nuke']){
  const levels=[1,5,7,10,12,15,17,20,21];
  const wins=levels.map(level=>[1,42,713].filter(seed=>simulate(level,weapon,seed,delay,error)).length);
  console.log(delay,weapon,wins.join(' '));
 }
}
