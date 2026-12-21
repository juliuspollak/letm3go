import {workoutFigure} from '../lib/activityCapabilities.js';
import {useId,useRef,useState} from 'react';
import {ChevronDown,ChevronLeft,ChevronRight} from 'lucide-react';
import ActivityIcon from './ActivityIcon.jsx';
import {canShiftForward,dateLabel,shiftDate} from '../lib/activityFilters.js';
import {distanceValue,distanceUnitLabel,tripDistanceText} from '../lib/distanceUnits.js';
import {activityLabel} from '../lib/activityNames.js';
import {dailyJourneyTotals,journeyEndpointsOfDay} from '../lib/homeDailyStats.js';

// One compact card for Home: the day (with previous / next), its totals, and the first and last activities.
// The summary opens Activities on the same day; the activity row opens that activity. They are separate
// buttons (never nested). A horizontal swipe on the card only changes the displayed day.
const times=new Intl.DateTimeFormat('en-AU',{hour:'numeric',minute:'2-digit'});
const clock=seconds=>Number.isFinite(seconds)?times.format(new Date(seconds*1000)):'';
function timeRange(trip){
 const start=new Date(trip.startedAt*1000),end=new Date(trip.endedAt*1000);
 if(!trip.endedAt||end<=start||end.toDateString()!==start.toDateString())return clock(trip.startedAt);
 return times.formatRange(start,end);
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
 // Today and Yesterday keep their names; any other day says which day of the week it was ("Tuesday · 3 November").
 const shownDay=new Date((date==='today'?today:date)+'T12:00:00');
 const relative=label==='Today'||label==='Yesterday';
 const heading=relative?label:shownDay.toLocaleDateString('en-AU',{weekday:'long'});
 const sameYear=shownDay.getFullYear()===new Date(today+'T12:00:00').getFullYear();
 const dayText=shownDay.toLocaleDateString('en-AU',sameYear?{day:'numeric',month:'long'}:{day:'numeric',month:'long',year:'numeric'});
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
  <div className="home-day-head">
   <button type="button" className="home-day-arrow" aria-label="Previous day" onClick={guarded(()=>changeDay(-1))}><ChevronLeft size={20}/></button>
   <h2 className="home-day-title" aria-live="polite"><strong>{heading}</strong><span> · {dayText}</span></h2>
   <button type="button" className="home-day-arrow" aria-label="Next day" disabled={!forward} onClick={guarded(()=>changeDay(1))}><ChevronRight size={20}/></button>
   {date!=='today'&&<button type="button" className="home-day-reset" onClick={guarded(()=>{setExpandedDate(null);onDateChange('today');})}>Today</button>}
  </div>
  <button type="button" className="home-daily-open" aria-label={`View activities for ${label}`} onClick={guarded(()=>onOpen(date))}>
   <span className="home-daily-stat"><strong>{totals.estimated?'~':''}{distanceValue(distance,unit)} <small>{distanceUnitLabel(unit)}</small></strong></span>
   <span className="home-daily-stat"><strong>{totals.count}</strong> <small>{totals.count===1?'activity':'activities'}</small></span>
   <span className="home-daily-stat"><strong>{minutes}</strong> <small>min recorded</small></span>
   {totals.estimated&&<span className="sr-only">Distance includes estimated GPS gaps</span>}
   <ChevronRight className="home-daily-chevron" size={16} aria-hidden="true"/>
  </button>
  {first
   ?<ol className={first===last?'home-day-timeline':'home-day-timeline home-day-timeline--connected'} aria-label="Activity timeline">
     <li><ActivityEndpoint trip={first} unit={unit} label={first===last?null:'First activity'} onOpen={guarded(()=>onOpenActivity?.(first))}/></li>
     {last!==first&&<li className="home-day-span">
      {middle.length>0?<button type="button" className="day-disclosure" aria-controls={detailsId} aria-expanded={expanded}
       onClick={guarded(()=>setExpandedDate(expanded?null:dayKey))}>
       <span className="day-stack" aria-hidden="true">{middle.slice(0,3).map(trip=>
        <span key={trip.id}><ActivityIcon activity={activityLabel(trip.activity)} size={15}/></span>)}</span>
       <span className="day-disclosure-copy">
        <strong>{expanded?'Hide': 'Show'} {middle.length} {middle.length===1?'activity':'activities'}</strong>
        <small>{clock(middle[0].startedAt)}{middle.length>1&&` – ${clock(middle.at(-1).startedAt)}`}</small>
       </span>
       <ChevronDown aria-hidden="true" size={17}/>
      </button>:<ActivitySpan first={first} last={last}/>}
      {middle.length>0&&<div id={detailsId} className="day-fold" inert={!expanded} aria-hidden={!expanded}>
       <ol>{middle.map(trip=><li key={trip.id}>
        <ActivityEndpoint trip={trip} unit={unit} onOpen={guarded(()=>onOpenActivity?.(trip))}/>
       </li>)}</ol>
      </div>}
     </li>}
     {last!==first&&<li><ActivityEndpoint trip={last} unit={unit} label="Last activity" onOpen={guarded(()=>onOpenActivity?.(last))}/></li>}
    </ol>
   :<p className="home-day-empty">{label==='Today'?'No activities yet today.':'No activities on this day.'}</p>}
 </section>;
}


function ActivitySpan({first,last}){
 const span=last.startedAt-first.startedAt;
 const minutes=Math.floor(span/60);
 const hours=Math.floor(minutes/60);
 const parts=[hours&&`${hours}h`,minutes%60&&`${minutes%60}m`].filter(Boolean);
 const elapsed=Number.isFinite(span)
  ?span===0?'Same start time':`${parts.join(' ')||'<1 min'} between starts`
  :null;
 return elapsed?<span className="day-elapsed">{elapsed}</span>:null;
}

function ActivityEndpoint({trip,unit,label,onOpen}){
 const activity=activityLabel(trip.activity);
 const figure=workoutFigure(trip);
 return <button type="button" className="home-day-activity" onClick={onOpen}>
  <span className="home-day-activity-icon" aria-hidden="true"><ActivityIcon activity={activity} size={18}/></span>
  <span className="home-day-activity-text">
   {label&&<span className="home-day-activity-label">{label}</span>}
   <strong>{trip.title||activity}</strong>
   <small>{timeRange(trip)} · {activity} · <span className="day-measure">{figure?`${figure.value} ${figure.label}`:tripDistanceText(trip,unit)}</span></small>
  </span>
  <ChevronRight size={16} aria-hidden="true"/>
 </button>;
}
