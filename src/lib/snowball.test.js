import {expect,it} from 'vitest';
import {snowPath,snowPower,snowReward,mirrorFor,snowVolley,soloVolley} from './snowball.js';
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
it('rewards timed releases, with ordinary ice still available after the window',()=>{
 expect([0,1199,1200,1649,1650,5000].map(ms=>snowPower(ms).kind)).toEqual(['snow','snow','perfect','perfect','ice','ice']);
 expect(snowReward(snowPower(1200),0)).toEqual({points:30,multiplier:1,freeze:true});
 expect(snowReward(snowPower(1800),5)).toEqual({points:100,multiplier:5,freeze:false});
 expect(snowReward(snowPower(0),0).points).toBe(10);
});
it('makes ice shots wider and faster without changing their arc',()=>{
 const target={x:240,y:170,radius:29};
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
 expect(result).toMatchObject({blocked:1,completed:true,bonus:25,award:125,scored:[players[1]],shields:{a:1,b:3,c:2}});
});

it('blocks three successive shots before the next can score and re-arm the shield',()=>{
 const target={userId:'a'};
 let round=soloVolley([target],snowPower(0),0,{},1);
 expect(round.shields.a).toBe(3);
 for(const hp of [2,1,0]){
  round=soloVolley([target],snowPower(1800),0,round.shields,1);
  expect(round.shields.a??0).toBe(hp);
  expect(round.scored).toHaveLength(0);
  expect(round.completed).toBe(hp===0);
  expect(round.award).toBe(hp===0?40:0);
 }
 round=soloVolley([target],snowPower(0),0,round.shields,2);
 expect(round).toMatchObject({scored:[target],award:10,shields:{a:3}});
});
