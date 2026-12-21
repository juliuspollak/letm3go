// Match time excludes intervals in the background. Timers and animation
// frames share the same time origin, including across repeated suspensions.
export function snowClock(){
 let pausedAt=null,offset=0;
 const timers=new Set();
 const time=(stamp=performance.now())=>(pausedAt??stamp)-offset;
 function pause(){
  if(pausedAt!==null)return;
  pausedAt=performance.now();
  for(const timer of timers)clearTimeout(timer.id);
 }
 function resume(){
  if(pausedAt===null)return;
  offset+=performance.now()-pausedAt;
  pausedAt=null;
  for(const timer of timers)timer.arm();
 }
 function after(delay,callback){
  const deadline=time()+delay;
  const timer={arm(){
   timer.id=setTimeout(()=>{
    timers.delete(timer);
    callback(time());
   },Math.max(0,deadline-time()));
  }};
  timers.add(timer);
  if(pausedAt===null)timer.arm();
  return ()=>{timers.delete(timer);clearTimeout(timer.id);};
 }
 return {time,pause,resume,after,get paused(){return pausedAt!==null;}};
}
