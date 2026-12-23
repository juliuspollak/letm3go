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

// ---------------------------------------------------------------------------
// Rules v5: the original Snowball Fight pull. The pouch position *is* the
// shot: a vertical pull (pull.y) sets elevation and speed, a sideways pull
// (pull.x) only steers how far left or right the ball drifts while it flies.
// Gravity follows the pull so every long pull peaks just under the top of the
// field, which is what lets the same ground target be reached with a flat
// line drive or a high lob that drops onto it from above. The guide, the
// rubber band, the pouch and the projectile all read this one arc.
export const PULL_X=70;
export const PULL_Y=78;
// Below this the ball stays in the pouch: a tap is not a shot.
export const PULL_MIN=12;
export function classicPull(pull){
 const x=Number(pull?.x)||0,y=Number(pull?.y)||0;
 return {x:Math.max(-PULL_X,Math.min(PULL_X,x)),y:Math.max(0,Math.min(PULL_Y,y))};
}

// ---------------------------------------------------------------------------
// Rules v4 arc. The old arc switched its gravity at any pull past ~87 px, so a
// longer pull stopped going higher and started flying sideways off the field —
// which read as the ball firing backwards. The arc below is one ballistic
// model across the whole pull range: the launch velocity is the pull vector
// reversed, speed rises with the pull length, and gravity is constant. Every
// pull therefore has exactly one trajectory and the aim guide is that path.
export const PULL_MAX=78;
export const LAUNCH_MIN=250;
export const LAUNCH_MAX=880;
export const GRAVITY=900;
export const ARC_FPS=60;
const ARC_FRAMES=220;

export function launchVelocity(pull){
 const x=Number(pull?.x)||0,y=Math.max(0,Number(pull?.y)||0);
 const length=Math.hypot(x,y);
 if(!(length>0))return {vx:0,vy:0,power:0,speed:0};
 const power=Math.min(1,length/PULL_MAX);
 const speed=LAUNCH_MIN+(LAUNCH_MAX-LAUNCH_MIN)*power;
 return {vx:-x/length*speed,vy:-y/length*speed,power,speed};
}

export function flightArc({width,height},pull,{frames=ARC_FRAMES}={}){
 const start=arcStart({width,height});
 const {vx,vy}=launchVelocity(pull);
 const points=[];
 for(let frame=0;frame<=frames;frame++){
  const t=frame/ARC_FPS;
  const point={x:start.x+vx*t,y:start.y+vy*t+.5*GRAVITY*t*t};
  points.push(point);
  if(point.y>height||point.x<0||point.x>width)break;
 }
 return points;
}
