import LiveDrivePrivacy from './LiveDrivePrivacy.jsx';
import {activityLabel} from '../lib/activityNames.js';
import { useLayoutEffect, useState } from 'react';
import { Play, Pause, Square, ShieldCheck, MapPin, Dumbbell } from 'lucide-react';
import { recorderAvailable, recordedJourney, provisionalJourney, speedLabel, paceLabel } from '../lib/recorder.js';
import {itemCategory,itemTitle} from '../lib/collection.js';
import JourneyMap from './JourneyMap.jsx';

import {capabilitiesOf,WITHOUT_GPS} from '../lib/activityCapabilities.js';
import ActivityPicker from './ActivityPicker.jsx';
import {GPS_PRECISIONS,precisionOffered,savePrecision,savedPrecision} from '../lib/gpsPrecision.js';

const cyclingTypes=[['Cycling','General'],['Road cycling','Road'],['MTB','Mountain biking']];
function clock(seconds){seconds=Math.floor(seconds||0);return `${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;}
export default function RecorderPanel({state,run,busy,error,vehicles,onFinished}){
 const [activity,setActivity]=useState('Walking'),[gear,setGear]=useState(''),[confirm,setConfirm]=useState(false);
 // While the Apple Watch records, this phone does not start a second activity: nothing here can be recorded twice. The Watch's own
 // report goes quiet after a couple of minutes without word from it, so a Watch that died never holds the phone back for long.
 const elsewhere=state.recordingElsewhere||null;
 const active=state.active,trip=active?recordedJourney(active):null;
 // Starting from a scrolled picker should reveal the elapsed time immediately.
 useLayoutEffect(()=>{
  if(window.scrollY>0)window.scrollTo({top:0,behavior:'instant'});
 },[active?.id]);
 const indoor=active&&!capabilitiesOf(active).gps;
 const choosingFitness=activity==='Gym';
 const fitnessOptions=<ul className="fitness-options" aria-label="Fitness workouts">
  {WITHOUT_GPS.map(type=><li key={type}>
   <span>{activityLabel(type)}</span>
   <span>{type==='Gym'?'iPhone & Apple Watch':'Apple Watch'}</span>
  </li>)}
 </ul>;
 const automatic=state.automaticTrip;
 const resumeBlocked=active?.state==='paused'&&automatic?.state==='recording'&&automatic.details?.localWalkOrigin==null;
 // A confirmed stop is published to History and kept open for a continuation, so
 // the panel follows the published record rather than a separate live object.
 const settled=automatic?null:provisionalJourney(state);
 const pendingAuto=automatic||settled;
 const stopped=!!settled||state.automaticState==='settled';
 const isCycling=['Cycling','Road cycling','MTB'].includes(activity);
 // Category-aware gear: the same Collection items the trip sheet offers later.
 const compatibleGear=isCycling
  ? vehicles.filter(v=>!v.archived&&['bicycle','ebike'].includes(itemCategory(v).id))
  : activity==='Driving'?vehicles.filter(v=>!v.archived&&['car','motorcycle'].includes(itemCategory(v).id)):[];
 const chosen=compatibleGear.find(v=>String(v.id)===String(gear));
 const chosenGear=chosen?itemTitle(chosen):'';
 const fresh=state.gpsFresh;
 // A drive is left out: it keeps road matching and has nothing to choose.
 const offered=precisionOffered(activity);
 const [precisions,setPrecisions]=useState({});
 const precision=precisions[activity]||savedPrecision(activity);
 function choosePrecision(value){setPrecisions(current=>({...current,[activity]:value}));savePrecision(activity,value);}
 function start(){
  run('start',activity,chosenGear,chosen?.id,...(offered?[undefined,precision]:[]));
 }
 // A paused activity holds nothing, so an automatic journey can be recorded beside
 // it; it is finished separately, and resuming waits until it is.
 const automaticCard=pendingAuto?<div className="notice automatic-journey"><div className="record-status"><span className={stopped?'':'live-dot'}/><strong>{activityLabel(pendingAuto.activity||'Journey')} · detected automatically</strong><span>{((pendingAuto.distanceMeters||0)/1000).toFixed(2)} km · {clock(pendingAuto.durationSeconds)}</span></div>{!stopped&&pendingAuto.state==='recording'&&pendingAuto.id&&<LiveDrivePrivacy key={pendingAuto.id} trip={pendingAuto}/>}<p>{stopped?`Stopped${pendingAuto.endedAt?` at ${new Date(pendingAuto.endedAt*1000).toLocaleTimeString('en-AU',{hour:'numeric',minute:'2-digit'})}`:''} and saved to History. GPS is in low-power mode; move again near here and the same activity continues in this journey, otherwise it stays complete. Walking away or driving off is saved as its own journey. Finish it now if this journey has ended.`:'Stops after three minutes without movement and continues automatically if you keep moving nearby. Finish it now if this journey has ended.'}</p>{confirm==='auto'?<div className="record-controls"><button className="secondary" onClick={()=>setConfirm(false)}>Keep recording</button><button className="primary" disabled={busy} onClick={async()=>{const result=await run('transition',active?'finishAutomatic':'finish');if(result)setConfirm(false);}}>Save journey</button></div>:<button className="secondary full" disabled={busy} onClick={()=>setConfirm('auto')}><Square size={17}/> Finish automatic journey</button>}</div>:null;
 return <div className="record-panel"><div className="section-heading"><h2>{active?'Your activity':'Choose your activity'}</h2><span className="local-badge"><ShieldCheck size={14}/> Saved on device</span></div>
 {!recorderAvailable()&&<div className="notice">{choosingFitness?'Recording requires the installed iPhone app.':'Real GPS recording requires the installed iPhone app. Browser previews do not simulate GPS.'}</div>}
 {state.recovery&&<p className="notice">{state.recovery}</p>}
 {active&&elsewhere&&<p className="notice" role="status">Also {elsewhere.label}. Both recordings are kept.</p>}
 {!active?<>{pendingAuto&&automaticCard}{!choosingFitness&&recorderAvailable()&&!['whenInUse','always'].includes(state.permission)&&<button className="secondary full" disabled={busy} onClick={()=>run(['denied','restricted'].includes(state.permission)?'openSettings':'requestPermission',false)}>{['denied','restricted'].includes(state.permission)?'Open location settings':'Enable location access'}</button>}{elsewhere&&<div className="notice recording-elsewhere" role="status"><strong>{elsewhere.label}</strong><span>{activityLabel(elsewhere.activity)}{elsewhere.state==='paused'?' · paused':''}</span><span className="muted">Finish it on your Apple Watch before starting another activity here.</span></div>}
<div className="record-dock"><button type="button" className="primary full record-start" disabled={busy||Boolean(elsewhere)||!recorderAvailable()||!state.storageReady||(!choosingFitness&&!['whenInUse','always'].includes(state.permission))} onClick={start}><Play size={18}/> {busy?'Starting…':`Start ${activityLabel(activity).toLowerCase()}`}</button></div>
<ActivityPicker value={activity} onChange={setActivity}/>{choosingFitness&&fitnessOptions}{cyclingTypes.some(([value])=>value===activity)&&<div className="cycling-options"><p>Cycling style</p><div role="group" aria-label="Cycling style">{cyclingTypes.map(([value,label])=><button type="button" key={value} aria-pressed={activity===value} className={activity===value?'selected':''} onClick={()=>setActivity(value)}>{label}</button>)}</div></div>}{offered&&<fieldset className="gps-precision"><legend>GPS accuracy</legend><div className="gps-precision-options">{GPS_PRECISIONS.map(option=><button type="button" key={option.id} className={precision===option.id?'selected':''} aria-pressed={precision===option.id} onClick={()=>choosePrecision(option.id)}>{option.label}</button>)}</div><p className="muted small-copy">{GPS_PRECISIONS.find(option=>option.id===precision)?.detail}</p></fieldset>}{(activity==='Driving'||isCycling)&&compatibleGear.length>0&&<label className="vehicle-select">{isCycling?'Bicycle':'Vehicle'}<select value={chosen?String(chosen.id):''} onChange={e=>setGear(e.target.value)}><option value="">{isCycling?'Choose a bicycle (optional)':'No vehicle'}</option>{compatibleGear.map(v=><option key={v.id} value={v.id}>{itemTitle(v)}</option>)}</select></label>}{choosingFitness?<p className="notice">General workout records time on iPhone. Start the other workouts from Fitness on Apple Watch.</p>:<div className="status-row"><MapPin size={20}/><div><strong>Location access: {state.permission}</strong><p>Precise location improves your route. Start in the foreground; recording can continue while locked. Manual recording takes precedence over automatic history. Live sharing stays off.</p></div></div>}</>:<><div className="record-status"><span className={active.state==='recording'?'live-dot':''}/><strong>{activityLabel(active.activity)} · {active.state}</strong><span>{indoor?'INDOOR TIMER':active.source==='simulator'?'SIMULATOR':'DEVICE GPS'}</span></div><div className="session-stats"><div className="record-clock">{clock(active.durationSeconds)}</div>{!indoor&&<div className="record-metrics"><div><strong>{(active.distanceMeters/1000).toFixed(2)}</strong><span>km recorded</span></div><div><strong>{speedLabel(active.distanceMeters,active.durationSeconds)}</strong><span>Average speed</span></div><div><strong>{paceLabel(active.distanceMeters,active.durationSeconds)}</strong><span>Average pace</span></div></div>}</div>
{indoor?<div className="empty"><Dumbbell/><h3>Indoor workout</h3><p>Use Fitness on Apple Watch to record heart rate and active calories.</p></div>:trip.route.length>0?<JourneyMap journeys={[trip]} large/>:<div className="empty gps-wait"><MapPin/><h3>Waiting for an accurate GPS fix</h3><p>Move outdoors for a clearer signal.</p></div>}{!indoor&&active.state==='recording'&&active.source==='device'&&<LiveDrivePrivacy key={active.id} trip={active}/>}{active.state==='paused'&&<p className="muted small-copy" role="status">Paused and kept. Automatic recording continues while this activity is paused.</p>}{active.state==='paused'&&pendingAuto&&automaticCard}{resumeBlocked&&<p id="resume-conflict" className="muted small-copy">Finish the automatic journey before resuming this activity.</p>}{!indoor&&<p className="gps-status">{fresh?`GPS ±${Math.round(state.accuracy)} m`:'GPS signal unavailable or stale'} · Current {fresh?`${(state.currentSpeed*3.6).toFixed(1)} km/h`:'—'}{!state.precise?' · Reduced accuracy':''}</p>}
<div className="record-dock">
 {confirm==='manual'?<div className="notice"><p>Finish and save this activity on your iPhone?</p><div className="record-controls"><button className="secondary" onClick={()=>setConfirm(false)}>{active.state==='paused'?'Stay paused':'Keep recording'}</button><button className="primary" disabled={busy} onClick={async()=>{const result=await run('transition','finish');if(result){setConfirm(false);const saved=result.trips?.find(t=>t.id===active.id);if(saved)onFinished(recordedJourney(saved));}}}>Save activity</button></div></div>:
 <div className="record-controls"><button className="secondary" disabled={busy||resumeBlocked} aria-describedby={resumeBlocked?'resume-conflict':undefined} onClick={()=>run('transition',active.state==='recording'?'pause':'resume')}>{active.state==='recording'?<Pause size={18}/>:<Play size={18}/>} {active.state==='recording'?'Pause':'Resume'}</button><button type="button" className="finish-activity" disabled={busy} onClick={()=>setConfirm('manual')}><Square size={16} fill="currentColor"/> Finish</button></div>}
</div></>}
 {(error||state.error)&&<p role="alert" className="error">{error||state.error}</p>}<p className="privacy-footer"><ShieldCheck size={15}/> {indoor||choosingFitness?'Indoor workouts are recorded without a GPS route.':'GPS stays local.'} No connection is needed to record.</p><p className="muted recording-limit">{indoor||choosingFitness?'The timer keeps elapsed time while the phone is locked. Pause or finish when your workout ends.':'iOS may interrupt background recording. Force-quitting stops it. Reopen to recover the saved activity and resume. Map tiles need an internet connection.'}</p></div>;
}
