// Frost Siege canvas renderer and effects. Pure drawing code: it reads engine
// state, never mutates it, and falls back to vector art when a sprite has not
// loaded, so the whole layer is testable with a recording 2D context.
import {BARRICADE_MAX,FIELD,LANES,SLING_ORIGIN,STOP_Y} from './frostSiegeDefs.js';
import {aimPath} from './frostSiegeEngine.js';

export const VIEW={width:FIELD.width,height:FIELD.height};
const TAU=Math.PI*2;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const rand=(min,max)=>min+Math.random()*(max-min);
const MAX_PARTICLES=260;

// Screen drag in CSS pixels becomes the engine's pull vector in field units.
export function pointerPull(dx,dy,scale=1){
 const step=Math.max(.2,Number(scale)||1);
 return {x:clamp(dx/step,-52,52),y:clamp(dy/step,0,150)};
}

export function createFx(){
 return {particles:[],floaters:[],rings:[],trails:[],shake:0,flash:0,flashTint:'#ffffff'};
}

// Shots resolve instantly inside the engine, so the streak the player sees is an
// effect: the exact sampled arc the shot followed, drawn out over a few frames.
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
function ring(fx,x,y,{from=4,to=40,life=420,color='#bfefff',width=3}={}){
 fx.rings.push({x,y,from,to,life,maxLife:life,color,width});
}
function float(fx,x,y,text,color='#ffffff',size=15){
 fx.floaters.push({x,y,text,color,size,life:900,maxLife:900});
}

// Engine events are the only source of feedback: what the simulation reports is
// exactly what the player sees and hears.
export function applyEvents(fx,events){
 for(const event of Array.isArray(events)?events:[]){
  if(!event||typeof event!=='object')continue;
  const x=Number(event.x)||0,y=Number(event.y)||0;
  switch(event.type){
   case 'hit':{
    if(event.blocked){burst(fx,x,y,{count:5,color:'#cfe2ff',speed:90,size:2.4});float(fx,x,y-12,'BLOCKED','#9db8dd',12);break;}
    burst(fx,x,y,{count:event.crit?16:10,color:event.crit?'#ffe27a':'#e8fbff',speed:event.crit?210:150,size:event.crit?3.6:3});
    ring(fx,x,y,{to:event.crit?30:22,color:event.crit?'#ffe27a':'#a8e8ff'});
    if(event.score>0)float(fx,x,y-14,`+${event.score}`,event.crit?'#ffe27a':'#ffffff',event.crit?18:15);
    fx.shake=Math.max(fx.shake,event.crit?4:2);
    break;
   }
   case 'kill':
    burst(fx,x,y,{count:event.boss?36:16,color:event.frozen?'#bff4ff':'#dceeff',speed:event.boss?260:190,size:event.boss?5:3.4});
    ring(fx,x,y,{to:event.boss?90:34,color:event.frozen?'#9ff0ff':'#ffffff',life:event.boss?720:420});
    float(fx,x,y-18,`+${event.points}`,'#ffe27a',event.boss?22:16);
    fx.shake=Math.max(fx.shake,event.boss?10:3);
    break;
   case 'bossDown':
    burst(fx,x,y,{count:50,color:'#ffe27a',speed:320,size:6,life:900});
    ring(fx,x,y,{to:150,color:'#ffe27a',life:900,width:5});
    float(fx,x,y-30,`${event.name} down!`,'#ffe27a',20);
    fx.flash=Math.max(fx.flash,.5);fx.flashTint='#ffe27a';fx.shake=Math.max(fx.shake,14);
    break;
   case 'miss':fx.shake=Math.max(fx.shake,1);break;
   case 'damage':
    fx.shake=Math.max(fx.shake,6+event.amount*2);
    fx.flash=Math.max(fx.flash,.32+event.amount*.12);fx.flashTint='#ff6b6b';
    float(fx,VIEW.width/2,STOP_Y+40,event.lost?`-${event.lost} heart${event.lost>1?'s':''}`:`-${event.absorbed}`,'#ff9b9b',17);
    burst(fx,VIEW.width/2,STOP_Y+8,{count:14,color:'#cfe6ff',speed:200,size:3.4,up:90});
    break;
   case 'strike':
    burst(fx,event.x,event.y+10,{count:10,color:'#ffd0a8',speed:150,size:3,up:60});
    float(fx,event.x,event.y-16,'Strike!','#ffc08a',14);fx.shake=Math.max(fx.shake,5);
    break;
   case 'bomberBlast':
    ring(fx,x,y,{to:58,color:'#ffb066',life:460,width:4});
    burst(fx,x,y,{count:18,color:'#ffc27a',speed:200,size:3.6});fx.shake=Math.max(fx.shake,8);
    break;
   case 'bombBlast':
    ring(fx,x,y,{to:event.radius||78,color:event.intercepted?'#9ff0ff':'#ff9c6b',life:480,width:4});
    burst(fx,x,y,{count:event.chain?26:16,color:event.intercepted?'#d6f7ff':'#ffb27a',speed:230,size:3.6});
    if(event.points)float(fx,x,y-16,`+${event.points}`,'#9ff0ff',17);
    fx.shake=Math.max(fx.shake,event.intercepted?5:9);
    break;
   case 'meteorImpact':
    ring(fx,x,y,{to:70,color:'#cfe6ff',life:480,width:4});
    burst(fx,x,y,{count:22,color:'#e6f4ff',speed:220,size:4});fx.shake=Math.max(fx.shake,9);
    break;
   case 'crate':
    burst(fx,x,y,{count:14,color:event.color||'#ffe27a',speed:180,size:3.2});
    float(fx,x,y-18,`${event.label||'Crate'}${event.score?` +${event.score}`:''}`,event.color||'#ffe27a',14);
    break;
   case 'crateSpawn':ring(fx,x,y,{to:26,color:'#ffe27a',life:520});break;
   case 'crateLost':float(fx,x,y,'Crate lost','#9db8dd',12);break;
   case 'bonus':
    burst(fx,x,y,{count:20,color:'#ffe27a',speed:200,size:3.4});
    float(fx,x,y-18,`${event.name||'Friend'} +${event.score}`,'#ffe27a',15);
    break;
   case 'bonusSpawn':case 'bonusLost':float(fx,x,y-16,event.name||'Friend','#cfe6ff',12);break;
   case 'frozen':
    ring(fx,x,y,{to:30,color:'#8fe9ff',life:420});
    float(fx,x,y-20,'Frozen!','#9ff0ff',13);
    break;
   case 'armourBroken':
    burst(fx,x,y,{count:16,color:'#e6f4ff',speed:190,size:3.4});
    float(fx,x,y-18,'Armour broken','#ffffff',13);
    break;
   case 'boltDown':float(fx,x,y,`+${event.score}`,'#ffe27a',14);burst(fx,x,y,{count:8,color:'#cfe6ff',size:2.6});break;
   case 'plugHit':float(fx,x,y-18,`${event.hp}/${event.maxHp}`,'#9ff0ff',12);break;
   case 'avalancheStopped':
    ring(fx,x,y,{to:60,color:'#9ff0ff',life:520,width:4});
    float(fx,x,y-22,`Plug stopped! +${event.points}`,'#9ff0ff',16);
    break;
   case 'avalanche':
    fx.shake=Math.max(fx.shake,16);fx.flash=Math.max(fx.flash,.55);fx.flashTint='#ffffff';
    burst(fx,x,STOP_Y,{count:34,color:'#ffffff',speed:280,size:5});
    ring(fx,x,STOP_Y,{to:120,color:'#ffffff',life:620,width:5});
    break;
   case 'nuke':
    fx.shake=Math.max(fx.shake,18);fx.flash=Math.max(fx.flash,.8);fx.flashTint='#ffe9f4';
    ring(fx,x,y,{to:340,color:'#ffe27a',life:900,width:7});
    ring(fx,x,y,{to:220,color:'#bfefff',life:700,width:5});
    burst(fx,x,y,{count:44,color:'#ffe27a',speed:340,size:5,life:900});
    break;
   case 'hazard':
    if(event.hazard==='blizzard'&&event.stage==='warning')float(fx,VIEW.width/2,120,'Blizzard incoming','#dff3ff',18);
    if(event.hazard==='avalanche'&&event.stage==='warning')float(fx,event.x??VIEW.width/2,event.y??120,'Plug it!','#ffe27a',18);
    break;
   case 'waveStart':
    float(fx,VIEW.width/2,110,event.boss?`${event.bossName||'Boss'} arrives!`:`Wave ${event.wave}`,event.boss?'#ffb3b3':'#ffffff',20);
    break;
   case 'waveClear':float(fx,VIEW.width/2,140,`Wave cleared +${event.bonus}`,'#9ff0ff',17);break;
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
 for(const particle of fx.particles){
  particle.life-=dt;
  particle.x+=particle.vx*step;particle.y+=particle.vy*step;
  particle.vy+=particle.gravity*step;
 }
 for(const floater of fx.floaters){floater.life-=dt;floater.y-=34*step;}
 for(const halo of fx.rings)halo.life-=dt;
 for(const trail of fx.trails)trail.life-=dt;
 fx.particles=fx.particles.filter(item=>item.life>0);
 fx.floaters=fx.floaters.filter(item=>item.life>0);
 fx.rings=fx.rings.filter(item=>item.life>0);
 fx.trails=fx.trails.filter(item=>item.life>0);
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
 const width=Math.max(24,radius*2.1),top=-radius-13;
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
 ctx.fillStyle=frozen?'#cdeeff':palette.body;
 if(kind==='saucer'){
  ctx.beginPath();ctx.ellipse(0,0,radius,radius*.42,0,0,TAU);ctx.fill();
  ctx.fillStyle=frozen?'#e8f8ff':'#cfe9ff';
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
export function drawEnemy(ctx,enemy,time){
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
 const bob=kind==='saucer'||kind==='drone'?0:Math.sin((time+enemy.bobPhase*700)/240)*1.3;
 ctx.save();
 ctx.translate(enemy.x,enemy.y+bob);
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
 if(kind==='saucer'||kind==='drone')drawFlyer(ctx,kind,palette,frozen,windup,time,radius,enemy.bobPhase);
 else if(kind==='sniper')drawSniper(ctx,palette,frozen,windup,radius);
 else drawWalker(ctx,enemy,palette,frozen,arming,time,radius);
 if(enemy.armour>0){
  const grip=clamp(enemy.armour/Math.max(1,enemy.maxArmour||enemy.armour),0,1);
  ctx.strokeStyle=frozen?'#e8f8ff':'#b9d3f2';ctx.lineWidth=Math.max(2,radius*.2);
  ctx.beginPath();ctx.arc(0,0,radius*1.08,-Math.PI/2,-Math.PI/2+TAU*grip);ctx.stroke();
 }
 if(frozen){ctx.strokeStyle='rgba(190,244,255,.9)';ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,radius+2,0,TAU);ctx.stroke();}
 ctx.restore();
 statusBars(ctx,enemy,radius);
}

// A falling meteor shows a shrinking landing mark and countdown ring at its
// lane so the player can read where it will hit before it arrives.
function drawLandingMark(ctx,enemy,time){
 const wait=Math.max(0,enemy.dropAt-time);
 const total=Math.max(1,enemy.dropMs);
 const left=clamp(1-wait/total,0,1);
 ctx.save();
 ctx.translate(enemy.x,STOP_Y+12);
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

export function drawObject(ctx,object,time,sprites={}){
 const {x,y}=object;
 if(object.kind==='crate'){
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
  ctx.fillStyle='#2a2740';ctx.beginPath();ctx.arc(x,y,object.radius,0,TAU);ctx.fill();
  ctx.fillStyle='#ff8a5a';ctx.beginPath();ctx.arc(x-object.radius*.3,y-object.radius*.3,object.radius*.32,0,TAU);ctx.fill();
  ctx.strokeStyle='#ffb066';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(x+object.radius*.5,y-object.radius*.7);ctx.lineTo(x+object.radius*1.1,y-object.radius*1.5);ctx.stroke();
  return;
 }
 if(object.kind==='bolt'){
  const charge=clamp((time-object.dropAt)/Math.max(1,object.launchAt-object.dropAt),0,1);
  groundMarker(ctx,object.targetX,object.targetY,16,'rgba(255,170,120,.7)',charge);
  if(time<object.launchAt){
   const pulse=.5+.5*Math.sin(time/70);
   ctx.fillStyle=`rgba(255,180,120,${.5+.4*pulse})`;
   ctx.beginPath();ctx.arc(x,y,object.radius*.7+pulse*3,0,TAU);ctx.fill();
  } else {
   ctx.strokeStyle='rgba(255,200,150,.5)';ctx.lineWidth=3;
   ctx.beginPath();ctx.moveTo(object.startX,object.startY);ctx.lineTo(x,y);ctx.stroke();
   ctx.fillStyle='#ffe1b8';ctx.beginPath();ctx.arc(x,y,object.radius*.6,0,TAU);ctx.fill();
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
  const wash=ctx.createLinearGradient(x-36,0,x+36,0);
  wash.addColorStop(0,'rgba(190,230,255,0)');
  wash.addColorStop(.5,`rgba(200,236,255,${.16+.16*pulse})`);
  wash.addColorStop(1,'rgba(190,230,255,0)');
  ctx.fillStyle=wash;ctx.fillRect(x-36,0,72,STOP_Y+24);
  ctx.strokeStyle=`rgba(214,242,255,${.45+.4*pulse})`;ctx.lineWidth=3;
  for(let index=0;index<5;index+=1){
   const y=30+((time/5+index*52)%(STOP_Y-20));
   ctx.beginPath();ctx.moveTo(x-15,y);ctx.lineTo(x,y+13);ctx.lineTo(x+15,y);ctx.stroke();
  }
 }
 ctx.restore();
}

function drawLauncher(ctx,state,sprites,pull){
 const origin=SLING_ORIGIN;
 const tint=state.weaponDef?.tint||'#9fe8ff';
 ctx.save();
 if(state.weapon==='slingshot'&&sprite(ctx,sprites.fork,origin.x,origin.y-4,104)){
  ctx.restore();
  return;
 }
 ctx.fillStyle='rgba(10,20,48,.45)';
 ctx.beginPath();ctx.ellipse(origin.x,origin.y+20,40,12,0,0,TAU);ctx.fill();
 const recoil=pull?Math.min(16,(pull.y||0)*.14):0;
 ctx.strokeStyle='#dce8fb';ctx.lineWidth=9;ctx.lineCap='round';
 ctx.beginPath();ctx.moveTo(origin.x,origin.y+10);ctx.lineTo(origin.x,origin.y-16+recoil);ctx.stroke();
 ctx.strokeStyle=tint;ctx.lineWidth=5;
 ctx.beginPath();ctx.moveTo(origin.x,origin.y-16+recoil);ctx.lineTo(origin.x,origin.y-30+recoil);ctx.stroke();
 ctx.fillStyle=tint;
 ctx.beginPath();ctx.arc(origin.x,origin.y-31+recoil,6,0,TAU);ctx.fill();
 ctx.restore();
}

// The guide is the engine's own aim path, so what the player sees is exactly
// the arc the shot will take, wind drift included.
export function drawAim(ctx,state,pull,heldMs=0){
 if(!pull||pull.y<14)return false;
 const aim=aimPath(state,pull,heldMs);
 const points=aim.points;
 ctx.save();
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
 const last=points[points.length-1]||points[0];
 ctx.strokeStyle=aim.power.charge>=.66?'#ffe27a':aim.power.charge>=.28?'#9ff0ff':'#ffffff';
 ctx.lineWidth=2.4;
 ctx.beginPath();ctx.arc(last.x,last.y,9+aim.power.charge*8,0,TAU);ctx.stroke();
 const ballRadius=state.weaponDef?.charge?aim.power.radius*.82:11;
 ctx.fillStyle=ctx.strokeStyle;
 ctx.beginPath();ctx.arc(points[0].x,points[0].y,ballRadius*.6,0,TAU);ctx.fill();
 ctx.restore();
 return true;
}

function drawBackground(ctx,sprites){
 const image=sprites.background;
 if(image?.naturalWidth&&image?.naturalHeight){
  const scale=Math.max(VIEW.width/image.naturalWidth,VIEW.height/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  ctx.drawImage(image,(VIEW.width-width)/2,(VIEW.height-height)/2,width,height);
  ctx.fillStyle='rgba(8,18,48,.34)';ctx.fillRect(0,0,VIEW.width,VIEW.height);
  return;
 }
 const sky=ctx.createLinearGradient(0,0,0,VIEW.height);
 sky.addColorStop(0,'#0b1640');sky.addColorStop(.45,'#33427d');
 sky.addColorStop(.78,'#9fb4d8');sky.addColorStop(1,'#dfeaf7');
 ctx.fillStyle=sky;ctx.fillRect(0,0,VIEW.width,VIEW.height);
 ctx.fillStyle='rgba(255,255,255,.85)';
 ctx.beginPath();ctx.arc(VIEW.width*.78,86,26,0,TAU);ctx.fill();
}

function drawLanes(ctx,time){
 ctx.save();
 ctx.fillStyle='rgba(6,14,38,.34)';
 for(const x of LANES){
  const band=ctx.createLinearGradient(x-30,0,x+30,0);
  band.addColorStop(0,'rgba(6,14,38,0)');
  band.addColorStop(.5,'rgba(6,14,38,.3)');
  band.addColorStop(1,'rgba(6,14,38,0)');
  ctx.fillStyle=band;ctx.fillRect(x-30,0,60,STOP_Y+6);
 }
 // Snow bank in front of the barricade.
 const bank=ctx.createLinearGradient(0,STOP_Y-4,0,VIEW.height);
 bank.addColorStop(0,'rgba(232,244,255,.92)');
 bank.addColorStop(.5,'rgba(206,228,248,.9)');
 bank.addColorStop(1,'rgba(158,196,232,.92)');
 ctx.fillStyle=bank;
 ctx.beginPath();
 ctx.moveTo(0,STOP_Y+2);
 for(let x=0;x<=VIEW.width;x+=24){
  ctx.lineTo(x,STOP_Y+2+Math.sin((x+time*.02)/38)*3);
 }
 ctx.lineTo(VIEW.width,VIEW.height);ctx.lineTo(0,VIEW.height);ctx.closePath();ctx.fill();
 ctx.strokeStyle='rgba(255,120,120,.4)';
 ctx.setLineDash?.([6,8]);ctx.lineWidth=1.6;
 ctx.beginPath();ctx.moveTo(0,STOP_Y);ctx.lineTo(VIEW.width,STOP_Y);ctx.stroke();
 ctx.setLineDash?.([]);
 ctx.restore();
}

function drawBarricade(ctx,state,sprites){
 const cover=clamp(Math.round(Number(state.cover)||0),0,BARRICADE_MAX);
 const cell=VIEW.width/BARRICADE_MAX;
 for(let index=0;index<cover;index+=1){
  const x=cell*(index+.5),y=STOP_Y+30;
  if(sprite(ctx,sprites.slab,x,y,42))continue;
  ctx.fillStyle='rgba(86,158,214,.92)';
  ctx.beginPath();ctx.roundRect?.(x-cell*.42,y-19,cell*.84,38,7);
  if(!ctx.roundRect){ctx.rect(x-cell*.42,y-19,cell*.84,38);}
  ctx.fill();
  ctx.fillStyle='rgba(232,248,255,.85)';
  ctx.fillRect(x-cell*.36,y-21,cell*.72,7);
 }
 // Empty slots read as broken barricade gaps.
 ctx.strokeStyle='rgba(120,180,226,.28)';ctx.lineWidth=1.4;
 for(let index=cover;index<BARRICADE_MAX;index+=1){
  const x=cell*(index+.5);
  ctx.setLineDash?.([4,5]);
  ctx.strokeRect(x-cell*.42,STOP_Y+11,cell*.84,38);
  ctx.setLineDash?.([]);
 }
}

export function drawFx(ctx,fx){
 if(!fx)return;
 ctx.save();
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
 ctx.restore();
}

// Full frame. Every layer reads the simulation state, so a replay and a live run
// produce the same picture for the same tick.
export function drawScene(ctx,state,{sprites={},pull=null,heldMs=0,fx=null}={}){
 const time=state.time;
 ctx.save();
 drawBackground(ctx,sprites);
 if(fx?.shake)ctx.translate((Math.random()-.5)*fx.shake,(Math.random()-.5)*fx.shake);
 drawLanes(ctx,time);
 drawBarricade(ctx,state,sprites);
 drawHazard(ctx,state,time);
 const enemies=[...state.enemies].sort((a,b)=>a.y-b.y);
 for(const enemy of enemies)drawEnemy(ctx,enemy,time);
 for(const object of state.objects)drawObject(ctx,object,time,sprites);
 sprite(ctx,sprites.explorer,44,VIEW.height-46,96);
 drawLauncher(ctx,state,sprites,pull);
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
 ctx.fillStyle=vignette;ctx.fillRect(0,0,VIEW.width,VIEW.height);
 ctx.restore();
}
