import {expect,it} from 'vitest';
import {
 VIEW,pointerPull,screenToField,pouchPoint,stampMark,MAX_MARKS,createFx,applyEvents,advanceFx,drawScene,drawEnemy,drawObject,drawAim,drawFx,shotTrail,
 drawProjectile,shotLook,CLASSIC_PULL,descendingCrossing,
} from './frostSiegeView.js';
import {aimPath,createRun,fire,tick} from './frostSiegeEngine.js';
import {ENEMIES,FIELD,LANES,SLING_ORIGIN,STOP_Y,SUPPLIES,OVERCHARGE} from './frostSiegeDefs.js';

// Records every draw call so tests can assert both "it did not throw" and "it
// actually drew the thing".
function recorder(){
 const calls=[];
 const gradient={addColorStop(){}};
 const ctx={
  fillStyle:'',strokeStyle:'',lineWidth:1,lineCap:'',lineJoin:'',globalAlpha:1,font:'',
  textAlign:'',textBaseline:'',
  save(){calls.push(['save']);},
  restore(){calls.push(['restore']);},
  scale(x,y){calls.push(['scale',x,y]);},
  quadraticCurveTo(...args){calls.push(['quadraticCurveTo',...args]);},
  translate(x,y){calls.push(['translate',x,y]);},
  beginPath(){calls.push(['beginPath']);},
  closePath(){calls.push(['closePath']);},
  moveTo(x,y){calls.push(['moveTo',x,y]);},
  lineTo(x,y){calls.push(['lineTo',x,y]);},
  arc(x,y,r){calls.push(['arc',x,y,r]);},
  ellipse(x,y,rx,ry){calls.push(['ellipse',x,y,rx,ry]);},
  rect(x,y,w,h){calls.push(['rect',x,y,w,h]);},
  roundRect(x,y,w,h){calls.push(['roundRect',x,y,w,h]);},
  fill(){calls.push(['fill']);},
  stroke(){calls.push(['stroke']);},
  fillRect(x,y,w,h){calls.push(['fillRect',x,y,w,h]);},
  strokeRect(x,y,w,h){calls.push(['strokeRect',x,y,w,h]);},
  setLineDash(parts){calls.push(['setLineDash',parts]);},
  clip(){calls.push(['clip']);},
  fillText(text,x,y){calls.push(['fillText',text,x,y]);},
  drawImage(image,x,y,w,h){calls.push(['drawImage',image,x,y,w,h]);},
  createLinearGradient(){return gradient;},
  createRadialGradient(){return gradient;},
 };
 return {ctx,calls,count:(name)=>calls.filter(call=>call[0]===name).length};
}

function enemy(overrides){
 const def=ENEMIES[overrides.type]||ENEMIES.spider;
 return {
  id:1,type:def.id,def,kind:'enemy',name:def.name,x:120,y:180,radius:def.radius,
  hp:def.hp,maxHp:def.hp,armour:def.armour||0,maxArmour:def.armour||0,
  frozenUntil:0,state:'approach',strikeAt:0,armingUntil:0,bobPhase:.4,dropAt:0,dropMs:def.fallMs||0,
  ...overrides,
 };
}

function fakeState(){
 return {
  time:4000,cover:4,weapon:'slingshot',weaponDef:{id:'slingshot',kind:'charge',charge:true,tint:'#9fe8ff'},
  hazard:{type:'avalanche',phase:'warn',lane:2,activeAt:9000},
  enemies:[
   enemy({id:1,type:'spider'}),
   enemy({id:2,type:'stalker',state:'windup',strikeAt:4300}),
   enemy({id:3,type:'armoured'}),
   enemy({id:4,type:'bomber',state:'arming',armingUntil:4500}),
   enemy({id:5,type:'brute'}),
   enemy({id:6,type:'sniper',state:'windup',strikeAt:4400}),
   enemy({id:7,type:'saucer',state:'windup',strikeAt:4600}),
   enemy({id:8,type:'drone'}),
   enemy({id:9,type:'meteor',dropAt:5200,dropMs:3000,x:LANES[1],y:60}),
   enemy({id:10,type:'meteor',dropAt:3000,dropMs:3000,x:LANES[3],y:200}),
   enemy({id:11,type:'spider',kind:'boss',radius:36,hp:20,maxHp:36,armour:8,maxArmour:8,state:'windup',strikeAt:4700}),
   enemy({id:12,type:'spider',frozenUntil:6000,hp:1}),
  ],
  objects:[
   {kind:'crate',id:20,x:LANES[0],y:200,radius:20,spawnedAt:3000,expiresAt:6000},
   {kind:'plug',id:21,x:LANES[2],y:92,radius:20,hp:2,maxHp:4},
   {kind:'bomb',id:22,x:150,y:120,startX:150,startY:120,targetX:180,targetY:STOP_Y+52,dropAt:3400,fallMs:2600,radius:15},
   {kind:'bolt',id:23,x:210,y:140,startX:210,startY:140,targetX:210,targetY:STOP_Y+52,dropAt:3000,launchAt:5500,travelMs:640,radius:12},
   {kind:'bolt',id:24,x:250,y:260,startX:250,startY:260,targetX:230,targetY:STOP_Y+52,dropAt:2000,launchAt:2200,travelMs:640,radius:12},
   {kind:'bonus',id:25,x:300,y:150,baseY:150,name:'Mum',radius:15},
  ],
 };
}

it('renders every enemy, object and hazard shape from primitives without art',()=>{
 const {ctx,calls}=recorder();
 const state=fakeState();
 drawScene(ctx,state,{sprites:{},pull:{x:8,y:90},heldMs:1500,fx:createFx()});
 expect(calls.length).toBeGreaterThan(400);
 // Ground markers and frozen rings are ellipses/arcs wider than a plain enemy blob.
 expect(calls.some(call=>call[0]==='ellipse'&&call[3]>20)).toBe(true);
 // Blizzard branches, empty fields and missing optional fields stay safe.
 drawScene(ctx,{...state,hazard:{type:'blizzard',phase:'active',wind:1},enemies:[],objects:[]},{sprites:{}});
 drawScene(ctx,{...state,hazard:{type:'blizzard',phase:'warn',wind:-1}},{sprites:{}});
 drawScene(ctx,{...state,hazard:{type:'avalanche',phase:'x',lane:0},objects:[]},{sprites:{}});
 expect(ctx.globalAlpha).toBe(1);
});

it('uses loaded sprites in place of the vector fallbacks, keeping their aspect',()=>{
 const {ctx,calls}=recorder();
 const art={naturalWidth:512,naturalHeight:512};
 const sprites={background:art,crate:art,ice:art,slab:art,fork:art,explorer:art};
 const state=fakeState();
 state.time=5200;
 drawScene(ctx,state,{sprites});
 // background + crate + plug + fork + explorer
 expect(calls.filter(call=>call[0]==='drawImage').length).toBeGreaterThanOrEqual(5);
 const crate=calls.find(call=>call[0]==='drawImage'&&call[1]===sprites.crate);
 expect(Math.abs(crate[4]-crate[5])).toBeLessThan(1e-6);
});

it('never throws while rendering a real engine run tick by tick',()=>{
 const {ctx}=recorder();
 const state=createRun({level:7,weapon:'slingshot',seed:99,people:[{userId:'a',name:'Ada'}]});
 const fx=createFx();
 let seen=0;
 for(let step=0;step<260;step+=1){
  tick(state,40);
  const fresh=state.events.filter(event=>event.id>seen);
  if(fresh.length)seen=Math.max(...fresh.map(event=>event.id));
  applyEvents(fx,fresh);
  advanceFx(fx,40);
  drawScene(ctx,state,{fx,pull:step%7===0?{x:-10,y:70}:null,heldMs:step*20});
 }
 expect(VIEW).toEqual({width:FIELD.width,height:FIELD.height});
 expect(ctx.globalAlpha).toBe(1);
});

it('maps every engine event the player can see onto some effect',()=>{
 const events=[
  {type:'hit',x:100,y:200,score:25,crit:true},
  {type:'hit',x:100,y:200,blocked:true,score:0},
  {type:'kill',x:100,y:200,points:25,boss:false,frozen:true},
  {type:'kill',x:100,y:200,points:500,boss:true},
  {type:'bossDown',x:180,y:220,name:'Glacier Brute'},
  {type:'bossSpawn',x:180,y:120,name:'Frost Warden',title:'Keeper'},
  {type:'bossPhase',x:180,y:220,phase:2},
  {type:'miss'},
  {type:'damage',amount:1,lost:1,absorbed:0},
  {type:'strike',x:90,y:STOP_Y},
  {type:'bomberBlast',x:90,y:STOP_Y},
  {type:'bombBlast',x:90,y:STOP_Y,radius:78,intercepted:true,points:60},
  {type:'meteorImpact',x:LANES[1],y:STOP_Y},
  {type:'crate',x:80,y:150,label:'Ammo',score:40,color:'#9ff0ff'},
  {type:'crateSpawn',x:80,y:150},
  {type:'crateLost',x:80,y:150},
  {type:'supply',supply:'shield',x:80,y:150,label:'Shield Repair',color:'#7dffb2',score:80,effect:'repaired',cover:3},
  {type:'supply',supply:'overcharge',x:80,y:150,label:'Overcharge',color:'#ffd76a',score:100,effect:'overcharged'},
  {type:'supplySpawn',supply:'nuke',x:80,y:150,label:'Frost Nuke',color:'#ffe27a'},
  {type:'supplyLost',reason:'nuke',supply:'shield',x:80,y:150},
  {type:'bonus',x:60,y:120,name:'Ada',score:120},
  {type:'bonusSpawn',x:60,y:120,name:'Ada'},
  {type:'bonusLost',x:60,y:120,name:'Ada'},
  {type:'frozen',x:120,y:200},
  {type:'armourBroken',x:120,y:200},
  {type:'boltDown',x:120,y:200,score:15},
  {type:'plugHit',x:120,y:92,hp:1,maxHp:4},
  {type:'avalancheStopped',x:120,y:92,points:200},
  {type:'avalanche',x:120,y:STOP_Y,damage:2},
  {type:'nuke',x:180,y:200},
  {type:'hazard',hazard:'blizzard',stage:'warning'},
  {type:'hazard',hazard:'avalanche',stage:'warning',x:120,y:92},
  {type:'waveStart',wave:2},
  {type:'waveStart',wave:5,boss:true,bossName:'Frost Warden'},
  {type:'waveClear',bonus:40},
  {type:'ammoDrop',kind:'rounds',amount:2},
  {type:'resupply',kind:'rounds',amount:6},
  {type:'reload',until:5000},
  {type:'reloaded',magazine:8,reserve:10},
  {type:'overheat',until:6000},
  {type:'vented'},
  {type:'end',outcome:'victory'},
 ];
 for(const event of events){
  const single=createFx();
  applyEvents(single,[event]);
  const touched=single.particles.length+single.floaters.length+single.rings.length+single.shake+single.flash;
  expect(touched,event.type).toBeGreaterThan(0);
 }
 const fx=createFx();
 applyEvents(fx,[null,undefined,'x',42,{type:'enemyWindup'},{type:'summon'},{type:'impact'},{type:'meteorSpawn'},{type:'enemyHit'}]);
 applyEvents(fx,'nope');
 expect(fx.particles.length+fx.floaters.length+fx.rings.length).toBe(0);
});

it('caps particles and ages every effect out on a bounded time step',()=>{
 const fx=createFx();
 for(let index=0;index<60;index+=1)applyEvents(fx,[{type:'nuke',x:180,y:200}]);
 expect(fx.particles.length).toBeLessThanOrEqual(260);
 expect(fx.particles.length).toBeGreaterThan(0);
 for(let frame=0;frame<120;frame+=1)advanceFx(fx,50);
 expect(fx.particles.length).toBe(0);
 expect(fx.rings.length).toBe(0);
 expect(fx.floaters.length).toBe(0);
 expect(fx.shake).toBe(0);
 expect(fx.flash).toBe(0);
 // A long frame is clamped, so a particle never teleports across the field.
 const slow=createFx();
 applyEvents(slow,[{type:'kill',x:100,y:200,points:25}]);
 const start=slow.particles.map(particle=>particle.y);
 advanceFx(slow,4000);
 expect(slow.particles.length).toBe(0);
 expect(start.length).toBeGreaterThan(0);
 const capped=createFx();
 applyEvents(capped,[{type:'kill',x:100,y:200,points:25}]);
 const origin=capped.particles.map(particle=>particle.y);
 advanceFx(capped,80);
 expect(capped.particles.every((particle,index)=>Math.abs(particle.y-origin[index])<40)).toBe(true);
});

it('turns pointer drags into bounded pulls and draws the engine aim path',()=>{
 expect(pointerPull(0,0)).toEqual({x:0,y:0});
 expect(pointerPull(999,999)).toEqual({x:52,y:150});
 expect(pointerPull(-999,-999)).toEqual({x:-52,y:0});
 expect(pointerPull(60,120,2)).toEqual({x:30,y:60});
 expect(pointerPull(60,120,0)).toEqual({x:52,y:120});

 const {ctx,calls}=recorder();
 const state=fakeState();
 expect(drawAim(ctx,state,null)).toBe(false);
 expect(drawAim(ctx,state,{x:0,y:5})).toBe(false);
 expect(drawAim(ctx,state,{x:-12,y:80},1200)).toBe(true);
 expect(calls.some(call=>call[0]==='moveTo')).toBe(true);
 expect(calls.some(call=>call[0]==='lineTo')).toBe(true);
 expect(calls.some(call=>call[0]==='setLineDash')).toBe(true);
});

it('maps touches through the same fit and offset the frame was drawn with',()=>{
 // iPhone 13 Pro Max canvas box: 428 wide, 700 tall, centred field.
 const large={scale:428/360,ox:0,oy:(700-520*(428/360))/2};
 const rect={left:0,top:118};
 const point=screenToField(214,468,rect,large);
 expect(point.x).toBeCloseTo((214-0)/large.scale,4);
 expect(point.y).toBeCloseTo((468-118-large.oy)/large.scale,4);
 // iPhone SE: narrower field with side margins.
 const small={scale:493/520,ox:(375-360*(493/520))/2,oy:0};
 const edge=screenToField(375,600,{left:0,top:62},small);
 expect(edge.x).toBeCloseTo((375-small.ox)/small.scale,4);
 expect(edge.y).toBeCloseTo((600-62)/small.scale,4);
 // The pouch stops at the same draw radius the arc saturates at.
 const far=pouchPoint({x:0,y:150});
 expect(far.x).toBeCloseTo(SLING_ORIGIN.x,6);
 expect(far.y-SLING_ORIGIN.y).toBeCloseTo(78,6);
 const sideways=pouchPoint({x:78,y:0});
 expect(sideways.x-SLING_ORIGIN.x).toBeCloseTo(78,6);
 expect(sideways.y).toBeCloseTo(SLING_ORIGIN.y,6);
});

it('draws a reticle for direct fire and shows the fan and blast areas',()=>{
 const {ctx,calls}=recorder();
 const rifle={...fakeState(),weaponDef:{id:'rifle',kind:'rounds',charge:false,tint:'#8fe9ff'}};
 expect(drawAim(ctx,rifle,{direct:true,x:120,y:180})).toBe(true);
 expect(calls.some(call=>call[0]==='lineTo')).toBe(true);
 expect(calls.filter(call=>call[0]==='stroke').length).toBeGreaterThanOrEqual(2);
 const cryo={...fakeState(),weaponDef:{id:'cryo',kind:'freeze',charge:false,tint:'#a9f7ff',freezeRadius:98}};
 const before=calls.length;
 expect(drawAim(ctx,cryo,{direct:true,x:120,y:180})).toBe(true);
 // The freeze blast ring sits at the aim point.
 expect(calls.slice(before).some(call=>call[0]==='arc'&&call[3]===98)).toBe(true);
 const breaker={...fakeState(),weaponDef:{id:'breaker',kind:'fan',charge:false,tint:'#b8f4ff',shards:3,spread:12}};
 const start=calls.length;
 expect(drawAim(ctx,breaker,{direct:true,x:120,y:180})).toBe(true);
 expect(calls.slice(start).filter(call=>call[0]==='lineTo').length).toBeGreaterThanOrEqual(4);
});

it('leaves persistent craters, splats and debris that outlast the effects',()=>{
 const fx=createFx();
 applyEvents(fx,[
  {type:'bombBlast',x:120,y:240,radius:78,intercepted:false},
  {type:'meteorImpact',x:200,y:260},
  {type:'kill',x:90,y:200,points:25},
  {type:'hit',x:100,y:210,score:25,crit:true},
  {type:'strike',x:150,y:STOP_Y},
 ]);
 const kinds=fx.marks.map(mark=>mark.type);
 expect(kinds).toContain('crater');
 expect(kinds).toContain('splat');
 expect(kinds).toContain('debris');
 expect(kinds).toContain('ice');
 for(let frame=0;frame<200;frame+=1)advanceFx(fx,50);
 // Everything transient expires, but the battlefield keeps its scars.
 expect(fx.particles.length).toBe(0);
 expect(fx.rings.length).toBe(0);
 expect(fx.marks.length).toBeGreaterThan(3);
 // Long runs stay bounded.
 for(let index=0;index<400;index+=1)stampMark(fx,'crater',10+index%300,100+index%200,{r:20});
 expect(fx.marks.length).toBeLessThanOrEqual(MAX_MARKS);
 const {ctx}=recorder();
 expect(()=>drawScene(ctx,{...fakeState(),enemies:[],objects:[]},{fx})).not.toThrow();
});

it('marks the snow behind walking enemies without redrawing the whole trail',()=>{
 const fx=createFx();
 const state=fakeState();
 const walker=state.enemies.find(enemy=>enemy.type==='spider');
 walker.foot=300;walker.radius=18;
 const {ctx}=recorder();
 drawScene(ctx,state,{fx});
 const first=fx.marks.length;
 expect(first).toBeGreaterThan(0);
 expect(fx.marks.every(mark=>mark.type==='scuff')).toBe(true);
 // A big jump in position adds one mark, not one per frame.
 walker.foot=340;
 drawScene(ctx,state,{fx});
 expect(fx.marks.length).toBe(first+1);
 drawScene(ctx,state,{fx});
 expect(fx.marks.length).toBe(first+1);
});

it('keeps trails, enemy and object drawing safe on their own',()=>{
 const {ctx,calls}=recorder();
 const fx=createFx();
 shotTrail(fx,[{x:1,y:1}]);
 shotTrail(fx,null);
 shotTrail(fx,[{x:0,y:0},{x:1,y:1},{x:2,y:4}],{color:'#ffe27a'});
 expect(fx.trails.length).toBe(1);
 drawFx(ctx,fx);
 expect(calls.some(call=>call[0]==='stroke')).toBe(true);
 advanceFx(fx,9999);
 expect(fx.trails.length).toBe(0);

 const state=fakeState();
 for(const item of state.enemies)expect(()=>drawEnemy(ctx,item,state.time)).not.toThrow();
 for(const item of state.objects)expect(()=>drawObject(ctx,item,state.time,{})).not.toThrow();
 // A state without the optional bookkeeping fields still renders.
 expect(()=>drawScene(ctx,{time:1200,cover:0,weapon:'rifle',weaponDef:{id:'rifle',kind:'rounds'},enemies:[],objects:[]},{})).not.toThrow();
 drawFx(ctx,null);
 expect(()=>drawObject(ctx,{kind:'mystery',x:1,y:2},0,{})).not.toThrow();
});

it('rules v5: bounds the classic pouch draw and marks where a lob drops through',()=>{
 // The pouch is the shot: the drag is clamped to the sling's own draw.
 expect(pointerPull(999,999,1,CLASSIC_PULL)).toEqual({x:70,y:78});
 expect(pointerPull(-999,-999,1,CLASSIC_PULL)).toEqual({x:-70,y:0});
 expect(pointerPull(40,60,1,CLASSIC_PULL)).toEqual({x:40,y:60});
 expect(pointerPull(40,60,2,CLASSIC_PULL)).toEqual({x:20,y:30});
 expect(pouchPoint({x:0,y:78},5)).toEqual({x:SLING_ORIGIN.x,y:SLING_ORIGIN.y+78});
 expect(pouchPoint({x:90,y:120},5)).toEqual({x:SLING_ORIGIN.x+70,y:SLING_ORIGIN.y+78});
 expect(pouchPoint({x:-30,y:40},5)).toEqual({x:SLING_ORIGIN.x-30,y:SLING_ORIGIN.y+40});
 // A v5 aim guide shows the drop point of a high arc through the enemy line.
 const {ctx,calls}=recorder();
 const state={...fakeState(),version:5,time:0};
 expect(drawAim(ctx,state,{x:0,y:6})).toBe(false);
 expect(drawAim(ctx,state,{x:0,y:78},0)).toBe(true);
 expect(calls.some(call=>call[0]==='ellipse')).toBe(true);
 const {points}=aimPath(state,{x:4,y:74},0);
 const drop=descendingCrossing(points,STOP_Y-4);
 expect(drop).toBeTruthy();
 expect(drop.y).toBeGreaterThanOrEqual(STOP_Y-4);
 const rising=points.findIndex(point=>point.y<drop.y-30);
 expect(rising).toBeGreaterThan(-1);
 expect(descendingCrossing(points,1e6)).toBe(null);
 expect(descendingCrossing(null,STOP_Y)).toBe(null);
});

it('rules v5: draws friend bubbles with their shield, charge ring and knockout',()=>{
 const {ctx,calls,count}=recorder();
 const friend={
  kind:'friend',id:40,name:'Ada',userId:'u-ada',x:150,y:160,radius:18,hp:2,maxHp:2,shield:2,maxShield:2,
  windupUntil:0,chargeAt:0,shieldHitAt:0,down:false,
 };
 drawObject(ctx,friend,1000,{});
 expect(count('arc')).toBeGreaterThan(3);
 expect(calls.some(call=>call[0]==='fillText'&&call[1]==='A')).toBe(true);
 // A charging bubble fills a ring over the whole six-second wind-up.
 const quiet=count('arc');
 drawObject(ctx,{...friend,chargeAt:1000,windupUntil:7000},4000,{});
 expect(count('arc')).toBeGreaterThan(quiet+1);
 // A knocked-out bubble shows a respawn countdown instead of the avatar.
 const down=recorder();
 drawObject(down.ctx,{...friend,down:true,downAt:1000,respawnAt:10000},4000,{});
 expect(down.count('fillText')).toBe(1);
 expect(down.ctx.globalAlpha).toBe(1);
});

it('rules v6: draws every supply with its own emblem, ring and parachute',()=>{
 for(const id of Object.keys(SUPPLIES)){
  const def=SUPPLIES[id];
  const {ctx,count}=recorder();
  const supply={kind:'crate',supply:id,x:150,y:240,radius:def.radius,foot:270,depth:.5,
   spawnedAt:1000,landAt:1000,expiresAt:16000};
  drawObject(ctx,supply,4000,{});
  // Halo, container body and the countdown ring around the crate.
  expect(count('arc'),id).toBeGreaterThanOrEqual(3);
  expect(count('fill'),id).toBeGreaterThanOrEqual(2);
  expect(ctx.globalAlpha,id).toBe(1);
 }
 // A falling supply shows lines and a canopy above the container.
 const gliding=recorder();
 drawObject(gliding.ctx,{kind:'crate',supply:'nuke',x:150,y:80,radius:SUPPLIES.nuke.radius,foot:300,falling:true,dropTo:260,
  spawnedAt:1000,landAt:3400,expiresAt:18000},2000,{});
 expect(gliding.count('lineTo')).toBeGreaterThanOrEqual(2);
 // Old rules crates still draw as crates without a supply id.
 const legacy=recorder();
 drawObject(legacy.ctx,{kind:'crate',x:150,y:240,radius:19,spawnedAt:1000,expiresAt:9000},3000,{});
 expect(legacy.count('arc')).toBeGreaterThan(0);
 const scene=recorder();
 const state=fakeState();
 state.objects=[
  {kind:'crate',supply:'nuke',x:LANES[0],y:200,radius:22,foot:224,spawnedAt:3000,expiresAt:6000},
  {kind:'crate',supply:'overcharge',x:LANES[3],y:180,radius:18,foot:200,spawnedAt:3000,landAt:4200,expiresAt:9000,falling:true,dropTo:180},
 ];
 expect(()=>drawScene(scene.ctx,state,{fx:createFx()})).not.toThrow();
});

it('rules v6: draws a rebuilt barricade block rising into its slot',()=>{
 const fx=createFx();
 applyEvents(fx,[{type:'supply',supply:'shield',x:120,y:220,label:'Shield Repair',color:'#7dffb2',score:80,effect:'repaired',cover:4}]);
 expect(fx.rebuilds).toHaveLength(1);
 const {ctx,calls}=recorder();
 drawScene(ctx,{...fakeState(),cover:4,objects:[],enemies:[]},{fx});
 // The glow column and dashed outline mark the slab being rebuilt.
 expect(calls.filter(call=>call[0]==='fillRect').length).toBeGreaterThan(3);
 expect(calls.some(call=>call[0]==='strokeRect')).toBe(true);
 advanceFx(fx,1000);
 expect(fx.rebuilds).toHaveLength(0);
});

it('rules v6: projectile art matches the ammunition the engine actually fired',()=>{
 expect(shotLook({weapon:'slingshot',options:{damage:1}})).toBe('snow');
 expect(shotLook({weapon:'slingshot',options:{damage:2}})).toBe('ice');
 expect(shotLook({weapon:'slingshot',options:{damage:3}})).toBe('gold');
 expect(shotLook({weapon:'rifle',options:{damage:2}})).toBe('round');
 expect(shotLook({weapon:'avalanche',options:{damage:1}})).toBe('shell');
 const run=createRun({level:2,weapon:'slingshot',seed:5});
 run.nextWaveAt=Infinity;
 fire(run,{x:0,y:60,heldMs:0});
 const shot=run.projectiles[0];
 expect(shotLook(shot)).toBe('snow');
 tick(run,120);
 const draw=recorder();
 drawProjectile(draw.ctx,shot,shot.age);
 // Body, spinning grain, shadow and a trail back along the real path.
 expect(draw.count('arc')).toBeGreaterThanOrEqual(9);
 expect(draw.count('ellipse')).toBe(1);
 expect(draw.count('fill')).toBeGreaterThanOrEqual(10);
 // An overcharged shot adds the charge halo and arcs.
 const charged=recorder();
 drawProjectile(charged.ctx,{...shot,options:{...shot.options,overcharge:true}},600);
 expect(charged.count('stroke')).toBeGreaterThan(draw.count('stroke'));
 // Every weapon and charge tier draws safely with the collision radius.
 for(const weapon of ['slingshot','rifle','avalanche','breaker','cryo']){
  for(const damage of [1,2,3]){
   const scratch=recorder();
   expect(()=>drawProjectile(scratch.ctx,{weapon,options:{damage},radius:damage>=2?21:13,frameMs:11,age:340,index:12,
    x:180,y:220,points:Array.from({length:20},(_,i)=>({x:180,y:412-i*10}))},900)).not.toThrow();
  }
 }
});

it('rules v6: the aim reticle widens with an Overcharge and a wrecked supply says so',()=>{
 const {ctx,calls}=recorder();
 const cannon={...fakeState(),weaponDef:{id:'avalanche',kind:'rapid',charge:false,tint:'#ffd98a',splash:24}};
 expect(drawAim(ctx,cannon,{direct:true,x:120,y:180})).toBe(true);
 expect(calls.some(call=>call[0]==='arc'&&call[3]===24)).toBe(true);
 // With the supply running the reticle covers the blast the engine applies.
 const wide=recorder();
 const charged={...fakeState(),weaponDef:cannon.weaponDef,overchargeUntil:9000};
 expect(drawAim(wide.ctx,charged,{direct:true,x:120,y:180})).toBe(true);
 expect(wide.calls.some(call=>call[0]==='arc'&&Math.abs(call[3]-24*OVERCHARGE.splash)<1e-6)).toBe(true);
 // A supply wrecked by a bomb or an avalanche is reported as lost, not opened.
 const fx=createFx();
 applyEvents(fx,[{type:'supplyLost',reason:'blast',supply:'shield',x:120,y:200}]);
 expect(fx.floaters.at(-1).text).toBe('Caught in the blast');
 applyEvents(fx,[{type:'supplyLost',reason:'avalanche',supply:'heal',x:120,y:200}]);
 expect(fx.floaters.at(-1).text).toBe('Buried by the avalanche');
});

it('rules v6: the nuke cinematic is anchored on the crate that blew up',()=>{
 const fx=createFx();
 applyEvents(fx,[{type:'nuke',x:120,y:260,source:'supply',cover:2,blast:110}]);
 expect(fx.detonation).toBeGreaterThan(1000);
 expect(fx.nukeAt).toEqual({x:120,y:260});
 // Staged shockwaves: outer rings wait their turn.
 expect(fx.rings.filter(halo=>halo.delay>0).length).toBeGreaterThanOrEqual(2);
 expect(fx.marks.filter(mark=>mark.type==='crater').length).toBeGreaterThan(5);
 const {ctx,calls}=recorder();
 drawScene(ctx,{...fakeState(),enemies:[],objects:[]},{fx});
 // The field-wide shockwash is painted over the whole battlefield.
 expect(calls.some(call=>call[0]==='fillRect'&&call[3]===360&&call[4]===520)).toBe(true);
 advanceFx(fx,400);
 // The core ring has already burst; the outer shockwaves are still waiting.
 expect(fx.rings.length).toBe(3);
 expect(fx.rings.every(halo=>halo.delay===0&&halo.life===halo.maxLife)).toBe(true);
 advanceFx(fx,4000);
 expect(fx.rings).toHaveLength(0);
 expect(fx.detonation).toBe(0);
});

