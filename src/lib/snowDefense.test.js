import {it,expect} from 'vitest';
import {aimPoint,incomingDamage,resolveDefense,advanceAttack,shockwave,supplyBox,repairBox,baseCamp,bonusPower,forestPack,defend,forestPose,forestTarget,groundContacts,groundShot,sling} from './snowDefense.js';
import {snowPower,snowVolley,soloVolley,mirrorFor} from './snowball.js';

it('upgrades damage independently of charge, including against shields',()=>{
 expect([0,1,2,3,4,5].map(n=>sling(n).level)).toEqual([0,0,1,1,2,3]);
 const launch={...snowPower(2400),upgrade:sling(5).level};
 expect(soloVolley([{userId:'a'}],launch,0,{},0).life.a).toBe(0);
 expect(soloVolley([{userId:'a'}],{...snowPower(0),upgrade:2},0,{a:3},0).broken).toBe(1);
});
it('automatically shoots from far, middle and near, cracking each panel before hearts',()=>{
 let state=advanceAttack(baseCamp,0);
 for(let i=1;i<=9;i++){
  expect(state.steps).toBe(Math.max(1,4-i));
  state=advanceAttack(state,i*5000,.1);
  expect(state.phase).toBe('draw');
  state=advanceAttack(state,i*5000+1300);
  expect(state.phase).toBe('flight');
  state=advanceAttack(state,i*5000+2300);
  expect(state.cover).toBe(Math.max(0,6-i));
  expect(state.hearts).toBe(Math.min(3,9-i));
  expect(state.impact.x).toBe([52,-12,-64,64,11,-52,0,0,0][i-1]);
  expect(state.impact.broken).toBe(i<=6);
 }
 expect(advanceAttack(state,50000)).toBe(state);
});
it('repairs cover and cancels a last-turn attack even with other contacts',()=>{
 const result=defend({...baseCamp,cover:1,steps:1,down:[1],wait:0,phase:'flight'},[{forest:true},{gift:true},{userId:'a'}]);
 expect(result).toMatchObject({bonus:30,next:{phase:'waiting',cover:2,hearts:3,steps:0,wave:1}});
 expect(defend(baseCamp,[{gift:true}]).next.cover).toBe(6);
});
it.each([[320,350],[320,430],[390,650],[430,780]])('can intercept from both sides on %i × %i',(width,height)=>{
 const size={width,height};
 for(const wave of [0,1])for(const steps of [3,2,1]){
  const target=forestTarget(size,{steps,wave});
  let hit=false;
  for(let y=15;y<=78&&!hit;y+=3)for(let x=0;x<=70&&!hit;x+=3){
   hit=snowVolley(size,{x:wave?-x:x,y},[target],0,snowPower(0),mirrorFor(size,wave)).hits.includes(target);
  }
  expect(hit).toBe(true);
 }
});

it('allows one mirror shot to stop the raider and score a player hit',()=>{
 const size={width:390,height:650};
 const raider=forestTarget(size,{wave:0,steps:3});
 const players=[195,320,60].map((x,i)=>({userId:String(i),radius:29,x,y:150}));
 const shot=snowVolley(size,{x:16,y:54},[raider,...players],0,snowPower(0),mirrorFor(size,0));
 expect(shot.hits).toEqual([raider,players[0]]);
});

it.each([[320,350],[390,650],[430,780]])('aims forward at every stage on a %i × %i field',(width,height)=>{
 const size={width,height};
 for(const wave of [0,1])for(const steps of [1,2,3]){
  const enemy=forestTarget(size,{steps,wave});
  const pull={x:Math.round((.5-enemy.x/width)*140),y:10+10*steps};
  const {frames,hits,end}=groundShot(size,pull,enemy,0,snowPower(0));
  expect(hits).toEqual([enemy]);
  expect(frames[0][0]).toMatchObject({x:width/2,y:height-108,scale:1});
  expect(frames.at(-1)[0].scale).toBeLessThan(.45);
  expect(frames.at(-1)[0].y).toBeCloseTo(end.y);
  expect(groundShot(size,{...pull,x:-pull.x},enemy,0,snowPower(0)).hits).toEqual([]);
 }
});

it('predicts contact at the moving creature, with a stationary reduced motion pose',()=>{
 const size={width:390,height:740},camp={wave:0,steps:1,since:1000};
 const target=forestTarget(size,camp);
 const before=forestPose(target,1000);
 expect(before.radius).toBeLessThan(target.radius);
 expect(forestPose(target,1950)).toBe(target);
 const still=forestTarget(size,camp,true);
 expect(forestPose(still,1000)).toBe(still);
 const pull={x:31,y:20};
 expect(groundShot(size,pull,target,1000,snowPower(3600)).hits).toHaveLength(0);
 expect(groundShot(size,pull,target,1900,snowPower(3600)).hits).toHaveLength(1);
});

it('spawns smaller packs and interrupts only the crawler that was hit',()=>{
 const size={width:390,height:650};
 const pair=advanceAttack(baseCamp,1);
 const two=forestPack(size,pair,true);
 expect(two).toHaveLength(2);
 const aiming=advanceAttack(pair,4);
 const interrupted=defend(aiming,[two[0]],5).next;
 expect(interrupted).toMatchObject({shooter:1,phase:'approach',charges:0});
 expect(forestPack(size,interrupted,true)).toEqual([two[1]]);
 expect(defend(aiming,[two[1]],5).next.phase).toBe('draw');
 const cleared=defend(interrupted,[two[1]],6).next;
 expect(cleared).toMatchObject({wave:1,boost:'Blast',charges:0,blast:true});
 const trio=advanceAttack(cleared,7);
 const three=forestPack(size,trio,true);
 expect(three).toHaveLength(3);
 expect(three[0].radius).toBeLessThan(two[0].radius);
 const turbo=defend(trio,three,8).next;
 expect(turbo).toMatchObject({wave:2,boost:'Turbo',charges:3});
 for(const wave of [2,3,6,12]){
  const four=forestPack(size,advanceAttack({...turbo,wave},9),true);
  expect(four).toHaveLength(4);
  expect(new Set(four.map(t=>t.x)).size).toBe(4);
 }
});
it('rotates fire, awards multi-kills and limits bonus weapons to three shots',()=>{
 let state=advanceAttack({...baseCamp,wave:1,charges:3,boost:'Blast'},0);
 for(let i=0;i<6;i++)state=advanceAttack(state,i+1);
 expect(state.shooter).toBe(2);
 const size={width:390,height:650};
 const pack=forestPack(size,state,true);
 const shot=groundShot(size,{x:0,y:25},pack,10,bonusPower(snowPower(0),state));
 expect(shot.hits).toHaveLength(3);
 expect(defend(state,shot.hits,12).bonus).toBe(90);
 const power={...snowPower(0),upgrade:1};
 state.boost='Turbo';
 for(let i=0;i<3;i++){
  expect(bonusPower(power,state).upgrade).toBe(3);
  expect(bonusPower(power,state).frameMs).toBeLessThan(power.frameMs);
  state=defend(state,[],i+20).next;
 }
 expect(bonusPower(power,state)).toBe(power);
});

it('locks a miss on draw and never damages the wall or player on a miss',()=>{
 for(const cover of [0,6]){
  const state=advanceAttack({...baseCamp,cover},1);
  const draw=advanceAttack(state,2,.85);
  expect(draw.aim.miss).toBe(true);
  const hit=advanceAttack(advanceAttack(draw,3,.1),4,.1);
  expect(hit).toMatchObject({cover,hearts:3,impact:{miss:true,x:draw.aim.x}});
  expect(advanceAttack({...state,steps:1},2,.65).aim.miss).toBeFalsy();
  expect(advanceAttack(state,2,.65).aim.miss).toBe(true);
 }
});
it('can shoot each box with a low pull and keep the upgrades through misses',()=>{
 const size={width:390,height:650};
 let state=baseCamp;
 for(const x of [55,-55]){
  const crate=supplyBox(size,state);
  const shot=groundShot(size,{x,y:18},[crate],0,bonusPower(snowPower(0),state));
  expect(shot.hits).toEqual([crate]);
  state=defend(state,shot.hits,1000).next;
  expect(supplyBox(size,state)).toBeNull();
  for(let i=0;i<5;i++)state=defend(state,[],2000+i).next;
  expect(bonusPower(snowPower(0),state).blast).toBe(x>0?88:116);
 }
 expect(supplyBox(size,state)).toBeNull();
 expect(bonusPower(snowPower(0),state).upgrade).toBe(1);
});

it('deals diminishing shock damage to nearby crawlers only once per shot',()=>{
 const pack=[25,62,100].map((x,id)=>({id,forest:true,x,y:0,radius:10}));
 const points=[{x:0,y:0},{x:-2,y:0}];
 const {damage}=shockwave(points,pack,[],snowPower(0),0);
 expect(damage[0]).toBeGreaterThan(damage[1]);
 expect(damage[0]).toBeLessThan(34);
 expect(damage[2]).toBeUndefined();
 expect(shockwave(points,pack,[pack[0]],snowPower(0),0).damage[0]).toBeUndefined();
 expect(shockwave(points,pack,[],snowPower(2900),0).damage[2]).toBeGreaterThan(0);
 expect(shockwave([],pack,[],snowPower(0),0).damage).toEqual({});
});
it('keeps partial damage through an attack and awards a kill only when health runs out',()=>{
 let state=advanceAttack({...baseCamp,down:[1]},0);
 for(let i=0;i<3;i++){
  const result=defend(state,[],100+i,{0:25});
  expect(result.bonus).toBe(0);
  state=advanceAttack(result.next,200+i,.1);
  expect(state.wounds[0].health).toBe(75-i*25);
 }
 const result=defend(state,[],400,{0:25});
 expect(result.bonus).toBe(30);
 expect(result.next).toMatchObject({wave:1,steps:0,wounds:{}});
});

it('improves long range aim by wave and corrects after a miss',()=>{
 const far={...baseCamp,phase:'approach',steps:3};
 expect(advanceAttack(far,0,.6).aim.miss).toBeFalsy();
 expect(advanceAttack({...far,wave:4},0,.72).aim.miss).toBeFalsy();
 const draw=advanceAttack(far,0,.98);
 const after=advanceAttack(advanceAttack(draw,1),2);
 expect(after.impact.miss).toBe(true);
 expect(advanceAttack(after,3,.99).aim.miss).toBeFalsy();
});

it('locks the target block through repair, and never redirects a duplicate hit',()=>{
 const start={...baseCamp,cover:2,steps:2};
 const aim=aimPoint(start,0);
 const repaired=defend(start,[{gift:true}],1).next;
 const impact=incomingDamage(repaired,aim,2);
 expect(impact.blocks).toEqual([0,2]);
 const again=incomingDamage({...repaired,...impact},aim,3);
 expect(again).toMatchObject({blocks:[0,2],cover:2,hearts:3,impact:{broken:false}});
 expect(incomingDamage({...start,cover:0},aim,4).hearts).toBe(3);
 expect(defend({...start,...impact},[{gift:true}],5).next.blocks).toEqual([0,1,2]);
});
it('uses the landing snapshot for kills and rejects recycled crawler IDs and splash',()=>{
 const size={width:390,height:650};
 const camp={...baseCamp,wave:1,steps:2,phase:'approach',wounds:{0:{health:1}},down:[1,2]};
 const [enemy]=forestPack(size,camp,true);
 const stale=resolveDefense(camp,0,size,true,[enemy],[enemy],snowPower(0),120);
 expect(stale.bonus).toBe(0);
 expect(stale.next.wounds).toEqual(camp.wounds);
 const hit=resolveDefense(camp,1,size,true,[enemy],[],snowPower(0),120);
 expect(hit.bonus).toBe(30);
 expect(hit.next).toMatchObject({wave:2,steps:0,boost:'Turbo',charges:3});
});

it('repairs one missing block without granting a weapon upgrade',()=>{
 const size={width:390,height:741};
 expect(repairBox(size,{...baseCamp,repairReady:true})).toBeNull();
 for(const crates of [0,1,2]){
  const camp={...baseCamp,crates,cover:3,repairReady:true};
  const pickup=repairBox(size,camp);
  expect(pickup.x).not.toBe(supplyBox(size,camp)?.x);
  const shot=groundShot(size,{x:pickup.x>195?-55:55,y:18},[pickup],0,snowPower(0));
  const {next,report}=defend(camp,shot.hits,500);
  expect(next).toMatchObject({cover:4,crates,repairReady:false});
  expect(report).toContain('Wall repaired');
  expect(repairBox(size,next)).toBeNull();
 }
});

it('uses the upgraded landing time for moving contacts and shock damage',()=>{
 const size={width:390,height:650};
 const power=bonusPower(snowPower(0),{charges:1,boost:'Turbo',crates:1});
 const {frames,end}=groundShot(size,{x:0,y:42},null,0,power);
 const at=(frames.length-1)*power.frameMs;
 const target={...end,id:0,steps:3,radius:12,since:at+1};
 expect(groundContacts(frames,[target],0,power)).toEqual([]);
 expect(shockwave([{...end,at}],[target],[],power,at+100).damage).toEqual({});
 expect(groundContacts(frames,[target],0,snowPower(0))).toEqual([target]);
 const near={...target,since:0,x:end.x+85};
 expect(groundContacts(frames,[near],0,power)).toEqual([]);
 expect(groundContacts(frames,[near],0,bonusPower(power,{blast:true}))).toEqual([near]);
});

it('measures each shard blast against its own phase and timestamps only the strongest wound',()=>{
 const size={width:390,height:650},camp={...baseCamp,steps:1,since:900};
 const pack=forestPack(size,camp,true);
 const earlier={...pack[0],x:290,y:135,radius:12};
 const result=resolveDefense(camp,0,size,true,[{x:305,y:135,at:500},{x:10,y:10,at:1050}],[],
  snowPower(0),1250,at=>at<900?[earlier]:pack);
 expect(result.next.wounds[0]).toMatchObject({at:500});
 expect(result.next.wounds[1]).toBeUndefined();
});
