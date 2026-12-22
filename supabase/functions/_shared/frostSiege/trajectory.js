// Ballistic helpers shared by the classic slingshot (src/lib/snowball.js) and
// the Frost Siege engine, so live shots, aim guides and server replays all
// follow exactly the same arcs. Work in CSS pixels; scale launch velocity and
// gravity to the available field so the same pull reaches the top on both a
// small phone and a tall one.
export const frameMs=11;
export const maxChargeMs=3600;
const snow={kind:'snow',frameMs,radius:13,points:10};
const ice={kind:'ice',frameMs:8,radius:21,points:20};
const perfect={...ice,kind:'perfect',points:30};

export function snowPower(heldMs){
 const charge=Math.max(0,Math.min(1,heldMs/maxChargeMs));
 const tier=heldMs<1000?snow:heldMs<2400?ice:perfect;
 return {...tier,charge,frameMs:frameMs-5*charge};
}

export function ballScale(y,height){
 return .44+.56*Math.min(1,Math.max(0,y/Math.max(1,height-108)));
}

export function arcStart({width,height}){
 return {x:width/2,y:height-108};
}

export function arcMotion(start,height,pull){
 const speed=pull.y/67;
 const crestFactor=height/(4*Math.max(1,start.y-14));
 const gravity=Math.max(Math.min(.42,(78/67)**2*crestFactor),speed*speed*crestFactor);
 return {speed,gravity};
}

export function arcPoint(start,height,pull,motion,frame){
 const t=frame/60;
 return {x:start.x-pull.x*5*t,y:start.y+height*(motion.gravity*t*t-motion.speed*t)};
}

// Target-free arc used by aim guides and by the Frost Siege engine. One
// trajectory at every strength: keep the apex on screen so a missed shot can
// come back down through the moving targets.
export function snowArc({width,height},pull,{frames=190}={}){
 const start=arcStart({width,height});
 const motion=arcMotion(start,height,pull);
 const points=[];
 for(let frame=0;frame<=frames;frame++){
  const point=arcPoint(start,height,pull,motion,frame);
  points.push(point);
  if(point.y>height||point.x<0||point.x>width)break;
 }
 return points;
}
