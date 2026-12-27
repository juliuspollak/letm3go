// Per-recording continuity and overlap selection. Samples are globally sorted by
// time, so adjacent entries can belong to different overlapping recordings. The
// timeline follows each recording's own next sample/gap flag and selects one
// recording consistently where they overlap: the latest-started recording wins
// (later day order on an exact start tie), and an earlier recording resumes only
// after the later one ends. Gaps and privacy cuts in the selected recording remain
// one-tick breaks and are never interpolated or bridged by another recording.
const unobserved=(a,b)=>a.segment!==b.segment||b.t-a.t>180;
function continuity(samples){
 const nextSame=new Array(samples.length),gapAfter=new Array(samples.length),last=new Map();
 for(let i=samples.length-1;i>=0;i--){
  const fallback=last.get(samples[i].id)??-1;
  const stored=samples[i].nextSame;
  nextSame[i]=Number.isInteger(stored)?stored:fallback;
  last.set(samples[i].id,i);
 }
 for(let i=0;i<samples.length;i++){
  const next=nextSame[i];
  gapAfter[i]=typeof samples[i].gapAfter==='boolean'?samples[i].gapAfter
   :next>=0&&unobserved(samples[i],samples[next]);
 }
 return {nextSame,gapAfter};
}
function recordingSpans(samples){
 const spans=new Map();
 samples.forEach((s,i)=>{
  const span=spans.get(s.id);
  if(span){span.start=Math.min(span.start,s.t);span.end=Math.max(span.end,s.t);}
  else spans.set(s.id,{id:s.id,start:s.t,end:s.t,order:i});
 });
 return [...spans.values()];
}
function ownerAt(spans,t){
 let best=null;
 for(const span of spans)if(span.start<=t&&t<=span.end&&
  (!best||span.start>best.start||(span.start===best.start&&span.order>best.order)))best=span;
 return best?.id??null;
}
export function buildTimeline(samples){
 const source=Array.isArray(samples)?samples:[];
 if(!source.length)return {samples:[],ticks:[0],connected:[]};
 const {nextSame,gapAfter}=continuity(source),spans=recordingSpans(source),selected=[],connected=[false];
 for(let i=0;i<source.length;i++)if(ownerAt(spans,source[i].t)===source[i].id)selected.push(i);
 const ticks=[0];
 for(let j=1;j<selected.length;j++){
  const ai=selected[j-1],bi=selected[j],a=source[ai],b=source[bi];
  const joined=a.id===b.id&&a.segment===b.segment&&!gapAfter[ai]&&nextSame[ai]===bi;
  connected.push(joined);
  ticks.push(ticks[j-1]+(joined?Math.max(1,b.t-a.t):1));
 }
 return {samples:selected.map(i=>source[i]),ticks,connected};
}
function fixAt({samples,ticks,connected},value){
 if(!samples.length)return null;
 let lo=0,hi=ticks.length-1;
 while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(ticks[mid]<=value)lo=mid;else hi=mid-1;}
 const a=samples[lo],b=samples[lo+1];
 if(!b||!connected[lo+1])return a;
 const span=ticks[lo+1]-ticks[lo];
 const f=span>0?(value-ticks[lo])/span:0;
 if(f<=0)return a;
 const delta=(b.lon-a.lon+540)%360-180;
 return {id:a.id,lat:a.lat+(b.lat-a.lat)*f,lon:(a.lon+delta*f+540)%360-180,t:a.t+(b.t-a.t)*f};
}
export function timelineTicks(samples){return buildTimeline(samples).ticks;}
export function timelineFix(timelineOrSamples,valueOrTicks,maybeValue){
 if(Array.isArray(timelineOrSamples)){
  const samples=timelineOrSamples,ticks=valueOrTicks,connected=[false];
  for(let i=1;i<samples.length;i++)connected.push(samples[i-1].id===samples[i].id&&
   samples[i-1].segment===samples[i].segment&&!samples[i-1].gapAfter);
  return fixAt({samples,ticks,connected},maybeValue);
 }
 return fixAt(timelineOrSamples,valueOrTicks);
}
