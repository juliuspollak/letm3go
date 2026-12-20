// Work in CSS pixels. Scale launch velocity and gravity to the available field
// so the same pull reaches the top on both a small phone and a tall one.
export const frameMs=11;

export function targetPosition(target,ms){
 if(!target.drift)return target;
 const t=ms/1000*target.rate+target.phase;
 return {x:target.x+target.drift*Math.sin(t),y:target.y+target.bob*Math.sin(t*1.4)};
}

export function snowPath({width,height},pull,targets,startMs=0){
 const start={x:width/2,y:height-108};
 const points=[];
 for(let frame=0;frame<=120;frame++){
  const t=frame/60;
  const x=start.x-pull.x*5*t;
  const y=start.y+height*(0.42*t*t-pull.y*t/67);
  points.push({x,y});
  const hit=targets.find(target=>{
   const pos=targetPosition(target,startMs+frame*frameMs);
   return Math.hypot(pos.x-x,pos.y-y)<=target.radius+13;
  });
  if(hit)return {points,hit};
  if(y>height||x<0||x>width)break;
 }
 return {points,hit:null};
}
