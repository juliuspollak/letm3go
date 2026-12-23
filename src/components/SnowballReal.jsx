import {snowReward,shieldHealth} from '../lib/snowball.js';
import {newUUID} from '../lib/uuid.js';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {buzz,useShieldBreak} from '../lib/snowFeedback.js';
import {Gift,Snowflake,Users,X} from 'lucide-react';
import PersonAvatar from './PersonAvatar.jsx';
import {snowballAR} from '../lib/snowballAR.js';
import {
 maxChargeMs,maxFlightSeconds,maxLife,snowPower,aimTrajectory,makeBall,stepProjectile,collide,
 struckFromAbove,applyHit,addSnowPatch,mergeRealTargets,updateRetired,renderRows,ballRow,roomHitCheck,projectPoint,
 edgeIndicator,targetLife,contactOutcome,makeSplat,splatRadius,cameraReady,
} from '../lib/snowballReal.js';
import {followRoom,matchTime,previousRoom,rememberRoom,newerSnapshot} from '../lib/snowRoom.js';
import {realRoom,registerThrow} from '../lib/snowRealRoom.js';
import './snowball.css';

// One id per accepted hit, so the other phone can drop a repeated alert.
let hitSeq=0;
const newHitId=()=>`${Date.now().toString(36)}-${(++hitSeq).toString(36)}`;

function Lobby({children,close}){
 const ref=useRef(null);
 useLayoutEffect(()=>{
  const dialog=ref.current;
  dialog.showModal();
  return()=>dialog.close();
 },[]);
 return <dialog ref={ref} className="snow-game snow-lobby" aria-label="Real snowball" onCancel={close}>
  <header><Users/><strong>Real snowball</strong><button onClick={close} aria-label="Close game"><X/></button></header>
  <div className="snow-lobby-body">{children}</div>
 </dialog>;
}

// Real rooms have their own roster and server scoring protocol. Native AR
// supplies tracked people, participant anchors and surface measurements.
export default function SnowballReal({owner,photos,onBack,onClose}){
 const [solo,setSolo]=useState(false);
 const [room,setRoom]=useState(null);
 const [code,setCode]=useState('');
 const [resume,setResume]=useState(()=>previousRoom(owner&&'real:'+owner));
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [now,setNow]=useState(()=>Date.now());
 const active=useRef(true),refreshRoom=useRef(null);
 const id=room?.id,invite=room?.code;
 const {phase,seconds}=matchTime(room,now);
 const finished=phase==='finished';
 // Keep syncing until the server confirms the end, including last-second hits.
 const confirmed=finished&&Date.parse(room.now)>=Date.parse(room.starts)+60000;
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{
  if(!id||confirmed)return;
  let closed=false,reading=false,queued=false;
  async function refresh(){
   if(reading){queued=true;return;}
   reading=true;
   try{
    const next=await realRoom('state',invite);
    if(!closed&&next.id===id){
     setRoom(old=>newerSnapshot(old,next));
     setError('');
    }
   }catch(e){
    if(!closed){
     setError(e.message);
     if(e.message.includes('Room closed')){
      rememberRoom(owner&&'real:'+owner,null);
      setResume(null);setRoom(null);
     }
    }
   }finally{
    reading=false;
    if(queued&&!closed){queued=false;void refresh();}
   }
  }
  refreshRoom.current=refresh;
  const stop=followRoom(id,refresh);
  if(finished)void refresh();
  return()=>{closed=true;refreshRoom.current=null;stop();};
 },[id,invite,finished,confirmed,owner]);
 useEffect(()=>{
  if(!room?.starts||finished)return;
  const timer=setInterval(()=>setNow(()=>Date.now()),200);
  return()=>clearInterval(timer);
 },[room?.starts,finished]);
 async function act(action,joinCode=code){
  if(busy)return;
  setBusy(true);setError('');
  try{
   const next=await realRoom(action==='state'?'join':action,invite||joinCode);
   if(!active.current){
    if(action==='create'||action==='join')void realRoom('leave',next.code).catch(()=>{});
    return;
   }
   rememberRoom(owner&&'real:'+owner,next.code);
   setResume(null);setNow(()=>Date.now());setRoom(old=>old?.id===next.id?newerSnapshot(old,next):next);
  }catch(e){
   if(action==='state'&&e.message.includes('Room closed')){
    rememberRoom(owner&&'real:'+owner,null);setResume(null);
   }
   setError(e.message);
  }finally{setBusy(false);}
 }
 function leave(exit){
  active.current=false;
  if(invite)rememberRoom(owner&&'real:'+owner,null);
  if(invite&&!finished)void realRoom('leave',invite).catch(()=>{});
  exit();
 }
 function scored(next){
  if(!active.current)return;
  if(!next){void refreshRoom.current?.();return;}
  setRoom(old=>newerSnapshot(old,next));
 }
 const supported=snowballAR.available();
 const local=room?.players.find(p=>p.userId===room.me);
 // A knockout clears the shield too. The peer hit already signals that loss.
 useShieldBreak(local&&local.life!==0?shieldHealth(local):null);
 if(solo)return <RealField photos={photos} onExit={()=>setSolo(false)}/>;
 if(room&&(phase==='countdown'||phase==='live'))return <RealField photos={photos} room={room} phase={phase} seconds={seconds} onContact={scored} onExit={()=>leave(onClose)}/>;
 const host=room&&room.me===room.host;
 const ranked=room&&[...room.players].sort((a,b)=>Number(a.life===0)-Number(b.life===0)||b.points-a.points);
 const winners=ranked?.filter(p=>(p.life===0)===(ranked[0].life===0)&&p.points===ranked[0].points);
 return <Lobby close={()=>leave(room?onClose:onBack)}>
  {!room?<><div className="snow-emblem"><Gift/></div><h2>Snowball in the room</h2>
   <p>Rear camera · point, aim, throw · {supported?'throw snow at anything in the room; every phone in the room sees the same snow.':'this mode needs the iPhone app.'}</p>
   {supported&&<p>Move slowly until the crosshair finds a surface. A dashed ring means the distance is estimated. Play with people who agree to join.</p>}
   <button className="snow-action" disabled={busy||!supported} onClick={()=>setSolo(true)}>Play solo</button>
   <button className="snow-back" disabled={busy||!supported} onClick={()=>act('create')}>Create room</button>
   {resume&&<button className="snow-back" disabled={busy||!supported} onClick={()=>act('state',resume)}>Rejoin {resume}</button>}
   <form onSubmit={e=>{e.preventDefault();if(code.length===6&&supported)void act('join');}}>
    <input aria-label="Room code" autoComplete="off" autoCapitalize="characters" spellCheck="false" placeholder="Room code" value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-F0-9]/g,'').slice(0,6))}/>
    <button className="snow-action" disabled={busy||code.length!==6||!supported}>Join</button>
   </form></>:<>
   {phase==='lobby'&&<><p>Room code</p><strong className="snow-code">{invite}</strong>
    <p>Share this code with the household. Starting opens the rear camera on each phone. Scan the same part of the room to align. Paired phones share AR maps locally. Online scoring uses relative positions.</p>
    <ol>{room.players.map(p=><li key={p.userId}><PersonAvatar name={p.name} userId={p.userId} photos={photos} size="sm"/><span>{p.name}{p.userId===room.me?' (you)':''}</span><b>{p.userId===room.host?'Host':'Joined'}</b></li>)}</ol>
    {host?<button className="snow-action" disabled={busy||room.players.length<2} onClick={()=>act('start')}>{room.players.length<2?'Waiting for friends…':'Start round'}</button>:<p>Waiting for the host to start…</p>}
    <p>A 60-second round. Snow on a player scores on the server.</p></>}
   {phase==='finished'&&<>
    {!confirmed&&<p>Updating final scores…</p>}
    {confirmed&&<><h2>{winners.length>1?'It’s a tie!':winners[0].userId===room.me?'You won!':winners[0].name+' wins!'}</h2><p>Final scores</p></>}
    <ol>{ranked.map(p=><li key={p.userId}><PersonAvatar name={p.name} userId={p.userId} photos={photos} size="sm"/><span>{p.name}{p.userId===room.me?' (you)':''}</span><b>{p.life===0?'OUT · ':''}{p.points+' pts'}</b></li>)}</ol>
    <button className="snow-action" disabled={busy} onClick={()=>act('create')}>New room</button>
   </>}
   </>}
  {error&&<p role="alert">{error}</p>}
  <button className="snow-back" onClick={()=>leave(room?onClose:onBack)}>{room?'Leave room':'Back to Frost Siege'}</button>
 </Lobby>;
}


// The live camera overlay: starts the native session, merges one frame of native
// observations into targets, and throws at the crosshair. The crosshair is the
// centre of the screen; the native side raycasts it against ARKit planes and
// LiDAR depth, so a throw can land on any wall, TV, floor, piece of furniture or
// person. A ball that hits a person covers them in snow and scores; anything else
// sticks snow to the surface it landed on.
function RealField({photos,room,phase='live',seconds=0,onContact,onExit}){
 const modal=useRef(null),field=useRef(null),chargeFrame=useRef(0);
 const [frame,setFrame]=useState(null),[targets,setTargets]=useState([]);
 const [score,setScore]=useState(0),[streak,setStreak]=useState(0),[hit,setHit]=useState(null);
 const [message,setMessage]=useState(''),[peers,setPeers]=useState([]);
 const [holding,setHolding]=useState(false),[heldMs,setHeldMs]=useState(0);
 const [hitMe,setHitMe]=useState(null);
 const [denied,setDenied]=useState(false),[tracking,setTracking]=useState('starting');
 const lastFrame=useRef(0),connected=useRef([]),alive=useRef(false),pending=useRef(false);
 const frameRef=useRef(null),targetsRef=useRef([]),retiredRef=useRef([]),flight=useRef(null),press=useRef(null);
 const chargeStart=useRef(null),heldRef=useRef(0);
 // Hit alert ids already shown, so a retried alert never vibrates twice.
 const seenHits=useRef([]);
 const scoreRef=useRef(0),streakRef=useRef(0),splatSeq=useRef(0);
 const rosterRef=useRef([]),phaseRef=useRef(phase);
 const startRef=useRef({roomCode:'',userId:'',name:'Player',players:[]});
 const roster=useMemo(()=>room?.players||[],[room]);
 const me=roster.find(p=>p.userId===room?.me);

 const meName=me?.name||'Player';
 useEffect(()=>{phaseRef.current=phase;},[phase]);
 useEffect(()=>{
  rosterRef.current=roster;
  startRef.current={roomCode:room?.id||'',userId:room?.me||'',name:meName,players:roster,...(room?{ticket:room.ticket}:{})};
 },[room,roster,meName]);
 useEffect(()=>{
  const dialog=modal.current;
  dialog.showModal();
  return()=>dialog.close();
 },[]);
 useEffect(()=>{
  let mounted=true;
  alive.current=true;
  const handles=[];
  async function listen(event,fn){
   if(!mounted)return;
   const handle=await snowballAR.addListener(event,fn);
   if(mounted)handles.push(handle);
   else await handle?.remove?.();
  }
  function pause(reason){
   frameRef.current=null;
   setFrame(null);setTracking(reason);
   press.current=null;
   cancelAnimationFrame(chargeFrame.current);
   chargeStart.current=null;heldRef.current=0;setHolding(false);setHeldMs(0);
   if(flight.current){
    cancelAnimationFrame(flight.current.raf);flight.current=null;
    void snowballAR.sync({targets:[],balls:[]});
   }
  }
  // Timers and animation frames may both be suspended in the background.
  // Require a new native pose before accepting input after a return.
  function visibilityChanged(){
   if(document.hidden)pause('interrupted');
  }
  function interrupt(){pause('interrupted');}
  document.addEventListener('visibilitychange',visibilityChanged);
  window.addEventListener('pagehide',interrupt);
  window.addEventListener('blur',interrupt);
  const watchdog=setInterval(()=>{
   if(frameRef.current&&performance.now()-lastFrame.current>750)pause('interrupted');
  },250);
  async function begin(){
   try{
    await listen('frame',data=>{
     if(!mounted||document.hidden)return;
     if(data.tracking&&data.tracking!=='normal'){pause(data.tracking);return;}
     lastFrame.current=performance.now();
     frameRef.current=data;
     setFrame(data);
     setTracking(data.tracking||'normal');
     if(cameraReady(data.camera))setMessage(old=>old.includes('camera is still starting')||old.startsWith('Tracking stopped')?'':old);
     const previous=targetsRef.current;
     const merged=mergeRealTargets({
      previous,retired:retiredRef.current,
      observed:data.targets||[],
      shared:data.shared||[],
      sharedPatches:data.sharedPatches||[],
      participants:data.participants||[],
      roster:rosterRef.current,
     });
     retiredRef.current=updateRetired({previous,retired:retiredRef.current,merged,now:Date.now()});
     // A snow patch that arrived from another phone lands on the target with a
     // splat, the same as this phone's own hit.
     if(previous.length){
      const before=new Set();
      for(const target of previous)for(const patch of target.remotePatches||[])before.add(patch.id);
      let fresh=null;
      for(const target of merged)for(const patch of target.remotePatches||[])if(!before.has(patch.id))fresh={id:target.id,kind:'snow'};
      if(fresh)setHit({...fresh,points:0});
     }
     targetsRef.current=merged;
     setTargets(merged);
     void snowballAR.sync({targets:renderRows(merged),balls:flight.current?[ballRow(flight.current.ball)]:[]});
    });
    await listen('status',data=>{
     if(!mounted)return;
     if(data.interrupted||data.error)pause('interrupted');
     if(data.error&&data.error!=='camera_permission')setMessage('Tracking stopped. Reopen Real to retry.');
     if(data.error==='camera_permission'||data.permission==='denied'||data.camera==='denied')setDenied(true);
    });
    await listen('peers',data=>{if(mounted){connected.current=data.peers||[];setPeers(connected.current);}});
    await listen('hit',data=>{
     if(!mounted)return;
     // One accepted hit is one vibration: a retry carries the same hit id and a
     // different hit a new one.
     const id=data.hitId||'';
     if(id){
      if(seenHits.current.includes(id))return;
      seenHits.current=[...seenHits.current,id].slice(-32);
     }
     setHitMe(data.name||'A player');
     buzz();
    });
    if(mounted)await snowballAR.start(startRef.current);
   }catch(e){
    if(mounted){pause('interrupted');setMessage(e?.message||'Camera unavailable.');}
   }
  }
  void begin();
  return()=>{
   mounted=false;alive.current=false;clearInterval(watchdog);
   document.removeEventListener('visibilitychange',visibilityChanged);
   window.removeEventListener('pagehide',interrupt);
   window.removeEventListener('blur',interrupt);
   cancelAnimationFrame(chargeFrame.current);
   if(flight.current)cancelAnimationFrame(flight.current.raf);
   flight.current=null;
   for(const handle of handles)void handle?.remove?.();
   void snowballAR.stop();
  };
 },[]);
 useEffect(()=>{
  if(!hit)return;
  const timer=setTimeout(()=>setHit(null),950);
  return()=>clearTimeout(timer);
 },[hit]);
 useEffect(()=>{
  if(!hitMe)return;
  const timer=setTimeout(()=>setHitMe(null),1400);
  return()=>clearTimeout(timer);
 },[hitMe]);

 function beginCharge(){
  if(chargeStart.current!==null)return;
  chargeStart.current=performance.now();
  setHolding(true);
  function tick(now){
   if(chargeStart.current===null)return;
   const elapsed=Math.max(0,now-chargeStart.current);
   if(snowPower(elapsed).kind!==snowPower(heldRef.current).kind)buzz();
   heldRef.current=elapsed;
   setHeldMs(elapsed);
   if(elapsed>=maxChargeMs)return;
   chargeFrame.current=requestAnimationFrame(tick);
  }
  chargeFrame.current=requestAnimationFrame(tick);
 }
 function stopCharge(){
  cancelAnimationFrame(chargeFrame.current);
  chargeStart.current=null;
  heldRef.current=0;
  setHeldMs(0);
  setHolding(false);
 }
 async function snowed(target,power,fromAbove,point,submit){
  const body=(power.kind==='perfect'?'Gold hit!':power.kind==='ice'?'Ice hit!':'Direct hit!')+(fromAbove?' From above!':'');
  const check=roomHitCheck({target,room,phase:phaseRef.current});
  const result=room?snowReward(power,streakRef.current):applyHit({target,worldPoint:point,launch:power,fromAbove,streak:streakRef.current});
  // Snow is cosmetic. A room hit cannot change life or streak until confirmed.
  const preview=room?addSnowPatch(target,point):result.target;
  targetsRef.current=targetsRef.current.map(t=>t.id===target.id?preview:t);
  setTargets(targetsRef.current);
  setHit({id:target.id,points:room?0:result.award,kind:power.kind});
  void snowballAR.sync({targets:renderRows(targetsRef.current),balls:[]});
  function commitStreak(){
   streakRef.current=result.multiplier;
   setStreak(result.multiplier);
  }
  if(!room){
   if(!result.scored){setMessage(`${target.name||'Target'} is already out.`);return;}
   commitStreak();
   buzz();
   scoreRef.current+=result.award;
   setScore(scoreRef.current);
   setMessage(`${body} +${result.award}${result.completed?' · ★ Complete':''}${result.out?` ${target.name||'Target'} is out!`:''}`);
   return;
  }
  if(!check.send){setMessage(check.local?'Not a linked player':check.reason);return;}
  const peer=connected.current.find(p=>p.userId===target.userId);
  if(!peer?.ticket||!submit){setMessage('Waiting for the other phone to reconnect.');return;}
  pending.current=true;
  setMessage('Checking hit…');
  try{
   const next=await submit(target,peer.ticket);
   if(!alive.current)return;
   if(!next||next.id!==room.id||!Array.isArray(next.players))throw Error('Hit not confirmed. Check your connection.');
   const outcome=contactOutcome({next,target,kind:power.kind,label:body});
   if(outcome.accepted||next.blocked===true)onContact(next);
   if(outcome.accepted){
    // Keep newer tracking data and snow patches received during the request.
    const server=next.players.find(p=>p.userId===target.userId);
    targetsRef.current=targetsRef.current.map(t=>t.userId===target.userId?
     {...t,life:Math.min(targetLife(t),server.life)}:t);
    setTargets(targetsRef.current);
    commitStreak();
    buzz();
    void snowballAR.notifyHit?.({...outcome.alert,hitId:newHitId()});
    setHit({id:target.id,kind:power.kind,points:outcome.points});
   }
   setMessage(outcome.message);
  }catch(e){
   if(alive.current&&e?.timedOut)onContact(null);
   if(alive.current)setMessage(e?.message||'Hit not confirmed. Check your connection.');
  }finally{pending.current=false;}
 }
 // The throw landed on a physical surface: pin the snow where the crosshair was.
 function splat(ball){
  splatSeq.current+=1;
  const splat=makeSplat({
   id:`splat-${ball.kind}-${newUUID()}-${splatSeq.current.toString(36)}`,
   point:ball.aim,normal:ball.normal,radius:Math.max(splatRadius,(ball.radius||0)*1.3),
  });
  void snowballAR.addSplat(splat);
  setHit({id:'surface',points:0,kind:ball.kind});
  void snowballAR.sync({targets:renderRows(targetsRef.current),balls:[]});
 }
 function fire(){
  const held=chargeStart.current===null?heldRef.current:Math.max(heldRef.current,performance.now()-chargeStart.current);
  press.current=null;
  stopCharge();
  if(flight.current||phaseRef.current==='countdown')return;
  if(room&&room.players?.find(player=>player.userId===room.me)?.life===0){setMessage('You are out — wait for the round to end.');return;}
  const current=frameRef.current;
  if(!current?.camera||!cameraReady(current.camera)||performance.now()-lastFrame.current>750){setMessage('Hold steady — the camera is still starting.');return;}
  const ball=makeBall({camera:current.camera,surface:current.aim,heldMs:held});
  const submit=room&&connected.current.some(p=>p.ticket)?registerThrow(room.code,ball):null;
  const state={ball,power:ball.power,last:null,sent:0,raf:0};
  function advance(now){
   if(flight.current!==state)return;
   if(document.hidden||performance.now()-lastFrame.current>750){
    flight.current=null;
    void snowballAR.sync({targets:[],balls:[]});
    return;
   }
   if(state.last===null)state.last=now;
   const dt=Math.min(.05,Math.max(.0005,(now-state.last)/1000));
   state.last=now;
   const steps=Math.max(1,Math.ceil(dt/(1/120)));
   let struck=null,landed=false;
   for(let i=0;i<steps&&!struck&&!landed;i++){
    stepProjectile(ball,dt/steps);
    struck=targetsRef.current.find(target=>collide(ball,target))||null;
    if(!struck&&ball.age>=ball.flight-1e-9)landed=true;
   }
   if(struck){
    flight.current=null;
    void snowed(struck,state.power,struckFromAbove(ball,struck),ball.position,submit);
    return;
   }
   if(landed||ball.age>=maxFlightSeconds){
    flight.current=null;
    splat(ball);
    return;
   }
   if(now-state.sent>=50){
    state.sent=now;
    void snowballAR.sync({targets:renderRows(targetsRef.current),balls:[ballRow(ball)]});
   }
   state.raf=requestAnimationFrame(advance);
  }
  flight.current=state;
  state.raf=requestAnimationFrame(advance);
 }
 function down(event){
  if(event.button!==0||press.current!==null||flight.current||pending.current||denied)return;
  if(!frameRef.current?.camera||!cameraReady(frameRef.current.camera)){setMessage('Hold steady — the camera is still starting.');return;}
  try{event.currentTarget.setPointerCapture?.(event.pointerId);}catch{return;}
  if(phaseRef.current==='countdown'){setMessage('Get ready…');return;}
  if(room&&room.players?.find(player=>player.userId===room.me)?.life===0){setMessage('You are out — wait for the round to end.');return;}
  press.current=event.pointerId;
  setMessage('');
  beginCharge();
 }
 function up(event){
  if(press.current!==event.pointerId)return;
  fire();
 }
 function cancel(event){
  if(press.current!==event.pointerId)return;
  press.current=null;
  stopCharge();
 }

 const current=frame;
 const size={width:current?.width||1,height:current?.height||1};

 const chargeKind=snowPower(heldMs).kind;
 let guide=null;
 if(holding&&current){
  guide=aimTrajectory({camera:current.camera,surface:current.aim,heldMs,steps:16})
   .points.map(point=>projectPoint(current.matrix,point,size)).filter(point=>point&&point.onScreen);
 }
 // Only players are labelled: they are the people you can score on. People who
 // are not linked to a player, and every object in the room, need no indicator —
 // the crosshair is the only thing the player aims with.
 const plates=[],chips=[];
 for(const target of targets){
  if(!current)break;
  const player=target.kind==='player'||!!target.userId;
  if(!player)continue;
  const at=projectPoint(current.matrix,target.center,size);
  if(at?.onScreen){
   const server=roster.find(p=>p.userId===target.userId);
   const life=server?.life??targetLife(target);
   plates.push(<div key={target.id} className="snow-real-plate" data-out={life===0} style={{left:`${at.x/size.width*100}%`,top:`${at.y/size.height*100}%`}}>
    <PersonAvatar name={target.name||'Player'} userId={target.userId} photos={photos}/>
    <span>{target.name||'Player'} · ♥ {life??maxLife}</span>
   </div>);
   continue;
  }
  const edge=edgeIndicator(current.matrix,target.center,size);
  chips.push(<div key={target.id} className="snow-real-chip" style={{left:edge.marginX,top:edge.marginY}}>
   <b style={{transform:`rotate(${edge.angle}rad)`}} aria-hidden="true">➤</b>
   <PersonAvatar name={target.name||'Player'} userId={target.userId} photos={photos} size="xs"/>
   <span>{target.name||'Player'}</span>
  </div>);
 }
 const opponents=roster.filter(p=>p.userId!==room?.me);
 const peerStatus=id=>!peers.some(p=>p.userId===id&&p.ticket)?'Connecting':
  current?.participants?.some(p=>p.userId===id&&p.position)?'Aligned':'Scanning';
 const mission=phase==='countdown'?'Get ready · '+seconds+'s':
  denied?'Camera access is off':
  tracking==='starting'?'Move slowly to scan the room':
  tracking==='interrupted'?'Tracking paused · hold steady':
  tracking==='limited'?'Move the phone slowly to recover tracking':
  tracking==='notAvailable'?'Point the rear camera at the room':
  opponents.some(p=>peerStatus(p.userId)==='Connecting')?'Connecting nearby phones…':
  opponents.some(p=>peerStatus(p.userId)==='Scanning')?'Aim all phones at the same surface':
  !cameraReady(current?.camera)?'Move slowly to scan the room':
  (!current?.aim||current.aim.source==='ray')?'Estimated distance · 3 m':
  room?'Aligned · aim at a player':'Surface found · hold to throw';
 const hint=message||(room?'Snow on a player scores on the server.':'Aim with the crosshair. Hold to turn it into ice, release to throw.');
 return <dialog className="snow-game snow-real" ref={modal} aria-label="Real snowball" onCancel={onExit}>
  <div className="snow-real-view" ref={field}
   onPointerDown={down} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}>
   {current&&<svg className="snow-real-aim" aria-hidden="true">
    {guide?.map((point,i)=><circle key={i} cx={`${point.x/size.width*100}%`} cy={`${point.y/size.height*100}%`} r={i%3===0?4:3} fill={chargeKind==='perfect'?'#ffda62':chargeKind==='ice'?'#71faff':'white'}/>) }
   </svg>}
   <div className="snow-real-crosshair" data-charging={holding} data-charge={chargeKind} data-aim={current?.aim?.source||''} aria-hidden="true"/>
   {holding&&<div className="snow-real-kind" data-kind={chargeKind} aria-hidden="true">
    {chargeKind==='perfect'?'GOLD ICE':chargeKind==='ice'?'ICE':'HOLD'}
   </div>}
   {plates}{chips}
   {hit&&<div className="snow-real-hit" aria-hidden="true">
    <b className="snow-splat" data-kind={hit.kind}>❄</b>
    {hit.points>0&&<b className="snow-reward">+{hit.points}</b>}
   </div>}
   {hitMe&&<div className="snow-real-snowed" role="status">❄ {hitMe} snowed you!</div>}
   {holding&&<div className="ice-meter" data-kind={chargeKind} aria-hidden="true" style={{'--charge':Math.min(1,heldMs/maxChargeMs)}}>
    <i/><strong>{chargeKind==='perfect'?'GOLD ICE · −3':chargeKind==='ice'?'ICE BALL · −2':'HOLD FOR ICE'}</strong>
   </div>}
   {room&&<ul className="snow-real-peers">{opponents.map(peer=><li key={peer.userId}>
    <PersonAvatar name={peer.name} userId={peer.userId} photos={photos} size="xs"/>
    <span>{peer.name} · {peerStatus(peer.userId)}</span>
   </li>)}</ul>}
   {denied&&<div className="snow-real-denied">
    <p role="alert">Camera access is needed to see the room. Allow Camera in Settings, then close and reopen Real mode.</p>
    <button type="button" className="snow-action" onClick={()=>void snowballAR.openSettings()}>Open Settings</button>
    <button type="button" className="snow-action" onClick={onExit}>{room?'Leave room':'Back to Real menu'}</button>
   </div>}
  </div>
  <header>
   <strong>{room?`⏱ ${seconds}s ♥ ${me?.life??0}`:'Real snowball'}</strong>
   <span className="snow-score">{streak>1&&<b>×{streak} </b>}{room?(me?.points??0):score} pts</span>
   <button aria-label="Close game" onClick={onExit}><X/></button>
  </header>
  <div className="snow-message" role="status">
   <strong className="snow-mission"><Snowflake size={13}/> {mission}</strong>
   {hint}
  </div>
 </dialog>;
}
