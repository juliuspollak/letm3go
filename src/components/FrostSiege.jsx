// Frost Siege campaign shell: level select, weapon inventory, missions,
// achievements, family leaderboard and run results. Progress is stored locally
// first and every finished run is queued for the submit function, so the whole
// campaign works offline and syncs when a session is available.
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Snowflake,X,Crosshair,Split,Flame,Atom,Orbit} from 'lucide-react';
import {
 ACHIEVEMENTS,RANKS,WEAPON_IDS,levelConfig,rankForXp,weaponById,
} from '../lib/frostSiegeDefs.js';
import {
 MAX_LEVEL,achievementStates,levelUnlocked,missionStates,profileProgress,weaponUnlocked,
} from '../lib/frostSiegeProfile.js';
import {frostStorage} from '../lib/frostSiegeStorage.js';
import {reconcileSync,loadProfile,recordRun,nextTicket,syncProfile} from '../lib/frostSiegeStore.js';
import {createFrostApi} from '../lib/frostSiegeApi.js';
import {newSeed} from '../lib/frostSiegeReplay.js';
import FrostSiegePlay from './FrostSiegePlay.jsx';
import './frostSiege.css';

const icons={slingshot:Orbit,rifle:Crosshair,breaker:Split,avalanche:Flame,cryo:Snowflake,nuke:Atom};
const fmt=value=>Math.round(Number(value)||0).toLocaleString('en-US');
const stars=count=>'★'.repeat(Math.max(0,Math.min(3,count||0)))+'☆'.repeat(3-Math.max(0,Math.min(3,count||0)));
const rankXp=rankNumber=>RANKS.find(entry=>entry.rank===rankNumber)?.xp||0;
const ACHIEVEMENT_TITLES=new Map(ACHIEVEMENTS.map(row=>[row.id,row.title]));

// Static level table built once from the shared definitions, grouped in tiers.
const LEVEL_META=(()=>{
 const rows=[];
 for(let level=1;level<=MAX_LEVEL;level+=1){
  const config=levelConfig(level);
  rows.push({level,tier:config.tier,tierName:config.tierName,endless:config.endless,
   boss:config.boss?config.boss.name:null,waves:config.waveCount,minWaves:config.minWaves});
 }
 const tiers=[];
 for(const row of rows){
  const last=tiers[tiers.length-1];
  if(last&&last.tier===row.tier)last.rows.push(row);
  else tiers.push({tier:row.tier,name:row.tierName,rows:[row]});
 }
 return tiers;
})();

const TABS=[
 {id:'levels',label:'Levels'},
 {id:'weapons',label:'Gear'},
 {id:'missions',label:'Tasks'},
 {id:'goals',label:'Stats'},
 {id:'board',label:'Family'},
];

function LevelPanel({profile,onStart}){
 const records=profile?.levels||{};
 return <>
  {LEVEL_META.map(tier=><section key={tier.tier}>
   <h3 className="frost-tier">{tier.name}</h3>
   <div className="frost-levels">
    {tier.rows.map(row=>{
     const unlocked=levelUnlocked(profile,row.level);
     const record=records[String(row.level)]||null;
     return <button key={row.level} type="button" className="frost-level" disabled={!unlocked}
      data-boss={!!row.boss} data-cleared={!!record?.cleared} data-endless={row.endless}
      onClick={()=>onStart(row.level)}
      aria-label={`Level ${row.level}${row.endless?' Endless Storm':row.boss?` ${row.boss} boss`:''}${unlocked?'':' locked'}`}>
      <b>{row.endless?'∞':row.level}</b>
      <small>{row.endless?`Endless · ${row.minWaves}+ waves`:row.boss?'Boss':`${row.waves} waves`}</small>
      <span className="frost-stars" aria-hidden="true">{record?.cleared?stars(record.stars):unlocked?'☆☆☆':'🔒'}</span>
      {record?.bestScore?<small>{fmt(record.bestScore)} pts</small>:null}
     </button>;
    })}
   </div>
  </section>)}
 </>
}

function WeaponPanel({profile,onEquip}){
 return <div className="frost-list">
  {WEAPON_IDS.map(id=>{
   const def=weaponById(id),Icon=icons[id];
   const unlocked=weaponUnlocked(profile,id);
   const equipped=profile?.weapon===id;
   const rankName=RANKS.find(entry=>entry.rank===def.unlockRank)?.name||'';
   return <div key={id} className="frost-card frost-weapon-card" data-equipped={equipped} style={{'--tint':def.tint}}>
    <span className="frost-glyph" aria-hidden="true"><Icon/></span>
    <div>
     <h3>{def.name}</h3>
     <p>{def.blurb}</p>
     <div className="frost-stats">
      <span>Power {def.stats.power}</span><span>Speed {def.stats.speed}</span><span>Control {def.stats.control}</span>
      {!unlocked&&<span>Unlocks at {rankName} ({fmt(rankXp(def.unlockRank))} XP)</span>}
     </div>
    </div>
    {unlocked?<button type="button" className="frost-equip" data-equipped={equipped} disabled={equipped} onClick={()=>onEquip(id)}>
     {equipped?'Equipped':'Equip'}
    </button>:null}
   </div>;
  })}
 </div>;
}

function MissionPanel({profile}){
 return <>
  {['daily','weekly'].map(kind=>{
   const rows=missionStates(profile,kind);
   return <section key={kind}>
    <h3 className="frost-tier">{kind==='daily'?`Daily missions · ${rows[0]?.period||'today'}`:`Weekly challenges · ${rows[0]?.period||'this week'}`}</h3>
    <div className="frost-list">
     {rows.map(mission=><div key={mission.id} className="frost-card frost-mission" data-done={mission.done}>
      <div className="frost-mission-top">
       <b>{mission.title}</b><span>+{mission.xp} XP</span>
      </div>
      <div className="frost-xp"><i style={{width:`${Math.round(mission.progress/Math.max(1,mission.target)*100)}%`}}/></div>
      <small>{mission.done?(mission.awarded?(profile.outbox.length?'Pending':'Claimed'):'Complete'):`${fmt(mission.progress)} / ${fmt(mission.target)}`}</small>
     </div>)}
    </div>
   </section>;
  })}
 </>
}

function GoalPanel({profile}){
 const c=profile.counters;
 const duration=ms=>Math.floor(ms/60000)+'m '+Math.floor(ms/1000%60)+'s';
 const metrics={'Top level':profile.highestLevel,'High score':c.bestScore,Games:c.runs,Victories:c.won,Defeats:c.runs-c.won,Played:duration(c.playMs),Survival:duration(c.survivalMs),Shots:c.shots,Hits:c.hits,Accuracy:Math.round(100*c.hits/(c.shots||1))+'%',Streak:c.streak,Combo:profile.combo||0,Intercepts:c.bombsIntercepted,Enemies:c.enemies,Crates:c.crates};
 const rows=achievementStates(profile);
 return <>
  <h3 className="frost-tier">Career {profile.outbox.length?' · pending verification':''}</h3>
  <div className="frost-result-stats">{Object.entries(metrics).map(([label,value])=><div key={label}><b>{typeof value==='number'?fmt(value):value}</b><small>{label}</small></div>)}</div>
  <h3 className="frost-tier">Eliminations</h3>
  <div className="frost-result-stats">{['spiders','stalkers','armoured','bombers','brutes','snipers','ufos','drones','meteors','bosses'].map(k=><div key={k}><b>{fmt(c[k])}</b><small>{k==='ufos'?'UFOs':k}</small></div>)}</div>
  <h3 className="frost-tier">Arsenal · {profileProgress(profile).weapons.length} / 6</h3>
  <div className="frost-list">{WEAPON_IDS.map(id=>{
   const u=profile.arsenal?.[id];
   return <div key={id} className="frost-card"><b>{weaponById(id).name}</b>
    <div className="frost-stats">{u?`${u.runs} runs · ${u.hits}/${u.shots} hits (${Math.round(100*u.hits/u.shots)}%) · ${u.kills} kills · best ${u.best} pts`:'No recorded shots'}</div></div>;
  })}</div>
  <h3 className="frost-tier">Achievements · {rows.filter(row=>row.unlocked).length} / {rows.length}</h3>
  <div className="frost-list">
   {rows.map(row=><div key={row.id} className="frost-card frost-achievement" data-unlocked={row.unlocked}>
    <i aria-hidden="true">{row.unlocked?'✓':'☆'}</i>
    <div>
     <b>{row.title}</b>
     <small>{row.desc}{row.unlocked?'':' · '+fmt(row.value)+' / '+fmt(row.goal)}</small>
    </div>
   </div>)}
  </div>

 </>
}

function BoardPanel({board,owner}){
 if(board.state==='loading')return <p className="frost-note">Loading family leaderboard…</p>;
 if(board.state==='error')return <>
  <p className="frost-note" data-state="offline" role="status">{board.error}</p>
  <p className="frost-note">Your progress is saved on this device and syncs when you are signed in.</p>
 </>;
 if(!board.rows.length)return <p className="frost-note">No scores yet. Clear a level to appear on the board.</p>;
 return <div className="frost-card">
  {board.rows.map((row,index)=><div key={row.user_id||index} className="frost-board-row" data-me={row.user_id===owner}>
   <b>{index+1}</b>
   <span><b>{row.display_name||'Player'}</b>
    <small>{fmt(row.xp)} XP · {row.stars||0}★ · {row.cleared||0} cleared · best {fmt(row.best_score)}</small></span>
   <b>{row.highest_level?`Lv ${row.highest_level}`:'—'}</b>
  </div>)}
 </div>;
}

function ResultPanel({summary,events,verification,profile,onRetry,onMap,onNext}){
 const rank=rankForXp(profile?.xp);
 const earned=(events?.xp||0)+(events?.missionXp||0);
 const goals=(events?.achievements||[]).map(id=>ACHIEVEMENT_TITLES.get(id)||id);
 const weapons=(events?.weaponsUnlocked||[]).map(id=>weaponById(id).name);
 const nextLevel=summary.victory&&summary.level<MAX_LEVEL&&levelUnlocked(profile,summary.level+1)?summary.level+1:null;
 return <div className="frost-result">
  <div className="frost-result-head">
   <small>{verification}</small>
   <strong className={summary.victory?'frost-win':'frost-lose'}>{summary.victory?'Level cleared':'Overrun'}</strong>
   <p>{summary.tierName} · Level {summary.level} · {summary.weapon?weaponById(summary.weapon).name:''}</p>
   <div className="frost-result-stars" aria-label={`${summary.stars} of 3 stars`}>{stars(summary.stars)}</div>
  </div>
  <div className="frost-result-stats">
   <div><b>{fmt(summary.score)}</b><small>Score</small></div>
   <div><b>{summary.waves}{summary.endless?'':`/${summary.waveCount??summary.waves}`}</b><small>Waves</small></div>
   <div><b>{Math.round((summary.accuracy||0)*100)}%</b><small>Accuracy</small></div>
   <div><b>{fmt(summary.enemiesDefeated)}</b><small>Defeated</small></div>
   <div><b>{summary.longestStreak||0}</b><small>Best streak</small></div>
   <div><b>{Math.max(0,Math.round((summary.durationMs||0)/1000))}s</b><small>Time</small></div>
  </div>
  <div className="frost-card">
   <div className="frost-rank">
    <div className="frost-rank-top"><b>{rank.name}</b><span>+{fmt(earned)} XP</span></div>
    <div className="frost-xp"><i style={{width:`${Math.round(rank.progress*100)}%`}}/></div>
    <small>{rank.next?`${fmt(rank.next-rank.xp)} XP to rank ${rank.nextRank}`:'Top rank reached'}{events?.rankUp?' · Rank up!':''}</small>
   </div>
   {events?.firstClear&&<p className="frost-reward"><i>★</i> First clear bonus</p>}
   {events?.newBest&&<p className="frost-reward"><i>★</i> New best score</p>}
   {(events?.missions||[]).map(mission=><p key={mission.kind+mission.id} className="frost-reward">
    <i>◆</i> {mission.title} <small>+{mission.xp} XP</small></p>)}
   {goals.map(title=><p key={title} className="frost-reward"><i>✓</i> Achievement · {title}</p>)}
   {weapons.map(name=><p key={name} className="frost-reward"><i>✦</i> New weapon · {name}</p>)}
   {events?.unlockedLevel&&<p className="frost-reward"><i>➤</i> Level {events.unlockedLevel} unlocked</p>}
  </div>
  <div className="frost-result-actions">
   <button type="button" onClick={onMap}>Levels</button>
   <button type="button" onClick={onRetry}>Retry</button>
   {nextLevel?<button type="button" className="frost-primary" onClick={()=>onNext(nextLevel)}>Next level</button>:null}
  </div>
 </div>;
}

export default function FrostSiege({owner,photos,people=[],onClose,onBack}){
 const [api]=useState(()=>createFrostApi(undefined,owner));
 const [storage]=useState(()=>frostStorage(owner));
 const ready=useRef(false),starting=useRef(false);
 const [profile,setProfile]=useState(()=>loadProfile(owner));
 const profileRef=useRef(profile);
 const [screen,setScreen]=useState('hub');
 const [tab,setTab]=useState('levels');
 const [attempt,setAttempt]=useState(null);
 const [result,setResult]=useState(null);
 const [weekly,setWeekly]=useState(true);
 const [boardEpoch,setBoardEpoch]=useState(0);
 const [board,setBoard]=useState({state:'idle',rows:[],error:''});
 const [storageFailed,setStorageFailed]=useState(false);
 const [sync,setSync]=useState({state:'idle',message:''});
 const dialogRef=useRef(null);
 const syncingRef=useRef(false);
 const requestedRef=useRef(false);
 const mountedRef=useRef(true);

 const commit=useCallback((next,finished=false)=>{
  if(!ready.current)return Promise.resolve(false);
  profileRef.current=next;
  setProfile(next);
  return storage.write(next,finished).catch(()=>false).then(ok=>{
   if(mountedRef.current&&profileRef.current===next)setStorageFailed(!ok);
   return ok;
  });
 },[storage]);

 useLayoutEffect(()=>{
  const dialog=dialogRef.current;
  if(!dialog)return;
  try{if(typeof dialog.showModal==='function'&&!dialog.open)dialog.showModal();}catch{/* jsdom dialogs have no showModal */}
  return ()=>{try{if(dialog.open)dialog.close();}catch{/* already closed */}};
 },[]);

 // Reconcile against the latest local state after each network round trip.
 const runSync=useCallback(async()=>{
  if(!ready.current)return;
  requestedRef.current=true;
  if(syncingRef.current)return;
  syncingRef.current=true;
  try{
   while(requestedRef.current&&mountedRef.current){
    requestedRef.current=false;
    setSync({state:'syncing',message:'Syncing progress…'});
    try{
     const outcome=await syncProfile({profile:profileRef.current,api});
     if(!mountedRef.current)return;
     const next=reconcileSync(profileRef.current,outcome);
     commit(next);
     setResult(previous=>{
      if(!previous||previous.practice)return previous;
      const id=previous.summary.id;
      if(outcome.held?.includes(id))return {...previous,verification:'Replay on hold · backup available on the map',events:{}};
      if(outcome.rejected.includes(id))return {...previous,verification:'Run declined · no XP awarded',events:{}};
      if(!outcome.resolved.includes(id)&&!outcome.cloud?.accepted?.includes(id))return previous;
      return {...previous,verification:'Verified',events:outcome.rewards[id]||{}};
     });
     const waiting=next.outbox.filter(e=>!e.held).length;
     if(outcome.rejected.length)setSync({state:waiting?'offline':'error',message:outcome.errors[0]});
     else if(waiting&&!outcome.errors.length)requestedRef.current=true;
     else setSync(waiting?{state:'offline',message:`Saved on this device. ${waiting} run${waiting===1?'':'s'} waiting to sync.`}:{state:'idle',message:'Progress synced'});
    }catch(error){
     if(!mountedRef.current)return;
     setSync({state:'offline',message:error?.message||'Could not sync. Progress is saved on this device.'});
    }
   }
  }finally{syncingRef.current=false;}
 },[api,commit]);

 useEffect(()=>{
  mountedRef.current=true;
  let cancelled=false;
  storage.read().then(saved=>{
   if(cancelled)return;
   api.restoreDevice?.(saved.device);
   ready.current=true;
   profileRef.current={...saved,device:api.device};
   setProfile(profileRef.current);
   void runSync();
  }).catch(()=>{if(!cancelled)setStorageFailed(true);});
  const online=()=>{if(ready.current)void runSync();};
  window.addEventListener('online',online);
  return ()=>{cancelled=true;mountedRef.current=false;window.removeEventListener('online',online);};
 },[runSync,storage,api]);

 useEffect(()=>{
  if(sync.state!=='offline'||!profile.outbox.length||!owner)return;
  const timer=window.setTimeout(runSync,60000);
  return ()=>window.clearTimeout(timer);
 },[sync,profile.outbox.length,owner,runSync]);

 // Selecting the tab (not this effect) marks the board as loading, so the
 // effect only reacts to the promise settling.
 useEffect(()=>{
  if(screen!=='hub'||tab!=='board')return;
  let cancelled=false;
  api.leaderboard(weekly).then(rows=>{
   if(!cancelled)setBoard({state:'ready',rows:Array.isArray(rows)?rows:[],error:''});
  }).catch(error=>{
   if(!cancelled)setBoard({state:'error',rows:[],error:error?.message||'Family leaderboard unavailable.'});
  });
  return ()=>{cancelled=true;};
 },[api,screen,tab,weekly,boardEpoch,profile.revision]);

 const start=useCallback(async level=>{
  if(starting.current)return;
  if(!levelUnlocked(profileRef.current,level)){setScreen('hub');return;}
  const weapon=weaponUnlocked(profileRef.current,profileRef.current.weapon)?profileRef.current.weapon:'slingshot';
  let ticket=ready.current&&nextTicket(profileRef.current,api.device);
  if(ticket){
   starting.current=true;
   try{
    await storage.reserve();
    ticket=nextTicket(profileRef.current,api.device);
    if(ticket&&!await commit({...profileRef.current,reservation:ticket}))return;
   }catch{setStorageFailed(true);return;}
   finally{starting.current=false;}
   if(!mountedRef.current)return;
  }
  const targets=people.filter((p,i)=>profileRef.current.targets?.includes(p.userId)&&people.findIndex(other=>other.userId===p.userId)===i).slice(0,8);
  setAttempt({ticket,targets,available:profileProgress(profileRef.current).weapons,key:`${level}:${Date.now()}:${Math.random().toString(36).slice(2)}`,level,weapon,seed:ticket?.seed??newSeed()});
  setResult(null);
  setScreen('play');
 },[people,api,storage,commit]);

 const finish=useCallback(({payload,summary})=>{
  if(!attempt?.ticket){
   setResult({summary,events:{},practice:true,verification:'Practice · reconnect to earn XP'});
   return;
  }
  payload.device=api.device;
  const recorded=recordRun(profileRef.current,{summary,payload});
  void commit(recorded.profile,true);
  setResult({summary,events:recorded.events,verification:'Provisional · awaiting verification'});
  void runSync();
 },[attempt,commit,runSync,api]);

 // Persistence starts on the terminal tick. Only the overlay transition waits.
 const finishedId=result?.summary.id;
 useEffect(()=>{
  if(!finishedId||screen!=='play')return;
  const delay=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?0:640;
  const timer=window.setTimeout(()=>{setAttempt(null);setScreen('result');},delay);
  return ()=>window.clearTimeout(timer);
 },[finishedId,screen]);

 const openTab=useCallback(id=>{
  if(id==='board'){
   setBoardEpoch(n=>n+1);
   setBoard({state:'loading',rows:[],error:''});
  }
  setTab(id);
 },[]);

 const equip=useCallback(id=>{
  if(!weaponUnlocked(profileRef.current,id))return;
  commit({...profileRef.current,weapon:id});
 },[commit]);

 const toggleSetting=useCallback(key=>{
  const current=profileRef.current;
  commit({...current,settings:{...current.settings,[key]:current.settings?.[key]===false}});
 },[commit]);

 const rank=rankForXp(profile.xp);
 const progress=profileProgress(profile);
 const waiting=profile.outbox.filter(e=>!e.held).length;
 const held=profile.outbox.length-waiting;
 const soundOn=profile.settings?.sound!==false;
 const hapticsOn=profile.settings?.haptics!==false;

 return <dialog ref={dialogRef} className="frost-siege" aria-label="Frost Siege"
  onCancel={event=>{event.preventDefault?.();
   if(screen==='play'){setAttempt(null);setScreen('hub');}else onClose?.();}}>
  {screen==='play'&&attempt
   ?<FrostSiegePlay key={attempt.key} level={attempt.level} weapon={attempt.weapon} seed={attempt.seed}
     available={attempt.available} photos={photos} runId={attempt.ticket?.id} people={attempt.targets} settings={profile.settings} onFinish={finish}
     onExit={()=>{setAttempt(null);setScreen('hub');}}/>
   :<>
    <header className="frost-head">
     {onBack
      ?<button type="button" className="frost-icon" onClick={onBack} aria-label="Back to games">‹</button>
      :<Snowflake size={20} aria-hidden="true"/>}
     <strong>Frost Siege</strong>
     <button type="button" className="frost-icon" onClick={()=>onClose?.()} aria-label="Close Frost Siege"><X size={20}/></button>
    </header>
    <div className="frost-body">
     {(held>0||storageFailed)&&profile.outbox.length>0&&<p role="alert">{held>0&&held+' replays on hold. '}<button type="button" onClick={()=>{
      const link=document.createElement('a');
      link.download='frost-replays.json';
      link.href=URL.createObjectURL(new Blob([JSON.stringify(profile.outbox)],{type:'application/json'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
     }}>Save replay backup</button></p>}
     {storageFailed&&<p role="alert">Free device storage before starting another ranked run. Keep Frost Siege open until pending runs sync.</p>}
     {screen==='result'&&result
      ?<ResultPanel verification={result.verification} summary={result.summary} events={result.events} profile={profile}
        onMap={()=>{setScreen('hub');setTab('levels');}}
        onRetry={()=>start(result.summary.level)}
        onNext={start}/>
      :<>
       <div className="frost-card frost-rank">
        <div className="frost-rank-top"><b>{rank.name}</b><span>{fmt(profile.xp)} XP</span></div>
        <div className="frost-xp"><i style={{width:`${Math.round(rank.progress*100)}%`}}/></div>
        <small>{rank.next
         ?`${fmt(rank.next-profile.xp)} XP to ${RANKS.find(entry=>entry.rank===rank.nextRank)?.name||'next rank'}`
         :'Top rank reached'} · {progress.cleared} cleared · {progress.stars}★</small>
       </div>
       <div className="frost-tabs" role="tablist" aria-label="Campaign sections">
        {TABS.map(entry=><button key={entry.id} type="button" role="tab"
         aria-selected={tab===entry.id} data-active={tab===entry.id} onClick={()=>openTab(entry.id)}>
         {entry.label}
        </button>)}
       </div>
       {waiting>0&&<p className="frost-note">Provisional progress · {waiting} awaiting verification</p>}
       {tab==='levels'&&!nextTicket(profile,api.device)&&<p className="frost-note">Practice mode · connect to reserve ranked runs</p>}
       {tab==='levels'&&<LevelPanel profile={profile} onStart={start}/>}
       {tab==='weapons'&&<WeaponPanel profile={profile} onEquip={equip}/>}
       {tab==='missions'&&<MissionPanel profile={profile}/>}
       {tab==='goals'&&<GoalPanel profile={profile}/>}
       {tab==='board'&&<>
        <div className="frost-tabs">{[true,false].map(v=><button key={String(v)} aria-pressed={weekly===v} onClick={()=>{setWeekly(v);openTab('board');}}>{v?'This week · UTC':'All time'}</button>)}</div>
        <BoardPanel board={board} owner={owner}/></>}
       <div className="frost-settings">
        <button type="button" className="frost-toggle" aria-pressed={soundOn} data-on={soundOn}
         onClick={()=>toggleSetting('sound')}>Sound · {soundOn?'On':'Off'}</button>
        <button type="button" className="frost-toggle" aria-pressed={hapticsOn} data-on={hapticsOn}
         onClick={()=>toggleSetting('haptics')}>Haptics · {hapticsOn?'On':'Off'}</button>
        <button type="button" className="frost-toggle" onClick={()=>{void runSync();}}>Sync now</button>
       </div>
       {sync.message||waiting
        ?<p className="frost-note" data-state={sync.state} role="status">
         {sync.message||`Saved on this device. ${waiting} run${waiting===1?'':'s'} waiting to sync.`}
        </p>
        :null}
      </>}
    </div>
   </>}
 </dialog>;
}
