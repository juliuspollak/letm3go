// Reproducible balance smoke test. Simulated reaction time and pointing error
// are deliberately independent of the engine's seeded wave generation.
import {createRun,fire,fireBlock,tick,equipWeapon,canRetreat,retreat} from '../src/lib/frostSiegeEngine.js';
import {seededRandom,FIELD,WEAPONS} from '../src/lib/frostSiegeDefs.js';
import {snowArc,classicPull,PULL_X,PULL_Y} from '../supabase/functions/_shared/frostSiege/trajectory.js';
// Rules v5+: the classic pouch. Every pull inside the draw is a real shot, so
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
// `options.supplies` also spends shots on supply crates when the field is calm,
// which is the only way to measure what a level's supplies are worth.
function simulate(level,weapon,seed,delay,error,{supplies=false}={}){
 const state=createRun({level,weapon:weapon==='mixed'?'slingshot':weapon,seed,people:[{userId:'u1',name:'Ada'}]});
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
   let target=need&&bubble?bubble:targets.find(o=>o.kind!=='friend'&&o.kind!=='bonus');
   if(supplies&&(!target||target.y<250)){
    // Supply crates are shot when nothing is about to reach the barricade, or
    // when their window is nearly closed.
    const crates=state.objects.filter(o=>!o.dead&&o.kind==='crate'&&!o.falling);
    const closing=crates.find(o=>o.expiresAt-state.time<3500);
    if(closing||!target)target=closing??crates[0];
   }
   if(weapon==='mixed'&&target){
    // Rules v6 loadout: the rifle carries the aimed shots, the cannon covers a
    // crowd while cool, and the slingshot fills every gap.
    const rifle=state.inventory.rifle??{magazine:WEAPONS.rifle.magazine,reserve:WEAPONS.rifle.reserve};
    const ammo=rifle.magazine+rifle.reserve;
    const heat=state.inventory.avalanche?.heat??0;
    const want=ammo<=0&&heat>70?'slingshot':
     target.kind==='boss'&&state.weapon!=='rifle'?'rifle':
     targets.length>=3&&heat<70?'avalanche':
     state.weapon==='slingshot'&&ammo>0?'rifle':'slingshot';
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
 return {win:state.status==='victory',score:state.score,crates:state.counters.crates||0};
}
// The mixed run models switching between the three loadout weapons.
const mixed=process.argv.includes('--mixed');
// `--supplies` also opens supply crates, so the same rows show what a level's
// supplies are worth: how many dropped, how many were opened and what was
// wrecked before the player could reach it.
const supplies=process.argv.includes('--supplies');
const seeds=mixed?Array.from({length:10},(_,i)=>i+1):[1,42,713,5,91];
const levels=mixed?[1,5,7,10,12,15,17,20,21]:Array.from({length:20},(_,i)=>i+1);
for(const [delay,error] of [[640,65],[360,36],[160,12]]){
 for(const weapon of mixed?['mixed']:['slingshot','rifle','avalanche']){
  const runs=levels.map(level=>seeds.map(seed=>simulate(level,weapon,seed,delay,error,{supplies})));
  console.log(delay,weapon,runs.map(cell=>cell.filter(run=>run.win).length).join(' '));
  if(supplies){
   console.log('  crates',runs.map(cell=>cell.reduce((sum,run)=>sum+run.crates,0)).join(' '));
  }
 }
}
