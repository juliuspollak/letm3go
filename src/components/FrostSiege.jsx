// Personal campaign progress is independent of the optional family leaderboard.
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Snowflake,X,Crosshair,Split,Flame,Atom,Orbit} from 'lucide-react';
import {
 ACHIEVEMENTS,RANKS,WEAPON_IDS,LEGACY_WEAPON_IDS,levelConfig,rankForXp,weaponById,
} from '../lib/frostSiegeDefs.js';
import {
 MAX_LEVEL,achievementStates,levelUnlocked,missionStates,profileProgress,selectedWeapon,weaponSelectable,
} from '../lib/frostSiegeProfile.js';
import {frostStorage} from '../lib/frostSiegeStorage.js';
import {loadProfile,recordRun,nextTicket,queuePending,reconcileSync,syncFamily,saveCampaign} from '../lib/frostSiegeStore.js';
import {rivalrySummary} from '../lib/frostSiegeRivals.js';
import {createFrostApi} from '../lib/frostSiegeApi.js';
import {newSeed} from '../lib/frostSiegeReplay.js';
import FrostSiegePlay from './FrostSiegePlay.jsx';
import './frostSiege.css';

const icons={slingshot:Orbit,rifle:Crosshair,breaker:Split,avalanche:Flame,cryo:Snowflake,nuke:Atom};
const fmt=value=>Math.round(Number(value)||0).toLocaleString('en-US');
const stars=count=>'★'.repeat(Math.max(0,Math.min(3,count||0)))+'☆'.repeat(3-Math.max(0,Math.min(3,count||0)));
const rankXp=rankNumber=>RANKS.find(entry=>entry.rank===rankNumber)?.xp||0;
// The one-line control hint under the Play button, in the equipped weapon's terms.
const hintFor=id=>{
 const def=weaponById(id);
 return def.charge?'Pull the pouch back and release. Hold to charge ice or gold.'
  :def.kind==='rapid'?'Hold and slide to aim the cannon.'
  :'Tap a target to fire, or slide to adjust the aim.';
};
const ACHIEVEMENT_TITLES=new Map(ACHIEVEMENTS.map(row=>[row.id,row.title]));

// Static level table built once from the shared definitions, grouped in tiers.
const LEVEL_META=(()=>{
 const rows=[];
 for(let level=1;level<=MAX_LEVEL;level+=1){
  const config=levelConfig(level);
  rows.push({level,tier:config.tier,tierName:config.tierName,endless:config.endless,
   boss:config.boss?config.boss.name:null,waves:config.waveCount,minWaves:config.minWaves,
   objective:config.objective||{kind:'clear',friends:0}});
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
 {id:'weapons',label:'Weapons'},
 {id:'missions',label:'Missions'},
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
     const label=row.endless?`Endless · ${row.minWaves}+ waves`:row.boss?'Boss':row.objective.kind==='friends'?`${row.waves} waves + ${row.objective.friends} friends`:`${row.waves} waves`;
     return <button key={row.level} type="button" className="frost-level" disabled={!unlocked}
      data-boss={!!row.boss} data-cleared={!!record?.cleared} data-endless={row.endless}
      data-objective={row.objective.kind}
      onClick={()=>onStart(row.level)}
      aria-label={`Level ${row.level}${row.endless?' Endless Storm':row.boss?` ${row.boss} boss`:''}${row.objective.kind==='friends'?` and ${row.objective.friends} friend bubbles`:''}${unlocked?'':' locked'}`}>
      <b>{row.endless?'∞':row.level}</b>
      <small>{label}</small>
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
   const unlocked=weaponSelectable(profile,id);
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
      <small>{mission.done?(mission.awarded?'Claimed':'Complete'):`${fmt(mission.progress)} / ${fmt(mission.target)}`}</small>
     </div>)}
    </div>
   </section>;
  })}
 </>
}

// Compact family rivalry: who I have knocked out in Frost Siege and who has
// knocked out my bubble. The tallies come from verified runs on the server.
function RivalryPanel({profile}){
 const {defeated,rival,rows}=rivalrySummary(profile?.rivals);
 if(!rows.length)return <p className="frost-note">No snowball fights yet. Knock out a family member&rsquo;s bubble in Frost Siege to start a rivalry.</p>;
 const traded=rows.reduce((sum,row)=>sum+row.total,0);
 return <>
  <div className="frost-result-stats">
   <div><b>{fmt(defeated)}</b><small>Players defeated</small></div>
   <div><b>{rival.name}</b><small>Biggest rival</small></div>
   <div><b>{fmt(traded)}</b><small>Knockouts traded</small></div>
  </div>
  <div className="frost-list">{rows.map(row=><div key={row.userId} className="frost-card frost-rival-row">
   <div className="frost-rival-head"><b>{row.name}</b><small>You {row.wins} · Them {row.losses}</small></div>
   <div className="frost-rival-bar" role="img" aria-label={`${row.name}: you ${row.wins}, them ${row.losses}`}>
    <i style={{width:`${Math.round(100*row.wins/Math.max(1,row.total))}%`}}/>
   </div>
  </div>)}</div>
 </>;
}

function GoalPanel({profile}){
 const c=profile.counters;
 const duration=ms=>Math.floor(ms/60000)+'m '+Math.floor(ms/1000%60)+'s';
 const metrics={'Top level':profile.highestLevel,'High score':c.bestScore,Games:c.runs,Victories:c.won,Defeats:c.runs-c.won,Played:duration(c.playMs),Survival:duration(c.survivalMs),Shots:c.shots,Hits:c.hits,Accuracy:Math.round(100*c.hits/(c.shots||1))+'%',Streak:c.streak,Combo:profile.combo||0,Intercepts:c.bombsIntercepted,Enemies:c.enemies,Crates:c.crates};
 const rows=achievementStates(profile);
 return <>
  <h3 className="frost-tier">Career</h3>
  <div className="frost-result-stats">{Object.entries(metrics).map(([label,value])=><div key={label}><b>{typeof value==='number'?fmt(value):value}</b><small>{label}</small></div>)}</div>
  <h3 className="frost-tier">Eliminations</h3>
  <div className="frost-result-stats">{['spiders','stalkers','armoured','bombers','brutes','snipers','ufos','drones','meteors','bosses'].map(k=><div key={k}><b>{fmt(c[k])}</b><small>{k==='ufos'?'UFOs':k}</small></div>)}</div>
  <h3 className="frost-tier">Rivalry</h3>
  <RivalryPanel profile={profile}/>
  <h3 className="frost-tier">Arsenal · {profileProgress(profile).weapons.length} / {WEAPON_IDS.length}</h3>
  <div className="frost-list">{WEAPON_IDS.map(id=>{
   const u=profile.arsenal?.[id];
   return <div key={id} className="frost-card"><b>{weaponById(id).name}</b>
    <div className="frost-stats">{u?`${u.runs} runs · ${u.hits}/${u.shots} hits (${Math.round(100*u.hits/u.shots)}%) · ${u.kills} kills · best ${u.best} pts`:'No recorded shots'}</div></div>;
  })}</div>
  {/* Retired weapons keep their historical records; their punch lives on as supplies. */}
  <h3 className="frost-tier">Retired gear</h3>
  <div className="frost-list">{LEGACY_WEAPON_IDS.map(id=>{
   const u=profile.arsenal?.[id],def=weaponById(id);
   return <div key={id} className="frost-card" data-retired="true"><b>{def.name}</b>
    <div className="frost-stats">{u?`${u.runs} runs · ${u.shots} shots · ${u.kills} kills · best ${u.best} pts`:'No recorded shots'}</div>
    <div className="frost-stats">Now a battlefield supply</div></div>;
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
 if(board.state==='error')return <p className="frost-note">Family scores are unavailable right now.</p>;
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

function ResultPanel({summary,events,profile,onRetry,onMap,onNext}){
 const rank=rankForXp(profile?.xp);
 const earned=(events?.xp||0)+(events?.missionXp||0);
 const goals=(events?.achievements||[]).map(id=>ACHIEVEMENT_TITLES.get(id)||id);
 const weapons=(events?.weaponsUnlocked||[]).map(id=>weaponById(id).name);
 const nextLevel=summary.victory&&summary.level<MAX_LEVEL&&levelUnlocked(profile,summary.level+1)?summary.level+1:null;
 return <div className="frost-result">
  <div className="frost-result-head">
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
   {summary.objective?.kind==='friends'&&<p className="frost-reward"><i>{summary.objective.done?'◆':'◇'}</i> Friends rescued {Math.min(summary.objective.hit,summary.objective.friends)} / {summary.objective.friends}</p>}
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

export default function FrostSiege({owner,photos,people=[],onClose}){
 const [api]=useState(()=>createFrostApi(undefined,owner));
 const [storage]=useState(()=>frostStorage(owner));
 const [loaded,setLoaded]=useState(false);
 const [family,setFamily]=useState(false);
 const [profile,setProfile]=useState(()=>loadProfile(owner));
 const profileRef=useRef(profile);
 const [screen,setScreen]=useState('hub');
 const [tab,setTab]=useState(null);
 const [attempt,setAttempt]=useState(null);
 const [result,setResult]=useState(null);
 const [weekly,setWeekly]=useState(true);
 const [boardEpoch,setBoardEpoch]=useState(0);
 const [board,setBoard]=useState({state:'idle',rows:[],error:''});
 const [storageFailed,setStorageFailed]=useState(false);
 const [confirmReset,setConfirmReset]=useState(false);
 const [resetting,setResetting]=useState(false);
 const [resetError,setResetError]=useState('');
 const dialogRef=useRef(null);
 const syncingRef=useRef(false);
 const requestedRef=useRef(false);
 const resettingRef=useRef(false);
 const mountedRef=useRef(true);

 const commit=useCallback((next,finished=false)=>{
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

 // No network operation gates play. Re-read the live profile after I/O
 // so a new level, reward or preference always survives an in-flight save.
 const runSync=useCallback(async()=>{
  if(!owner)return;
  requestedRef.current=true;
  if(syncingRef.current)return;
  syncingRef.current=true;
  try{
   while(requestedRef.current&&mountedRef.current){
    requestedRef.current=false;
    // A reset in progress owns the profile; a sync that started before it
    // would only carry the deleted campaign back.
    if(resettingRef.current)return;
    const local=profileRef.current;
    const [personal,scores]=await Promise.all([
     saveCampaign(local,api).catch(()=>null),
     syncFamily(local,api).catch(()=>null),
    ]);
    if(!mountedRef.current)return;
    if(resettingRef.current)continue;
    let next=profileRef.current;
    if(personal)next=personal(next);
    if(scores){next=scores(next);setFamily(true);}
    if(next!==profileRef.current)void commit(next);
   }
  }finally{syncingRef.current=false;}
 },[owner,api,commit]);

 useEffect(()=>{
  mountedRef.current=true;
  let cancelled=false;
  const online=()=>{void runSync();};
  const resume=()=>{if(!document.hidden)online();};
  storage.read().then(saved=>{
   if(cancelled)return;
   api.restoreDevice(saved.device);
   profileRef.current={...saved,device:api.device};
   setProfile(profileRef.current);
  }).catch(()=>{if(!cancelled)setStorageFailed(true);}).finally(()=>{
   if(cancelled)return;
   setLoaded(true);
   window.addEventListener('online',online);
   document.addEventListener('visibilitychange',resume);
   void runSync();
  });
  return ()=>{cancelled=true;mountedRef.current=false;window.removeEventListener('online',online);document.removeEventListener('visibilitychange',resume);};
 },[runSync,storage,api]);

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

 const start=useCallback(level=>{
  const current=profileRef.current;
  if(!levelUnlocked(current,level))return;
  const weapon=selectedWeapon(current);
  const ticket=nextTicket(current,api.device);
  if(ticket){
   void storage.reserve().catch(()=>{ /* Personal saves require no replay space. */ });
   void commit({...current,reservation:ticket});
  }
  const targets=people.filter((p,i)=>current.targets?.includes(p.userId)&&people.findIndex(other=>other.userId===p.userId)===i).slice(0,8);
  setAttempt({ticket,targets,available:profileProgress(current).weapons,key:Date.now(),level,weapon,seed:ticket?.seed??newSeed()});
  setResult(null);
  setTab(null);
  setScreen('play');
 },[people,api,commit,storage]);

 const finish=useCallback(({payload,summary})=>{
  const current=profileRef.current;
  const replay=attempt.ticket?{...payload,device:api.device}:null;
  const {profile:next,events}=recordRun(current,{summary,payload:replay});
  const pending=queuePending(current.pending,summary,payload.completedAt);
  void commit({...next,pending},true);
  setResult({summary,events});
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
  setTab(previous=>previous===id&&id!=='board'?null:id);
 },[]);

 const equip=useCallback(id=>{
  if(!weaponSelectable(profileRef.current,id))return;
  commit({...profileRef.current,weapon:id});
 },[commit]);

 const toggleSetting=useCallback(key=>{
  const current=profileRef.current;
  commit({...current,settings:{...current.settings,[key]:current.settings?.[key]===false}});
 },[commit]);

 // The server deletes the account's progress first. Only an accepted reset
 // clears this device; when it fails the campaign stays exactly as it was.
 const resetProgress=useCallback(async()=>{
  if(resettingRef.current)return;
  resettingRef.current=true;
  setResetting(true);
  setResetError('');
  let cleared=false;
  try{
   const cloud=await api.resetProgress();
   const next=reconcileSync(profileRef.current,{cloud},new Date());
   cleared=await commit(next,true);
   setConfirmReset(false);
   setTab(null);
   setResult(null);
   if(!cleared)setResetError('Progress was reset on your account, but this device could not clear its save. Free some space and reopen Frost Siege.');
  }catch(error){
   setResetError(error?.offline?'Connect to the internet to reset your account progress.'
    :error?.message||'Frost Siege progress could not be reset.');
  }finally{
   resettingRef.current=false;
   setResetting(false);
   if(cleared)void runSync();
  }
 },[api,commit,runSync]);

 const rank=rankForXp(profile.xp);
 const progress=profileProgress(profile);
 const level=Math.min(MAX_LEVEL,profile.highestLevel+1);
 const nextLevel=levelConfig(level);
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
     <strong>Frost Siege</strong>
     <button type="button" className="frost-icon" onClick={()=>onClose?.()} aria-label="Close Frost Siege"><X size={20}/></button>
    </header>
    <div className="frost-body">
     {storageFailed&&<p role="alert">This device couldn't save your progress. Free some space and keep the game open.</p>}
     {screen==='result'&&result
      ?<ResultPanel summary={result.summary} events={result.events} profile={profile}
        onMap={()=>{setScreen('hub');setTab('levels');}}
        onRetry={()=>start(result.summary.level)}
        onNext={start}/>
      :<>
       <div className="frost-hero" data-compact={!!tab}>
        <h2>Frost Siege</h2>
        <p>{nextLevel.tierName} · {nextLevel.endless?'Endless Storm':`Level ${level} · ${nextLevel.waveCount} waves`}</p>
        <button type="button" disabled={!loaded} onClick={()=>start(level)}>{profile.counters.runs?'Continue':'Play'}</button>
        {!tab&&<small>{hintFor(selectedWeapon(profile))}</small>}
       </div>
       <div className="frost-card frost-rank">
        <div className="frost-rank-top"><b>{rank.name}</b><span>{fmt(profile.xp)} XP</span></div>
        <div className="frost-xp"><i style={{width:`${Math.round(rank.progress*100)}%`}}/></div>
        <small>{rank.next
         ?`${fmt(rank.next-profile.xp)} XP to ${RANKS.find(entry=>entry.rank===rank.nextRank)?.name||'next rank'}`
         :'Top rank reached'} · {progress.cleared} cleared · {progress.stars}★</small>
       </div>
       <div className="frost-tabs" role="tablist" aria-label="Campaign sections">
        {TABS.filter(entry=>family||entry.id!=='board').map(entry=><button key={entry.id} type="button" role="tab"
         aria-selected={tab===entry.id} data-active={tab===entry.id} onClick={()=>openTab(entry.id)}>
         {entry.label}
        </button>)}
       </div>
       {tab==='levels'&&<p className="frost-note">Clear each level to unlock the next.</p>}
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
       </div>
       {confirmReset
        ?<div className="frost-reset" role="alertdialog" aria-label="Reset Frost Siege progress">
          <p>Reset all Frost Siege progress? Your XP, rank, levels, stars, weapons, achievements, statistics, missions and family scores will be permanently deleted, and you will start again from Level 1 with the slingshot. This cannot be undone.</p>
          <div className="frost-reset-actions">
           <button type="button" onClick={()=>{setConfirmReset(false);setResetError('');}} disabled={resetting}>Cancel</button>
           <button type="button" className="frost-danger" onClick={()=>void resetProgress()} disabled={resetting}>
            {resetting?'Deleting…':'Delete progress'}
           </button>
          </div>
         </div>
        :<button type="button" className="frost-reset-link" onClick={()=>{setConfirmReset(true);setResetError('');}}>Reset progress…</button>}
       {resetError&&<p className="frost-note" role="alert">{resetError}</p>}
      </>}
    </div>
   </>}
 </dialog>;
}
