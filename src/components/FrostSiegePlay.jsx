// The Frost Siege play surface: a canvas driven by the shared deterministic
// engine. The loop advances the engine in the same fixed steps the replay
// driver uses, records one input per step and draws every frame from state, so
// a submitted log replays to exactly the run the player just saw.
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,Pause,Play as PlayIcon,Wind} from 'lucide-react';
import {
 canRetreat,equipWeapon,createRun,eventsSince,fire,retreat,runSummary,tick,weaponStatus,arsenalStatus,
} from '../lib/frostSiegeEngine.js';
import {buildRunPayload,newRunId,STEP_MS} from '../lib/frostSiegeReplay.js';
import {advanceFx,applyEvents,createFx,drawScene,pointerPull,radialOffsets,screenToField,VIEW,CLASSIC_PULL} from '../lib/frostSiegeView.js';
import {BARRICADE_MAX,RUN_LIMIT_MS} from '../lib/frostSiegeDefs.js';
import {PULL_MIN} from '../lib/frostSiegeEngine.js';
import {buzz} from '../lib/snowFeedback.js';
import background from '../assets/snowball/winter-background.webp';
import crateArt from '../assets/snowball/blast-crate.webp';
import iceArt from '../assets/snowball/ice-block.webp';
import slabArt from '../assets/snowball/ice-slab.webp';
import forkArt from '../assets/snowball/walnut-fork.webp';
import explorerArt from '../assets/snowball/explorer.webp';

const SPRITES={background,crate:crateArt,ice:iceArt,slab:slabArt,fork:forkArt,explorer:explorerArt};
const MIN_PULL=14;

// Weapon illustrations for the radial selector: recognisable silhouettes drawn
// as inline SVG so they stay sharp at any phone pixel ratio without shipping
// more art. Each keeps the weapon's own tint.
function WeaponArt({id,size=40}){
 const common={width:size,height:size,viewBox:'0 0 48 48','aria-hidden':true,focusable:'false'};
 if(id==='rifle'){
  return <svg {...common}>
   <path d="M6 30 L15 22 L31 22 L31 26 L42 26 L42 30 L30 30 L28 34 L22 34 L22 30 L14 36 L6 36 Z" fill="#cfeeff" stroke="#5fa8d6" strokeWidth="1.4" strokeLinejoin="round"/>
   <rect x="20" y="17" width="13" height="5" rx="2" fill="#8fe9ff" stroke="#4f9dc9" strokeWidth="1.2"/>
   <circle cx="26.5" cy="19.5" r="1.6" fill="#0d2b46"/>
   <path d="M31 26 L34 26 L34 41 L31 41 Z" fill="#7fb4d4"/>
  </svg>;
 }
 if(id==='avalanche'){
  return <svg {...common}>
   <rect x="14" y="17" width="20" height="24" rx="5" fill="#ffd98a" stroke="#b9761e" strokeWidth="1.5"/>
   <rect x="17" y="11" width="14" height="8" rx="3" fill="#ffe9b8" stroke="#b9761e" strokeWidth="1.4"/>
   <circle cx="24" cy="9" r="3.2" fill="#ffb35c" stroke="#a8541a" strokeWidth="1.3"/>
   <path d="M6 22 L14 22 L14 28 L6 28 Z M34 22 L42 22 L42 28 L34 28 Z" fill="#9fd8f2" stroke="#4f8eb0" strokeWidth="1.3"/>
   <rect x="20" y="26" width="8" height="10" rx="2" fill="#b9761e" opacity=".55"/>
  </svg>;
 }
 return <svg {...common}>
  <path d="M24 44 L24 28" stroke="#b8733d" strokeWidth="5" strokeLinecap="round"/>
  <path d="M24 30 L14 12 M24 30 L34 12" stroke="#b8733d" strokeWidth="5" strokeLinecap="round"/>
  <path d="M14 14 L21 26 M34 14 L27 26" stroke="#1d2b3a" strokeWidth="2.4" strokeLinecap="round"/>
  <circle cx="24" cy="30" r="4.6" fill="#eaf8ff" stroke="#7fb2d6" strokeWidth="1.4"/>
  <circle cx="24" cy="30" r="1.8" fill="#9fe8ff"/>
 </svg>;
}

// Short synthesised cues keep the game audible without shipping audio files.
const TONES={
 shot:{freq:245,to:52,dur:.14,gain:.047,type:'triangle'},
 hit:{freq:520,dur:.09,gain:.045,type:'triangle'},
 crit:{freq:880,to:1320,dur:.16,gain:.06,type:'square'},
 blocked:{freq:170,dur:.07,gain:.035,type:'sawtooth'},
 kill:{freq:300,to:760,dur:.18,gain:.05,type:'triangle'},
 damage:{freq:190,to:70,dur:.3,gain:.07,type:'sawtooth'},
 reward:{freq:660,to:990,dur:.22,gain:.05,type:'sine'},
 supply:{freq:700,to:1050,dur:.26,gain:.055,type:'sine'},
 overcharge:{freq:330,to:1320,dur:.42,gain:.06,type:'triangle'},
 warning:{freq:300,to:210,dur:.36,gain:.05,type:'square'},
 wave:{freq:400,to:600,dur:.3,gain:.05,type:'sine'},
 boss:{freq:140,to:90,dur:.6,gain:.08,type:'sawtooth'},
 nuke:{freq:90,to:50,dur:.7,gain:.09,type:'square'},
 win:{freq:520,to:1040,dur:.5,gain:.07,type:'triangle'},
 lose:{freq:320,to:120,dur:.5,gain:.06,type:'triangle'},
};

function snapshot(state){
 const ws=weaponStatus(state);
 const config=state.config;
 const bossDef=state.enemies.find(e=>e.kind==='boss'&&!e.dead);
 const hazard=state.hazard||null;
 const goal=state.objective||{kind:'clear',friends:0};
 return {
  status:state.status, score:state.score, combo:state.combo, streak:state.streak,
  hearts:state.hearts, maxHearts:config.hearts, cover:state.cover, maxCover:BARRICADE_MAX,
  wave:Math.max(1,state.waveIndex+1), waveCount:config.waveCount, endless:config.endless,
  wins:state.wavesCleared, boss:bossDef?bossDef.name+' · '+Math.ceil(bossDef.hp)+' HP · '+bossDef.armour+' armour':null,remaining:Math.ceil((RUN_LIMIT_MS-state.time)/1000),
  hazard:hazard?{type:hazard.type,phase:hazard.phase,wind:Number(hazard.wind)||0}:null,
  weapon:{id:ws.id,name:ws.name,short:ws.short,icon:ws.icon,tint:ws.tint,label:ws.label,
   ready:ws.ready,ammo:ws.ammo,blocked:ws.blocked,kind:ws.kind,tintColor:ws.tint,charge:!!state.weaponDef.charge,
   badge:ws.kind==='rounds'?`${ws.magazine}/${ws.reserve}`:ws.kind==='rapid'?`${Math.round(ws.heat)}%`:ws.charge?'∞':''},
  // Every loadout weapon with its own ammo, heat and readiness for the radial.
  arsenal:arsenalStatus(state),
  overcharge:Math.max(0,Math.ceil((state.overchargeUntil-state.time)/1000)),
  objective:{kind:goal.kind,friends:goal.friends||0,hit:state.counters.bonus||0,
   done:goal.kind!=='friends'||(state.counters.bonus||0)>=goal.friends},
  canRetreat:canRetreat(state), enemies:state.enemies.length,
 };
}

export default function FrostSiegePlay({level,weapon,seed,people,settings,onFinish,onExit,runId,available=[weapon],photos}){
 const [runState]=useState(()=>createRun({level,weapon,seed,people,id:runId||newRunId()}));
 const runRef=useRef(runState);
 // FX and per-step bookkeeping are mutable bags: they never drive rendering, so
 // they live in refs that are created lazily on first use (never during render).
 const fxRef=useRef(null),playRef=useRef(null);
 function fxBag(){fxRef.current??=createFx();return fxRef.current;}
 function playBag(){
  playRef.current??={step:0,inputs:[],pending:null,eventId:-1,tx:0,last:0,
   hudAt:0,drag:null,pull:null,heldMs:0,finished:false,paused:false};
  return playRef.current;
 }
 const viewRef=useRef({dpr:1,scale:1,ox:0,oy:0,w:VIEW.width,h:VIEW.height});
 const spritesRef=useRef({});
 const wrapRef=useRef(null),canvasRef=useRef(null);
 const finishRef=useRef(onFinish),settingsRef=useRef(settings),exitRef=useRef(onExit);
 useLayoutEffect(()=>{finishRef.current=onFinish;settingsRef.current=settings;exitRef.current=onExit;});
 const pauseLoop=useRef(null);
 const audioRef=useRef(null);
 const [hud,setHud]=useState(()=>snapshot(runState));
 const [paused,setPaused]=useState(false);
 const [over,setOver]=useState(null);
 // The radial weapon selector sits over the battlefield while it is open.
 const [wheel,setWheel]=useState(false);

 const cue=useCallback(kind=>{
  if(settingsRef.current?.sound===false)return;
  const Audio=window.AudioContext||window.webkitAudioContext;
  if(!Audio)return;
  const spec=TONES[kind];
  if(!spec)return;
  try{
   audioRef.current??=new Audio();
   const audio=audioRef.current;
   if(audio.state==='suspended')void audio.resume?.();
   const now=audio.currentTime;
   const osc=audio.createOscillator(),gain=audio.createGain();
   osc.type=spec.type;osc.frequency.setValueAtTime(spec.freq,now);
   if(spec.to)osc.frequency.exponentialRampToValueAtTime(spec.to,now+spec.dur);
   gain.gain.setValueAtTime(spec.gain,now);
   gain.gain.exponentialRampToValueAtTime(.0001,now+spec.dur);
   osc.connect(gain);gain.connect(audio.destination);
   osc.start(now);osc.stop(now+spec.dur+.03);
  }catch{/* audio is decorative: a blocked context must never stop the game */}
 },[]);

 useEffect(()=>{
  if(!window.WebGL2RenderingContext)return;
  let closed=false;
  const sprites=spritesRef.current;
  import('../lib/frostSiegeModels.js').then(({createModels})=>{
   if(!closed)sprites.models=createModels();
  }).catch(()=>{/* Illustrated fallback on devices without WebGL. */});
  return ()=>{closed=true;sprites.models?.dispose();delete sprites.models;};
 },[]);

 // Sprites are optional: while they load (or when an asset is missing) the
 // renderer draws its vector fallbacks, so the first frame is never blank.
 useEffect(()=>{
  const sprites=spritesRef.current;
  const images=[];
  for(const [key,src] of Object.entries({...SPRITES,...photos})){
   if(typeof Image==='undefined')break;
   const image=new Image();
   image.decoding='async';
   if(typeof src!=='string')continue;
   image.src=src;
   sprites[key]=image;
   images.push(image);
  }
  return ()=>{for(const image of images)image.src='';};
 },[photos]);

 // Engine events are the single source of feedback for effects, cues and haptics.
 const react=useCallback(events=>{
  const haptics=settingsRef.current?.haptics!==false;
  for(const event of events){
   switch(event.type){
    case 'hit':
     if(event.blocked)cue('blocked');else cue(event.crit?'crit':'hit');
     if(haptics)buzz(event.blocked?8:event.crit?22:12,!!event.crit);
     break;
    case 'kill':cue('kill');if(haptics)buzz(18);break;
    case 'damage':cue('damage');if(haptics)buzz(45,true);break;
    case 'bossSpawn':cue('boss');if(haptics)buzz(40,true);break;
    case 'bossDown':cue('boss');if(haptics)buzz(60,true);break;
    case 'nuke':cue('nuke');if(haptics)buzz(60,true);break;
    case 'crate':case 'bonus':cue('reward');break;
    case 'supply':
     cue(event.effect==='overcharged'?'overcharge':'supply');
     if(haptics)buzz(event.effect==='overcharged'?26:18);
     break;
    case 'supplySpawn':
     // A Frost Nuke crate gets its own warning so the player looks for it.
     if(event.supply==='nuke'){cue('warning');if(haptics)buzz(30,true);}
     break;
    case 'waveStart':cue('wave');break;
    case 'bombBlast':case 'meteorImpact':case 'bomberBlast':if(haptics)buzz(26,true);break;
    case 'avalanche':if(haptics)buzz(55,true);break;
    case 'end':cue(event.outcome==='victory'?'win':'lose');break;
    default:break;
   }
  }
 },[cue]);

 useEffect(()=>{
  const state=runRef.current,fx=fxBag(),play=playBag();
  const canvas=canvasRef.current,wrap=wrapRef.current;
  const ctx=canvas?.getContext?.('2d')||null;
  const view=viewRef.current;
  function fit(){
   const w=Math.max(1,canvas?.clientWidth||VIEW.width),h=Math.max(1,canvas?.clientHeight||VIEW.height);
   const dpr=Math.min(2,window.devicePixelRatio||1);
   view.w=w;view.h=h;view.dpr=dpr;
   view.scale=Math.min(w/VIEW.width,h/VIEW.height);
   view.ox=(w-VIEW.width*view.scale)/2;view.oy=(h-VIEW.height*view.scale)/2;
   if(canvas){canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));}
  }
  fit();
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(fit):null;
  observer?.observe(wrap);
  window.addEventListener('resize',fit);
  window.addEventListener('orientationchange',fit);
  // jsdom has no 2D context; the scene state is still created and the harness
  // can drive fire()/tick() directly, so skip only the painting loop.
  if(!ctx)return()=>{
   window.removeEventListener('resize',fit);
   window.removeEventListener('orientationchange',fit);
   observer?.disconnect();
  };
  let raf=0;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function paint(){
   const {dpr,scale,ox,oy,w,h}=view;
   ctx.setTransform(dpr,0,0,dpr,0,0);
   ctx.clearRect(0,0,w,h);
   ctx.setTransform(dpr*scale,0,0,dpr*scale,dpr*ox,dpr*oy);
   ctx.save();
   drawScene(ctx,state,{marginX:ox/scale,marginY:oy/scale,sprites:spritesRef.current,pull:play.pull,heldMs:play.heldMs,fx:reduced?null:fx,reduced,shotAt:play.shotAt});
   ctx.restore();
  }
  function finish(){
   play.finished=true;
   setWheel(false);
   const payload=runId?buildRunPayload(state,{inputs:play.inputs,steps:play.step}):{};
   const summary=runSummary(state);
   setOver({outcome:state.outcome||state.status,score:state.score,waves:state.wavesCleared});
   payload.completedAt=new Date().toISOString();
   finishRef.current?.({payload,summary});
  }
  function frame(stamp){
   if(play.paused||document.hidden)return;
   raf=requestAnimationFrame(frame);
   const dt=play.last?Math.min(120,Math.max(0,stamp-play.last)):0;
   play.last=stamp;
   if(play.finished){advanceFx(fx,dt);paint();return;}
   play.tx+=dt;
   let guard=0;
   while(play.tx>=STEP_MS&&state.status==='playing'&&guard<12){
    guard+=1;play.tx-=STEP_MS;
    const pending=play.pending||(play.drag&&state.weaponDef.kind==='rapid'?play.pull:null);
    if(pending){
     play.pending=null;
     const input={...pending,step:play.step};
     if(input.equip){
      // A switch inside the 320 ms window is refused by the engine; keep the
      // request queued for the next step so a fast double pick still lands on
      // the weapon the player chose instead of being silently dropped.
      if(state.weapon!==input.equip&&state.time<state.switchAt)play.pending={equip:input.equip};
      else if(equipWeapon(state,input.equip)&&runId)play.inputs.push(input);
     }else if(input.retreat){
      if(retreat(state).ok&&runId)play.inputs.push(input);
     }else{
      const result=fire(state,input);
      if(result.ok){play.shotAt=state.time;cue('shot');}
      if(runId&&(result.ok||result.reason==='reloading'&&state.weaponState.reloadUntil===state.time+state.weaponDef.reloadMs)){
       play.inputs.push(input);
      }
     }
    }
    if(state.status==='playing')tick(state,STEP_MS);
    play.step+=1;
   }
   const events=eventsSince(state,play.eventId);
   if(events.length){play.eventId=events[events.length-1].id;applyEvents(fx,events);react(events);}
   advanceFx(fx,dt);
   if(play.drag&&state.weaponDef.charge)play.heldMs=Math.max(0,state.time-play.drag.at);
   if(state.status!=='playing'&&!play.finished){finish();paint();return;}
   paint();
   if(stamp-play.hudAt>90){
    play.hudAt=stamp;
    const next=snapshot(state);
    if(play.drag&&state.weaponDef.charge){
     next.weapon.label=play.heldMs>=2400?'Gold ready':play.heldMs>=1000?'Ice charged':'Charging';
     next.weapon.ammo=Math.min(1,play.heldMs/2400);
    }
    setHud(next);
   }
  }
  function onVisibility(){
   if(document.hidden)interrupt();
   else{play.last=0;}
  }
  function interrupt(){pauseLoop.current?.(true);}
  pauseLoop.current=stop=>{
   cancelAnimationFrame(raf);
   play.last=0;play.tx=0;play.paused=stop;
   if(stop){
    resetGesture(play);setHud(snapshot(state));
    void audioRef.current?.suspend?.().catch(()=>{});
   }else{
    fit();
    void audioRef.current?.resume?.().catch(()=>{});
    raf=requestAnimationFrame(frame);
   }
   if(!play.finished)setPaused(stop);
  };
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('blur',interrupt);
  raf=requestAnimationFrame(frame);
  return ()=>{
   cancelAnimationFrame(raf);
   pauseLoop.current=null;
   document.removeEventListener('visibilitychange',onVisibility);
   window.removeEventListener('blur',interrupt);
   window.removeEventListener('resize',fit);
   window.removeEventListener('orientationchange',fit);
   observer?.disconnect();
  };
 },[react,cue,runId]);

 useEffect(()=>()=>{try{void audioRef.current?.close?.();}catch{/* already closed */}},[]);

 function resetGesture(play){
  Object.assign(play,{drag:null,pending:null,pull:null,heldMs:0,tx:0,last:0});
 }
 // One place decides what a touch means: the slingshot reads the drag as a
 // pull vector reversed into the shot, everything else aims straight at the
 // finger in field units (the canvas is fitted and centred by the renderer).
 function readPointer(event,drag){
  const state=runRef.current,view=viewRef.current;
  if(state.weaponDef.charge){
   const pull=pointerPull(event.clientX-drag.x,event.clientY-drag.y,view.scale,state.version>=5?CLASSIC_PULL:null);
   return {x:Math.round(pull.x*10)/10,y:Math.round(pull.y*10)/10};
  }
  const rect=canvasRef.current.getBoundingClientRect();
  const point=screenToField(event.clientX,event.clientY,rect,view);
  return {direct:true,x:Math.round(point.x*10)/10,y:Math.round(point.y*10)/10};
 }
 function pointerDown(event){
  const state=runRef.current,play=playBag();
  if(state.status!=='playing'||play.paused||play.drag||play.pending||wheel)return;
  try{event.currentTarget.setPointerCapture?.(event.pointerId);}catch{/* optional */}
  play.drag={id:event.pointerId,x:event.clientX,y:event.clientY,at:state.time};
  pointerMove(event);
  // The cannon opens fire on contact and keeps firing while the finger holds.
  if(state.weaponDef.kind==='rapid')play.pending=play.pull;
 }
 function pointerMove(event){
  const play=playBag(),drag=play.drag;
  if(!drag||drag.id!==event.pointerId)return;
  play.pull=readPointer(event,drag);
 }
 function pointerUp(event){
  const play=playBag(),drag=play.drag;
  if(!drag||drag.id!==event.pointerId||play.paused)return;
  pointerMove(event);
  const state=runRef.current,pull=play.pull;
  if(pull&&state.weaponDef.kind!=='rapid'){
   if(pull.direct)play.pending={...pull,heldMs:0};
   else if(state.version>=5?pull.y>=PULL_MIN:state.version>=4?Math.hypot(pull.x,pull.y)>=MIN_PULL:pull.y>=MIN_PULL){
    play.pending={...pull,heldMs:Math.min(3600,state.time-drag.at)};
   }
  }
  play.pull=null;play.drag=null;play.heldMs=0;
 }
 function pointerCancel(event){
  const play=playBag();
  if(play.drag?.id===event.pointerId)resetGesture(play);
 }
 // The radial selector: tapping the equipped weapon opens it, picking a weapon
 // records one equip input on the next simulation step and closes it again.
 // A profile with a single unlocked weapon has nothing to pick, so the chip
 // stays a read-out instead of opening an empty wheel.
 function toggleWheel(){
  const play=playBag();
  if(play.paused||play.finished)return;
  if((available?.length??1)<=1)return;
  // Opening the selector abandons any aiming gesture in flight, so a pull that
  // was never released can neither fire nor leave a stale drag behind.
  if(!wheel)resetGesture(play);
  setWheel(open=>!open);
 }
 function selectWeapon(id){
  const play=playBag(),state=runRef.current;
  if(play.paused||play.finished){setWheel(false);return;}
  if(state.weapon===id){setWheel(false);return;}
  // A pick always wins over an unconsumed tap: dropping it left the player
  // holding a weapon they had just replaced.
  resetGesture(play);
  play.pending={equip:id};
  if(settingsRef.current?.haptics!==false)buzz(14);
  setWheel(false);
 }
 function togglePause(){
  const play=playBag();
  if(runRef.current.status!=='playing')return;
  setWheel(false);
  if(pauseLoop.current)return pauseLoop.current(!play.paused);
  play.paused=!play.paused;
  play.last=0;play.tx=0;
  if(play.paused){resetGesture(play);setHud(snapshot(runRef.current));}
  setPaused(play.paused);
 }
 function bank(){
  const play=playBag();
  if(runRef.current.status!=='playing'||play.pending||play.paused)return;
  play.pending={retreat:true};
 }
 const waveText=hud.endless?`Wave ${hud.wave} · ${Math.floor(hud.remaining/60)}:${String(hud.remaining%60).padStart(2,'0')}`:`Wave ${Math.min(hud.wave,hud.waveCount||hud.wave)} / ${hud.waveCount}`;
 const hint=hud.weapon.charge?'Pull down to lob, sideways to steer':hud.weapon.kind==='rapid'?'Hold and slide to aim':'Tap a target, slide to adjust';
 // Only the weapons this profile has unlocked can appear in the radial.
 const wheelItems=(available?.length?available:[hud.weapon.id]).map(id=>hud.arsenal.find(item=>item.id===id)).filter(Boolean);
 const offsets=radialOffsets(Math.max(1,wheelItems.length));
 return <div className="frost-play" ref={wrapRef}>
  <canvas ref={canvasRef} className="frost-canvas" data-testid="frost-canvas"
   aria-label={`Frost Siege level ${level}. ${hud.weapon.name}. ${hint}.`}
   onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
   onPointerCancel={pointerCancel} onLostPointerCapture={pointerCancel}/>
  <div className="frost-hud" aria-hidden={paused||!!over} inert={paused||!!over}>
   <div className="frost-hud-row">
    <button type="button" className="frost-icon" onClick={()=>exitRef.current?.()} aria-label="Quit level"><ChevronLeft size={22}/></button>
    <span className="frost-wave">{waveText}</span>
    <span className="frost-hearts" aria-label={`${hud.hearts} of ${hud.maxHearts} hearts left`}>
     {Array.from({length:hud.maxHearts},(_,index)=><i key={index} data-full={index<hud.hearts}/>)}
    </span>
    <span className="frost-score">{hud.score} pts</span>
    <button type="button" className="frost-icon" onClick={togglePause} aria-label={paused?'Resume':'Pause'}>{paused?<PlayIcon size={20}/>:<Pause size={20}/>}</button>
   </div>
   <div className="frost-hud-row frost-hud-sub">
    <span className="frost-cover" aria-label={`Cover ${hud.cover} of ${hud.maxCover}`}>
     <i style={{width:`${Math.round(hud.cover/hud.maxCover*100)}%`}}/>
    </span>
    {hud.combo>1&&<span className="frost-combo">×{1+Math.min(4,Math.floor(hud.combo/4))} combo</span>}
    {hud.objective.kind==='friends'&&<span className="frost-objective" data-done={hud.objective.done}
     aria-label={`Friends ${hud.objective.hit} of ${hud.objective.friends}`}>❄ Friends {Math.min(hud.objective.hit,hud.objective.friends)}/{hud.objective.friends}</span>}
    {hud.hazard?.type==='blizzard'&&<span className="frost-wind" data-phase={hud.hazard.phase}><Wind size={14}/> {hud.hazard.phase==='active'?`${hud.hazard.wind>0?'→':'←'} wind`:'Blizzard'}</span>}
    {hud.overcharge>0&&<span className="frost-overcharge" aria-label={`Overcharge ${hud.overcharge} seconds left`}>⚡ Overcharge {hud.overcharge}s</span>}
    {hud.boss&&<span className="frost-boss-label">{hud.boss}</span>}
   </div>
  </div>
  {!paused&&!over&&<>
  {hud.canRetreat&&<button type="button" className="frost-bank" onClick={bank}>Bank run<small>+{hud.score} pts</small></button>}
  <div className="frost-wheel" data-open={wheel}>
   {wheel&&<button type="button" className="frost-wheel-backdrop" tabIndex={-1} aria-label="Close weapon selector"
    onClick={()=>setWheel(false)}/>}
   {wheel&&wheelItems.map((item,index)=>{
    const [dx,dy]=offsets[index]||[0,0];
    return <button type="button" key={item.id} className="frost-radial-item" data-equipped={item.equipped}
     data-ready={item.ready} style={{'--dx':`${dx}px`,'--dy':`${dy}px`,'--tint':item.tint}}
     aria-pressed={item.equipped} aria-label={`${item.name}${item.equipped?' equipped':''}, ${item.label}`}
     onClick={()=>selectWeapon(item.id)}>
     <WeaponArt id={item.id} size={34}/>
     <span className="frost-radial-name">{item.short}</span>
     <span className="frost-radial-ammo" aria-hidden="true"><i style={{width:`${Math.round(item.ammo*100)}%`}}/></span>
     <small className="frost-radial-label">{item.equipped?'Equipped':item.label}</small>
    </button>;
   })}
   <button type="button" className="frost-weapon-button" data-kind={hud.weapon.kind} data-ready={hud.weapon.ready}
    style={{'--tint':hud.weapon.tint}} onClick={toggleWheel} aria-expanded={wheel}
    aria-label={`${hud.weapon.name}: ${hud.weapon.label}. ${wheel?'Close':'Open'} weapon selector`}>
    <WeaponArt id={hud.weapon.id} size={32}/>
    {hud.weapon.badge&&<span className="frost-weapon-badge">{hud.weapon.badge}</span>}
    <span className="frost-weapon-ammo" aria-hidden="true"><i style={{width:`${Math.round(hud.weapon.ammo*100)}%`}}/></span>
   </button>
  </div>
  </>}
  {paused&&!over&&<div className="frost-overlay">
   <strong>Paused</strong>
   <p>{waveText} · {hud.score} pts</p>
   <div className="frost-overlay-actions">
    <button type="button" className="frost-primary" onClick={togglePause}>Resume</button>
    <button type="button" className="frost-ghost" onClick={()=>exitRef.current?.()}>Quit level</button>
   </div>
  </div>}
  {over&&<div className="frost-overlay" role="status">
   <strong className={over.outcome==='victory'?'frost-win':'frost-lose'}>{over.outcome==='victory'?'Level cleared':'Overrun'}</strong>
   <p>{over.score} pts · {over.waves} wave{over.waves===1?'':'s'}</p>
  </div>}
 </div>;
}
