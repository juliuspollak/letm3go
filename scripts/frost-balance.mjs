// Reproducible balance smoke test. Simulated reaction time and pointing error
// are deliberately independent of the engine's seeded wave generation.
import {createRun,fire,fireBlock,tick,equipWeapon,canRetreat,retreat} from '../src/lib/frostSiegeEngine.js';
import {seededRandom,FIELD} from '../src/lib/frostSiegeDefs.js';
import {snowArc,classicPull,PULL_X,PULL_Y} from '../supabase/functions/_shared/frostSiege/trajectory.js';
// Rules v5: the classic pouch. Every pull inside the draw is a real shot, so
// the bot aims with the same arcs the player's guide draws.
const paths=[];
for(let x=-PULL_X;x<=PULL_X;x+=5)for(let y=14;y<=PULL_Y;y+=3){
 const pull={x,y};
 for(const pt of snowArc(FIELD,classicPull(pull)).filter((_,i)=>i%3===0))paths.push({...pt,pull});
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
// One scripted player: reaction delay in ms, pointing error in field pixels.
function simulate(level,weapon,seed,delay,error){
 const state=createRun({level,weapon:weapon==='mixed'?'breaker':weapon,seed,people:[{userId:'u1',name:'Ada'}]});
 const random=seededRandom(seed+42);
 let ready=0;
 while(state.status==='playing'){
  if(canRetreat(state)){retreat(state);break;}
  if(state.time>=ready){
   const targets=[...state.enemies,...state.objects.filter(o=>['plug','bomb','bolt','bonus','friend'].includes(o.kind))]
    .filter(o=>!o.dead&&!o.down&&o.y>=15&&o.x>0&&o.x<360).sort((a,b)=>b.y-a.y);
   // The friends objective is part of the level, so the bot shoots bubbles first.
   const need=state.objective?.kind==='friends'&&(state.counters.bonus||0)<state.objective.friends;
   const bubble=targets.find(o=>o.kind==='friend'||o.kind==='bonus');
   const target=need&&bubble?bubble:targets.find(o=>o.kind!=='friend'&&o.kind!=='bonus');
   if(weapon==='mixed'&&target){
    const boss=targets.find(o=>o.kind==='boss');
    const want=boss&&targets.length>=3&&!state.counters.nukes&&state.cover>=2?'nuke':
     target.kind==='boss'&&target.armour>0?'breaker':
     targets.length>2&&(!state.inventory.cryo||state.inventory.cryo.readyAt<=state.time)&&state.weapon!=='cryo'?'cryo':
     !state.inventory.rifle||state.inventory.rifle.magazine>0?'rifle':'avalanche';
    if(want!==state.weapon&&state.time>=state.switchAt&&(!state.switchAt||state.time-state.switchAt>600))equipWeapon(state,want);
   }else if(fireBlock(state)==='empty')equipWeapon(state,'slingshot');
   if(target&&!fireBlock(state)){
    const x=target.x+(random()-.5)*error,y=target.y+(random()-.5)*error;
    const sling=state.weapon==='slingshot';
    fire(state,sling?aim(x,y):{direct:true,x,y});
    ready=state.time+(sling?delay*1.8:delay);
   }
  }
  tick(state,40);
 }
 return {win:state.status==='victory',score:state.score};
}
// The mixed run models switching after the full arsenal has unlocked.
const mixed=process.argv.includes('--mixed');
const seeds=mixed?Array.from({length:10},(_,i)=>i+1):[1,42,713,5,91];
const levels=mixed?[1,5,7,10,12,15,17,20,21]:Array.from({length:20},(_,i)=>i+1);
for(const [delay,error] of [[640,65],[360,36],[160,12]]){
 for(const weapon of mixed?['mixed']:['slingshot','rifle','breaker','avalanche','cryo','nuke']){
  const wins=levels.map(level=>seeds.filter(seed=>simulate(level,weapon,seed,delay,error).win).length);
  console.log(delay,weapon,wins.join(' '));
 }
}
