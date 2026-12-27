import {useId,useRef,useState} from 'react';
import {Activity as ActivityGlyph,ChevronDown,ChevronLeft,ChevronRight,Route,Timer} from 'lucide-react';
import ActivityIcon from './ActivityIcon.jsx';
import {canShiftForward,dateLabel,shiftDate} from '../lib/activityFilters.js';
import {distanceValue,distanceUnitLabel} from '../lib/distanceUnits.js';
import {activityLabel} from '../lib/activityNames.js';
import {dailyJourneyTotals,journeyEndpointsOfDay} from '../lib/homeDailyStats.js';
import {formatDuration} from '../lib/peopleMap.js';
import {walkingDuration} from '../lib/walkingDuration.js';

// One compact card for Home: the day heading, its totals, and the first and last activities.
// The summary opens Activities on the same day; the activity row opens that activity. They are separate
// buttons (never nested). A horizontal swipe on the day block only changes the displayed day.
const times=new Intl.DateTimeFormat('en-AU',{hour:'numeric',minute:'2-digit'});
function timeRange(trip){
 const start=new Date(trip.startedAt*1000),end=new Date(trip.endedAt*1000);
 if(!trip.endedAt||end<=start||end.toDateString()!==start.toDateString())return times.format(start);
 return times.formatRange(start,end);
}
const TINTS=[
 ['walk','#2F8F78'],['hiking','#4C8050'],['hik','#4C8050'],['run','#C2653A'],
 ['road cycling','#5268D8'],['cycling','#5268D8'],['mtb','#5268D8'],['mountain biking','#5268D8'],['cycl','#5268D8'],['bik','#5268D8'],
 ['driving','#7661BA'],['driv','#7661BA'],['kitesurfing','#2A819A'],['kite','#2A819A'],['surf','#2A819A'],
 ['gym','#B45388'],['general workout','#B45388'],['workout','#B45388'],['strength','#B45388'],['pilates','#B45388'],['rope','#B45388'],
];
function activityTint(activity){
 const key=String(activity||'').trim().toLowerCase();
 return TINTS.find(([match])=>key.includes(match))?.[1]||'#64748B';
}
function activityDuration(trip){
 const seconds=walkingDuration(trip)?.moving??trip.durationSeconds;
 return formatDuration(seconds);
}
export default function HomeDailySummary({date,today,journeys,unit,onDateChange,onOpen,onOpenActivity}){
 const detailsId=useId();
 const [expandedDate,setExpandedDate]=useState(null);
 const touchStart=useRef(null);
 const ignoreClickUntil=useRef(0);
 const totals=dailyJourneyTotals(journeys,date,today);
 const distance=totals.distanceMeters/1000;
 const minutes=Math.floor(totals.durationSeconds/60);
 const forward=canShiftForward(date,today);
 const changeDay=step=>{setExpandedDate(null);onDateChange(shiftDate(date,step,today));};
 const label=dateLabel(date,today);
 const shownDay=new Date((date==='today'?today:date)+'T12:00:00');
 const dayText=`${shownDay.toLocaleDateString('en-AU',{weekday:'long'})}, ${shownDay.toLocaleDateString('en-AU',{day:'numeric',month:'long'})}`;
 const {first,last}=journeyEndpointsOfDay(journeys);
 const dayKey=date==='today'?today:date;
 const expanded=expandedDate===dayKey&&journeys.length>2;
 const middle=journeys.filter(t=>t!==first&&t!==last).sort((a,b)=>a.startedAt-b.startedAt);
 const onTouchStart=event=>{
  const touch=event.touches[0];
  touchStart.current=touch?{x:touch.clientX,y:touch.clientY}:null;
 };
 const onTouchEnd=event=>{
  if(!touchStart.current)return;
  const touch=event.changedTouches[0];
  const dx=touch.clientX-touchStart.current.x;
  const dy=touch.clientY-touchStart.current.y;
  touchStart.current=null;
  if(Math.abs(dx)<45||Math.abs(dx)<Math.abs(dy)*1.25)return;
  // Swiping left browses older days, swiping right returns towards Today.
  if(dx<0||forward){
   ignoreClickUntil.current=Date.now()+650;
   changeDay(dx<0?-1:1);
  }
 };
 // The tap that ends a swipe must not also open anything.
 const guarded=action=>()=>{if(Date.now()<ignoreClickUntil.current)return;action();};
 return <section className="home-day" aria-label="Daily activity summary" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={()=>{touchStart.current=null;}}>
  <header className="home-day-head">
   <div className="home-day-heading">
    <span className="home-day-date" aria-live="polite">{dayText}</span>
    <h1 className="home-day-title">Your day</h1>
   </div>
   <div className="home-day-nav">
    {date!=='today'&&<button type="button" className="home-day-reset" onClick={guarded(()=>{setExpandedDate(null);onDateChange('today');})}>Today</button>}
    <button type="button" className="home-day-arrow" aria-label="Previous day" onClick={guarded(()=>changeDay(-1))}><ChevronLeft size={21}/></button>
    <button type="button" className="home-day-arrow" aria-label="Next day" disabled={!forward} onClick={guarded(()=>changeDay(1))}><ChevronRight size={21}/></button>
   </div>
  </header>
  <div className="home-day-card">
   <button type="button" className="home-daily-open" aria-label={`View activities for ${label}`} onClick={guarded(()=>onOpen(date))}>
    <span className="home-daily-stat">
     <Route className="home-daily-icon" size={16} aria-hidden="true"/>
     <span className="home-daily-value"><strong>{totals.estimated?'~':''}{distanceValue(distance,unit)}</strong><small>{distanceUnitLabel(unit)}</small></span>
     <span className="home-daily-label">Distance</span>
    </span>
    <span className="home-daily-stat">
     <ActivityGlyph className="home-daily-icon" size={16} aria-hidden="true"/>
     <span className="home-daily-value"><strong>{totals.count}</strong></span>
     <span className="home-daily-label">{totals.count===1?'Activity':'Activities'}</span>
    </span>
    <span className="home-daily-stat">
     <Timer className="home-daily-icon" size={16} aria-hidden="true"/>
     <span className="home-daily-value"><strong>{minutes}</strong><small>min</small></span>
     <span className="home-daily-label">Active time</span>
    </span>
    {totals.estimated&&<span className="sr-only">Distance includes estimated GPS gaps</span>}
   </button>
   <div className="home-day-separator" role="separator"/>
   {first
    ?<ol className={first===last?'home-day-timeline':'home-day-timeline home-day-timeline--connected'} aria-label="Activity timeline">
      <li><ActivityEndpoint trip={first} label={first===last?null:'First activity'} onOpen={guarded(()=>onOpenActivity?.(first))}/></li>
      {last!==first&&<li className="home-day-span">
       {middle.length>0?<button type="button" className="day-disclosure" aria-controls={detailsId} aria-expanded={expanded}
        onClick={guarded(()=>setExpandedDate(expanded?null:dayKey))}>
        <span className="day-stack" aria-hidden="true">{middle.slice(0,3).map(trip=>
         <span key={trip.id}><ActivityIcon activity={activityLabel(trip.activity)} size={15}/></span>)}</span>
        <span className="day-disclosure-copy">
         <strong>{expanded?'Hide': 'Show'} {middle.length} {middle.length===1?'activity':'activities'}</strong>
         <small>{times.format(new Date(middle[0].startedAt*1000))}{middle.length>1&&` – ${times.format(new Date(middle.at(-1).startedAt*1000))}`}</small>
        </span>
        <ChevronDown aria-hidden="true" size={17}/>
       </button>:null}
       {middle.length>0&&<div id={detailsId} className="day-fold" inert={!expanded} aria-hidden={!expanded}>
        <ol>{middle.map(trip=><li key={trip.id}>
         <ActivityEndpoint trip={trip} onOpen={guarded(()=>onOpenActivity?.(trip))}/>
        </li>)}</ol>
       </div>}
      </li>}
      {last!==first&&<li><ActivityEndpoint trip={last} label="Last activity" onOpen={guarded(()=>onOpenActivity?.(last))}/></li>}
     </ol>
    :<p className="home-day-empty">{label==='Today'?'No activities yet today.':'No activities on this day.'}</p>}
  </div>
 </section>;
}


function ActivityEndpoint({trip,label,onOpen}){
 const activity=activityLabel(trip.activity);
 const name=trip.title||activity;
 const duration=activityDuration(trip);
 return <button type="button" className="home-day-activity" onClick={onOpen}>
  <span className="home-day-activity-icon" style={{'--activity-accent':activityTint(activity)}} aria-hidden="true"><ActivityIcon activity={activity} size={22}/></span>
  <span className="home-day-activity-text">
   {label&&<span className="sr-only">{label}</span>}
   <strong>{name}</strong>
   <small>{timeRange(trip)}</small>
  </span>
  <span className="home-day-activity-duration">{duration}</span>
  <ChevronRight size={16} aria-hidden="true"/>
 </button>;
}
