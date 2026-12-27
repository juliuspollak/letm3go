// Allocate track space by recorded time. A break takes one tick and never draws
// motion across a privacy cut, another activity, or missing GPS coverage.
export function timelineTicks(samples){
 const ticks=[0];
 for(let i=1;i<samples.length;i++){
  const a=samples[i-1],b=samples[i];
  const connected=a.id===b.id&&a.segment===b.segment&&!a.gapAfter;
  ticks.push(ticks[i-1]+(connected?Math.max(1,b.t-a.t):1));
 }
 return ticks;
}
export function timelineFix(samples,ticks,value){
 let lo=0,hi=ticks.length-1;
 while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(ticks[mid]<=value)lo=mid;else hi=mid-1;}
 const a=samples[lo],b=samples[lo+1];
 if(!b||a.id!==b.id||a.segment!==b.segment||a.gapAfter)return a;
 const f=(value-ticks[lo])/(ticks[lo+1]-ticks[lo]);
 const delta=(b.lon-a.lon+540)%360-180;
 return {id:a.id,lat:a.lat+(b.lat-a.lat)*f,lon:(a.lon+delta*f+540)%360-180,t:a.t+(b.t-a.t)*f};
}
