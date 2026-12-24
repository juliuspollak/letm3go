// Frost Siege canvas renderer and effects. Pure drawing code: it reads engine
// state, never mutates it, and falls back to vector art when a sprite has not
// loaded, so the whole layer is testable with a recording 2D context.
import {BARRICADE_MAX,FIELD,LANES,HORIZON,FRONT,groundPoint,SLING_ORIGIN,STOP_Y,SUPPLIES,OVERCHARGE} from './frostSiegeDefs.js';
import {aimPath,projectileRadius,shardPulls,PULL_MAX,PULL_X,PULL_Y,PULL_MIN} from './frostSiegeEngine.js';

export const VIEW={width:FIELD.width,height:FIELD.height};
const TAU=Math.PI*2;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const rand=(min,max)=>min+Math.random()*(max-min);
const MAX_PARTICLES=260;
// The classic pouch is smaller than the v4 sling draw: the drag maps straight
// onto the pull vector the arc reads.
export const CLASSIC_PULL={x:PULL_X,y:PULL_Y};

// Screen drag in CSS pixels becomes the engine's pull vector in field units.
export function pointerPull(dx,dy,scale=1,limits=null){
 const step=Math.max(.2,Number(scale)||1);
 const maxX=Number(limits?.x)||52,maxY=Number(limits?.y)||150;
 return {x:clamp(dx/step,-maxX,maxX),y:clamp(dy/step,0,maxY)};
}

// Canvas pixels to field units. The renderer fits the 360x520 field inside the
// canvas box and centres it, so a touch has to be offset by that margin before
// it is divided by the same scale the frame was drawn with.
export function screenToField(clientX,clientY,rect,view){
 const scale=Math.max(.05,Number(view?.scale)||1);
 const left=Number(rect?.left)||0,top=Number(rect?.top)||0;
 return {x:(clientX-left-(Number(view?.ox)||0))/scale,y:(clientY-top-(Number(view?.oy)||0))/scale};
}

// Radial layout for the weapon selector: the equipped weapon is the hub, the
// others fan out into the free space up and to the right of it so one thumb can
// reach every option, anywhere on the arc from straight up to straight right.
// [dx to the right, dy up] from the corner the hub sits on, in CSS pixels for a
// 68x86 button. The fan keeps a clear gap between every pair of buttons and
// between the buttons and the 60x60 hub: lapped targets on a phone are mis-taps,
// and the three-weapon loadout used to overlap its middle and near buttons.
export function radialOffsets(count){
 if(count<=1)return [[0,0]];
 if(count===2)return [[2,98],[86,38]];
 return [[2,116],[84,96],[118,4]];
}

export const MAX_MARKS=150;

export function createFx(){
 return {particles:[],floaters:[],rings:[],trails:[],marks:[],tracks:{},rebuilds:[],
  shake:0,flash:0,flashTint:'#ffffff',detonation:0,nukeAt:null};
}

// Battlefield damage persists for the whole level: craters, splats, scorch
// marks, ice chips, debris and churned snow. The list is capped so a long run
// keeps a constant drawing cost.
export function stampMark(fx,type,x,y,options={}){
 if(!fx||!Number.isFinite(x)||!Number.isFinite(y))return null;
 const marks=fx.marks??(fx.marks=[]);
 const mark={type,x:Math.round(x*10)/10,y:Math.round(y*10)/10,
  r:options.r??14,seed:options.seed??marks.length*.6180339887%1,alpha:options.alpha??1,
  depth:options.depth??0};
 marks.push(mark);
 if(marks.length>MAX_MARKS)marks.splice(0,marks.length-MAX_MARKS);
 return mark;
}

// Optional decorative trails are independent of simulated projectile positions.
export function shotTrail(fx,points,{color='#e8fbff',width=5,life=220}={}){
 const path=(Array.isArray(points)?points:[]).filter(point=>point&&Number.isFinite(point.x));
 if(path.length<2)return fx;
 fx.trails.push({points:path,color,width,life,maxLife:life});
 if(fx.trails.length>12)fx.trails.splice(0,fx.trails.length-12);
 return fx;
}

function burst(fx,x,y,{count=10,color='#dff6ff',speed=140,size=3,life=520,gravity=280,up=0}={}){
 for(let index=0;index<count;index+=1){
  const angle=rand(0,TAU),velocity=speed*rand(.35,1);
  fx.particles.push({x,y,vx:Math.cos(angle)*velocity,vy:Math.sin(angle)*velocity-up,
   life:life*rand(.6,1),maxLife:life,size:size*rand(.6,1.3),color,gravity});
 }
 if(fx.particles.length>MAX_PARTICLES)fx.particles.splice(0,fx.particles.length-MAX_PARTICLES);
}
function ring(fx,x,y,{from=4,to=40,life=420,color='#bfefff',width=3,delay=0}={}){
 fx.rings.push({x,y,from,to,life,maxLife:life,color,width,delay});
}
function float(fx,x,y,text,color='#ffffff',size=15){
 if(fx.detonation>550&&y<STOP_Y&&!text.startsWith('Wave'))return;
 const inset=Math.min(168,text.length*size*.29+6);
 fx.floaters.push({x:clamp(x,inset,360-inset),y:Math.max(42,y),text,color,size,life:900,maxLife:900});
}

// Engine events are the only source of feedback: what the simulation reports is
// exactly what the player sees and hears.
export function applyEvents(fx,events){
 for(const event of Array.isArray(events)?events:[]){
  if(!event||typeof event!=='object')continue;
  const x=Number(event.x)||0,y=Number(event.y)||0;
  switch(event.type){
   case 'hit':{
    if(event.blocked){burst(fx,x,y,{count:5,color:'#cfe2ff',speed:90,size:2.4});float(fx,x,y-12,'BLOCKED','#9db8dd',12);
     stampMark(fx,'splat',x,y,{r:7});break;}
    const charged=!!event.overcharge;
    const heavy=event.crit||charged||event.damageType==='shatter';
    burst(fx,x,y,{count:heavy?18:10,color:charged?'#ffe27a':event.crit?'#ffe27a':'#e8fbff',speed:heavy?220:150,size:heavy?3.8:3});
    ring(fx,x,y,{to:heavy?32:22,color:charged?'#ffe9a8':event.crit?'#ffe27a':'#a8e8ff'});
    // Impact reads by ammunition: ice and pierce rounds throw crystal shards,
    // overcharged shots crackle, and plain snowballs leave a soft splat.
    if(event.damageType==='pierce'||event.damageType==='frost'||event.crit){
     for(let i=0;i<4;i+=1){
      const angle=i*1.9+.4;
      burst(fx,x+Math.cos(angle)*6,y+Math.sin(angle)*5,{count:2,color:'#bff2ff',speed:150,size:1.8,life:420});
     }
     stampMark(fx,'ice',x,y,{r:12});
    } else stampMark(fx,'splat',x,y,{r:10});
    if(charged){
     ring(fx,x,y,{to:44,color:'#fff2a8',life:300,width:2,delay:40});
     burst(fx,x,y,{count:6,color:'#fffbe0',speed:260,size:2,life:260,gravity:0});
    }
    if(event.score>0)float(fx,x,y-14,`+${event.score}`,heavy?'#ffe27a':'#ffffff',heavy?18:15);
    fx.shake=Math.max(fx.shake,charged?5:event.crit?4:2);
    break;
   }
   case 'kill':
    burst(fx,x,y,{count:event.boss?36:16,color:event.frozen?'#bff4ff':'#dceeff',speed:event.boss?260:190,size:event.boss?5:3.4});
    ring(fx,x,y,{to:event.boss?90:34,color:event.frozen?'#9ff0ff':'#ffffff',life:event.boss?720:420});
    stampMark(fx,'splat',x,y,{r:event.boss?44:20});
    stampMark(fx,event.frozen?'ice':'debris',x,y,{r:event.boss?38:19});
    float(fx,x,y-18,`+${event.points}`,'#ffe27a',event.boss?22:16);
    fx.shake=Math.max(fx.shake,event.boss?10:3);
    break;
   case 'bossDown':
    burst(fx,x,y,{count:50,color:'#ffe27a',speed:320,size:6,life:900});
    ring(fx,x,y,{to:150,color:'#ffe27a',life:900,width:5});
    stampMark(fx,'crater',x,y,{r:56});
    stampMark(fx,'debris',x,y,{r:40});
    float(fx,x,y-30,`${event.name} down!`,'#ffe27a',20);
    fx.flash=Math.max(fx.flash,.5);fx.flashTint='#ffe27a';fx.shake=Math.max(fx.shake,14);
    break;
   case 'miss':fx.shake=Math.max(fx.shake,1);break;
   case 'damage':
    fx.shake=Math.max(fx.shake,6+event.amount*2);
    fx.flash=Math.max(fx.flash,.32+event.amount*.12);fx.flashTint='#ff6b6b';
    float(fx,VIEW.width/2,STOP_Y+40,event.lost?`-${event.lost} heart${event.lost>1?'s':''}`:`-${event.absorbed}`,'#ff9b9b',17);
    burst(fx,VIEW.width/2,STOP_Y+8,{count:14,color:'#cfe6ff',speed:200,size:3.4,up:90});
    stampMark(fx,'splat',VIEW.width/2,STOP_Y+4,{r:26});
    break;
   case 'strike':
    burst(fx,event.x,event.y+10,{count:10,color:'#ffd0a8',speed:150,size:3,up:60});
    float(fx,event.x,event.y-16,'Strike!','#ffc08a',14);fx.shake=Math.max(fx.shake,5);
    stampMark(fx,'splat',event.x,event.y+8,{r:16});
    stampMark(fx,'debris',event.x,event.y+10,{r:12});
    break;
   case 'bomberBlast':
    ring(fx,x,y,{to:58,color:'#ffb066',life:460,width:4});
    burst(fx,x,y,{count:18,color:'#ffc27a',speed:200,size:3.6});fx.shake=Math.max(fx.shake,8);
    stampMark(fx,'crater',x,y,{r:26});
    stampMark(fx,'debris',x,y,{r:18});
    break;
   case 'bombBlast':
    ring(fx,x,y,{to:event.radius||78,color:event.intercepted?'#9ff0ff':'#ff9c6b',life:480,width:4});
    burst(fx,x,y,{count:event.chain?26:16,color:event.intercepted?'#d6f7ff':'#ffb27a',speed:230,size:3.6});
    stampMark(fx,'crater',x,y,{r:(event.radius||78)*.42});
    stampMark(fx,event.intercepted?'ice':'scorch',x,y,{r:(event.radius||78)*.3});
    stampMark(fx,'debris',x,y,{r:(event.radius||78)*.34});
    if(event.points)float(fx,x,y-16,`+${event.points}`,'#9ff0ff',17);
    fx.shake=Math.max(fx.shake,event.intercepted?5:9);
    break;
   case 'meteorImpact':
    ring(fx,x,y,{to:70,color:'#cfe6ff',life:480,width:4});
    burst(fx,x,y,{count:22,color:'#e6f4ff',speed:220,size:4});fx.shake=Math.max(fx.shake,9);
    stampMark(fx,'crater',x,y-4,{r:34});
    stampMark(fx,'ice',x,y-4,{r:30});
    break;
   case 'impact':
    // A bolt or meteor landing on the snow leaves a small scorch and chips.
    if(event.kind==='bolt'){stampMark(fx,'scorch',x,y,{r:13});stampMark(fx,'debris',x,y,{r:11});}
    break;
   case 'crate':
    burst(fx,x,y,{count:14,color:event.color||'#ffe27a',speed:180,size:3.2});
    float(fx,x,y-18,`${event.label||'Crate'}${event.score?` +${event.score}`:''}`,event.color||'#ffe27a',14);
    stampMark(fx,'debris',x,y,{r:15});
    break;
   case 'crateSpawn':ring(fx,x,y,{to:26,color:'#ffe27a',life:520});break;
   case 'crateLost':float(fx,x,y,'Crate lost','#9db8dd',12);break;
   case 'supply':{
    const color=event.color||'#ffe27a';
    burst(fx,x,y,{count:20,color,speed:200,size:3.4,life:640});
    ring(fx,x,y,{to:46,color,life:420,width:3});
    stampMark(fx,'ice',x,y,{r:16});
    stampMark(fx,'debris',x,y,{r:14});
    const restored=Math.max(1,Math.round(Number(event.repaired)||1));
    const extra=event.effect==='repaired'?` · +${restored} cover`:event.effect==='healed'?' · +1 heart':
     event.effect==='overcharged'?` · ${Math.round(OVERCHARGE.durationMs/1000)}s`:event.effect==='frozen'?' · frozen':
     event.effect==='resupplied'?' · refilled':'';
    float(fx,x,y-20,`${event.label||'Supply'}${event.score?` +${event.score}`:''}${extra}`,color,14);
    // Shield Repair visibly rebuilds every block it paid for.
    if(event.effect==='repaired'){
     fx.rebuilds??=[];
     const last=clamp(Math.round(Number(event.cover)||restored)-1,0,BARRICADE_MAX-1);
     for(let index=0;index<restored;index+=1){
      const slot=last-index;
      if(slot<0)continue;
      const life=760+index*140;
      fx.rebuilds.push({slot,life,maxLife:life});
      burst(fx,VIEW.width/BARRICADE_MAX*(slot+.5),FRONT+20,{count:14,color,speed:120,size:2.8,life:620,gravity:60,up:80});
     }
    }
    break;
   }
   case 'supplySpawn':{
    const color=event.color||'#ffe27a';
    ring(fx,x,Math.max(28,y),{to:event.supply==='nuke'?54:34,color,life:560,width:event.supply==='nuke'?4:2.6});
    if(event.supply==='nuke')float(fx,x,Math.max(40,y-20),'Frost Nuke crate!','#ffb86a',15);
    else if(!event.dropped&&!event.emergency)float(fx,x,Math.max(40,y-18),event.label||'Supply','#dff3ff',11);
    break;
   }
   case 'supplyLost':
    // A supply wrecked by a blast or an avalanche says so, so the player can
    // tell it apart from one that simply timed out.
    float(fx,x,y,event.reason==='nuke'||event.reason==='blast'?'Caught in the blast'
     :event.reason==='avalanche'?'Buried by the avalanche':'Supply lost','#9db8dd',12);
    if(event.reason!=='expired')burst(fx,x,y,{count:10,color:'#cfe6ff',speed:150,size:2.6});
    break;
   case 'bonus':
    burst(fx,x,y,{count:20,color:'#ffe27a',speed:200,size:3.4});
    float(fx,x,y-18,`${event.name||'Friend'} +${event.score}`,'#ffe27a',15);
    break;
   case 'bonusSpawn':case 'bonusLost':float(fx,x,y-16,event.name||'Friend','#cfe6ff',12);break;
   case 'friendSpawn':
    ring(fx,x,y,{to:32,color:'#ffe27a',life:520});
    float(fx,x,y-18,event.name||'Friend','#ffe27a',13);
    break;
   case 'friendUp':
    ring(fx,x,y,{to:36,color:'#9ff0ff',life:520});
    float(fx,x,y-18,`${event.name||'Friend'} is back`,'#9ff0ff',13);
    break;
   case 'friendWindup':
    ring(fx,x,y,{to:28,color:'#ffc48a',life:360});
    break;
   case 'friendReset':
    ring(fx,x,y,{to:30,color:'#9ff0ff',life:300});
    float(fx,x,y-20,'Charge reset','#9ff0ff',12);
    break;
   case 'friendThrow':
    burst(fx,x,y,{count:6,color:'#e8fbff',speed:120,size:2.4});
    ring(fx,x,y,{to:22,color:'#bfeaff',life:280});
    break;
   case 'friendShield':
    burst(fx,x,y,{count:8,color:'#bfeaff',speed:120,size:2.6});
    float(fx,x,y-20,event.broken?'Shield shattered!':`Shield ${event.shield}/${event.maxShield}`,event.broken?'#ffe27a':'#9ff0ff',13);
    stampMark(fx,'ice',x,y,{r:10});
    fx.shake=Math.max(fx.shake,event.broken?3:1);
    break;
   case 'friendHit':
    burst(fx,x,y,{count:12,color:'#ffe8c8',speed:150,size:3});
    float(fx,x,y-18,`${event.name||'Friend'} ${event.hp}/${event.maxHp}${event.fromAbove?' · above':''}`,'#ffe27a',13);
    fx.shake=Math.max(fx.shake,2);
    break;
   case 'friendDown':
    burst(fx,x,y,{count:26,color:'#ffe27a',speed:220,size:3.8});
    ring(fx,x,y,{to:54,color:'#ffe27a',life:560,width:4});
    stampMark(fx,'splat',x,y,{r:20});
    float(fx,x,y-20,`${event.name||'Friend'} out! +${event.points||0}`,'#ffe27a',17);
    fx.shake=Math.max(fx.shake,4);
    break;
   case 'throwFire':
    float(fx,x,y-20,event.miss?'Wide!':'Throw!','#ffc08a',12);
    fx.shake=Math.max(fx.shake,event.miss?1:1.5);
    break;
   case 'shieldBypass':
    burst(fx,x,y,{count:8,color:'#ffe27a',speed:140,size:2.6});
    float(fx,x,y-18,'Over the top!','#ffe27a',14);
    break;
   case 'frozen':
    ring(fx,x,y,{to:30,color:'#8fe9ff',life:420});
    float(fx,x,y-20,'Frozen!','#9ff0ff',13);
    stampMark(fx,'ice',x,y,{r:16});
    break;
   case 'armourBroken':
    burst(fx,x,y,{count:16,color:'#e6f4ff',speed:190,size:3.4});
    float(fx,x,y-18,'Armour broken','#ffffff',13);
    stampMark(fx,'debris',x,y,{r:18});
    break;
   case 'boltDown':
    float(fx,x,y,`+${event.score}`,'#ffe27a',14);burst(fx,x,y,{count:8,color:'#cfe6ff',size:2.6});
    stampMark(fx,'ice',x,y,{r:12});break;
   case 'plugHit':float(fx,x,y-18,`${event.hp}/${event.maxHp}`,'#9ff0ff',12);stampMark(fx,'ice',x,y,{r:9});break;
   case 'avalancheStopped':
    ring(fx,x,y,{to:60,color:'#9ff0ff',life:520,width:4});
    float(fx,x,y-22,`Plug stopped! +${event.points}`,'#9ff0ff',16);
    stampMark(fx,'ice',x,y,{r:26});
    break;
   case 'avalanche':
    fx.shake=Math.max(fx.shake,16);fx.flash=Math.max(fx.flash,.55);fx.flashTint='#ffffff';
    burst(fx,x,STOP_Y,{count:34,color:'#ffffff',speed:280,size:5});
    ring(fx,x,STOP_Y,{to:120,color:'#ffffff',life:620,width:5});
    stampMark(fx,'crater',x,STOP_Y,{r:44});
    stampMark(fx,'splat',x,STOP_Y+6,{r:38});
    break;
   case 'repair':float(fx,180,366,'+1 COVER','#95ffc1',14);break;
   case 'nuke':{
    // Cinematic: a white-hot core, shockwaves staged out across the whole
    // field, flying ice and debris, and craters that stay for the level.
    float(fx,x,y-34,'FROST NUKE','#ffe27a',22);
    fx.detonation=1500;fx.nukeAt={x,y};
    fx.shake=Math.max(fx.shake,22);fx.flash=Math.max(fx.flash,.72);fx.flashTint='#fff0f6';
    ring(fx,x,y,{to:62,color:'#ffffff',life:360,width:12});
    ring(fx,x,y,{to:170,color:'#ffe27a',life:760,width:8,delay:90});
    ring(fx,x,y,{to:290,color:'#ffc573',life:900,width:6,delay:200});
    ring(fx,x,y,{to:420,color:'#bfefff',life:1000,width:4,delay:330});
    for(let i=0;i<10;i+=1){
     const angle=i*TAU/10+.3;
     const reach=110+(i*37)%60;
     const ox=x+Math.cos(angle)*reach,oy=y+Math.sin(angle)*reach*.72;
     burst(fx,x+Math.cos(angle)*30,y+Math.sin(angle)*22,{count:10,color:i%2?'#b9fbff':'#ffc573',speed:300,size:4.4,life:1100,up:120});
     stampMark(fx,'crater',ox,oy,{r:26});
     stampMark(fx,'ice',ox,oy,{r:20});
     stampMark(fx,'debris',ox+8,oy+6,{r:16});
    }
    stampMark(fx,'crater',x,y,{r:64});
    stampMark(fx,'debris',x,y,{r:46});
    stampMark(fx,'scorch',x,y,{r:58});
    burst(fx,x,y,{count:64,color:'#ffe27a',speed:380,size:5.6,life:1150,up:160});
    burst(fx,x,y,{count:30,color:'#eafcff',speed:250,size:4.4,life:900,gravity:120,up:60});
    break;
   }
   case 'hazard':
    if(event.hazard==='blizzard'&&event.stage==='warning')float(fx,VIEW.width/2,120,'Blizzard incoming','#dff3ff',18);
    if(event.hazard==='avalanche'&&event.stage==='warning')float(fx,event.x??VIEW.width/2,event.y??120,'Plug it!','#ffe27a',18);
    break;
   case 'waveStart':
    float(fx,VIEW.width/2,110,event.boss?`${event.bossName||'Boss'} arrives!`:`Wave ${event.wave}`,event.boss?'#ffb3b3':'#ffffff',20);
    break;
   case 'waveClear':float(fx,VIEW.width/2,140,`Wave cleared +${event.bonus}`,'#9ff0ff',17);break;
   case 'finale':float(fx,VIEW.width/2,120,`${event.need} friend${event.need===1?'':'s'} still out there`,'#ffe27a',18);break;
   case 'charge':float(fx,event.x,event.y-22,'Brute rush!','#ffb3b3',15);break;
   case 'bossPhase':fx.shake=Math.max(fx.shake,8);float(fx,event.x,event.y-30,`Phase ${event.phase}`,'#ffb3b3',17);break;
   case 'bossSpawn':
    fx.shake=Math.max(fx.shake,12);fx.flash=Math.max(fx.flash,.36);fx.flashTint='#ffb3b3';
    ring(fx,x,y,{to:110,color:'#ffb3b3',life:760,width:5});
    float(fx,x,y+40,`${event.name||'Boss'} — ${event.title||''}`.trim(),'#ffb3b3',18);
    break;
   case 'ammoDrop':float(fx,VIEW.width-56,VIEW.height-128,`+${event.amount||1} ${event.kind||''}`.trim(),'#cfe6ff',13);break;
   case 'resupply':float(fx,VIEW.width-56,VIEW.height-146,`Resupply +${event.amount||0}`,'#9ff0ff',13);break;
   case 'reload':float(fx,SLING_ORIGIN.x,SLING_ORIGIN.y+34,'Reloading','#cfe6ff',14);break;
   case 'reloaded':float(fx,SLING_ORIGIN.x,SLING_ORIGIN.y+34,'Ready','#9ff0ff',14);break;
   case 'overheat':
    fx.shake=Math.max(fx.shake,4);fx.flash=Math.max(fx.flash,.18);fx.flashTint='#ffd0a8';
    float(fx,SLING_ORIGIN.x,SLING_ORIGIN.y+34,'Overheated','#ffb066',15);
    break;
   case 'vented':float(fx,SLING_ORIGIN.x,SLING_ORIGIN.y+34,'Vented','#cfe6ff',14);break;
   case 'end':float(fx,VIEW.width/2,210,event.outcome==='victory'?'Victory':'Defeat',event.outcome==='victory'?'#ffe27a':'#ff9b9b',24);break;
   default:break;
  }
 }
 return fx;
}

export function advanceFx(fx,dt){
 const step=clamp(Number(dt)||0,0,80)/1000;
 fx.shake=Math.max(0,fx.shake-step*26);
 fx.flash=Math.max(0,fx.flash-step*2.2);
 if(fx.detonation)fx.detonation=Math.max(0,fx.detonation-dt);
 for(const particle of fx.particles){
  particle.life-=dt;
  particle.x+=particle.vx*step;particle.y+=particle.vy*step;
  particle.vy+=particle.gravity*step;
 }
 for(const floater of fx.floaters){floater.life-=dt;floater.y-=34*step;}
 for(const halo of fx.rings){
  if(halo.delay>0){halo.delay=Math.max(0,halo.delay-dt);continue;}
  halo.life-=dt;
 }
 for(const trail of fx.trails)trail.life-=dt;
 for(const slab of fx.rebuilds||[])slab.life-=dt;
 fx.particles=fx.particles.filter(item=>item.life>0);
 fx.floaters=fx.floaters.filter(item=>item.life>0);
 fx.rings=fx.rings.filter(item=>item.life>0||item.delay>0);
 fx.trails=fx.trails.filter(item=>item.life>0);
 if(fx.rebuilds)fx.rebuilds=fx.rebuilds.filter(item=>item.life>0);
 return fx;
}

const PALETTE={
 spider:{body:'#5a7fb5',shade:'#28406b',eye:'#c9f4ff'},
 stalker:{body:'#3f5b8c',shade:'#1b2c4f',eye:'#9ff0ff'},
 armoured:{body:'#5d6f93',shade:'#2b3a58',eye:'#ffe27a'},
 bomber:{body:'#8a4b5a',shade:'#572634',eye:'#ffd0a8'},
 brute:{body:'#6a7fa8',shade:'#35496b',eye:'#ffe27a'},
 sniper:{body:'#413d6b',shade:'#211d3f',eye:'#ffb0d0'},
 saucer:{body:'#9fb7d6',shade:'#4a5f82',eye:'#ffe27a'},
 drone:{body:'#8fa8c8',shade:'#415577',eye:'#9ff0ff'},
 meteor:{body:'#a8c6df',shade:'#557394',eye:'#ffffff'},
};

// Sprites keep their own aspect ratio: size is the drawn height in field units.
function sprite(ctx,image,x,y,size,alpha=1){
 if(!image||!image.naturalWidth||!image.naturalHeight)return false;
 const ratio=image.naturalWidth/image.naturalHeight;
 const height=size,width=size*ratio;
 ctx.globalAlpha=alpha;
 ctx.drawImage(image,x-width/2,y-height/2,width,height);
 ctx.globalAlpha=1;
 return true;
}

function statusBars(ctx,enemy,radius){
 const width=Math.max(24,radius*2.1),top=enemy.kind==='boss'?radius*1.25:-radius-13;
 ctx.fillStyle='rgba(8,18,42,.7)';
 ctx.fillRect(-width/2-1,top-1,width+2,6);
 const share=clamp(enemy.hp/Math.max(1,enemy.maxHp),0,1);
 ctx.fillStyle=share>.55?'#7ff0b4':share>.28?'#ffd166':'#ff7a7a';
 ctx.fillRect(-width/2,top,width*share,2.6);
 if(enemy.armour>0){
  const grip=clamp(enemy.armour/Math.max(1,enemy.maxArmour||enemy.armour),0,1);
  ctx.fillStyle='#9fc4f0';
  ctx.fillRect(-width/2,top+3.4,width*grip,2.4);
 }
}

function drawFlyer(ctx,kind,palette,frozen,windup,time,radius,phase){
 const alloy=ctx.createLinearGradient(0,-radius,0,radius);
 for(const [t,c] of [[0,'#29457a'],[.32,'#91bfd8'],[.48,'#f5ffff'],[.5,palette.shade],[.66,'#122243'],[.76,'#4aeaff'],[1,'#172440']])alloy.addColorStop(t,c);
 ctx.fillStyle=frozen?'#cdeeff':alloy;
 ctx.rotate?.(Math.sin(time/450+phase)*.12);
 if(kind==='saucer'){
  ctx.beginPath();ctx.ellipse(0,0,radius,radius*.42,0,0,TAU);ctx.fill();
  const dome=ctx.createRadialGradient(-radius*.16,-radius*.36,1,0,0,radius*.52);
  dome.addColorStop(0,'#ffffff');dome.addColorStop(.32,'#71faff');dome.addColorStop(.85,'#142755');dome.addColorStop(1,'#91f8ff');
  ctx.fillStyle=dome;
  ctx.beginPath();ctx.arc(0,-radius*.1,radius*.46,Math.PI,TAU);ctx.fill();
  ctx.fillStyle=palette.eye;
  for(let lamp=-1;lamp<=1;lamp+=1){ctx.beginPath();ctx.arc(lamp*radius*.55,radius*.16,radius*.1,0,TAU);ctx.fill();}
  if(windup){
   const beam=ctx.createLinearGradient(0,radius*.3,0,radius*3.4);
   beam.addColorStop(0,'rgba(255,180,120,.5)');beam.addColorStop(1,'rgba(255,180,120,0)');
   ctx.fillStyle=beam;
   ctx.beginPath();ctx.moveTo(-radius*.4,radius*.3);ctx.lineTo(radius*.4,radius*.3);
   ctx.lineTo(radius*1.1,radius*3.4);ctx.lineTo(-radius*1.1,radius*3.4);ctx.closePath();ctx.fill();
  }
  return;
 }
 for(const side of [-1,1]){
  ctx.fillStyle=alloy;ctx.fillRect(side*radius*.88-4,-radius*.74,8,radius);
  ctx.fillStyle='#9efcff';ctx.fillRect(side*radius*.88-3,radius*.18,6,2);
 }
 ctx.fillStyle=alloy;
 const spin=Math.sin(time/40+phase*6)*radius*.3;
 ctx.strokeStyle=frozen?'#e8f8ff':palette.shade;ctx.lineWidth=2.4;
 ctx.beginPath();ctx.moveTo(-radius*.9-spin,-radius*.7);ctx.lineTo(radius*.9+spin,-radius*.7);ctx.stroke();
 ctx.beginPath();ctx.ellipse(0,0,radius*.72,radius*.5,0,0,TAU);ctx.fill();
 ctx.fillStyle=palette.eye;ctx.beginPath();ctx.arc(0,radius*.05,radius*.18,0,TAU);ctx.fill();
}

function drawSniper(ctx,palette,frozen,windup,radius){
 ctx.strokeStyle=frozen?'#e8f8ff':palette.shade;ctx.lineWidth=Math.max(2.4,radius*.3);
 ctx.beginPath();ctx.moveTo(0,-radius*.1);ctx.lineTo(0,radius*1.5);ctx.stroke();
 ctx.fillStyle=frozen?'#cdeeff':palette.body;
 ctx.beginPath();ctx.ellipse(0,0,radius*.82,radius*1.05,0,0,TAU);ctx.fill();
 ctx.fillStyle=palette.eye;
 ctx.beginPath();ctx.arc(0,-radius*.25,radius*.22,0,TAU);ctx.fill();
 if(windup){ctx.fillStyle='rgba(255,205,205,.95)';ctx.beginPath();ctx.arc(0,radius*1.5,radius*.3,0,TAU);ctx.fill();}
}

function drawWalker(ctx,enemy,palette,frozen,arming,time,radius){
 const phase=enemy.bobPhase*700;
 ctx.strokeStyle=frozen?'#e8f8ff':palette.shade;ctx.lineWidth=Math.max(2,radius*.16);
 for(const side of [-1,1]){
  for(let leg=0;leg<3;leg+=1){
   const spread=.45+leg*.5;
   const sway=Math.sin((time+phase)/170+leg)*radius*.14;
   ctx.beginPath();ctx.moveTo(side*radius*.42,radius*.16);
   ctx.lineTo(side*(radius+spread*radius*.66),radius*(.2+spread*.34)+sway);ctx.stroke();
  }
 }
 ctx.fillStyle=frozen?'#cdeeff':palette.body;
 ctx.beginPath();ctx.ellipse(0,0,radius,radius*.82,0,0,TAU);ctx.fill();
 ctx.fillStyle='rgba(255,255,255,.26)';
 ctx.beginPath();ctx.ellipse(-radius*.3,-radius*.34,radius*.34,radius*.2,-.4,0,TAU);ctx.fill();
 ctx.fillStyle=palette.eye;
 ctx.beginPath();ctx.arc(-radius*.27,radius*.12,radius*.13,0,TAU);ctx.arc(radius*.27,radius*.12,radius*.13,0,TAU);ctx.fill();
 if(enemy.type==='brute'||enemy.kind==='boss'){
  ctx.fillStyle=frozen?'#e8f8ff':palette.shade;
  for(const side of [-1,1]){
   ctx.beginPath();ctx.moveTo(side*radius*.5,-radius*.6);
   ctx.lineTo(side*radius*.92,-radius*1.16);ctx.lineTo(side*radius*.16,-radius*.78);ctx.closePath();ctx.fill();
  }
 }
 if(enemy.type==='bomber'&&arming){
  ctx.fillStyle=`rgba(255,140,90,${.4+.5*Math.abs(Math.sin(time/80))})`;
  ctx.beginPath();ctx.arc(0,-radius*.85,radius*.3,0,TAU);ctx.fill();
 }
}

// Every enemy is drawn from primitives so the code owns the silhouettes: an
// armoured brute reads differently from a stalker even before art is loaded.
function contactShadow(ctx,x,y,r){
 ctx.fillStyle='#0d284b44';ctx.beginPath();ctx.ellipse(x,y,r*1.36,r*.31,0,0,TAU);ctx.fill();
 ctx.fillStyle='#08152f60';ctx.beginPath();ctx.ellipse(x,y,r*.86,r*.17,0,0,TAU);ctx.fill();
}

export function drawEnemy(ctx,enemy,time,models,still=false){
 const radius=enemy.radius;
 const kind=enemy.def?.kind||'walker';
 const palette=PALETTE[enemy.type]||PALETTE.spider;
 const frozen=enemy.frozenUntil>time;
 const windup=enemy.state==='windup'&&enemy.strikeAt>time;
 const arming=enemy.state==='arming'&&enemy.armingUntil>time;
 if(kind==='meteor'&&time<enemy.dropAt){
  // The rock has not been released yet: only its landing mark is visible.
  drawLandingMark(ctx,enemy,time);
  return;
 }
 const bob=enemy.foot!=null||kind==='saucer'||kind==='drone'?0:Math.sin((time+enemy.bobPhase*700)/240)*1.3;
 ctx.save();
 ctx.translate(enemy.x,enemy.y+(still?0:bob));
 if(enemy.foot!=null)contactShadow(ctx,0,enemy.foot-enemy.y,radius);
 const attacking=windup||arming;
 const boss=enemy.kind==='boss'&&models?.air?.(enemy.type,still||frozen?0:time);
 const model=!boss&&kind!=='meteor'&&models&&['walker','bomber','sniper','boss'].includes(kind)?
  models.crawler('walk'+Number(attacking)+Number(frozen)*2,time,still||frozen?0:time,still||frozen?0:time%650,1,attacking?.85:0,0,false,still||frozen):null;
 if(windup||arming){
  const until=arming?enemy.armingUntil:enemy.strikeAt;
  const pulse=.5+.5*Math.sin(time/70);
  ctx.strokeStyle=arming?'rgba(255,150,90,.85)':'rgba(255,110,110,.8)';
  ctx.lineWidth=2+pulse*1.6;
  ctx.beginPath();ctx.arc(0,0,radius+5+pulse*3,0,TAU);ctx.stroke();
  if(kind==='sniper'||enemy.kind==='boss'){
   const hunt=ctx.createLinearGradient(0,0,0,Math.max(1,STOP_Y-enemy.y));
   hunt.addColorStop(0,'rgba(255,120,140,.75)');hunt.addColorStop(1,'rgba(255,120,140,0)');
   ctx.strokeStyle=hunt;ctx.lineWidth=2+pulse;
   ctx.beginPath();ctx.moveTo(0,radius*.4);ctx.lineTo(0,Math.max(radius,STOP_Y-enemy.y));ctx.stroke();
  }
  const left=clamp((until-time)/1200,0,1);
  ctx.fillStyle='rgba(255,140,140,.9)';
  ctx.fillRect(-radius,-radius-8,radius*2*left,2.4);
 }
 const craft=boss||['meteor','drone','saucer'].includes(kind)&&models?.air?.(kind,still||frozen?0:time);
 if(craft){
  const size=radius*(enemy.kind==='boss'?3.7:2.9);
  if(kind==='meteor'||windup){
   const trail=ctx.createLinearGradient(0,-radius*3,0,radius);
   trail.addColorStop(0,'#36f6ff00');trail.addColorStop(1,windup?'#ff7232ce':'#96fbffec');
   ctx.fillStyle=trail;
   ctx.beginPath();ctx.moveTo(-radius,0);ctx.lineTo(0,-radius*3.5);ctx.lineTo(radius,0);ctx.fill();
  }
  ctx.drawImage(craft,-size/2,-size/2,size,size);
 }else if(kind==='meteor'){
  const ice=ctx.createLinearGradient(0,-radius*3,0,radius);
  ice.addColorStop(0,'#55bfff00');ice.addColorStop(.62,'#55eaff');ice.addColorStop(1,'#0a477c');
  ctx.fillStyle=ice;
  for(let i=-2;i<=2;i++){
   ctx.beginPath();ctx.moveTo(i*radius*.4,-radius*(2.7-Math.abs(i)*.6));
   ctx.lineTo(i*radius*.4-8,0);ctx.lineTo(i*radius*.4+7,0);ctx.fill();
  }
  ctx.rotate?.(still?0:time/300);
  for(let i=0;i<9;i++){
   const a=i*TAU/9,b=(i+1)*TAU/9;
   ctx.fillStyle=['#bdf4ff','#367eb9','#ecffff','#60c1ed','#22416d'][i%5];
   ctx.beginPath();ctx.moveTo(-4,5);ctx.lineTo(radius*Math.cos(a),radius*Math.sin(a));ctx.lineTo(radius*Math.cos(b),radius*Math.sin(b));ctx.fill();
  }
 }else if(model){
  // The 224px crawler viewport has 65px from the centre to planted feet.
  const r=radius*112/65;
  ctx.save();
  ctx.filter=frozen?'brightness(1.7) saturate(.5)':enemy.type==='bomber'?'hue-rotate(145deg) saturate(2)':enemy.type==='stalker'?'hue-rotate(55deg)':'none';
  ctx.drawImage(model,-r,-r,r*2,r*2);ctx.restore();
  if(enemy.type==='frost_queen'||(enemy.armour>0&&enemy.kind!=='boss')){
   const steel=ctx.createLinearGradient(-r,0,r,0);
   steel.addColorStop(0,'#415181');steel.addColorStop(.48,'#e9ffff');steel.addColorStop(1,'#4381ab');
   ctx.fillStyle=steel;
   for(const side of [-1,1])for(let i=0;i<(enemy.kind==='boss'?4:2);i++){
    const x=side*radius*(.38+i*.21),y=-radius*(.76-i*.19);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+side*radius*.34,y-radius*(1-i*.12));ctx.lineTo(x+side*radius*.38,y+radius*.28);ctx.fill();
   }
  }
 }else if(kind==='saucer'||kind==='drone')drawFlyer(ctx,kind,palette,frozen,windup,time,radius,enemy.bobPhase);
 else if(kind==='sniper')drawSniper(ctx,palette,frozen,windup,radius);
 else drawWalker(ctx,enemy,palette,frozen,arming,time,radius);
 if(enemy.armour>0){
  const grip=clamp(enemy.armour/Math.max(1,enemy.maxArmour||enemy.armour),0,1);
  ctx.strokeStyle=frozen?'#e8f8ff':'#b9d3f2';ctx.lineWidth=Math.max(2,radius*.2);
  for(let i=0;i<6*grip;i++){
   const a=i*TAU/6;ctx.beginPath();ctx.arc(0,0,radius*1.06,a,a+.78);ctx.stroke();
  }
 }
 if(frozen){ctx.strokeStyle='rgba(190,244,255,.9)';ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,radius+2,0,TAU);ctx.stroke();}
 ctx.restore();
 if(enemy.kind==='boss'||enemy.hp<enemy.maxHp||enemy.armour>0){
  ctx.save();ctx.translate(enemy.x,enemy.y);statusBars(ctx,enemy,radius);ctx.restore();
 }
}

// A falling meteor shows a shrinking landing mark and countdown ring at its
// lane so the player can read where it will hit before it arrives.
function drawLandingMark(ctx,enemy,time){
 const wait=Math.max(0,enemy.dropAt-time);
 const total=Math.max(1,enemy.dropMs);
 const left=clamp(1-wait/total,0,1);
 ctx.save();
 ctx.translate(enemy.x,enemy.dropTo??FRONT);
 ctx.strokeStyle=`rgba(255,132,132,${.45+.4*left})`;
 ctx.lineWidth=2.4;
 ctx.beginPath();ctx.arc(0,0,enemy.radius*(1.1-.35*left),0,TAU);ctx.stroke();
 ctx.fillStyle='rgba(255,132,132,.18)';
 ctx.beginPath();ctx.arc(0,0,enemy.radius*(1.1-.35*left),0,TAU);ctx.fill();
 ctx.restore();
}

function groundMarker(ctx,x,y,radius,color,progress){
 ctx.save();
 ctx.strokeStyle=color;ctx.lineWidth=2.2;
 ctx.beginPath();ctx.ellipse(x,y,radius,radius*.42,0,0,TAU);ctx.stroke();
 ctx.fillStyle='rgba(255,120,120,.14)';ctx.fill();
 ctx.fillStyle='rgba(255,120,120,.3)';
 ctx.beginPath();ctx.arc(x,y,radius*clamp(progress,0,1),0,TAU);ctx.fill();
 ctx.restore();
}

// Rules v8 snow creatures: small fictional flyers that fill the flight with
// their own silhouette and colours, never a friend's photo or initial. Each has
// a body gradient plus a species mark: long ears, hooked wings, a pointed snout
// or a fluffy rim.
const CREATURE_TINTS={hare:['#eaf7ff','#7fc4ee'],owl:['#f1ebff','#9c86ea'],fox:['#ffe9d6','#ef9f5c'],puff:['#e6fff5','#63cfae']};
function drawCreatureFace(ctx,x,y,radius,species){
 const [light,dark]=CREATURE_TINTS[species]||CREATURE_TINTS.puff;
 ctx.save();
 ctx.strokeStyle=dark;ctx.fillStyle=light;ctx.lineWidth=1.6;ctx.lineJoin='round';
 if(species==='hare'){
  for(const side of [-1,1]){
   ctx.beginPath();ctx.ellipse(x+side*radius*.42,y-radius*.98,radius*.24,radius*.62,side*.28,0,TAU);
   ctx.fill();ctx.stroke();
  }
 } else if(species==='fox'){
  for(const side of [-1,1]){
   ctx.beginPath();ctx.moveTo(x+side*radius*.76,y-radius*.52);ctx.lineTo(x+side*radius*.38,y-radius*1.16);
   ctx.lineTo(x+side*radius*.06,y-radius*.6);ctx.closePath();ctx.fill();ctx.stroke();
  }
 } else if(species==='owl'){
  for(const side of [-1,1]){
   ctx.beginPath();ctx.moveTo(x+side*radius*.96,y-radius*.12);ctx.lineTo(x+side*radius*1.32,y-radius*.5);
   ctx.lineTo(x+side*radius*.94,y+radius*.4);ctx.closePath();ctx.fill();ctx.stroke();
  }
 } else {
  for(let i=0;i<6;i+=1){const angle=i/6*TAU;ctx.beginPath();ctx.arc(x+Math.cos(angle)*radius*.9,y+Math.sin(angle)*radius*.9,radius*.36,0,TAU);ctx.fill();}
 }
 const face=ctx.createRadialGradient(x-4,y-5,1,x,y,radius);
 face.addColorStop(0,light);face.addColorStop(1,dark);
 ctx.fillStyle=face;ctx.beginPath();ctx.arc(x,y,radius,0,TAU);ctx.fill();ctx.stroke();
 if(species==='owl'){
  for(const side of [-1,1]){
   ctx.fillStyle='#ffffff';ctx.beginPath();ctx.arc(x+side*radius*.4,y-radius*.08,radius*.34,0,TAU);ctx.fill();ctx.stroke();
   ctx.fillStyle='#241a3a';ctx.beginPath();ctx.arc(x+side*radius*.4,y-radius*.08,radius*.14,0,TAU);ctx.fill();
  }
  ctx.fillStyle='#f2b24a';ctx.beginPath();ctx.moveTo(x-radius*.16,y+radius*.2);ctx.lineTo(x+radius*.16,y+radius*.2);ctx.lineTo(x,y+radius*.56);ctx.closePath();ctx.fill();
 } else {
  ctx.fillStyle='#1f2a3a';
  for(const side of [-1,1]){ctx.beginPath();ctx.arc(x+side*radius*.34,y-radius*.06,radius*.13,0,TAU);ctx.fill();}
  ctx.fillStyle='rgba(255,255,255,.8)';
  for(const side of [-1,1]){ctx.beginPath();ctx.arc(x+side*radius*.34-radius*.05,y-radius*.12,radius*.05,0,TAU);ctx.fill();}
  ctx.fillStyle=species==='fox'?dark:'#f08a8a';
  ctx.beginPath();ctx.arc(x,y+radius*.32,radius*.13,0,TAU);ctx.fill();
 }
 ctx.restore();
}

// A flying friend bubble: avatar, life, and the ice shield that covers its
// lower half. The top stays open, which is where a descending snowball lands.
// Knocked-out friends show a respawn countdown instead of the bubble.
function drawFriendBubble(ctx,object,time,sprites){
 const {x,y}=object,radius=object.radius||18;
 const name=object.name||'Friend';
 const photo=object.userId?sprites[object.userId]:null;
 if(object.down){
  const span=Math.max(1,(object.respawnAt||0)-(object.downAt||0));
  const left=clamp(((object.respawnAt||0)-time)/span,0,1);
  ctx.save();
  ctx.globalAlpha=.34;
  ctx.fillStyle='#cfe2ff';ctx.beginPath();ctx.arc(x,y,radius,0,TAU);ctx.fill();
  ctx.globalAlpha=1;
  ctx.strokeStyle='rgba(159,240,255,.85)';ctx.lineWidth=2.4;
  ctx.beginPath();ctx.arc(x,y,radius+5,-Math.PI/2,-Math.PI/2+TAU*left);ctx.stroke();
  ctx.fillStyle='rgba(214,240,255,.9)';ctx.font='700 11px system-ui,sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText('z',x,y+1);
  ctx.restore();
  return;
 }
 const charging=object.windupUntil&&object.windupUntil>time;
 const pulse=.5+.5*Math.sin(time/220);
 const hit=object.shieldHitAt&&time-object.shieldHitAt<220;
 ctx.save();
 if(charging){
  // The ring fills over the whole six-second charge, so a friend that is
  // nearly ready is obvious and worth interrupting.
  const span=Math.max(1,(object.windupUntil||0)-(object.chargeAt||0));
  const charge=clamp(((time-(object.chargeAt||0))/span),0,1);
  ctx.strokeStyle='rgba(255,196,140,.9)';ctx.lineWidth=2.6;
  ctx.beginPath();ctx.arc(x,y,radius+10,-Math.PI/2,-Math.PI/2+TAU*charge);ctx.stroke();
  ctx.strokeStyle='rgba(255,196,140,.24)';ctx.lineWidth=1.4;
  ctx.beginPath();ctx.arc(x,y,radius+10,0,TAU);ctx.stroke();
 }
 ctx.strokeStyle=object.creature
  ?`rgba(140,232,255,${.45+.35*pulse})`
  :`rgba(255,226,122,${.45+.35*pulse})`;
 ctx.lineWidth=1.8;
 ctx.beginPath();ctx.arc(x,y,radius+3+pulse*2,0,TAU);ctx.stroke();
 if(object.creature)drawCreatureFace(ctx,x,y,radius,object.species);
 else{
  const face=ctx.createRadialGradient(x-6,y-7,2,x,y,radius);
  face.addColorStop(0,'#fff6d6');face.addColorStop(1,'#e0a83f');
  ctx.fillStyle=face;ctx.beginPath();ctx.arc(x,y,radius,0,TAU);ctx.fill();
  ctx.save();
  ctx.beginPath();ctx.arc(x,y,radius,0,TAU);ctx.clip();
  if(photo?.naturalWidth&&photo?.naturalHeight)sprite(ctx,photo,x,y,radius*2);
  else{
   ctx.fillStyle='#3a2a10';ctx.font='700 15px system-ui,sans-serif';
   ctx.textAlign='center';ctx.textBaseline='middle';
   ctx.fillText(name.slice(0,1).toUpperCase(),x,y+1);
  }
  ctx.restore();
 }
 // Ice shield: covers the lower arc, open at the top.
 if(object.shield>0){
  ctx.save();
  ctx.strokeStyle=hit?'#ffffff':'rgba(150,232,255,.92)';
  ctx.lineWidth=5;
  ctx.lineCap='round';
  ctx.beginPath();
  ctx.arc(x,y,radius+5,Math.PI*.12,Math.PI*.88);
  ctx.stroke();
  ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1.6;
  ctx.beginPath();ctx.arc(x,y,radius+5,Math.PI*.12,Math.PI*.88);ctx.stroke();
  ctx.fillStyle='rgba(120,214,255,.16)';
  ctx.beginPath();ctx.arc(x,y,radius+3,Math.PI*.12,Math.PI*.88);ctx.closePath();ctx.fill();
  // Remaining shield hits shown as pips under the bubble.
  for(let i=0;i<Math.max(0,object.maxShield||0);i+=1){
   ctx.fillStyle=i<object.shield?'#9ff0ff':'rgba(120,160,200,.45)';
   ctx.beginPath();ctx.arc(x+(i-(object.maxShield-1)/2)*7,y+radius+11,2.2,0,TAU);ctx.fill();
  }
  ctx.restore();
 }
 // Remaining life as small hearts-as-dots above the bubble.
 const maxHp=Math.max(1,object.maxHp||object.hp||1);
 for(let i=0;i<maxHp;i+=1){
  ctx.fillStyle=i<(object.hp||0)?'#ffd0d0':'rgba(160,190,220,.4)';
  ctx.beginPath();ctx.arc(x+(i-(maxHp-1)/2)*6,y-radius-9,1.9,0,TAU);ctx.fill();
 }
 ctx.restore();
}

// Emblems for the battlefield supplies. Drawn as flat shapes so they stay
// legible at a glance on a small phone screen.
function supplyGlyph(ctx,glyph,size,color,x,y){
 ctx.save();
 ctx.translate(x,y);
 ctx.fillStyle=color;ctx.strokeStyle=color;ctx.lineWidth=Math.max(1.6,size*.22);ctx.lineCap='round';
 if(glyph==='shield'){
  ctx.beginPath();ctx.moveTo(0,-size);ctx.lineTo(size*.82,-size*.52);
  ctx.lineTo(size*.82,size*.14);ctx.lineTo(0,size);
  ctx.lineTo(-size*.82,size*.14);ctx.lineTo(-size*.82,-size*.52);ctx.closePath();ctx.fill();
 } else if(glyph==='heart'){
  ctx.beginPath();ctx.moveTo(0,size*.92);ctx.lineTo(-size*.9,-size*.04);
  ctx.quadraticCurveTo(-size*.95,-size*.92,0,-size*.34);
  ctx.quadraticCurveTo(size*.95,-size*.92,size*.9,-size*.04);ctx.closePath();ctx.fill();
 } else if(glyph==='bolt'){
  ctx.beginPath();ctx.moveTo(size*.24,-size);ctx.lineTo(-size*.56,size*.1);ctx.lineTo(-size*.02,size*.1);
  ctx.lineTo(-size*.28,size);ctx.lineTo(size*.6,-size*.16);ctx.lineTo(size*.05,-size*.16);ctx.closePath();ctx.fill();
 } else if(glyph==='snow'){
  for(let i=0;i<3;i+=1){
   const angle=i*Math.PI/3,dx=Math.cos(angle)*size,dy=Math.sin(angle)*size;
   ctx.beginPath();ctx.moveTo(-dx,-dy);ctx.lineTo(dx,dy);ctx.stroke();
  }
  ctx.beginPath();ctx.arc(0,0,size*.26,0,TAU);ctx.fill();
 } else if(glyph==='ammo'){
  for(const i of [-1,0,1])ctx.fillRect(i*size*.6-size*.17,-size*.85,size*.34,size*1.5);
  ctx.fillRect(-size,-size*.98,size*2,size*.28);
 } else {
  ctx.beginPath();ctx.arc(0,0,size*.22,0,TAU);ctx.fill();
  for(let i=0;i<3;i+=1){
   const a=-Math.PI/2+i*TAU/3;
   ctx.beginPath();ctx.moveTo(0,0);ctx.arc(Math.cos(a)*size*.28,Math.sin(a)*size*.28,size*.42,a-.58,a+.58);
   ctx.closePath();ctx.fill();
  }
 }
 ctx.restore();
}

// A battlefield supply: a colour-coded container carrying the emblem of its
// contents, a halo and a ring that drains as its window closes, and a
// parachute while it drifts down to the snow.
function drawSupply(ctx,object,time){
 const def=SUPPLIES[object.supply]||SUPPLIES.shield;
 const {x,y}=object,r=object.radius;
 const color=def.color||'#ffe27a';
 const nuke=object.supply==='nuke';
 const pulse=.5+.5*Math.sin(time/(nuke?90:190));
 if(object.foot!=null)contactShadow(ctx,x,object.foot,r);
 ctx.save();
 if(object.falling){
  const sway=Math.sin(time/260)*5;
  ctx.strokeStyle='rgba(228,246,255,.8)';ctx.lineWidth=1.6;
  for(const side of [-1,1]){
   ctx.beginPath();ctx.moveTo(x+side*r*.5,y-r*.9);
   ctx.lineTo(x+sway+side*r*.86,y-r*2.3);ctx.stroke();
  }
  const canopy=ctx.createLinearGradient(x+sway,y-r*3.3,x+sway,y-r*2.1);
  canopy.addColorStop(0,'#ffffff');canopy.addColorStop(.62,color);canopy.addColorStop(1,'#27406e');
  ctx.fillStyle=canopy;
  ctx.beginPath();ctx.arc(x+sway,y-r*2.15,r*1.05,Math.PI,0);ctx.closePath();ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,.65)';ctx.lineWidth=1.2;
  ctx.beginPath();ctx.arc(x+sway,y-r*2.15,r*.62,Math.PI,0);ctx.stroke();
 }
 ctx.globalAlpha=.32+.4*pulse;
 ctx.strokeStyle=color;ctx.lineWidth=nuke?3:2;
 ctx.beginPath();ctx.arc(x,y,r+7+pulse*2,0,TAU);ctx.stroke();
 const body=ctx.createLinearGradient(x,y-r,x,y+r);
 body.addColorStop(0,'#f4fbff');body.addColorStop(.42,color);body.addColorStop(1,'#132a4d');
 ctx.globalAlpha=1;
 ctx.fillStyle=body;
 ctx.beginPath();ctx.roundRect?.(x-r*.86,y-r*.78,r*1.72,r*1.56,5);
 if(!ctx.roundRect)ctx.rect(x-r*.86,y-r*.78,r*1.72,r*1.56);
 ctx.fill();
 ctx.fillStyle='rgba(8,20,44,.32)';ctx.fillRect(x-r*.86,y-r*.22,r*1.72,3);
 ctx.fillStyle='rgba(255,255,255,.5)';ctx.fillRect(x-r*.7,y-r*.68,r*1.4,2.4);
 supplyGlyph(ctx,def.glyph,r*.6,nuke?'#2a1206':'#08203c',x,y);
 const span=Math.max(1,(object.expiresAt||0)-(object.landAt??object.spawnedAt??0));
 const left=object.expiresAt?clamp((object.expiresAt-time)/span,0,1):1;
 ctx.strokeStyle='rgba(8,18,42,.62)';ctx.lineWidth=3.2;
 ctx.beginPath();ctx.arc(x,y,r+11,0,TAU);ctx.stroke();
 ctx.strokeStyle=left<.28?'#ff8a6a':color;ctx.lineWidth=3;
 ctx.beginPath();ctx.arc(x,y,r+11,-Math.PI/2,-Math.PI/2+TAU*left);ctx.stroke();
 ctx.restore();
}

export function drawObject(ctx,object,time,sprites={}){
 const {x,y}=object;
 if(object.kind==='friend'){drawFriendBubble(ctx,object,time,sprites);return;}
 if(object.kind==='crate'){
  if(object.supply){drawSupply(ctx,object,time);return;}
  if(object.foot!=null)contactShadow(ctx,x,object.foot,object.radius);
  const span=Math.max(1,(object.expiresAt||0)-(object.spawnedAt||0));
  const left=object.expiresAt?clamp((object.expiresAt-time)/span,0,1):1;
  const pulse=.5+.5*Math.sin(time/180);
  ctx.strokeStyle=`rgba(255,226,122,${.3+.4*pulse})`;ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(x,y,object.radius+7+pulse*2,0,TAU);ctx.stroke();
  if(!sprite(ctx,sprites.crate,x,y,object.radius*2.3)){
   ctx.fillStyle='#8a5a34';ctx.fillRect(x-object.radius,y-object.radius*.8,object.radius*2,object.radius*1.6);
   ctx.fillStyle='#f4f8ff';
   ctx.beginPath();ctx.arc(x,y,object.radius*.4,0,TAU);ctx.fill();
  }
  ctx.strokeStyle='rgba(255,226,122,.85)';ctx.lineWidth=2.4;
  ctx.beginPath();ctx.arc(x,y,object.radius+11,-Math.PI/2,-Math.PI/2+TAU*left);ctx.stroke();
  return;
 }
 if(object.kind==='bomb'){
  const progress=clamp((time-object.dropAt)/Math.max(1,object.fallMs),0,1);
  groundMarker(ctx,object.targetX,object.targetY,26,'rgba(255,140,120,.75)',progress);
  ctx.save();
  ctx.setLineDash?.([4,5]);ctx.strokeStyle='rgba(255,150,130,.35)';ctx.lineWidth=1.4;
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(object.targetX,object.targetY-6);ctx.stroke();
  ctx.restore();
  const casing=ctx.createRadialGradient(x-5,y-7,0,x,y,object.radius);
  casing.addColorStop(0,'#9ba8ba');casing.addColorStop(.48,'#38405a');casing.addColorStop(1,'#070819');
  ctx.fillStyle=casing;ctx.beginPath();ctx.arc(x,y,object.radius,0,TAU);ctx.fill();
  ctx.fillStyle='#ff8a5a';ctx.beginPath();ctx.arc(x-object.radius*.3,y-object.radius*.3,object.radius*.32,0,TAU);ctx.fill();
  ctx.strokeStyle='#ffb066';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(x+object.radius*.5,y-object.radius*.7);ctx.lineTo(x+object.radius*1.1,y-object.radius*1.5);ctx.stroke();
  return;
 }
 if(object.kind==='bolt'){
  const charge=clamp((time-object.dropAt)/Math.max(1,object.launchAt-object.dropAt),0,1);
  // Friend snowballs are cold white; enemy projectiles glow warm.
  const friendly=object.source==='friend';
  groundMarker(ctx,object.targetX,object.targetY,16,
   friendly?'rgba(150,232,255,.7)':'rgba(255,170,120,.7)',charge);
  if(time<object.launchAt){
   const pulse=.5+.5*Math.sin(time/70);
   ctx.fillStyle=friendly?`rgba(200,244,255,${.5+.4*pulse})`:`rgba(255,180,120,${.5+.4*pulse})`;
   ctx.beginPath();ctx.arc(x,y,object.radius*.7+pulse*3,0,TAU);ctx.fill();
  } else {
   ctx.strokeStyle=friendly?'rgba(160,230,255,.5)':'rgba(255,200,150,.5)';ctx.lineWidth=3;
   ctx.beginPath();ctx.moveTo(object.startX,object.startY);ctx.lineTo(x,y);ctx.stroke();
   ctx.fillStyle=friendly?'#e8fbff':'#ffe1b8';
   ctx.beginPath();ctx.arc(x,y,object.radius*.6,0,TAU);ctx.fill();
  }
  return;
 }
 if(object.kind==='plug'){
  const pulse=.5+.5*Math.sin(time/110);
  ctx.strokeStyle=`rgba(255,226,122,${.35+.5*pulse})`;ctx.lineWidth=3;
  ctx.beginPath();ctx.arc(x,y,object.radius+6+pulse*2,0,TAU);ctx.stroke();
  if(!sprite(ctx,sprites.ice,x,y,object.radius*2.1)){
   ctx.fillStyle='#8fd8ff';ctx.beginPath();ctx.arc(x,y,object.radius,0,TAU);ctx.fill();
  }
  const width=object.radius*2;
  ctx.fillStyle='rgba(8,18,42,.7)';ctx.fillRect(x-width/2-1,y-object.radius-11,width+2,5);
  ctx.fillStyle='#9ff0ff';
  ctx.fillRect(x-width/2,y-object.radius-10,width*clamp(object.hp/Math.max(1,object.maxHp),0,1),3);
  return;
 }
 if(object.kind==='bonus'){
  const pulse=.5+.5*Math.sin(time/220);
  ctx.save();
  ctx.strokeStyle=`rgba(255,226,122,${.5+.4*pulse})`;ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(x,y,object.radius+5+pulse*3,0,TAU);ctx.stroke();
  const face=ctx.createRadialGradient(x-6,y-7,2,x,y,object.radius);
  face.addColorStop(0,'#fff3c4');face.addColorStop(1,'#e8a93c');
  ctx.fillStyle=face;ctx.beginPath();ctx.arc(x,y,object.radius,0,TAU);ctx.fill();
  if(sprites[object.userId]?.naturalWidth){
   ctx.clip();sprite(ctx,sprites[object.userId],x,y,object.radius*2);ctx.restore();return;
  }
  ctx.fillStyle='#3a2a10';ctx.font='700 15px system-ui,sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText((object.name||'F').slice(0,1).toUpperCase(),x,y+1);
  ctx.restore();
 }
}

function drawHazard(ctx,state,time){
 const hazard=state.hazard;
 if(!hazard)return;
 ctx.save();
 if(hazard.type==='blizzard'){
  const pulse=.5+.5*Math.sin(time/120);
  if(hazard.phase==='active'){
   ctx.fillStyle='rgba(226,244,255,.16)';ctx.fillRect(0,0,VIEW.width,VIEW.height);
   ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1.6;
   for(let index=0;index<26;index+=1){
    const seed=index*97.13;
    const y=(seed+time*.12)%VIEW.height;
    const travel=(seed*3.7+time*(.34+hazard.wind*.2))%VIEW.width;
    const x=(hazard.wind>0?travel:VIEW.width-travel);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-hazard.wind*22,y+6);ctx.stroke();
   }
  } else {
   ctx.fillStyle=`rgba(226,244,255,${.05+.1*pulse})`;ctx.fillRect(0,0,VIEW.width,VIEW.height);
  }
  ctx.restore();
  return;
 }
 if(hazard.type==='avalanche'){
  const lane=Math.abs(Math.floor(hazard.lane||0))%LANES.length;
  const x=LANES[lane];
  const pulse=.5+.5*Math.sin(time/90);
  const far=groundPoint(x,0,0);
  ctx.fillStyle=`rgba(200,236,255,${.15+.14*pulse})`;ctx.beginPath();
  ctx.moveTo(far.x-17,HORIZON);ctx.lineTo(far.x+17,HORIZON);
  ctx.lineTo(x+36,FRONT);ctx.lineTo(x-36,FRONT);ctx.fill();
  ctx.strokeStyle='#d6f2ffbb';ctx.lineWidth=2;
  for(let i=0;i<4;i++){
   const p=groundPoint(x,(time/1400+i/4)%1,15);
   ctx.beginPath();ctx.moveTo(p.x-p.radius,p.foot);ctx.lineTo(p.x,p.foot+8);ctx.lineTo(p.x+p.radius,p.foot);ctx.stroke();
  }
 }
 ctx.restore();
}

function drawLauncher(ctx,state,sprites,pull,kick,still){
 const {x,y}=SLING_ORIGIN;
 const id=state.weapon,tint=state.weaponDef.tint;
 const direct=!!pull?.direct;
 const pouch=pouchPoint(pull,state.version);
 const dx=direct?0:pouch.x-x;
 const dy=direct?0:pouch.y-y;
 // Armed weapons aim at the finger, or straight up the field when idle, so
 // the barrel, the hands and the recoil all point where the shot will go.
 const aim=direct?{x:pull.x-x,y:pull.y-y}:(state.weaponDef?.charge?null:{x:0,y:-220});
 const pilot=sprites.models?.pilot('pilot'+id,state.time,still?0:state.time,dx,dy,kick>0,kick,id,aim);
 // The pilot stands right beside the sling, so the fork is drawn first and the
 // pilot leans in front of it: the hands on the handle and the pulled pouch
 // stay visible instead of hiding behind the frame.
 const onTop=id==='slingshot'&&!!pilot;
 if(pilot&&!onTop)ctx.drawImage(pilot,x-155,y-36,240,144);
 if(!pilot&&!onTop)sprite(ctx,sprites.explorer,x-73,y+49,119);
 ctx.save();ctx.translate(x,y);
 if(id==='slingshot'){
  sprite(ctx,sprites.fork,0,30,122);
  if(onTop)ctx.drawImage(pilot,-155,-36,240,144);
  for(const side of [-1,1]){
   ctx.beginPath();ctx.moveTo(side*47,-17);ctx.lineTo(dx,dy+kick*6);
   ctx.strokeStyle='#261d24';ctx.lineWidth=6;ctx.stroke();
   ctx.strokeStyle='#cc8e4d';ctx.lineWidth=2;ctx.stroke();
  }
  const snow=ctx.createRadialGradient(dx-4,dy-4,1,dx,dy,13);
  snow.addColorStop(0,'white');snow.addColorStop(1,'#7ea8d0');
  ctx.fillStyle=snow;ctx.beginPath();ctx.arc(dx,dy,12,0,TAU);ctx.fill();
 }else if(!pilot){
  // Illustrated fallback: tilt the barrel toward the same aim the model uses.
  const tilt=direct?Math.max(-.62,Math.min(.62,Math.atan2(aim.x,-aim.y))):0;
  ctx.translate(0,57);ctx.rotate?.(tilt);ctx.translate(0,kick*9);
  const barrel=(x,y,w,h,color)=>{
   const steel=ctx.createLinearGradient(x,0,x+w,0);
   for(const [p,c] of [[0,'#081527'],[.15,color],[.3,'#d3edff'],[.48,color],[.8,'#142136'],[1,'#050e19']])steel.addColorStop(p,c);
   ctx.fillStyle=steel;ctx.fillRect(x,y,w,h);
  };
  barrel(-10,-36,20,52,'#563d2e');
  const count=id==='breaker'?3:id==='avalanche'?5:1;
  for(let i=0;i<count;i++){
   const w=count===5?7:12;
   const offset=(i-count/2)*w;
   const length=id==='rifle'?104:id==='breaker'?84-Math.abs(i-1)*13:82;
   barrel(offset,-length,w,length-22,'#4b6072');
   barrel(offset-1,-length-2,w+2,10,'#708391');
   ctx.fillStyle=tint;ctx.fillRect(offset,-length+8,w,3);
  }
  const heavy=id==='nuke'||id==='cryo',w=heavy?42:id==='rifle'?24:36;
  barrel(-w/2,-58,w,48,heavy?tint:'#697987');
  for(let i=0;i<5;i++){ctx.fillStyle='#0c1e2e';ctx.fillRect(-w*.35,-47+i*6,w*.7,3);}
  if(id==='rifle'){barrel(7,-65,12,34,'#162f45');ctx.fillStyle=tint;ctx.fillRect(8,-33,10,3);}
  if(id==='avalanche'){
   for(const x of [-27,17])barrel(x,-47,11,30,'#d4983f');
   for(let i=0;i<4;i++){ctx.fillStyle='#ffa940';ctx.fillRect(-12,-53+i*8,24,2);}
  }
  if(heavy){
   for(const x of [-25,14])barrel(x,-66,11,54,id==='nuke'?'#cb7729':'#38ccef');
   const core=ctx.createRadialGradient(-3,-38,1,0,-33,19);
   core.addColorStop(0,'white');core.addColorStop(.5,id==='nuke'?'#ff7636':'#37edff');core.addColorStop(1,'#121d40');
   ctx.fillStyle=core;ctx.beginPath();ctx.arc(0,-33,id==='nuke'?18:12,0,TAU);ctx.fill();
  }
  if(kick){ctx.fillStyle=tint;ctx.beginPath();ctx.moveTo(-8,-85);ctx.lineTo(0,-85-kick*38);ctx.lineTo(8,-85);ctx.fill();}
 }
 ctx.restore();
}

// Where the pouch (and the ball resting in it) sits for a pull. Rules v5 uses
// the original pouch: the ball sits exactly at the pulled vector, the same
// value the arc and the flight read. Earlier rules cap the draw length at the
// radius their arc saturates at.
export function pouchPoint(pull,version=4){
 const x=Number(pull?.x)||0,y=Math.max(0,Number(pull?.y)||0);
 if(version>=5)return {x:SLING_ORIGIN.x+clamp(x,-PULL_X,PULL_X),y:SLING_ORIGIN.y+Math.min(PULL_Y,y)};
 const length=Math.hypot(x,y);
 const scale=length>PULL_MAX?PULL_MAX/length:1;
 return {x:SLING_ORIGIN.x+x*scale,y:SLING_ORIGIN.y+y*scale};
}

export function drawAim(ctx,state,pull,heldMs=0){
 if(!pull)return false;
 const def=state.weaponDef||{};
 const direct=!!pull.direct;
 const classic=state.version>=5;
 const drawn=classic?Math.max(0,Math.min(PULL_Y,Number(pull.y)||0)):Math.hypot(Number(pull.x)||0,Number(pull.y)||0);
 if(!direct&&(classic?drawn:state.version>=4?drawn:(Number(pull.y)||0))<(classic?PULL_MIN:14))return false;
 const aim=aimPath(state,pull,heldMs);
 const points=aim.points;
 if(!points?.length)return false;
 ctx.save();
 if(direct){
  // Direct-fire weapons: a sight line to the exact impact point, a reticle and
  // the blast area that will be covered there.
  const end=points[points.length-1];
  const tint=def.tint||'#9ff0ff';
  ctx.setLineDash?.([5,6]);
  ctx.strokeStyle='rgba(190,238,255,.45)';ctx.lineWidth=1.8;
  ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);ctx.lineTo(end.x,end.y);ctx.stroke();
  ctx.setLineDash?.([]);
  for(const shard of def.kind==='fan'?shardPulls(state,pull):[]){
   const path=aimPath(state,shard.pull,heldMs).points;
   const tip=path[path.length-1];
   ctx.strokeStyle='rgba(184,244,255,.38)';ctx.lineWidth=1.6;
   ctx.beginPath();ctx.moveTo(path[0].x,path[0].y);ctx.lineTo(tip.x,tip.y);ctx.stroke();
  }
  // Overcharge widens every blast, so the reticle shows the area the shot will
  // really cover rather than the plain one.
  const wide=state.overchargeUntil>state.time?OVERCHARGE.splash:1;
  const blast=def.kind==='freeze'?(def.freezeRadius||0):def.kind==='fan'?24:(def.splash||0)*wide;
  if(blast>0){
   ctx.strokeStyle='rgba(159,240,255,.5)';ctx.lineWidth=1.6;
   ctx.beginPath();ctx.arc(end.x,end.y,blast,0,TAU);ctx.stroke();
  }
  ctx.strokeStyle=tint;ctx.lineWidth=2.4;
  ctx.beginPath();ctx.arc(end.x,end.y,11,0,TAU);ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(end.x-17,end.y);ctx.lineTo(end.x-5,end.y);
  ctx.moveTo(end.x+5,end.y);ctx.lineTo(end.x+17,end.y);
  ctx.moveTo(end.x,end.y-17);ctx.lineTo(end.x,end.y-5);
  ctx.moveTo(end.x,end.y+5);ctx.lineTo(end.x,end.y+17);
  ctx.stroke();
  ctx.restore();
  return true;
 }
 // Slingshot: the guide is the exact point list the projectile will fly.
 ctx.setLineDash?.([3,7]);
 ctx.strokeStyle='rgba(190,238,255,.5)';ctx.lineWidth=2.2;
 ctx.beginPath();
 ctx.moveTo(points[0].x,points[0].y);
 for(let index=1;index<points.length;index+=1)ctx.lineTo(points[index].x,points[index].y);
 ctx.stroke();
 ctx.setLineDash?.([]);
 for(let index=4;index<points.length;index+=9){
  const point=points[index];
  ctx.fillStyle=`rgba(226,248,255,${(.85-index/points.length*.6).toFixed(2)})`;
  ctx.beginPath();ctx.arc(point.x,point.y,2.4,0,TAU);ctx.fill();
 }
 const tint=aim.power.charge>=.66?'#ffe27a':aim.power.charge>=.28?'#9ff0ff':'#ffffff';
 const pouch=pouchPoint(pull,state.version);
 ctx.strokeStyle='rgba(255,226,122,.4)';ctx.lineWidth=1.4;
 ctx.setLineDash?.([2,5]);
 ctx.beginPath();ctx.moveTo(pouch.x,pouch.y);ctx.lineTo(points[0].x,points[0].y);ctx.stroke();
 ctx.setLineDash?.([]);
 // Where a lob drops through the enemy line, so a high arc reads as a target
 // rather than a miss. Earlier rules never showed this.
 if(classic){
  const drop=descendingCrossing(points,STOP_Y-4);
  if(drop){
   ctx.strokeStyle='rgba(255,226,122,.8)';ctx.lineWidth=1.8;
   ctx.beginPath();ctx.ellipse(drop.x,drop.y+4,13,5,0,0,TAU);ctx.stroke();
   ctx.beginPath();ctx.moveTo(drop.x,drop.y-7);ctx.lineTo(drop.x,drop.y+1);ctx.stroke();
  }
 }
 const last=points[points.length-1]||points[0];
 ctx.strokeStyle=tint;ctx.lineWidth=2.4;
 ctx.beginPath();ctx.arc(last.x,last.y,9+aim.power.charge*8,0,TAU);ctx.stroke();
 ctx.fillStyle=tint;
 ctx.beginPath();ctx.arc(pouch.x,pouch.y,Math.max(4,(def.charge?aim.power.radius:11)*.78),0,TAU);ctx.fill();
 ctx.restore();
 return true;
}

// The first point of the arc that is on its way down through `y`.
export function descendingCrossing(points,y){
 if(!Array.isArray(points))return null;
 for(let index=1;index<points.length;index+=1){
  const point=points[index],previous=points[index-1];
  if(point.y>=y&&previous.y<y&&point.y>=previous.y)return point;
 }
 return null;
}

function drawBackground(ctx,sprites,mx,my){
 const image=sprites.background;
 if(image?.naturalWidth&&image?.naturalHeight){
  // Expand the view around the snow line instead of centring a CSS crop.
  // Scenery may bleed into the margins. Touch and combat stay in field units.
  const width=VIEW.width+2*mx,height=VIEW.height+2*my;
  const scale=Math.max(width/image.naturalWidth,(HORIZON+my)/(.45*image.naturalHeight),
   (VIEW.height-HORIZON+my)/(.55*image.naturalHeight));
  const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
  ctx.drawImage(image,(VIEW.width-w)/2,HORIZON-.45*h,w,h);
  ctx.fillStyle='rgba(8,18,48,.30)';ctx.fillRect(-mx,-my,width,height);
  return;
 }
 const sky=ctx.createLinearGradient(0,0,0,VIEW.height);
 sky.addColorStop(0,'#0b1640');sky.addColorStop(.45,'#33427d');
 sky.addColorStop(.78,'#9fb4d8');sky.addColorStop(1,'#dfeaf7');
 ctx.fillStyle=sky;ctx.fillRect(0,0,VIEW.width,VIEW.height);
 ctx.fillStyle='rgba(255,255,255,.85)';
 ctx.beginPath();ctx.arc(VIEW.width*.78,86,26,0,TAU);ctx.fill();
}

// Persistent battlefield damage. Each mark is a handful of flat shapes so a
// full cap of marks costs a fraction of one enemy draw.
function drawMarks(ctx,marks){
 if(!marks?.length)return;
 ctx.save();
 for(const mark of marks){
  const r=mark.r,seed=mark.seed;
  if(mark.type==='crater'){
   ctx.fillStyle='rgba(9,22,50,.44)';
   ctx.beginPath();ctx.ellipse(mark.x,mark.y,r,r*.42,0,0,TAU);ctx.fill();
   ctx.strokeStyle='rgba(208,236,255,.3)';ctx.lineWidth=Math.max(1.3,r*.11);
   ctx.beginPath();ctx.ellipse(mark.x,mark.y,r*.92,r*.36,0,0,TAU);ctx.stroke();
  }else if(mark.type==='scorch'){
   ctx.fillStyle='rgba(18,12,28,.32)';
   ctx.beginPath();ctx.ellipse(mark.x,mark.y,r*.8,r*.34,0,0,TAU);ctx.fill();
  }else if(mark.type==='splat'){
   ctx.fillStyle='rgba(224,244,255,.46)';
   ctx.beginPath();ctx.ellipse(mark.x,mark.y,r*.9,r*.34,0,0,TAU);ctx.fill();
   ctx.fillStyle='rgba(255,255,255,.3)';
   ctx.beginPath();ctx.ellipse(mark.x-r*.22,mark.y-r*.05,r*.3,r*.13,0,0,TAU);ctx.fill();
  }else if(mark.type==='ice'){
   ctx.fillStyle='rgba(150,232,255,.62)';
   for(let i=0;i<5;i+=1){
    const angle=seed*TAU+i*1.37;
    const reach=r*(.2+.62*((seed+i*.37)%1));
    const size=Math.max(1.6,r*(.18+.2*((seed*2+i*.21)%1)));
    const cx=mark.x+Math.cos(angle)*reach,cy=mark.y+Math.sin(angle)*reach*.55;
    ctx.beginPath();
    ctx.moveTo(cx-size,cy+size*.6);ctx.lineTo(cx+size*.3,cy-size);ctx.lineTo(cx+size,cy+size*.7);
    ctx.closePath();ctx.fill();
   }
  }else if(mark.type==='debris'){
   ctx.fillStyle='rgba(88,120,164,.6)';
   for(let i=0;i<4;i+=1){
    const angle=seed*TAU+i*1.9;
    const reach=r*(.2+.5*((seed+i*.53)%1));
    const size=Math.max(1.5,r*(.13+.15*((seed*3+i*.29)%1)));
    ctx.fillRect(mark.x+Math.cos(angle)*reach-size*.5,mark.y+Math.sin(angle)*reach*.55-size*.35,size,size*.7);
   }
  }else if(mark.type==='scuff'){
   ctx.fillStyle='rgba(28,56,104,.22)';
   ctx.beginPath();ctx.ellipse(mark.x,mark.y,r*.9,r*.36,0,0,TAU);ctx.fill();
  }
 }
 ctx.restore();
}

// Ground enemies churn the snow as they move. Footprints are throttled by
// distance so a walking enemy adds a few marks, not one per frame.
function trackScuffs(fx,enemies){
 if(!fx||!Array.isArray(enemies))return;
 const tracks=fx.tracks??(fx.tracks={});
 for(const enemy of enemies){
  if(enemy.dead||enemy.foot==null)continue;
  const last=tracks[enemy.id];
  if(last&&Math.hypot(enemy.x-last.x,enemy.foot-last.y)<17)continue;
  tracks[enemy.id]={x:enemy.x,y:enemy.foot};
  if(!last&&enemy.foot<=HORIZON+2)continue;
  stampMark(fx,'scuff',enemy.x+(enemy.id%2?5:-5),enemy.foot,{r:Math.max(4,enemy.radius*.32)});
 }
 // Forget enemies that have left the field so a long run keeps a bounded map.
 const keys=Object.keys(tracks);
 if(keys.length>240)for(const key of keys.slice(0,keys.length-120))delete tracks[key];
}

function drawLanes(ctx,time,margin){
 ctx.save();
 ctx.fillStyle='rgba(6,14,38,.34)';
 for(const x of LANES){
  const far=groundPoint(x,0,0);
  ctx.fillStyle='#173c6510';ctx.beginPath();ctx.moveTo(far.x-12,HORIZON);ctx.lineTo(far.x+12,HORIZON);
  ctx.lineTo(x+25,FRONT);ctx.lineTo(x-25,FRONT);ctx.fill();
 }
 // Snow bank in front of the barricade.
 const bank=ctx.createLinearGradient(0,STOP_Y-4,0,VIEW.height);
 bank.addColorStop(0,'rgba(232,244,255,.76)');
 bank.addColorStop(.5,'rgba(206,228,248,.38)');
 bank.addColorStop(1,'rgba(158,196,232,0)');
 ctx.fillStyle=bank;
 ctx.beginPath();
 ctx.moveTo(-margin,STOP_Y+2);
 for(let x=0;x<=VIEW.width;x+=24){
  ctx.lineTo(x,STOP_Y+2+Math.sin((x+time*.02)/38)*3);
 }
 ctx.lineTo(VIEW.width+margin,STOP_Y+2);ctx.lineTo(VIEW.width+margin,VIEW.height);ctx.lineTo(-margin,VIEW.height);ctx.closePath();ctx.fill();
 ctx.strokeStyle='rgba(255,120,120,.4)';
 ctx.setLineDash?.([6,8]);ctx.lineWidth=1.6;
 ctx.beginPath();ctx.moveTo(0,FRONT);ctx.lineTo(VIEW.width,FRONT);ctx.stroke();
 ctx.setLineDash?.([]);
 ctx.restore();
}

// One ice slab of the barricade, used by the standing wall and by the Shield
// Repair rebuild animation.
function barricadeSlab(ctx,sprites,x,y,cell){
 if(sprite(ctx,sprites.slab,x,y,42))return;
 ctx.fillStyle='rgba(86,158,214,.92)';
 ctx.beginPath();ctx.roundRect?.(x-cell*.42,y-19,cell*.84,38,7);
 if(!ctx.roundRect)ctx.rect(x-cell*.42,y-19,cell*.84,38);
 ctx.fill();
 ctx.fillStyle='rgba(232,248,255,.85)';
 ctx.fillRect(x-cell*.36,y-21,cell*.72,7);
}

function drawBarricade(ctx,state,sprites,fx){
 const cover=clamp(Math.round(Number(state.cover)||0),0,BARRICADE_MAX);
 const cell=VIEW.width/BARRICADE_MAX;
 const building=new Map();
 for(const slab of fx?.rebuilds||[])building.set(slab.slot,slab);
 for(let index=0;index<cover;index+=1){
  const x=cell*(index+.5),y=FRONT+20;
  const rebuild=building.get(index);
  if(rebuild&&rebuild.life>0){
   // A rebuilt block rises into its slot with a mint glow so the repair is
   // unmistakable on the wall itself.
   const t=clamp(1-rebuild.life/rebuild.maxLife,0,1);
   ctx.save();
   ctx.translate(0,-(1-t)*28);
   const glow=ctx.createLinearGradient(x,y-58,x,y+24);
   glow.addColorStop(0,'rgba(125,255,178,0)');glow.addColorStop(.7,'rgba(125,255,178,.45)');
   glow.addColorStop(1,'rgba(125,255,178,0)');
   ctx.fillStyle=glow;ctx.fillRect(x-cell*.5,y-58,cell,82);
   barricadeSlab(ctx,sprites,x,y,cell);
   ctx.strokeStyle='rgba(149,255,193,.9)';ctx.lineWidth=2;
   ctx.setLineDash?.([4,4]);ctx.strokeRect(x-cell*.42,y-19,cell*.84,38);ctx.setLineDash?.([]);
   ctx.restore();
   continue;
  }
  barricadeSlab(ctx,sprites,x,y,cell);
 }
 // Empty slots read as broken barricade gaps.
 ctx.strokeStyle='rgba(120,180,226,.28)';ctx.lineWidth=1.4;
 for(let index=cover;index<BARRICADE_MAX;index+=1){
  const x=cell*(index+.5);
  ctx.setLineDash?.([4,5]);
  ctx.strokeRect(x-cell*.42,FRONT+1,cell*.84,38);
  ctx.setLineDash?.([]);
 }
}

export function drawFx(ctx,fx){
 if(!fx)return;
 ctx.save();
 if(fx.detonation){
  const t=clamp(1-fx.detonation/1500,0,1);
  const nx=fx.nukeAt?.x??180,ny=fx.nukeAt?.y??218;
  const shock=ctx.createRadialGradient(nx,ny,0,nx,ny,30+t*370);
  shock.addColorStop(0,'#fffce5');shock.addColorStop(.28,'#ffbc5bce');
  shock.addColorStop(.7,'#fa732900');shock.addColorStop(.88,'#c4fbffab');shock.addColorStop(1,'#5daaff00');
  ctx.globalAlpha=(1-t)*.82;ctx.fillStyle=shock;ctx.fillRect(0,0,360,520);
  const beam=ctx.createLinearGradient(nx-42,0,nx+42,0);
  beam.addColorStop(0,'#a5faff00');beam.addColorStop(.5,'#ffffff');beam.addColorStop(1,'#a5faff00');
  ctx.fillStyle=beam;ctx.fillRect(nx-42,0,84,Math.max(0,ny));
  ctx.globalAlpha=1;
 }
 for(const trail of fx.trails||[]){
  const grown=clamp(1-trail.life/trail.maxLife,0,1);
  const end=Math.max(2,Math.ceil(trail.points.length*Math.min(1,grown*1.6)));
  ctx.globalAlpha=clamp(trail.life/trail.maxLife,0,1)*.85;
  ctx.strokeStyle=trail.color;ctx.lineWidth=trail.width;
  ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();
  ctx.moveTo(trail.points[0].x,trail.points[0].y);
  for(let index=1;index<end&&index<trail.points.length;index+=1)ctx.lineTo(trail.points[index].x,trail.points[index].y);
  ctx.stroke();
  ctx.globalAlpha=1;
 }
 for(const halo of fx.rings){
  if(halo.delay>0)continue;
  const t=1-halo.life/halo.maxLife;
  ctx.globalAlpha=Math.max(0,1-t);
  ctx.strokeStyle=halo.color;ctx.lineWidth=halo.width*(1-t*.6);
  ctx.beginPath();ctx.arc(halo.x,halo.y,halo.from+(halo.to-halo.from)*t,0,TAU);ctx.stroke();
 }
 ctx.globalAlpha=1;
 for(const particle of fx.particles){
  ctx.globalAlpha=clamp(particle.life/particle.maxLife,0,1);
  ctx.fillStyle=particle.color;
  ctx.beginPath();ctx.arc(particle.x,particle.y,particle.size,0,TAU);ctx.fill();
 }
 ctx.globalAlpha=1;
 ctx.textAlign='center';ctx.textBaseline='middle';
 for(const floater of fx.floaters){
  const t=1-floater.life/floater.maxLife;
  ctx.globalAlpha=clamp(1.25-t*1.25,0,1);
  ctx.font=`800 ${floater.size}px system-ui,sans-serif`;
  ctx.fillStyle='rgba(8,18,42,.75)';
  ctx.fillText(floater.text,floater.x+1,floater.y+1);
  ctx.fillStyle=floater.color;
  ctx.fillText(floater.text,floater.x,floater.y);
 }
 ctx.globalAlpha=1;
 ctx.restore();
}

// Full frame. Every layer reads the simulation state, so a replay and a live run
// produce the same picture for the same tick.
// Distant scenery stays above the barricade and behind every target.
function drawHorizon(ctx,tier){
 if(tier===1)return;
 ctx.save();
 const fog=ctx.createLinearGradient(0,58,0,187);
 fog.addColorStop(0,'#142744db');fog.addColorStop(.7,'#234267bd');fog.addColorStop(1,'#7bbaff00');
 for(const sign of [-1,1]){
  ctx.save();ctx.translate(sign===1?0:360,0);ctx.scale(sign,1);
  if(tier===2){
   // Frost-covered watchtowers with warm slit windows.
   for(const [x,y,w] of [[65,98,21],[24,65,32],[110,119,13]]){
    ctx.fillStyle=fog;ctx.fillRect(x,y,w,184-y);
    ctx.fillStyle='#bddbffbf';ctx.fillRect(x-3,y,w+6,3);
    for(let j=0;j<3;j++){
     ctx.fillStyle='#274668';ctx.fillRect(x+j*w*.4,y-8,w*.23,8);
     ctx.fillStyle='#ffce86ba';ctx.fillRect(x+w*.45,y+9+j*13,2,6);
    }
   }
  }else if(tier===3){
   // Broken aqueduct spanning the valley.
   ctx.fillStyle=fog;ctx.fillRect(0,92,121,12);
   ctx.fillStyle='#d6fbffad';ctx.fillRect(0,91,121,3);
   for(let x=10;x<120;x+=49){
    ctx.fillStyle=fog;ctx.beginPath();ctx.moveTo(x-19,102);
    ctx.lineTo(x+30,102);ctx.quadraticCurveTo(x+11,108,x+11,138);
    ctx.lineTo(x+11,185);ctx.lineTo(x,185);ctx.lineTo(x,138);
    ctx.quadraticCurveTo(x,108,x-19,102);ctx.fill();
   }
  }else{
   // Fractured ice cliffs and suspended storm crystals.
   for(let i=0;i<7;i++){
    const x=i*14,y=40+i*12+Math.sin(i*4+sign)*17;
    const foot=tier===5?y+37:183;
    ctx.fillStyle=fog;ctx.beginPath();ctx.moveTo(x-22,foot);
    ctx.lineTo(x+14,y);ctx.lineTo(x+30,foot);ctx.fill();
    ctx.fillStyle=tier===5?'#e3afff99':'#d8ffff99';
    ctx.beginPath();ctx.moveTo(x+14,y);ctx.lineTo(x+23,foot);
    ctx.lineTo(x+32,foot);ctx.fill();
   }
  }
  ctx.restore();
 }
 ctx.restore();
}

// Premium projectile art. The ball is drawn at exactly the radius the engine
// collides with, textured as packed snow with ice crystals, spun by its own
// flight age, with a soft ground shadow for depth and a trail of its real past
// positions. Ammunition changes the palette: plain snow, ice, gold, rifle
// rounds, cannon shells and overcharged shots.
const AMMO_LOOK={
 snow:{core:'#ffffff',mid:'#d5ecff',edge:'#7ea9d2',crystal:null,trail:'rgba(214,238,255,'},
 ice:{core:'#f2feff',mid:'#8adcff',edge:'#2b7cc0',crystal:'#e4faff',trail:'rgba(140,220,255,'},
 gold:{core:'#fffce9',mid:'#ffd35a',edge:'#b4700e',crystal:'#fff3b0',trail:'rgba(255,220,120,'},
 round:{core:'#f7ffff',mid:'#a9ecff',edge:'#3a84b6',crystal:'#d4f6ff',trail:'rgba(180,236,255,'},
 shell:{core:'#fff4d6',mid:'#ffb45e',edge:'#a04a15',crystal:null,trail:'rgba(255,178,108,'},
 shard:{core:'#f4ffff',mid:'#b8f4ff',edge:'#3f8fab',crystal:'#e6fcff',trail:'rgba(190,244,255,'},
 cryo:{core:'#f2fdff',mid:'#7bdcff',edge:'#1f76b4',crystal:'#dff9ff',trail:'rgba(150,226,255,'},
};

// Which ammunition a shot is carrying. Only the engine's own shot options
// decide, so the look can never imply damage the projectile does not have.
export function shotLook(shot){
 const weapon=shot?.weapon||'slingshot';
 if(weapon==='rifle')return 'round';
 if(weapon==='avalanche')return 'shell';
 if(weapon==='breaker')return 'shard';
 if(weapon==='cryo')return 'cryo';
 const damage=shot?.options?.damage??1;
 return damage>=3?'gold':damage>=2?'ice':'snow';
}

export function drawProjectile(ctx,shot,time=0){
 const r=projectileRadius(shot,shot.y);
 const look=AMMO_LOOK[shotLook(shot)]||AMMO_LOOK.snow;
 const charged=!!shot.options?.overcharge;
 const {x,y}=shot;
 ctx.save();
 const points=shot.points||[];
 if(points.length>1&&shot.index>0){
  const back=Math.min(shot.index,9);
  for(let i=1;i<=4;i+=1){
   const p=points[shot.index-Math.min(back,Math.ceil(back*i/4))]||points[0];
   ctx.globalAlpha=(1-i/5.4)*.5;
   ctx.fillStyle=`${look.trail}.9)`;
   ctx.beginPath();ctx.arc(p.x,p.y,r*(1-i*.16),0,TAU);ctx.fill();
  }
  ctx.globalAlpha=1;
 }
 // Depth: a soft shadow on the snow under the ball.
 ctx.fillStyle='rgba(8,20,44,.22)';
 ctx.beginPath();ctx.ellipse(x,y+r*1.5,r*.95,r*.34,0,0,TAU);ctx.fill();
 if(charged){
  ctx.globalAlpha=.5+.3*Math.sin(time/60);
  ctx.strokeStyle='#ffe27a';ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(x,y,r+4,0,TAU);ctx.stroke();
  ctx.globalAlpha=1;
 }
 const body=ctx.createRadialGradient(x-r*.35,y-r*.4,r*.12,x,y,r);
 body.addColorStop(0,look.core);body.addColorStop(.55,look.mid);body.addColorStop(1,look.edge);
 ctx.fillStyle=body;
 ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fill();
 // Packed-snow grain, rotating with flight so the ball visibly spins.
 const spin=shot.age/95+shot.index*.02;
 for(let i=0;i<7;i+=1){
  const a=spin+i*1.9,t=Math.sin(i*2.7+1.3)*.42;
  ctx.fillStyle=i%2?'rgba(255,255,255,.5)':'rgba(90,128,176,.3)';
  ctx.beginPath();ctx.arc(x+Math.cos(a)*r*t,y+Math.sin(a)*r*t,r*.13,0,TAU);ctx.fill();
 }
 // Ice crystals on frozen, gold and overcharged ammunition.
 if(look.crystal||charged){
  ctx.fillStyle=charged?'#fff3b0':look.crystal;
  for(let i=0;i<5;i+=1){
   const a=spin*1.4+i*TAU/5,rad=r*(.52+.16*Math.sin(i*1.7));
   const cx=x+Math.cos(a)*rad,cy=y+Math.sin(a)*rad;
   ctx.beginPath();ctx.moveTo(cx-r*.2,cy+r*.14);ctx.lineTo(cx,cy-r*.22);ctx.lineTo(cx+r*.2,cy+r*.16);
   ctx.closePath();ctx.fill();
  }
 }
 ctx.strokeStyle='rgba(255,255,255,.75)';ctx.lineWidth=Math.max(1.2,r*.12);
 ctx.beginPath();ctx.arc(x,y,r*.82,Math.PI*1.05,Math.PI*1.55);ctx.stroke();
 if(charged){
  // Electrical arcs around an overcharged shot.
  ctx.strokeStyle='rgba(255,246,190,.9)';ctx.lineWidth=1.6;
  for(let i=0;i<2;i+=1){
   const a=time/90+i*Math.PI;
   ctx.beginPath();
   ctx.moveTo(x+Math.cos(a)*(r+2),y+Math.sin(a)*(r+2));
   ctx.lineTo(x+Math.cos(a+.5)*(r+7),y+Math.sin(a+.5)*(r+7));
   ctx.lineTo(x+Math.cos(a+.2)*(r+11),y+Math.sin(a+.2)*(r+11));
   ctx.stroke();
  }
 }
 ctx.restore();
}

export function drawScene(ctx,state,{marginX=0,marginY=0,sprites={},pull=null,heldMs=0,fx=null,reduced=false,shotAt=-1000}={}){
 const time=state.time;
 ctx.save();
 drawBackground(ctx,sprites,marginX,marginY);
 if(fx?.shake)ctx.translate((Math.random()-.5)*fx.shake,(Math.random()-.5)*fx.shake);
 const tier=state.config?.tier||1;
 const light=ctx.createLinearGradient(0,0,0,370);
 light.addColorStop(0,'#35568000');light.addColorStop(.19,['','#2477c026','#f6845366','#3afbd155','#cfeaffaa','#a23afd88'][tier]);
 light.addColorStop(1,'#3e80ca00');ctx.fillStyle=light;ctx.fillRect(-marginX,0,VIEW.width+2*marginX,370);
 drawHorizon(ctx,tier);
 if(tier>=3){
  for(let i=0;i<80;i++){
   const x=i*5,y=39+25*Math.sin(i/17+(reduced?0:time/7000));
   const g=ctx.createLinearGradient(x,y-42,x,y+40);
   g.addColorStop(0,'#32ffce00');g.addColorStop(.58,tier===5?'#e1afff50':'#8fffff44');g.addColorStop(1,'#32ffce00');
   ctx.fillStyle=g;ctx.fillRect(x,y-42,5,82);
  }
 }
 if(!reduced){
  ctx.fillStyle='#def6ff88';
  for(let i=0;i<72;i++){
   const y=(i*91+time*(.008+i%4*.009))%400;
   ctx.fillRect((i*53+Math.sin(y*.025)*7)%360,y,1+i%2,1+i%2);
  }
 }
 drawLanes(ctx,reduced?0:time,marginX);
 trackScuffs(fx,state.enemies);
 drawMarks(ctx,fx?.marks);
 drawBarricade(ctx,state,sprites,fx);
 drawHazard(ctx,state,time);
 const layers=[...state.enemies,...state.objects].sort((a,b)=>(a.foot??a.y)-(b.foot??b.y));
 for(const item of layers){
  if(item.def)drawEnemy(ctx,item,time,sprites.models,reduced);
  else drawObject(ctx,item,time,sprites);
 }
 drawLauncher(ctx,state,sprites,pull||(state.weaponDef?.charge?null:state.lastPull),reduced?0:Math.max(0,1-(time-shotAt)/220)**2,reduced);
 for(const shot of state.projectiles||[])drawProjectile(ctx,shot,reduced?0:time);
 if(pull)drawAim(ctx,state,pull,heldMs);
 drawFx(ctx,fx);
 if(fx?.flash>0){
  ctx.globalAlpha=clamp(fx.flash,0,.85);
  ctx.fillStyle=fx.flashTint||'#ffffff';
  ctx.fillRect(-20,-20,VIEW.width+40,VIEW.height+40);
  ctx.globalAlpha=1;
 }
 const vignette=ctx.createRadialGradient(VIEW.width/2,VIEW.height*.45,VIEW.width*.35,VIEW.width/2,VIEW.height*.45,VIEW.height*.72);
 vignette.addColorStop(0,'rgba(6,12,32,0)');vignette.addColorStop(1,'rgba(6,12,32,.5)');
 ctx.fillStyle=vignette;ctx.fillRect(-marginX,-marginY,VIEW.width+2*marginX,VIEW.height+2*marginY);
 ctx.restore();
}
