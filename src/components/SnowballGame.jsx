import {shieldImpact} from '../lib/snowFeedback.js';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,Gift,ShieldCheck,Snowflake,X} from 'lucide-react';
import ForestEffects from './ForestEffects.jsx';
import {forestImpact} from '../lib/forestEffects.js';
import iceBlock from '../assets/snowball/ice-block.webp';
import snowCrate from '../assets/snowball/snow-crate.webp';
import blastCrate from '../assets/snowball/blast-crate.webp';
import Explorer from './Explorer.jsx';
import SlingPilot from './SlingPilot.jsx';
import CampShield from './CampShield.jsx';
import ForestCrawler from './ForestCrawler.jsx';
import {snowClock} from '../lib/snowClock.js';
import {packSize,aimPoint,incomingDamage,attackDelay,advanceAttack,supplyBox,repairBox,baseCamp,resolveDefense,forestPack,bonusPower,groundContacts,groundShot,sling} from '../lib/snowDefense.js';
import IceShield from './IceShield.jsx';
import PersonAvatar from './PersonAvatar.jsx';
import {maxChargeMs,chargedPull,snowPath,snowPower,playerRoute,skyRoute,compactSky,targetPosition,mirrorFor,shotHistory,validContacts,createVolley,soloVolley,challenges,shieldHealth,maxLife,shieldStrength,ballScale} from '../lib/snowball.js';
import {sendSnowball} from '../lib/notifications.js';
import SnowOnline from './SnowOnline.jsx';
import SnowballReal from './SnowballReal.jsx';
import FrostSiege from './FrostSiege.jsx';
import './snowball.css';

const returnFlight=820;
function ChargeRing({name,clock,paused,onReady}){
 const [energy,setEnergy]=useState(0);
 const ready=useRef(onReady),progress=useRef(0);
 useLayoutEffect(()=>{ready.current=onReady;});
 useEffect(()=>{
  if(paused)return;
  let ticks=progress.current;
  let cancel;
  function tick(){
   ticks=Math.min(80,ticks+1);
   progress.current=ticks;
   setEnergy(ticks);
   if(ticks===80)ready.current();
   cancel=clock.after(100,tick);
  }
  cancel=clock.after(100,tick);
  return ()=>cancel();
 },[paused,clock]);
 return <svg className="rival-charge" role="progressbar" aria-label={name+' shot charge'} aria-valuenow={Math.round(energy*1.25)} viewBox="0 0 72 72">
  <circle cx="36" cy="36" r="33" stroke="#17274faa"/>
  <circle cx="36" cy="36" r="33" pathLength="80" strokeDasharray={energy+' 80'} stroke={energy>=64?'#ff602e':'#ffcb47'}/>
 </svg>;
}

const rest={x:0,y:0};
const practice=['Pip','Frost','Flurry'].map((name,i)=>({name,userId:'practice-'+i,practice:true}));
export default function SnowballGame(props){
 const [online,setOnline]=useState(false);
 const [real,setReal]=useState(false);
 const [siege,setSiege]=useState(false);
 if(siege)return <FrostSiege photos={props.photos} key={props.owner} owner={props.owner} people={props.people||[]} onClose={props.onClose} onBack={()=>setSiege(false)}/>;
 if(real)return <SnowballReal owner={props.owner} photos={props.photos} onClose={props.onClose} onBack={()=>setReal(false)}/>;
 return online?<SnowOnline owner={props.owner} Arena={SnowArena} photos={props.photos} onClose={props.onClose} onBack={()=>setOnline(false)}/>:
  <SnowArena {...props} onOnline={()=>setOnline(true)} onReal={()=>setReal(true)} onSiege={()=>setSiege(true)}/>;
}

const freshShields=players=>Object.fromEntries(players.map(p=>[p.userId,shieldStrength]));

export function SnowArena({people,photos,onClose,onOnline,onReal,onSiege,online}){
 const [throws,setThrows]=useState(0),[challenge,setChallenge]=useState(0);
 const [usedWave,setUsedWave]=useState(null);
 const [life,setLife]=useState({});
 const [shields,setShields]=useState(()=>freshShields(people.length?people:practice));
 const [clock]=useState(snowClock);
 const [giftReady,setGiftReady]=useState(true),[syncing,setSyncing]=useState(false);
 useEffect(()=>{
  if(giftReady)return;
  return clock.after(8000,()=>setGiftReady(true));
 },[giftReady,clock]);
 const modal=useRef(null),field=useRef(null),drag=useRef(null),animation=useRef(0),shot=useRef(0);
 const [size,setSize]=useState({width:320,height:480});
 const [pull,setPull]=useState(rest),[flight,setFlight]=useState(null),[hit,setHit]=useState(null);
 useEffect(()=>{
  if(!hit)return;
  const timer=setTimeout(()=>setHit(null),950);
  return()=>clearTimeout(timer);
 },[hit]);
 const [page,setPage]=useState(0),[score,setScore]=useState(0),[message,setMessage]=useState('');
 const [still,setStill]=useState(()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
 const chargeStart=useRef(null),chargeFrame=useRef(0);
 const [heldMs,setHeldMs]=useState(0);
 const [power,setPower]=useState(null),[streak,setStreak]=useState(0);
 const [camp,renderCamp]=useState(baseCamp);
 // React may batch a landing and a player hit into one render.
 const latestCamp=useRef(baseCamp),recordScene=useRef(null);
 const setCamp=useCallback(update=>{
  const next=typeof update==='function'?update(latestCamp.current):update;
  if(next.impact?.broken&&next.impact!==latestCamp.current.impact)shieldImpact(next.cover===0);
  if(next!==latestCamp.current)recordScene.current?.(next);
  latestCamp.current=next;
  renderCamp(next);
 },[]);
 useLayoutEffect(()=>{
  const node=modal.current;
  function pause(){clock.pause();node.dataset.paused='true';}
  function visibility(){
   if(document.hidden){pause();return;}
   clock.resume();
   delete node.dataset.paused;
  }
  visibility();
  document.addEventListener('visibilitychange',visibility,true);
  window.addEventListener('pagehide',pause);
  window.addEventListener('pageshow',visibility);
  return ()=>{
   document.removeEventListener('visibilitychange',visibility,true);
   window.removeEventListener('pagehide',pause);
   window.removeEventListener('pageshow',visibility);
  };
 },[clock]);
 const [chain,setChain]=useState(0);
 const weapon=sling(chain);
 const [frozenAt,setFrozenAt]=useState(null);
 const [pausedMs,setPausedMs]=useState(0);
 const players=people.length?people:practice;
 const pages=Math.ceil(players.length/3),current=page%pages;
 const group=players.slice(current*3,current*3+3);
 const {width,height}=size,origin={x:width/2,y:height-108};
 const capacity=online&&!Number.isInteger(online.me.shieldHP)?1:3;
 const combat=!online||Number.isInteger(online.me.life);
 const cleared=!online&&players.every(p=>life[p.userId]===0);
 const lost=!online&&!cleared&&!camp.hearts;
 const active=!online&&!cleared&&!lost;
 const pack=useMemo(()=>active?forestPack(size,camp,still):[],[active,size,camp,still]);
 const slots=active&&(camp.steps||camp.wave)?packSize(camp.steps?camp.wave:camp.wave-1):0;

 const raider=pack.find(t=>t.id===camp.shooter);
 const crate=active?supplyBox(size,camp):null;
 const repair=active?repairBox(size,camp):null;
 const boost=camp.charges?'Turbo':camp.blast?'Blast':undefined;
 const shieldScale=Math.min(1,height/570);
 const shotX=origin.x+(camp.aim?.x||0)*shieldScale;
 const shotY=origin.y+(camp.aim?.y||0)*shieldScale;
 const needsRepair=active&&camp.cover<6&&!camp.repairReady;
 useEffect(()=>{
  if(!needsRepair)return;
  return clock.after(10000,()=>setCamp(c=>c.cover<6?{...c,repairReady:true}:c));
 },[needsRepair,clock,setCamp]);
 useEffect(()=>{
  if(!active)return;
  return clock.after(attackDelay(camp.steps,camp.phase),now=>{
   const roll=Math.random();
   setCamp(current=>current.phase===camp.phase&&current.wave===camp.wave?advanceAttack(current,now,roll):current);
  });
 },[active,camp.steps,camp.phase,camp.wave,clock,setCamp]);
 useLayoutEffect(()=>{
  if(!lost)return;
  recordScene.current=null;
  shot.current++;
  cancelAnimationFrame(animation.current);
  cancelAnimationFrame(chargeFrame.current);
  chargeStart.current=null;drag.current=null;
 },[lost]);
 const wave=online?(online.wave!==usedWave?online.wave:null):(throws%3===2?Math.floor(throws/3):null);
 const mirror=mirrorFor(size,wave);
 const [turn,setTurn]=useState(0);
 const moving=group.map((person,i)=>{
  const hp=online?shieldHealth(person):shields[person.userId]??0;
  return {...person,hp,life:online?person.life:life[person.userId]??maxLife,
   ...(online?playerRoute:skyRoute)(size,i,group.length,still,turn)};
 });
 // Resolve overlapping contacts against the foreground players first.
 if(online?online.giftReady:giftReady){
  moving.push({gift:true,radius:22,x:still?width*.31:width/2,y:Math.max(26,height*.06),
   drift:still?0:Math.max(0,width/2-35),bob:6,phase:0,rate:1.12});
 }
 // Freeze at the exact positions shown on impact, including for collision checks.
 const targets=frozenAt===null?moving:moving.map(t=>({...t,...targetPosition(t,frozenAt-pausedMs),drift:0}));
 const rivals=targets.filter(t=>!t.gift&&t.life>0);
 const rival=active&&!camp.counter&&rivals.length?rivals[(camp.replies||0)%rivals.length]:null;
 // The next rival can start charging while our projectile is airborne.
 const chargingId=useRef(null);
 useLayoutEffect(()=>{chargingId.current=rival?.userId;},[rival]);
 function fireBack(){
  // A crawler's draw lasts longer than this flight. Never launch during its wind-up.
  if(!rival||camp.phase==='draw'||camp.phase==='flight')return;
  const from=targetPosition(rival,clock.time()-pausedMs);
  const roll=Math.random();
  setCamp(c=>!c.hearts||c.counter||c.interruption!==camp.interruption||c.phase==='draw'||c.phase==='flight'?c:{
   ...c,replies:(c.replies||0)+1,counter:{from,name:rival.name,
    aim:aimPoint({...c,steps:2,lastMiss:false},roll)}});
 }
 const counter=camp.counter;
 useEffect(()=>{
  if(!active||!counter)return;
  return clock.after(returnFlight,now=>{
   setCamp(c=>c.counter===counter?{...c,counter:null,...incomingDamage(c,counter.aim,now)}:c);
  });
 },[active,counter,clock,setCamp]);
 const replyX=origin.x+(counter?.aim.x||0)*shieldScale;
 const replyY=origin.y+(counter?.aim.y||0)*shieldScale;
 // Keep the guide independent of the moving players. Lead the target to hit it.
 const aimed=chargedPull(pull,heldMs,still);
 const forward=!online&&pull.y>=12&&pull.y<=43;
 const charged=snowPower(heldMs);
 const launch=online?charged:bonusPower({...charged,upgrade:weapon.level},camp);
 const low=forward?groundShot(size,aimed,null,0,launch):null;
 const path=pull.y<12?null:low?{points:low.frames.map(frame=>frame[0])}:snowPath(size,aimed,[],0,launch);
 const [impacts,setImpacts]=useState([]);
 const ball=flight?.balls[0]||{x:origin.x+aimed.x,y:origin.y+pull.y};
 const shownMirror=flight?flight.mirror:mirror;
 useLayoutEffect(()=>{
  const dialog=modal.current,area=field.current;
  dialog.showModal();
  dialog.focus({preventScroll:true});
  const resize=()=>setSize({width:area.clientWidth,height:area.clientHeight});
  resize();
  if(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
   const sources=Array.from(document.querySelectorAll('.people-grid [data-player]'));
   for(const node of area.querySelectorAll('.snow-target:not(.snow-gift)')){
    const from=sources.find(el=>el.dataset.player===node.dataset.player)?.querySelector('.person-avatar')?.getBoundingClientRect();
    const x=from?from.left+from.width/2-area.getBoundingClientRect().left:area.clientWidth/2;
    const y=from?from.top+from.height/2-area.getBoundingClientRect().top:area.clientHeight*.6;
    node.animate([{transform:`translate(-50%,-50%) translate(${x-area.clientWidth*Number(node.dataset.fraction)}px,${y-area.clientHeight*Number(node.dataset.row)}px) scale(.72)`,opacity:.35},
     {transform:'translate(-50%,-50%)',opacity:1}],{duration:520,easing:'cubic-bezier(.2,.8,.25,1)'});
   }
  }
  const observer=new ResizeObserver(resize);observer.observe(area);
  return()=>{observer.disconnect();dialog.close();};
 },[]);
 useEffect(()=>{
  const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const update=()=>setStill(media.matches);
  media?.addEventListener('change',update);
  return()=>media?.removeEventListener('change',update);
 },[]);
 // Keep a single movement loop through pull and projectile updates.
 const routes=useRef(targets);
 const collisionKey=JSON.stringify(targets.map(t=>[t.userId,t.life,t.hp,t.x,t.y,t.drift,t.bob,t.phase,t.rate,t.radius]));
 useLayoutEffect(()=>{routes.current=targets;});
 useLayoutEffect(()=>{recordScene.current?.(latestCamp.current);},[collisionKey]);
 useLayoutEffect(()=>{
  const nodes=field.current.querySelectorAll('.snow-target');
  let token;
  function move(now){
   routes.current.forEach((target,i)=>{
    const pos=targetPosition(target,clock.time(now)-pausedMs);
    nodes[i].style.translate=`${pos.x-target.x}px ${pos.y-target.y}px`;
   });
   if(!still&&frozenAt===null&&!lost&&!cleared&&!document.hidden)token=requestAnimationFrame(move);
  }
  function resume(){
   if(token!==undefined)cancelAnimationFrame(token);
   if(!document.hidden)move(performance.now());
  }
  document.addEventListener('visibilitychange',resume);
  resume();
  return()=>{document.removeEventListener('visibilitychange',resume);cancelAnimationFrame(token);};
 },[collisionKey,still,frozenAt,pausedMs,clock,lost,cleared]);
 useEffect(()=>()=>{cancelAnimationFrame(animation.current);cancelAnimationFrame(chargeFrame.current);shot.current++;},[]);
 function beginCharge(){
  if(chargeStart.current!==null)return;
  chargeStart.current=performance.now();
  setPower('snow');
  function tick(now){
   if(chargeStart.current===null)return;
   const elapsed=Math.max(0,now-chargeStart.current);
   setHeldMs(elapsed);
   setPower(snowPower(elapsed).kind);
   if(still&&elapsed>=maxChargeMs)return;
   chargeFrame.current=requestAnimationFrame(tick);
  }
  chargeFrame.current=requestAnimationFrame(tick);
 }
 function stopCharge(){
  cancelAnimationFrame(chargeFrame.current);
  chargeStart.current=null;
  setHeldMs(0);
  setPower(null);
 }
 function cancelPull(){
  drag.current=null;
  stopCharge();
  setPull(rest);
 }

 function aim(x,y){
  setMessage('');setHit(null);
  setPull({x:Math.max(-70,Math.min(70,x)),y:Math.max(0,Math.min(78,y))});
 }
 const busy=!!flight||syncing;
 function fire(stamp){
  if(busy||lost||cleared||clock.paused)return;
  const start=clock.time(stamp);
  drag.current=null;
  // Release the last displayed aim, even between animation frames.
  stopCharge();
  setPull(rest);
  if(pull.y<12)return;
  setPower(launch.kind);
  const id=++shot.current;
  const advance=forward?null:createVolley(size,aimed,start-pausedMs,launch,mirror,!online);
  function scene(state){
   if(online)return routes.current;
   const terrain=[...forestPack(size,state,still),supplyBox(size,state),repairBox(size,state)]
    .filter(Boolean).map(t=>({...t,clockOffset:pausedMs}));
   return [...terrain,...routes.current];
  }
  const history=shotHistory(scene(latestCamp.current));
  recordScene.current=state=>history.record(clock.time(),scene(state));
  if(!online)setThrows(n=>n+1);
  async function step(stamp){
   if(id!==shot.current||!latestCamp.current.hearts)return;
   if(clock.paused){animation.current=requestAnimationFrame(step);return;}
   const now=clock.time(stamp);
   if(field.current?.clientWidth!==width||field.current?.clientHeight!==height){
    recordScene.current=null;setFlight(null);setPower(null);setMessage('Screen changed. Take another shot.');return;
   }
   const index=Math.max(0,Math.floor((now-start)/launch.frameMs));
   const current=latestCamp.current;
   const volley=low??advance(index,time=>history.at(time+pausedMs));
   const {frames,splitAt,fromAbove}=volley;
   const split=splitAt>=0;
   if(forward?index<frames.length-1:!volley.finished){
    const divided=split&&index>=splitAt;
    const trail=(divided||forward)&&!still?frames.slice(Math.max(0,splitAt,index-7),index):[];
    setFlight({balls:frames[Math.max(0,index)],split:divided,mirror,trail});
    animation.current=requestAnimationFrame(step);return;
   }
   recordScene.current=null;
   setFlight(null);setPower(null);
   function thaw(){
    if(still||(online?height<400:compactSky(height)))setTurn(value=>value+1);
    if(frozenAt!==null)setPausedMs(previous=>previous+now-frozenAt);
    setFrozenAt(null);
   }
   if(online&&split)setUsedWave(wave);
   const landed=start+(frames.length-1)*launch.frameMs;
   const contacts=forward?groundContacts(frames,history.at(landed).filter(t=>t.forest||t.crate),start,launch):
    validContacts(volley.hits,routes.current);
   const hits=contacts.filter(t=>!t.forest&&!t.crate);
   const points=forward?[{...frames.at(-1)[0],at:landed}]:volley.impacts;
   const interrupted=!online&&hits.some(t=>!t.gift&&t.userId===chargingId.current);
   const defense=online?null:resolveDefense(current,camp.wave,size,still,points,contacts,launch,landed,history.at);
   if(defense?.stale){thaw();setMessage(defense.report);return;}
   if(defense){
    // An incoming projectile may have landed while our shot was in flight.
    setCamp({...defense.next,shotId:id,
     interruption:interrupted&&!current.counter?id:current.interruption});
    if(points.length){
     const splashes=points.map((point,i)=>({...forestImpact(point,size,launch.kind,i?id+'-'+i:id,!!defense.bonus||!!launch.blast),radius:defense.radius}));
     setImpacts(old=>[...old,...splashes].slice(-5));
    }
    setChain(defense.contact||defense.bonus?Math.min(5,chain+1):0);
    if(defense.bonus)setScore(n=>n+defense.bonus);
   }
   if(!contacts.length){
    thaw();setStreak(0);
    setMessage(defense?.report||(defense?.next.steps===3&&!current.steps?'Short pull to aim into the forest':!online&&chain?'Miss! Back to the basic sling.':split?'So close! Aim at the other edge.':'Miss! Try a different angle.'));return;
   }
   if(!hits.length){
    thaw();setMessage(defense.report);return;
   }
   let result;
   if(online){
    setSyncing(true);
    try{
     const snapshot=await online.contact(hits,split?wave:null,launch.kind,fromAbove);
     if(id!==shot.current)return;
     const scored=hits.filter(t=>!t.gift&&(split?snapshot.scored.includes(t.userId):!snapshot.blocked));
     const guarded=hits.filter(t=>!t.gift&&!scored.includes(t));
     const broken=guarded.filter(t=>snapshot.players.some(p=>p.userId===t.userId&&!p.shield)).length;
     result={...snapshot,life:Object.fromEntries(snapshot.players.map(p=>[p.userId,p.life])),scored,broken,gift:hits.some(t=>t.gift),perHit:10};
    }catch(error){if(id===shot.current){thaw();setMessage(error.message);}return;}
    finally{if(id===shot.current)setSyncing(false);}
   }else{
    result=soloVolley(hits,launch,streak,shields,challenge,life,fromAbove);
    setLife(result.life);
    setShields(result.shields);
    if(result.gift)setGiftReady(false);
    if(result.completed)setChallenge(n=>n+1);
    setScore(n=>n+result.award);
    setStreak(result.multiplier);
   }
   const {scored,award,blocked,broken,gift,completed,perHit}=result;
   const count=scored.length+Number(gift);
   if(count&&launch.kind==='perfect')setFrozenAt(frozenAt??now);else thaw();
   setHit({ids:scored.map(t=>t.userId),points:perHit,kind:launch.kind});
   const knocked=scored.filter(t=>result.life[t.userId]===0);
   const label=knocked.length?knocked.map(t=>t.name).join(' & ')+' out!':fromAbove&&count?'Hit from above!':count===3?'Triple hit!':count===2?'Double hit!':gift?(online?'Shield up!':'Gift collected!'):
    broken?'Shield shattered!':blocked&&!count?'Shield cracked!':split?'Mirror hit!':'Direct hit!';
   const impact=blocked&&count?(broken?'Shield shattered':'Shield cracked'):'';
   const summary=[interrupted&&!knocked.length?'Charge reset':'',defense?.report,label,impact,award?'+'+award:'',completed?'· ★ Complete':''].filter(Boolean).join(' ');
   setMessage(summary);
   // One alert per distinct unshielded friend, even where shards overlap.
   const friends=scored.filter(t=>!t.practice);
   if(!online&&friends.length){
    void Promise.all(friends.map(t=>sendSnowball(t.userId))).then(results=>{
     if(shot.current!==id||chargeStart.current!==null)return;
     const sent=results.filter(r=>r==='sent').length;
     const report=sent===friends.length?'':results.includes('offline')?'Alert failed.':'Alerts paused.';
     if(report)setMessage(summary+' '+report);
    });
   }
  }
  setFlight({balls:[origin],split:false,mirror});animation.current=requestAnimationFrame(step);
 }
 // WebKit can end a system gesture without delivering pointerup to the
 // captured button. Never leave a charge loop running after interruption.
 const pullActions=useRef(null);
 useLayoutEffect(()=>{pullActions.current={fire,cancelPull};});
 useEffect(()=>{
  function interrupt(){
   if(drag.current||chargeStart.current!==null)pullActions.current.cancelPull();
  }
  function visibility(){if(document.hidden)interrupt();}
  function end(event){
   if(!drag.current||drag.current.id!==event.pointerId)return;
   if(event.type==='pointerup')pullActions.current.fire(performance.now());
   else interrupt();
  }
  function touchEnd(event){
   const current=drag.current;
   if(current?.type!=='touch'||event.touches.length)return;
   // Allow the normal pointerup to fire first.
   requestAnimationFrame(()=>{if(drag.current===current)interrupt();});
  }
  window.addEventListener('blur',interrupt);
  window.addEventListener('pagehide',interrupt);
  document.addEventListener('visibilitychange',visibility);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,end);
  for(const type of ['touchend','touchcancel'])window.addEventListener(type,touchEnd,true);
  return ()=>{
   window.removeEventListener('blur',interrupt);
   window.removeEventListener('pagehide',interrupt);
   document.removeEventListener('visibilitychange',visibility);
   for(const type of ['pointerup','pointercancel','lostpointercapture'])window.removeEventListener(type,end);
   for(const type of ['touchend','touchcancel'])window.removeEventListener(type,touchEnd,true);
  };
 },[]);
 function changePage(delta){
  if(busy||power||drag.current)return;
  cancelPull();setFrozenAt(null);setPage((current+delta+pages)%pages);setMessage('');setHit(null);shot.current++;
 }
 return <dialog className="snow-game" data-boost={boost} data-giant={!!camp.crates} data-power={power} data-frozen={frozenAt!==null} ref={modal} aria-label="Snowball slingshot" onCancel={onClose}>
  <header>{online?<><strong>⏱ {online.seconds}s {combat&&<>♥ {online.me.life}</>}</strong>{online.me.shield&&<span className="shield-status" aria-label={`Your shield has ${shieldHealth(online.me)} hits left`}><ShieldCheck size={18}/>{shieldHealth(online.me)}/{capacity}</span>}</>:
    <><strong>Snowball fight</strong><button type="button" className="snow-online" disabled={!lost&&(!!power||busy)} onClick={onReal}>Real</button><button type="button" className="snow-online" disabled={!lost&&(!!power||busy)} onClick={onOnline}>Online</button>{onSiege&&<button type="button" className="snow-online" disabled={!lost&&(!!power||busy)} onClick={onSiege}>Frost</button>}</>}
   <span className="snow-score">{streak>1&&<b>×{streak} </b>}{online?online.me.points:score} pts</span>
   <button aria-label="Close game" onClick={onClose}><X/></button></header>
  <div className="snow-message" role="status">
   <strong className="snow-mission">{lost?'Camp overrun':counter?counter.name+' fires back!':raider?(camp.phase==='flight'?'Incoming fire!':camp.phase==='draw'?'⚠ Raider aiming · Shoot now!':camp.steps===1?'Close range · Stop the raider!':'Raider approaching · Aim low'):frozenAt!==null?'❄ Frozen for one shot':online?
    (capacity===1?'Hit a rival · +10':shownMirror?'Mirror · Split into three':online.seconds<=12?'Final stretch!':'Next mirror in '+(online.seconds%12||12)+'s'):
    '★ '+(challenge+1)+' · '+challenges[challenge%challenges.length].label+' · +40'}</strong>
   {online?.error||(forward?'Forest shot · Pull sideways to aim':flight?.balls[0]?.scale?'Into the forest!':flight?(flight.split?'Three-way split!':flight.mirror?'Aim for the crystal':'Incoming!'):power==='perfect'?'Gold · Time your release as the aim swings':power==='ice'?'Ice ready · Hold longer for gold':power==='snow'&&raider?'Short pull for forest · Long for sky':power==='snow'&&!online?'Short pull for forest · Long for sky':power==='snow'&&combat?'Aim through a gap to hit from above':power==='snow'?'Hold for ice · Gold freezes targets':message||(online?'Rival +10 · Gift +50 and a shield':repair?'Shoot the green + to repair the wall':crate?(camp.crates?'Amber crate · Wider blast':'Snowflake crate · Giant snowballs'):people.length?'Break the ice. Player hits notify friends.':'Practice · Hit the ice or aim for the gift.'))}
  </div>
  <div className="snow-field" data-forest={!online} ref={field}>
   {targets.map(target=>target.gift?<div key="gift" className="snow-target snow-gift" aria-label="Flying gift, 50 points" style={{left:target.x,top:target.y}}>
    <Gift size={24} strokeWidth={2.6}/><small>+50</small>
   </div>:<div className="snow-target" data-out={target.life===0} data-player={target.userId} data-fraction={target.x/width} data-row={target.y/height} key={target.userId||'practice'} style={{left:target.x,top:target.y}}>
    <PersonAvatar name={target.name} userId={target.userId} photos={photos} size="lg"/>
    {target===rival&&<ChargeRing key={camp.interruption??0} name={target.name} clock={clock} paused={frozenAt!==null} onReady={fireBack}/>}
    <span>{target.name}{online&&<b> · {target.points}</b>}</span>
    {combat&&<div className="snow-life" aria-label={target.life+' health remaining'}>{target.life?Array.from({length:maxLife},(_,i)=><i key={i} data-full={i<target.life}/>):'OUT'}</div>}
    <IceShield hp={target.life===0?0:target.hp} capacity={capacity}/>
    {hit?.ids.includes(target.userId)&&<><b className="snow-splat" data-kind={hit.kind} aria-hidden="true">❄</b><b className="snow-reward">+{hit.points}</b></>}
   </div>)}
   {!online&&<>
    <div className="camp-gear" style={{'--metal':weapon.color}}>
     <b>{weapon.name} +{weapon.level}</b>
     <span aria-label={chain+' consecutive hits'}>{[1,2,3,4,5].map(n=><i key={n} data-on={n<=chain}/>)}</span>
    </div>
    <div className="camp-health" aria-label={camp.hearts+' hearts, '+camp.cover+' cover remaining'}>
     <b>{'♥'.repeat(camp.hearts)}{'♡'.repeat(3-camp.hearts)}</b>
     <span><ShieldCheck size={13}/>{camp.cover}/6</span>
    </div>
    {/* Retain warmed WebGL contexts between waves. Hidden slots stop their animation loops. */}
    {Array.from({length:slots},(_,id)=><ForestCrawler clock={clock} key={id} target={pack.find(t=>t.id===id)}
     still={still} phase={id===camp.shooter?camp.phase:'approach'} drawAt={camp.drawAt} launched={camp.launched}/>)}
    {repair&&<div className="supply-box wall-repair" role="img" aria-label="Shoot to restore one ice block" style={{left:repair.x,top:repair.y}}>
     <div className="crate-hollow" aria-hidden="true"/>
     <img src={iceBlock} alt="" draggable="false"/>
     <b aria-hidden="true">+</b>
    </div>}
    {crate&&<div className="supply-box" data-amber={!!camp.crates} role="img" aria-label={camp.crates?'Wider blast crate':'Giant snowball crate'} style={{left:crate.x,top:crate.y}}>
     <div className="crate-hollow" aria-hidden="true"/>
     <img src={camp.crates?blastCrate:snowCrate} alt="" draggable="false"/>
     <svg className="crate-drift" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
      <defs>
       <linearGradient id="powder-bank" x2="0" y2="1">
        <stop stopColor="#fff"/><stop offset=".28" stopColor="#cbe5ff"/>
        <stop offset=".62" stopColor="#85abe1"/><stop offset="1" stopColor="#96bafa" stopOpacity="0"/>
       </linearGradient>
       <radialGradient id="crate-light"><stop stopColor={camp.crates?'#ffbd54':'#7af6ff'} stopOpacity=".74"/><stop offset="1" stopColor="white" stopOpacity="0"/></radialGradient>
      </defs>
      <path fill="url(#powder-bank)" d="M0 22Q11 21 18 15Q24 8 31 12L39 16Q46 13 51 17Q56 16 60 19L73 17Q76 13 81 14Q83 10 90 11Q91 5 98 7L105 15 120 21Q88 31 64 28Q37 33 0 26Z"/>
      <path d="M9 20 25 11 31 12 41 17 29 15 23 17ZM73 17 81 12 87 12 96 6 102 10 93 9 89 15Z" fill="#eaf7ff"/>
      <ellipse cx="57" cy="21" rx="29" ry="8" fill="url(#crate-light)"/>
      <path d="M19 17 26 15 23 18ZM33 16 40 19 37 20ZM86 17 94 10 90 16ZM99 13 105 18 98 16Z" fill="#6d96cf"/>
     </svg>
    </div>}
    {boost&&<div className="camp-boost" data-type={boost}>{camp.crates?'Giant · ':''}{camp.crates>=2?'Blast +':'Blast'}{camp.charges>0&&<> · Turbo ×{camp.charges}</>}</div>}
    {raider&&camp.phase==='draw'&&<i className="crawler-aim" style={{left:shotX,top:shotY}}/>}
    <ForestEffects shotId={camp.shotId} wave={raider?.steps===3?camp.wave:null} impacts={impacts} still={still}/>
    {raider&&camp.phase==='flight'&&<i className="camp-strike" style={{left:shotX,top:shotY,
     '--dx':raider.x-shotX+'px','--dy':raider.y-raider.radius*1.12-shotY+'px','--flight':attackDelay(camp.steps,'flight')+'ms'}}/>}
    {active&&counter&&<i className="camp-strike rival-strike" style={{left:replyX,top:replyY,
     '--dx':counter.from.x-replyX+'px','--dy':counter.from.y-replyY+'px','--flight':returnFlight+'ms'}}/>}
    {camp.impact&&<div key={camp.impact.at} className="camp-impact" data-shield={camp.impact.shield||camp.impact.miss}
     style={{left:origin.x+camp.impact.x*shieldScale,top:origin.y+camp.impact.y*shieldScale}}>
     {Array.from({length:camp.impact.broken?18:9},(_,i)=><i key={i} style={{'--angle':i*137+'deg','--reach':28+i%5*10+'px'}}/>)}
    </div>}
   </>}
   {(lost||cleared)&&<button className="snow-reset" onClick={()=>{setCamp(baseCamp);setFlight(null);cancelPull();setImpacts([]);setChain(0);setLife({});setShields(freshShields(players));setScore(0);setChallenge(0);setThrows(0);setTurn(0);setStreak(0);setHit(null);setMessage('');setFrozenAt(null);setGiftReady(true);setPage(0);shot.current++;}}>{lost?'Camp overrun':'All out'} · Play again</button>}
   {shownMirror&&<div className={'split-mirror'+(flight?.split?' shattered':'')} style={{left:shownMirror.x,top:shownMirror.y}} aria-label="Mirror. Hit to split into three snowballs.">
    <svg viewBox="0 0 90 66" aria-hidden="true">
     <defs><linearGradient id="prism-ice" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff"/><stop offset=".32" stopColor="#6eeaff"/><stop offset=".58" stopColor="#9f8bff"/><stop offset="1" stopColor="#fbbfff"/></linearGradient></defs>
     <path d="M45 34 13 10m0 10V10h10M45 34V3m-7 7 7-7 7 7M45 34l32-24m-10 0h10v10" fill="none" stroke="#e9ffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
     <path d="M12 35 28 22H62L78 35 45 62Z" fill="url(#prism-ice)" stroke="white" strokeWidth="2.5"/>
     <path d="M13 35H77M28 22l17 40 17-40M33 35l12-13 12 13" fill="none" stroke="#fff" strokeWidth="1.5" opacity=".85"/>
    </svg>
   </div>}
   {pages>1&&<div className="snow-pages"><button disabled={busy||!!power} aria-label="Previous friends" onClick={()=>changePage(-1)}><ChevronLeft/></button>
    {current+1} / {pages}<button disabled={busy||!!power} aria-label="Next friends" onClick={()=>changePage(1)}><ChevronRight/></button></div>}
   {!lost&&power&&!flight&&<div className="ice-meter" aria-hidden="true" style={{'--charge':Math.min(1,heldMs/maxChargeMs)}}>
    <i/><strong>{power==='perfect'?(combat?'GOLD · −3':'GOLD'):power==='ice'?(combat?'ICE · −2':'ICE BALL'):'HOLD FOR ICE'}</strong>
   </div>}
   <svg className="snow-sling" width="100%" height="100%" aria-hidden="true">
    <g transform={`translate(${origin.x} ${origin.y})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
     {!online&&<g transform={`scale(${shieldScale})`}><CampShield camp={camp}/></g>}
     <SlingPilot x={aimed.x} y={pull.y} firing={!!flight} still={still||lost||cleared} weapon={weapon} boost={boost} solo={!online}/>
    </g>
    {flight?.trail?.map((balls,i)=>balls.map(({x,y},j)=><circle key={i+'-'+j} cx={x} cy={y} r={(2+i)*(balls[j].scale??1)} fill="#c6faff" opacity={.15+i*.105}/>))}
    {!lost&&low&&<g transform={`translate(${low.end.x} ${low.end.y})`} stroke="#fff" strokeWidth="2.5" fill="none">
     {launch.blast&&<circle r={launch.blast} fill="#ffbc4322" stroke="#ff9a40" strokeDasharray="6 6"/>}
     <ellipse rx="29" ry="22" stroke="#d65316" strokeWidth="4"/>
     <ellipse rx="29" ry="22" stroke="#ffe885" strokeWidth="2"/>
     <path d="M-37 0H-21M21 0H37M0 -29V-16M0 16V29"/>
    </g>}
    {ball.scale&&<ellipse cx={ball.x} cy={ball.ground+10*ball.scale} rx={21*ball.scale} ry={6*ball.scale} fill="#18255766"/>}
    {!lost&&pull.y>=12&&path.points.filter((_,i)=>i%Math.round(66/launch.frameMs)===0).map(({x,y},i)=><circle key={i} cx={x} cy={y} r="3" fill={power==='perfect'?'#ffda62':power==='ice'?'#71faff':'white'} stroke="#245a8844"/>)}
   </svg>
   {flight?.split&&flight.balls.map(({x,y},i)=><i key={i} aria-hidden="true" className="split-shard" style={{left:x,top:y}}/>)}
   {!online&&<Explorer x={aimed.x} y={pull.y} firing={!!flight} still={still||lost||cleared}/>}
   <button disabled={cleared||lost} className="snow-ball" style={{left:lost?origin.x:ball.x,top:lost?origin.y:ball.y,opacity:lost||flight?.split?0:1,transform:flight?`translate(-50%,-50%) scale(${ball.scale??ballScale(ball.y,height)})`:undefined}} aria-label={'Snowball. Pull down to aim or use arrow keys and Enter. '+(online?'':'Short pull into the forest, longer pull for the sky. ')+'Aim through a gap to drop onto players. Hold Space to charge'} aria-disabled={busy}
    onPointerDown={event=>{
     if(busy||clock.paused||event.button!==0||event.isPrimary===false)return;
     if(drag.current||chargeStart.current!==null)cancelPull();
     event.preventDefault();
     try{event.currentTarget.setPointerCapture(event.pointerId);}catch{return;}
     beginCharge();
     drag.current={id:event.pointerId,type:event.pointerType,x:event.clientX,y:event.clientY};aim(0,0);
    }}
    onPointerMove={event=>{const d=drag.current;if(d?.id===event.pointerId)aim(event.clientX-d.x,event.clientY-d.y);}}
    onPointerUp={event=>{if(drag.current?.id===event.pointerId)fire(performance.now());}}
    onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId)cancelPull();}}
    onPointerCancel={event=>{if(drag.current?.id===event.pointerId)cancelPull();}}
    onContextMenu={event=>event.preventDefault()}
    onBlur={()=>{if(!busy)cancelPull();}}
    onKeyUp={e=>{if(e.key===' '&&!busy&&!drag.current&&chargeStart.current!==null){e.preventDefault();fire(performance.now());}}}
    onKeyDown={e=>{
     if(busy||clock.paused||drag.current)return;
     const delta={ArrowLeft:[-3,0],ArrowRight:[3,0],ArrowDown:[0,4],ArrowUp:[0,-4]}[e.key];
     if(delta){e.preventDefault();aim(pull.x+delta[0],pull.y+delta[1]);}
     if(e.key===' '){e.preventDefault();if(!e.repeat)beginCharge();}
     if(e.key==='Enter'&&!e.repeat){e.preventDefault();fire(performance.now());}
    }}><Snowflake/></button>
  </div>
 </dialog>;
}
