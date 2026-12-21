import {expect,it} from 'vitest';
import {skyRoute,playerRoute,targetPosition,circuitMs,ballScale,chargedPull,snowPath,snowPower,snowReward,mirrorFor,shotHistory,validContacts,createVolley,snowVolley,soloVolley} from './snowball.js';
import {sendSnowball} from './notifications.js';
it.each([[320,430],[390,650],[430,780]])('can reach each target on a %i wide field',(width,height)=>{
 const targets=[1/6,1/2,5/6].map((part,i)=>({x:width*part,y:height*(i%2?.31:.19),radius:29}));
 for(const target of targets){
  const t=.85;
  const pull={x:(width/2-target.x)/(5*t),y:67*((height-108-target.y)/height+.42*t*t)/t};
  expect(pull.y).toBeLessThanOrEqual(78);
  expect(snowPath({width,height},pull,targets).hit).toBe(target);
 }
 expect(snowPath({width,height},{x:0,y:13},targets).hit).toBeNull();
});
it('reports cooldown and failed requests without claiming delivery',async()=>{
 expect(await sendSnowball('a',{rpc:async()=>({error:{code:'P0001'}})})).toBe('cooldown');
 expect(await sendSnowball('a',null)).toBe('offline');
});
it('checks the position at impact, including players crossing the flight path',()=>{
 const field={width:390,height:650};
 const pull={x:0,y:72};
 const player={x:195,y:170,radius:29,drift:75,bob:0,rate:1.5,phase:0};
 expect(snowPath(field,pull,[player],0).hit).toBeNull();
 expect(snowPath(field,pull,[player],1500).hit).toBe(player);
 expect(snowPath(field,pull,[{...player,drift:0}],0).hit).toBeTruthy();
});
it('never loses power on a longer hold',()=>{
 expect([0,999,1000,2399,2400,5000].map(ms=>snowPower(ms).kind)).toEqual(['snow','snow','ice','ice','perfect','perfect']);
 expect(snowReward(snowPower(2400),0)).toEqual({points:30,multiplier:1,freeze:true});
 expect(snowReward(snowPower(1800),5)).toEqual({points:100,multiplier:5,freeze:false});
 expect(snowReward(snowPower(0),0).points).toBe(10);
});
it('makes ice shots wider and faster without changing their arc',()=>{
 const target={x:235,y:170,radius:29};
 const field={width:390,height:650},pull={x:0,y:72};
 const regular=snowPath(field,pull,[target]);
 const icy=snowPath(field,pull,[target],0,snowPower(2000));
 expect(regular.hit).toBeNull();
 expect(icy.hit).toBe(target);
 expect(icy.points).toEqual(regular.points.slice(0,icy.points.length));
 expect(snowPower(2000).frameMs).toBeLessThan(snowPower(0).frameMs);
});

it.each([[320,460],[375,560],[430,795]])('splits a centred throw across three distinct lanes at %i × %i',(width,height)=>{
 const size={width,height},power=snowPower(0),mirror=mirrorFor(size,0);
 const players=['a','b','c'].map((userId,i)=>({userId,radius:29,x:width*(i+.5)/3,y:Math.min(210,height*(i%2?.32:.20))}));
 const {frames,hits,splitAt}=snowVolley(size,{x:0,y:67},players,0,power,mirror);
 expect(splitAt).toBeGreaterThan(0);
 expect(frames[splitAt]).toHaveLength(3);
 expect(hits.map(p=>p.userId).sort()).toEqual(['a','b','c']);
 const result=soloVolley(hits,power,0,{},0);
 expect(result).toMatchObject({completed:true,bonus:60,award:130,multiplier:1});
 const ordinary=snowVolley(size,{x:0,y:67},players,0,power,null);
 expect(ordinary.hits).toEqual([players[1]]);
 expect(ordinary.splitAt).toBe(-1);
 const weak=snowVolley(size,{x:0,y:13},players,0,power,mirror);
 expect(weak.splitAt).toBe(-1);
 const duel=[{x:width/2,y:height*.2,radius:29,userId:'a'},{x:width*.31,y:Math.max(26,height*.06),radius:17,gift:true}];
 expect(snowVolley(size,{x:0,y:67},duel,0,power,mirror).hits).toHaveLength(2);
});
it('each target absorbs at most one shard, even if several paths cross it',()=>{
 const size={width:375,height:550};
 const target={x:187.5,y:180,radius:85,userId:'a'};
 const {hits,splitAt}=snowVolley(size,{x:0,y:67},[target],0,snowPower(1600),mirrorFor(size,0));
 expect(splitAt).toBeGreaterThan(0);
 expect(hits).toEqual([target]);
 expect(soloVolley(hits,snowPower(2000),0,{a:1},1)).toMatchObject({blocked:1,scored:[],award:40,completed:true,shields:{}});
});
it('counts only clean hits toward a combo and a gift chips existing shields once per volley',()=>{
 const players=[{userId:'a'},{userId:'b'},{gift:true}];
 const result=soloVolley(players,snowPower(0),0,{a:2,c:3},2);
 expect(result).toMatchObject({blocked:1,completed:true,bonus:25,award:125,scored:[players[1]],shields:{a:1,c:2}});
});

it('blocks three shots and leaves a broken shield down',()=>{
 const target={userId:'a'};
 let round={shields:{a:3}};
 expect(round.shields.a).toBe(3);
 for(const hp of [2,1,0]){
  round=soloVolley([target],snowPower(0),0,round.shields,1);
  expect(round.shields.a??0).toBe(hp);
  expect(round.scored).toHaveLength(0);
  expect(round.completed).toBe(false);
  expect(round.award).toBe(0);
 }
 round=soloVolley([target],snowPower(0),0,round.shields,2);
 expect(round).toMatchObject({scored:[target],award:10,shields:{}});
});

it.each([[0,1],[2000,2],[2500,3]])('applies charge at %i ms to the front or rear, never both',(ms,damage)=>{
 const t={userId:'a'},power=snowPower(ms);
 const front=soloVolley([t],power,0,{a:3},1,{a:6});
 expect(front.shields.a??0).toBe(3-damage);
 expect(front.life.a).toBe(6);
 const rear=soloVolley([t],power,0,{a:3},1,{a:6},true);
 expect(rear.shields.a).toBe(3);
 expect(rear.life.a).toBe(6-damage);
 expect(soloVolley([t],power,0,{},1,{a:6}).life.a).toBe(6-damage);
 const out=soloVolley([t],power,0,{a:1},1,{a:1},true);
 expect(out.life.a).toBe(0);
 expect(out.shields).toEqual({});
 expect(soloVolley([t],power,0,{},1,out.life).award).toBe(0);
});

it.each([[320,420],[375,535],[390,620],[430,790]])('direct shots, gifts and falling shots are reachable at %i × %i',(width,height)=>{
 const size={width,height},pull={x:0,y:78},power=snowPower(0);
 const players=[0,1,2].map(i=>({...playerRoute(size,i,3,true),hp:3}));
 const gift={gift:true,x:width*.31,y:Math.max(26,height*.06),radius:22};
 const front=snowVolley(size,pull,players,0,power,null);
 expect(front.hits).toEqual([players[1]]);
 expect(front.fromAbove).toBe(false);
 expect(front.frames.at(-1)[0].y).toBeGreaterThan(players[1].y);
 const straight=snowPath(size,pull,[]).points;
 expect(straight.every(p=>p.x===width/2)).toBe(true);
 const peak=Math.min(...straight.map(p=>p.y));
 expect(peak).toBeCloseTo(14,0);
 expect(ballScale(peak,height)).toBeLessThan(.5);
 expect(ballScale(straight.at(-1).y,height)).toBe(1);
 const shots=Array.from({length:100},(_,i)=>snowPath(size,{x:i/4,y:78},[...players,gift]));
 expect(shots.some(s=>s.hit===gift)).toBe(true);
 const drop=Array.from({length:100},(_,i)=>snowPath(size,{x:-i/4,y:78},players)).find(s=>s.fromAbove);
 expect(drop).toBeDefined();
 expect(drop.points.at(-1).y).toBeGreaterThan(drop.points.at(-2).y);
 expect(drop.points.at(-1).y).toBeLessThan(drop.hit.y);
 expect(snowPath(size,pull,[{...players[1],life:0}]).hit).toBeNull();
});

it('increases speed up to full charge without losing gold damage',()=>{
 const shots=[0,500,1000,2000,2400,3600,8000].map(snowPower);
 expect(shots.map(p=>p.points)).toEqual([10,10,20,20,30,30,30]);
 expect(shots.map(p=>p.frameMs)).toEqual(shots.map(p=>p.frameMs).sort((a,b)=>b-a));
 expect(shots.at(-1)).toEqual(shots.at(-2));
});

it('wobbles the actual trajectory more over time and preserves pull strength',()=>{
 const pull={x:0,y:78};
 const peak=(start,reduce=false)=>Math.max(...Array.from({length:100},(_,i)=>Math.abs(chargedPull(pull,start+i*10,reduce).x)));
 expect(chargedPull(pull,450)).toBe(pull);
 expect(peak(500)).toBeLessThan(peak(1800));
 expect(peak(1800)).toBeLessThan(peak(3600));
 expect(peak(3600,true)).toBe(0);
 const aimed=chargedPull(pull,3900);
 expect(aimed.y).toBe(pull.y);
 const size={width:375,height:560};
 const guide=snowPath(size,aimed,[]).points;
 const shot=snowVolley(size,aimed,[],0,snowPower(3900),null);
 expect(shot.frames.flat()).toEqual(guide);
 expect(guide.at(-1).x).not.toBe(size.width/2);
});

it.each([[320,465],[375,564],[390,620],[430,829]])('shares both sides and the centre evenly without stacking players at %i × %i',(width,height)=>{
 for(const count of [1,2,3]){
  const routes=Array.from({length:count},(_,i)=>playerRoute({width,height},i,count));
  const samples=routes.map(route=>Array.from({length:240},(_,i)=>targetPosition(route,i*circuitMs/240)));
  const exposure=samples.map(points=>points.filter(p=>Math.abs(p.x-width/2)<36).length);
  expect(new Set(exposure).size).toBe(1);
  for(const [i,points] of samples.entries()){
   expect(Math.min(...points.map(p=>p.x))).toBeLessThan(width*.25);
   expect(Math.max(...points.map(p=>p.x))).toBeGreaterThan(width*.75);
   expect(points.every(p=>p.x>=42&&p.x<=width-42&&p.y>=75&&p.y+65<height-108)).toBe(true);
   for(const other of samples.slice(i+1)){
    expect(Math.min(...points.map((p,k)=>Math.hypot(p.x-other[k].x,p.y-other[k].y)))).toBeGreaterThan(90);
   }
  }
 }
});

it('keeps reduced motion targets still until the turn changes, and freezes the exact moving position',()=>{
 const size={width:390,height:620};
 const slots=[0,1,2].map(turn=>playerRoute(size,1,3,true,turn));
 expect(new Set(slots.map(t=>t.x)).size).toBe(3);
 expect(targetPosition(slots[0],5000)).toBe(slots[0]);
 const route=playerRoute(size,1,3);
 const frozen={...route,...targetPosition(route,2100),drift:0};
 expect(targetPosition(frozen,6100)).toMatchObject(targetPosition(route,2100));
});

it('rotates slots between shots when the field is too short for crossing paths',()=>{
 const size={width:667,height:270};
 for(const turn of [0,1,2]){
  const players=[0,1,2].map(i=>playerRoute(size,i,3,false,turn));
  expect(new Set(players.map(t=>t.x)).size).toBe(3);
  expect(players.every(t=>targetPosition(t,3000)===t)).toBe(true);
 }
});

it.each([[320,465],[375,564],[390,620],[390,741],[430,829]])('keeps solo bubbles and labels above emerging crawlers at %i × %i',(width,height)=>{
 for(const still of [true,false]){
  const routes=[0,1,2].map(i=>skyRoute({width,height},i,3,still,0));
  for(let ms=0;ms<circuitMs;ms+=100){
   const positions=routes.map(route=>targetPosition(route,ms));
   for(const [i,p] of positions.entries()){
    expect(p.y+72).toBeLessThan(height*.414-20);
    for(const other of positions.slice(i+1)){
     expect(Math.hypot(p.x-other.x,p.y-other.y)).toBeGreaterThan(88);
    }
   }
  }
 }
});

it('checks live contacts across skipped frames and ignores targets that left the arc',()=>{
 const size={width:390,height:650},pull={x:0,y:75},power=snowPower(0);
 const point=snowPath(size,pull,[]).points[30];
 const target={...point,id:1,forest:true,radius:2};
 const incoming=createVolley(size,pull,100,power);
 expect(incoming(25,[]).hits).toEqual([]);
 const shot=incoming(40,[target]);
 expect(shot.hits).toEqual([target]);
 expect(shot.impacts[0].at).toBe(100+(shot.frames.length-1)*power.frameMs);
 const outgoing=createVolley(size,pull,100,power);
 outgoing(25,[target]);
 expect(outgoing(Infinity,[{...target,x:10}]).hits).toEqual([]);
});

it('samples the scene at each skipped physics step across movement transitions',()=>{
 const size={width:390,height:650},pull={x:0,y:75},power=snowPower(0);
 const point=snowPath(size,pull,[]).points[30];
 const enemy={...point,forest:true,id:1,radius:3},away={...enemy,x:10};
 const history=shotHistory([away]);
 history.record(26*power.frameMs,[enemy]);
 history.record(35*power.frameMs,[away]);
 const delayed=createVolley(size,pull,0,power)(50,history.at);
 expect(delayed.hits).toEqual([enemy]);
 expect(delayed.impacts[0].at).toBeLessThan(35*power.frameMs);
 const entering=shotHistory([away]);
 entering.record(35*power.frameMs,[enemy]);
 expect(createVolley(size,pull,0,power)(50,entering.at).hits).toEqual([]);
});

it('keeps mirror contacts by identity through movement and drops departed or eliminated opponents',()=>{
 const size={width:390,height:650},power=snowPower(0),mirror=mirrorFor(size,0);
 const players=['a','b','c'].map((userId,i)=>({userId,x:65+i*130,y:130,radius:29,life:3}));
 const step=createVolley(size,{x:0,y:67},0,power,mirror);
 const first=step(35,players);
 expect(first.splitAt).toBeGreaterThan(0);
 const moved=players.map(p=>({...p,x:p.x+2}));
 const volley=step(Infinity,moved);
 expect(volley.hits.map(p=>p.userId).sort()).toEqual(['a','b','c']);
 const remaining=validContacts(volley.hits,[{...moved[0],x:90},{...moved[1],life:0}]);
 expect(remaining.map(p=>p.userId)).toEqual(['a']);
 expect(soloVolley(remaining,power,0,{},0).award).toBe(10);
});
