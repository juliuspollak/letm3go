import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,Gift,ShieldCheck,Snowflake,X} from 'lucide-react';
import IceShield from './IceShield.jsx';
import PersonAvatar from './PersonAvatar.jsx';
import {maxChargeMs,chargedPull,snowPath,snowPower,playerRoute,targetPosition,mirrorFor,snowVolley,soloVolley,challenges,shieldHealth,maxLife,shieldStrength,ballScale} from '../lib/snowball.js';
import {sendSnowball} from '../lib/notifications.js';
import SnowOnline from './SnowOnline.jsx';
import SnowballReal from './SnowballReal.jsx';
import './snowball.css';

const rest={x:0,y:0};
const practice=['Pip','Frost','Flurry'].map((name,i)=>({name,userId:'practice-'+i,practice:true}));
export default function SnowballGame(props){
 const [online,setOnline]=useState(false);
 const [real,setReal]=useState(false);
 if(real)return <SnowballReal owner={props.owner} photos={props.photos} onClose={props.onClose} onBack={()=>setReal(false)}/>;
 return online?<SnowOnline owner={props.owner} Arena={SnowArena} photos={props.photos} onClose={props.onClose} onBack={()=>setOnline(false)}/>:
  <SnowArena {...props} onOnline={()=>setOnline(true)} onReal={()=>setReal(true)}/>;
}

const freshShields=players=>Object.fromEntries(players.map(p=>[p.userId,shieldStrength]));

function SnowArena({people,photos,onClose,onOnline,onReal,online}){
 const [throws,setThrows]=useState(0),[challenge,setChallenge]=useState(0);
 const [usedWave,setUsedWave]=useState(null);
 const [life,setLife]=useState({});
 const [shields,setShields]=useState(()=>freshShields(people.length?people:practice));
 const [giftReady,setGiftReady]=useState(true),[syncing,setSyncing]=useState(false);
 useEffect(()=>{
  if(giftReady)return;
  const timer=setTimeout(()=>setGiftReady(true),8000);
  return()=>clearTimeout(timer);
 },[giftReady]);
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
 const [frozenAt,setFrozenAt]=useState(null);
 const [pausedMs,setPausedMs]=useState(0);
 const players=people.length?people:practice;
 const pages=Math.ceil(players.length/3),current=page%pages;
 const group=players.slice(current*3,current*3+3);
 const {width,height}=size,origin={x:width/2,y:height-108};
 const capacity=online&&!Number.isInteger(online.me.shieldHP)?1:3;
 const combat=!online||Number.isInteger(online.me.life);
 const cleared=!online&&players.every(p=>life[p.userId]===0);
 const wave=online?(online.wave!==usedWave?online.wave:null):(throws%3===2?Math.floor(throws/3):null);
 const mirror=mirrorFor(size,wave);
 const [turn,setTurn]=useState(0);
 const moving=group.map((person,i)=>{
  const hp=online?shieldHealth(person):shields[person.userId]??0;
  return {...person,hp,life:online?person.life:life[person.userId]??maxLife,
   ...playerRoute(size,i,group.length,still,turn)};
 });
 // Resolve overlapping contacts against the foreground players first.
 if(online?online.giftReady:giftReady){
  moving.push({gift:true,radius:22,x:still?width*.31:width/2,y:Math.max(26,height*.06),
   drift:still?0:Math.max(0,width/2-35),bob:6,phase:0,rate:1.12});
 }
 // Freeze at the exact positions shown on impact, including for collision checks.
 const targets=frozenAt===null?moving:moving.map(t=>({...t,...targetPosition(t,frozenAt-pausedMs),drift:0}));
 // Keep the guide independent of the moving players. Lead the target to hit it.

 const aimed=chargedPull(pull,heldMs,still);
 const path=snowPath(size,aimed,[]);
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
 useLayoutEffect(()=>{
  const nodes=field.current.querySelectorAll('.snow-target');
  let token;
  function move(now){
   targets.forEach((target,i)=>{
    const pos=targetPosition(target,now-pausedMs);
    nodes[i].style.translate=`${pos.x-target.x}px ${pos.y-target.y}px`;
   });
   if(!still&&frozenAt===null)token=requestAnimationFrame(move);
  }
  move(performance.now());
  return()=>cancelAnimationFrame(token);
 });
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
 function fire(start){
  drag.current=null;
  // Release the last displayed aim, even between animation frames.
  const launch=snowPower(heldMs);
  stopCharge();
  setPull(rest);
  if(pull.y<12||flight)return;
  setPower(launch.kind);
  const id=++shot.current;
  const {frames,hits,splitAt,fromAbove}=snowVolley(size,aimed,targets,start-pausedMs,launch,mirror);
  const split=splitAt>=0;
  if(!online)setThrows(n=>n+1);
  else if(split)setUsedWave(wave);
  async function step(now){
   if(field.current?.clientWidth!==width||field.current?.clientHeight!==height){
    setFlight(null);setPower(null);setMessage('Screen changed. Take another shot.');return;
   }
   const index=Math.floor((now-start)/launch.frameMs);
   if(index<frames.length){
    const divided=split&&index>=splitAt;
    const trail=divided&&!still?frames.slice(Math.max(splitAt,index-7),index):[];
    setFlight({balls:frames[Math.max(0,index)],split:divided,mirror,trail});
    animation.current=requestAnimationFrame(step);return;
   }
   setFlight(null);setPower(null);
   function thaw(){
    if(still||height<400)setTurn(value=>value+1);
    if(frozenAt!==null)setPausedMs(previous=>previous+now-frozenAt);
    setFrozenAt(null);
   }
   if(!hits.length){
    thaw();setStreak(0);
    setMessage(split?'So close! Aim at the other edge.':'Miss! Try a different angle.');return;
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
    }catch(error){thaw();setMessage(error.message);return;}
    finally{setSyncing(false);}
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
   const summary=[label,impact,award?'+'+award:'',completed?'· ★ Complete':''].filter(Boolean).join(' ');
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
 function changePage(delta){
  cancelPull();setFrozenAt(null);setPage((current+delta+pages)%pages);setMessage('');setHit(null);shot.current++;
 }
 return <dialog className="snow-game" data-power={power} data-frozen={frozenAt!==null} ref={modal} aria-label="Snowball slingshot" onCancel={onClose}>
  <header>{online?<><strong>⏱ {online.seconds}s {combat&&<>♥ {online.me.life}</>}</strong>{online.me.shield&&<span className="shield-status" aria-label={`Your shield has ${shieldHealth(online.me)} hits left`}><ShieldCheck size={18}/>{shieldHealth(online.me)}/{capacity}</span>}</>:
    <><strong>Snowball fight</strong><button type="button" className="snow-online" disabled={!!power||!!flight} onClick={onReal}>Real</button><button type="button" className="snow-online" disabled={!!power||!!flight} onClick={onOnline}>Online</button></>}
   <span className="snow-score">{streak>1&&<b>×{streak} </b>}{online?online.me.points:score} pts</span>
   <button aria-label="Close game" onClick={onClose}><X/></button></header>
  <div className="snow-message" role="status">
   <strong className="snow-mission">{frozenAt!==null?'❄ Frozen for one shot':online?
    (capacity===1?'Hit a rival · +10':shownMirror?'Mirror · Split into three':online.seconds<=12?'Final stretch!':'Next mirror in '+(online.seconds%12||12)+'s'):
    '★ '+(challenge+1)+' · '+challenges[challenge%challenges.length].label+' · +40'}</strong>
   {online?.error||(flight?(flight.split?'Three-way split!':flight.mirror?'Aim for the crystal':'Incoming!'):power==='perfect'?'Gold · Time your release as the aim swings':power==='ice'?'Ice ready · Hold longer for gold':power==='snow'&&combat?'Aim through a gap to hit from above':power==='snow'?'Hold for ice · Gold freezes targets':message||(online?'Rival +10 · Gift +50 and a shield':people.length?'Break the ice. Player hits notify friends.':'Practice · Hit the ice or aim for the gift.'))}
  </div>
  <div className="snow-field" ref={field}>
   {targets.map(target=>target.gift?<div key="gift" className="snow-target snow-gift" aria-label="Flying gift, 50 points" style={{left:target.x,top:target.y}}>
    <Gift size={24} strokeWidth={2.6}/><small>+50</small>
   </div>:<div className="snow-target" data-out={target.life===0} data-player={target.userId} data-fraction={target.x/width} data-row={target.y/height} key={target.userId||'practice'} style={{left:target.x,top:target.y}}>
    <PersonAvatar name={target.name} userId={target.userId} photos={photos} size="lg"/>
    <span>{target.name}{online&&<b> · {target.points}</b>}</span>
    {combat&&<div className="snow-life" aria-label={target.life+' health remaining'}>{target.life?Array.from({length:maxLife},(_,i)=><i key={i} data-full={i<target.life}/>):'OUT'}</div>}
    <IceShield hp={target.life===0?0:target.hp} capacity={capacity}/>
    {hit?.ids.includes(target.userId)&&<><b className="snow-splat" data-kind={hit.kind} aria-hidden="true">❄</b><b className="snow-reward">+{hit.points}</b></>}
   </div>)}
   {cleared&&<button className="snow-reset" onClick={()=>{setLife({});setShields(freshShields(players));setScore(0);setChallenge(0);setThrows(0);setTurn(0);setStreak(0);setHit(null);setMessage('');setFrozenAt(null);setGiftReady(true);setPage(0);shot.current++;}}>All out · Play again</button>}
   {shownMirror&&<div className={'split-mirror'+(flight?.split?' shattered':'')} style={{left:shownMirror.x,top:shownMirror.y}} aria-label="Mirror. Hit to split into three snowballs.">
    <svg viewBox="0 0 90 66" aria-hidden="true">
     <defs><linearGradient id="prism-ice" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff"/><stop offset=".32" stopColor="#6eeaff"/><stop offset=".58" stopColor="#9f8bff"/><stop offset="1" stopColor="#fbbfff"/></linearGradient></defs>
     <path d="M45 34 13 10m0 10V10h10M45 34V3m-7 7 7-7 7 7M45 34l32-24m-10 0h10v10" fill="none" stroke="#e9ffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
     <path d="M12 35 28 22H62L78 35 45 62Z" fill="url(#prism-ice)" stroke="white" strokeWidth="2.5"/>
     <path d="M13 35H77M28 22l17 40 17-40M33 35l12-13 12 13" fill="none" stroke="#fff" strokeWidth="1.5" opacity=".85"/>
    </svg>
   </div>}
   {pages>1&&<div className="snow-pages"><button disabled={!!flight||!!power} aria-label="Previous friends" onClick={()=>changePage(-1)}><ChevronLeft/></button>
    {current+1} / {pages}<button disabled={!!flight||!!power} aria-label="Next friends" onClick={()=>changePage(1)}><ChevronRight/></button></div>}
   {power&&!flight&&<div className="ice-meter" aria-hidden="true" style={{'--charge':Math.min(1,heldMs/maxChargeMs)}}>
    <i/><strong>{power==='perfect'?(combat?'GOLD · −3':'GOLD'):power==='ice'?(combat?'ICE · −2':'ICE BALL'):'HOLD FOR ICE'}</strong>
   </div>}
   <svg className="snow-sling" width="100%" height="100%" aria-hidden="true">
    <g transform={`translate(${origin.x} ${origin.y})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
     <path d="M-62 -8 Q-52 42 0 48 Q52 42 62 -8 M0 48 V125" stroke="#633928" strokeWidth="22"/>
     <path d="M-62 -8 Q-52 42 0 48 Q52 42 62 -8 M0 48 V125" stroke="#e99c50" strokeWidth="14"/>
     <path d={`M-62 0 L${aimed.x} ${aimed.y} L62 0`} stroke="#563769" strokeWidth="7"/>
     <path d="M-68 -5 h12 M56 -5 h12 M-67 3 h12 M55 3 h12" stroke="#ff6774" strokeWidth="5"/>
    </g>
    {flight?.trail?.map((balls,i)=>balls.map(({x,y},j)=><circle key={i+'-'+j} cx={x} cy={y} r={2+i} fill="#c6faff" opacity={.15+i*.105}/>))}
    {pull.y>=12&&path.points.filter((_,i)=>i%6===0).map(({x,y},i)=><circle key={i} cx={x} cy={y} r="3" fill={power==='perfect'?'#ffda62':power==='ice'?'#71faff':'white'} stroke="#245a8844"/>)}
   </svg>
   {flight?.split&&flight.balls.map(({x,y},i)=><i key={i} aria-hidden="true" className="split-shard" style={{left:x,top:y}}/>)}
   <button disabled={cleared} className="snow-ball" style={{left:ball.x,top:ball.y,opacity:flight?.split?0:1,transform:flight?`translate(-50%,-50%) scale(${ballScale(ball.y,height)})`:undefined}} aria-label="Snowball. Pull down to aim or use arrow keys and Enter. Aim through a gap to drop onto players. Hold Space to charge" aria-disabled={!!flight||syncing}
    onPointerDown={event=>{
     if(syncing||flight||drag.current||event.button!==0)return;
     event.currentTarget.setPointerCapture(event.pointerId);beginCharge();
     drag.current={id:event.pointerId,x:event.clientX,y:event.clientY};aim(0,0);
    }}
    onPointerMove={event=>{const d=drag.current;if(d?.id===event.pointerId)aim(event.clientX-d.x,event.clientY-d.y);}}
    onPointerUp={event=>{if(drag.current?.id===event.pointerId)fire(performance.now());}}
    onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId)cancelPull();}}
    onPointerCancel={event=>{if(drag.current?.id===event.pointerId)cancelPull();}}
    onBlur={()=>{if(!flight&&!drag.current)cancelPull();}}
    onKeyUp={e=>{if(e.key===' '&&!flight&&!drag.current&&chargeStart.current!==null){e.preventDefault();fire(performance.now());}}}
    onKeyDown={e=>{
     if(syncing||flight||drag.current)return;
     const delta={ArrowLeft:[-3,0],ArrowRight:[3,0],ArrowDown:[0,4],ArrowUp:[0,-4]}[e.key];
     if(delta){e.preventDefault();aim(pull.x+delta[0],pull.y+delta[1]);}
     if(e.key===' '){e.preventDefault();if(!e.repeat)beginCharge();}
     if(e.key==='Enter'&&!e.repeat){e.preventDefault();fire(performance.now());}
    }}><Snowflake/></button>
  </div>
 </dialog>;
}
