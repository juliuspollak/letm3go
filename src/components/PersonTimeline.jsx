import {useEffect,useMemo,useRef,useState} from 'react';
import {appleMaps} from '../lib/appleMaps.js';

import {buildTimeline,timelineFix} from '../lib/personTimeline.js';

export default function PersonTimeline({timeline,mapID,embedded}){
 const {samples,name,timeZone,scope}=timeline;
 const track=useMemo(()=>buildTimeline(samples),[samples]);
 const ticks=track.ticks;
 const end=ticks.at(-1)+1;
 const [cursor,setCursor]=useState(null);
 const fix=cursor===null?null:timelineFix(track,Math.min(cursor,end-1));
 const clock=useMemo(()=>new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZone}),[timeZone]);
 const label=fix?clock.format(fix.t*1000):'Day overview';
 const latitude=fix?.lat,longitude=fix?.lon,activityID=fix?.id;
 const pending=useRef(null);
 const frame=useRef(null);
 useEffect(()=>{
  if(!embedded)return;
  pending.current={mapID,scope,...(latitude!=null?{point:[latitude,longitude],activityID,title:[name,label].filter(Boolean).join(' · ')}:{})};
  if(frame.current===null)frame.current=requestAnimationFrame(()=>{
   frame.current=null;
   void appleMaps.playback(pending.current).catch(()=>{});
  });
 },[embedded,mapID,scope,latitude,longitude,activityID,name,label]);
 useEffect(()=>()=>{if(frame.current!==null)cancelAnimationFrame(frame.current);
  frame.current=null;
  if(embedded)void appleMaps.playback({mapID,scope}).catch(()=>{});
 },[embedded,mapID,scope]);
 return <div className="person-day-scrubber">
  <input aria-label="Recorded position" aria-valuetext={label} type="range" min="0" max={end} step="any" value={cursor===null?end:Math.min(cursor,end-1)}
   onChange={e=>{const value=Number(e.target.value);setCursor(value>=end?null:value);}}/>
  <div aria-hidden="true"><span>{clock.format((track.samples[0]??samples[0]).t*1000)}</span><output>{label}</output><span>{clock.format((track.samples.at(-1)??samples.at(-1)).t*1000)}</span></div>
 </div>;
}
