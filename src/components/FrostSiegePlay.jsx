// The Frost Siege play surface: a canvas driven by the shared deterministic
// engine. The loop advances the engine in the same fixed steps the replay
// driver uses, records one input per step and draws every frame from state, so
// a submitted log replays to exactly the run the player just saw.
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,Pause,Play as PlayIcon,Wind} from 'lucide-react';
import {
 canRetreat,createRun,eventsSince,fire,retreat,runSummary,tick,weaponStatus,
} from '../lib/frostSiegeEngine.js';
import {buildRunPayload,newRunId,STEP_MS} from '../lib/frostSiegeReplay.js';
import {advanceFx,applyEvents,createFx,drawScene,pointerPull,shotTrail,VIEW} from '../lib/frostSiegeView.js';
import {BARRICADE_MAX} from '../lib/frostSiegeDefs.js';
import {buzz} from '../lib/snowFeedback.js';
import background from '../assets/snowball/winter-background.webp';
import crateArt from '../assets/snowball/snow-crate.webp';
import iceArt from '../assets/snowball/ice-block.webp';
import slabArt from '../assets/snowball/ice-slab.webp';
import forkArt from '../assets/snowball/walnut-fork.webp';
import explorerArt from '../assets/snowball/explorer.webp';

const SPRITES={background,crate:crateArt,ice:iceArt,slab:slabArt,fork:forkArt,explorer:explorerArt};
const MIN_PULL=14;

// Short synthesised cues keep the game audible without shipping audio files.
const TONES={
 hit:{freq:520,dur:.09,gain:.045,type:'triangle'},
 crit:{freq:880,to:1320,dur:.16,gain:.06,type:'square'},
 blocked:{freq:170,dur:.07,gain:.035,type:'sawtooth'},
 kill:{freq:300,to:760,dur:.18,gain:.05,type:'triangle'},
 damage:{freq:190,to:70,dur:.3,gain:.07,type:'sawtooth'},
 reward:{freq:660,to:990,dur:.22,gain:.05,type:'sine'},
 wave:{freq:400,to:600,dur:.3,gain:.05,type:'sine'},
 boss:{freq:140,to:90,dur:.6,gain:.08,type:'sawtooth'},
 nuke:{freq:90,to:50,dur:.7,gain:.09,type:'square'},
 win:{freq:520,to:1040,dur:.5,gain:.07,type:'triangle'},
 lose:{freq:320,to:120,dur:.5,gain:.06,type:'triangle'},
};

function snapshot(state){
 const ws=weaponStatus(state);
 const config=state.config;
 const bossDef=state.wave?.bossDef||null;
 const hazard=state.hazard||null;
 return {
  status:state.status, score:state.score, combo:state.combo, streak:state.streak,
  hearts:state.hearts, maxHearts:config.hearts, cover:state.cover, maxCover:BARRICADE_MAX,
  wave:Math.max(1,state.waveIndex+1), waveCount:config.waveCount, endless:config.endless,
  wins:state.wavesCleared, boss:bossDef?bossDef.name:null,
  hazard:hazard?{type:hazard.type,phase:hazard.phase,wind:Number(hazard.wind)||0}:null,
  weapon:{id:ws.id,name:ws.name,short:ws.short,icon:ws.icon,tint:ws.tint,label:ws.label,
   ammo:ws.ammo,blocked:ws.blocked,kind:ws.kind,tintColor:ws.tint},
  canRetreat:canRetreat(state), enemies:state.enemies.length,
 };
}

export default function FrostSiegePlay({level,weapon,seed,people,settings,onFinish,onExit}){
 const [runState]=useState(()=>createRun({level,weapon,seed,people,id:newRunId()}));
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
 const audioRef=useRef(null);
 const [hud,setHud]=useState(()=>snapshot(runState));
 const [paused,setPaused]=useState(false);
 const [over,setOver]=useState(null);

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

 // Sprites are optional: while they load (or when an asset is missing) the
 // renderer draws its vector fallbacks, so the first frame is never blank.
 useEffect(()=>{
  const sprites=spritesRef.current;
  const images=[];
  for(const [key,src] of Object.entries(SPRITES)){
   if(typeof Image==='undefined')break;
   const image=new Image();
   image.decoding='async';
   image.src=src;
   sprites[key]=image;
   images.push(image);
  }
  return ()=>{for(const image of images)image.src='';};
 },[]);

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
   const w=Math.max(1,wrap.clientWidth||VIEW.width),h=Math.max(1,wrap.clientHeight||VIEW.height);
   const dpr=Math.min(2,window.devicePixelRatio||1);
   view.w=w;view.h=h;view.dpr=dpr;
   view.scale=Math.min(w/VIEW.width,h/VIEW.height);
   view.ox=(w-VIEW.width*view.scale)/2;view.oy=(h-VIEW.height*view.scale)/2;
   if(canvas){canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));}
  }
  fit();
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(fit):null;
  observer?.observe(wrap);
  // jsdom has no 2D context; the scene state is still created and the harness
  // can drive fire()/tick() directly, so skip only the painting loop.
  if(!ctx)return()=>observer?.disconnect();
  let raf=0,finishTimer=0;
  function paint(){
   const {dpr,scale,ox,oy,w,h}=view;
   ctx.setTransform(dpr,0,0,dpr,0,0);
   ctx.fillStyle='#08102a';ctx.fillRect(0,0,w,h);
   ctx.setTransform(dpr*scale,0,0,dpr*scale,dpr*ox,dpr*oy);
   ctx.save();ctx.beginPath();ctx.rect(0,0,VIEW.width,VIEW.height);ctx.clip();
   drawScene(ctx,state,{sprites:spritesRef.current,pull:play.pull,heldMs:play.heldMs,fx});
   ctx.restore();
  }
  function finish(){
   play.finished=true;
   const payload=buildRunPayload(state,{inputs:play.inputs,steps:play.step});
   const summary=runSummary(state);
   setOver({outcome:state.outcome||state.status,score:state.score,waves:state.wavesCleared});
   finishTimer=window.setTimeout(()=>finishRef.current?.({payload,summary}),560);
  }
  function frame(stamp){
   raf=requestAnimationFrame(frame);
   const dt=play.last?Math.min(120,Math.max(0,stamp-play.last)):0;
   play.last=stamp;
   if(!play.paused){
    play.tx+=dt;
    let guard=0;
    while(play.tx>=STEP_MS&&state.status==='playing'&&guard<12){
     guard+=1;play.tx-=STEP_MS;
     const pending=play.pending;
     if(pending){
      play.pending=null;
      if(pending.retreat){play.inputs.push({step:play.step,retreat:true});retreat(state);}
      else{
       const input={step:play.step,x:pending.x,y:pending.y,heldMs:pending.heldMs};
       const result=fire(state,input);
       play.inputs.push(input);
       if(result.ok&&result.points?.length){
        shotTrail(fx,result.points,{color:result.hit?'#ffe27a':'#e8fbff',width:result.killed?6:4.4});
       }
      }
     }
     if(state.status==='playing')tick(state,STEP_MS);
     play.step+=1;
    }
    const events=eventsSince(state,play.eventId);
    if(events.length){play.eventId=events[events.length-1].id;applyEvents(fx,events);react(events);}
    advanceFx(fx,dt);
    if(play.drag&&!play.drag.nuke&&state.weaponDef.charge)play.heldMs=Math.max(0,stamp-play.drag.at);
   }
   paint();
   if(state.status!=='playing'&&!play.finished)finish();
   if(stamp-play.hudAt>90||state.status!=='playing'){
    play.hudAt=stamp;
    setHud(snapshot(state));
   }
  }
  function onVisibility(){
   if(document.hidden){play.paused=true;setPaused(true);}
   else{play.last=0;}
  }
  document.addEventListener('visibilitychange',onVisibility);
  raf=requestAnimationFrame(frame);
  return ()=>{
   cancelAnimationFrame(raf);clearTimeout(finishTimer);
   document.removeEventListener('visibilitychange',onVisibility);
   observer?.disconnect();
  };
 },[react]);

 useEffect(()=>()=>{try{void audioRef.current?.close?.();}catch{/* already closed */}},[]);

 function pointerDown(event){
  const state=runRef.current,play=playBag();
  if(state.status!=='playing'||play.paused||play.drag)return;
  try{event.currentTarget.setPointerCapture?.(event.pointerId);}catch{/* capture is optional */}
  const nuke=state.weaponDef.kind==='nuke';
  play.drag={id:event.pointerId,x:event.clientX,y:event.clientY,at:performance.now(),nuke};
  if(!nuke){play.pull={x:0,y:0};play.heldMs=0;}
 }
 function pointerMove(event){
  const play=playBag(),drag=play.drag;
  if(!drag||drag.id!==event.pointerId||drag.nuke)return;
  play.pull=pointerPull(event.clientX-drag.x,event.clientY-drag.y,viewRef.current.scale||1);
 }
 function pointerUp(event){
  const play=playBag(),drag=play.drag;
  if(!drag||drag.id!==event.pointerId)return;
  play.drag=null;
  const state=runRef.current;
  if(drag.nuke){
   play.pull=null;play.heldMs=0;
   if(state.weaponDef.kind==='nuke')play.pending={x:0,y:0,heldMs:0};
   return;
  }
  const pull=play.pull;
  const heldMs=state.weaponDef.charge?Math.max(0,performance.now()-drag.at):0;
  play.pull=null;play.heldMs=0;
  if(pull&&pull.y>=MIN_PULL)play.pending={x:pull.x,y:pull.y,heldMs};
 }
 function pointerCancel(event){
  const play=playBag();
  if(play.drag&&play.drag.id===event.pointerId)play.drag=null;
  play.pull=null;play.heldMs=0;
 }
 function togglePause(){
  const play=playBag();
  if(runRef.current.status!=='playing')return;
  play.paused=!play.paused;
  play.last=0;play.tx=0;
  if(play.paused){play.drag=null;play.pull=null;play.heldMs=0;}
  setPaused(play.paused);
 }
 function bank(){
  const play=playBag();
  if(runRef.current.status!=='playing'||play.pending)return;
  play.pending={retreat:true};
 }
 const waveText=hud.endless?`Wave ${hud.wave}`:`Wave ${Math.min(hud.wave,hud.waveCount||hud.wave)} / ${hud.waveCount}`;
 return <div className="frost-play" ref={wrapRef}>
  <canvas ref={canvasRef} className="frost-canvas" data-testid="frost-canvas"
   aria-label={`Frost Siege level ${level}. Drag back to aim and release to fire.`}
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
    {hud.hazard?.type==='blizzard'&&<span className="frost-wind" data-phase={hud.hazard.phase}><Wind size={14}/> {hud.hazard.phase==='active'?`${hud.hazard.wind>0?'→':'←'} wind`:'Blizzard'}</span>}
    {hud.boss&&<span className="frost-boss-label">{hud.boss}</span>}
   </div>
  </div>
  <div className="frost-weapon" data-ready={hud.weapon.ready} data-kind={hud.weapon.kind} style={{'--tint':hud.weapon.tint}}>
   <span className="frost-weapon-icon" aria-hidden="true">{hud.weapon.icon}</span>
   <span className="frost-weapon-name">{hud.weapon.name}</span>
   <span className="frost-weapon-label">{hud.weapon.label}</span>
   <span className="frost-ammo" aria-hidden="true"><i style={{width:`${Math.round(hud.weapon.ammo*100)}%`}}/></span>
  </div>
  {hud.canRetreat&&!over&&<button type="button" className="frost-bank" onClick={bank}>Bank run<small>+{hud.score} pts</small></button>}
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
