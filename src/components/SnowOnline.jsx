import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Gift,Shield,Users,X} from 'lucide-react';
import {followRoom,matchTime,snowRoom,previousRoom,rememberRoom,availableMirror,newerSnapshot,splitShot} from '../lib/snowRoom.js';

import {useShieldBreak} from '../lib/snowFeedback.js';
import {shieldHealth} from '../lib/snowball.js';
import SnowBattle from './SnowBattle.jsx';
import {readyTeams,sides,teamResult} from '../lib/snowBattle.js';

function Lobby({children,close}){
 const ref=useRef(null);
 useLayoutEffect(()=>{
  const dialog=ref.current;
  dialog.showModal();
  return()=>dialog.close();
 },[]);
 return <dialog ref={ref} className="snow-game snow-lobby" aria-label="Online snowball fight" onCancel={close}>
  <header><Users/><strong>Online match</strong><button onClick={close} aria-label="Close game"><X/></button></header>
  <div className="snow-lobby-body">{children}</div>
 </dialog>;
}

export default function SnowOnline({Arena,photos,onBack,onClose,owner}){
 const [boost,setBoost]=useState(false);
 const [resume,setResume]=useState(()=>previousRoom(owner));
 const [room,setRoom]=useState(null),[code,setCode]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [now,setNow]=useState(Date.now);
 const active=useRef(true),refreshRoom=useRef(null);
 const {phase,seconds}=matchTime(room,now);
 const id=room?.id,invite=room?.code;
 const finished=phase==='finished';
 // Keep syncing until the server confirms the end, including last-second scores.
 const confirmed=finished&&Date.parse(room.now)>=Date.parse(room.starts)+60000;
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{
  if(!id||confirmed)return;
  let closed=false,reading=false,queued=false;
  async function refresh(){
   if(reading){queued=true;return;}
   reading=true;
   try{
    const next=await snowRoom('state',invite);
    if(!closed&&next.id===id){
     setRoom(old=>newerSnapshot(old,next));
     setError('');
    }
   }catch(e){
    if(!closed){
     setError(e.message);
     if(e.message.includes('Room closed')){
      rememberRoom(owner,null);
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
   const versioned=action==='join'||action==='battle'?action+'_v2':action;
   const next=await snowRoom(versioned,invite||joinCode);
   if(!active.current){
    if(action==='create'||action==='battle'||action==='join')void snowRoom('leave',next.code).catch(()=>{});
    return;
   }
   rememberRoom(owner,next.code);
   setResume(null);setNow(()=>Date.now());setRoom(old=>old?.id===next.id?newerSnapshot(old,next):next);
  }catch(e){
   if(action==='state'&&e.message.includes('Room closed')){
    rememberRoom(owner,null);setResume(null);
   }
   setError(e.message);
  }
  finally{setBusy(false);}
 }
 function leave(exit){
  active.current=false;
  if(invite)rememberRoom(owner,null);
  if(invite&&!finished&&me?.life!==0&&!knockout)void snowRoom('leave',invite).catch(()=>{});
  exit();
 }
 async function contact(hits,wave,kind,fromAbove){
  const target=hits[0];
  const power=Number.isInteger(me.life)?kind:null;
  const action=(fromAbove?'lob':'hit')+(power&&power!=='snow'?'_'+power:'');
  try{
   const next=wave!==null?await splitShot(invite,hits,wave,undefined,power):await snowRoom(target.gift?'gift':action,invite,target.userId);
   if(active.current)setRoom(old=>newerSnapshot(old,next));
   return next;
  }catch(error){
   if(error.timedOut&&active.current)void refreshRoom.current?.();
   throw error;
  }
 }
 const host=room&&room.me===room.host;
 const me=room?.players.find(p=>p.userId===room.me);
 const rivals=room?.players.filter(p=>p.userId!==room.me);
 const combat=Number.isInteger(me?.life);
 const survivors=room?.players.filter(p=>p.life>0);
 const teams=room?.battle;
 useShieldBreak(!teams&&me?shieldHealth(me):null);
 const ready=teams?readyTeams(room.players):!!rivals?.length;
 const result=teams&&room.starts&&teamResult(room.players,confirmed);
 const knockout=teams?!!result:combat&&!!room.starts&&survivors.length===1;
 const uneven=teams&&ready&&room.players.length===4&&room.players.filter(p=>p.side==='blue').length!==2;
 if(teams&&phase==='live'&&!knockout)return <SnowBattle key={room.id} room={room} me={me} seconds={seconds} photos={photos} setRoom={setRoom} onClose={()=>leave(onClose)} error={error}/>;
 if(!teams&&phase==='live'&&rivals.length&&me.life!==0&&!knockout)return <Arena key={room.id} people={rivals} photos={photos} onClose={()=>leave(onClose)}
  online={{seconds,me,contact,error,wave:availableMirror(seconds,me),giftReady:!me.giftAt||now+room.offset-Date.parse(me.giftAt)>=8000}}/>;
 const ranked=room&&[...room.players].sort((a,b)=>Number(a.life===0)-Number(b.life===0)||b.points-a.points);
 const winners=ranked?.filter(p=>(p.life===0)===(ranked[0].life===0)&&p.points===ranked[0].points);
 return <Lobby close={()=>leave(onClose)}>
  {!room?<><div className="snow-emblem"><Gift/></div><h2>Snowball showdown</h2>
   <p>2–4 players · 60 seconds</p>
   <p>Choose sides, dodge with tilt or touch and fire from your bubble. Play 1v1, 2v2, 2v1 or 3v1.</p>
   <button className="snow-action" disabled={busy} onClick={()=>act('battle')}>Create team battle</button>
   {resume&&<button className="snow-back" disabled={busy} onClick={()=>act('state',resume)}>Rejoin {resume}</button>}
   <button className="snow-back" disabled={busy} onClick={()=>act('create')}>Create classic room</button>
   <form onSubmit={e=>{e.preventDefault();if(code.length===6)void act('join');}}>
    <input aria-label="Room code" autoComplete="off" autoCapitalize="characters" spellCheck="false" placeholder="Room code" value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-F0-9]/g,'').slice(0,6))}/>
    <button className="snow-action" disabled={busy||code.length!==6}>Join</button>
   </form></>:<>
   {phase==='lobby'&&<><p>Room code</p><strong className="snow-code">{invite}</strong><p>Share this code with the host’s friends or household. Everyone in the room sees player names and scores.</p>{teams&&<>
    <h2>Choose your side</h2>
    <div className="battle-sides">{sides.map(side=>{
     const n=room.players.filter(p=>p.side===side).length;
     return <button key={side} className={side} disabled={busy||n===3} aria-pressed={side===me.side} onClick={()=>act(side)}>{side} · {n}/3</button>;
    })}</div>
    {host&&uneven&&<button className="snow-back" aria-pressed={boost} onClick={()=>setBoost(v=>!v)}>Solo shield refill · {boost?'On':'Off'}</button>}
    <p>Last team standing wins. At time, total points decide. Pull down on your bubble to shoot.</p>
   </>}{!teams&&combat&&<p>Break the ice or drop a shot onto a rival from above. Snow hits for 1, ice for 2, gold for 3. Last player standing wins. At time, the highest score among survivors wins.</p>}</>}
   {phase==='countdown'&&<><p>Get ready</p><strong className="snow-code">{seconds}</strong></>}
   {phase==='live'&&<h2>{teams?result||'You’re out · Watching':knockout?survivors[0].name+' wins!':me.life===0?'You’re out · Watching':'No opponents left'}</h2>}
   {finished&&!confirmed&&<p>Updating final scores…</p>}
   {confirmed&&<><h2>{teams?result:winners.length>1?'It’s a tie!':winners[0].userId===room.me?'You won!':winners[0].name+' wins!'}</h2><p>Final scores</p></>}
   <ol>{ranked.map(p=><li key={p.userId}><span>{teams&&<b className={p.side}>{p.side||'Picking'} · </b>}{p.name}{p.userId===room.me?' (you)':''}</span>{p.shield&&<Shield size={16}/>}<b>{finished||phase==='live'?(p.life===0?'OUT · ':combat?'♥ '+p.life+' · ':'')+p.points+' pts':p.userId===room.host?'Host':'Joined'}</b></li>)}</ol>
   {phase==='lobby'&&(host?<button className="snow-action" disabled={busy||!ready} onClick={()=>act(uneven&&boost?'start_boost':'start')}>{ready?'Start match':'Waiting for friends…'}</button>:<p>Waiting for the host to start…</p>)}
  </>}
  {error&&<p role="alert">{error}</p>}
  <button className="snow-back" onClick={()=>leave(onBack)}>{finished||!room||knockout||me?.life===0?'Back to Frost Siege':teams&&room.starts?'Forfeit':host?'End room':'Leave room'}</button>
 </Lobby>;
}
