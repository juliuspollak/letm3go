// Pure gameplay for the rear-camera snowball mode. The camera, AR and networking
// live in native code (SnowballAR); everything that decides what happens in the
// game is here so it can be reused and tested without a phone.
//
// Aiming: the crosshair is the centre of the screen, which is the camera's
// optical axis, so the crosshair ray is the camera forward vector. The native
// side raycasts that ray against ARKit planes / the LiDAR depth map and sends the
// surface point in each frame (`aim`); without a surface the aim point falls back
// to straight ahead. A throw is solved so the ball passes exactly through the aim
// point: that, and only that, decides where a snowball goes.
//
// Conventions: 3D points are [x, y, z] in metres, ARKit world space (y up).
// Matrices are 16-number column-major arrays, the same layout as simd_float4x4.
import {snowPower,maxChargeMs,maxLife,soloVolley,shotDamage,snowReward} from './snowball.js';

export const gravity=-6.4;
export const maxFlightSeconds=4;
export const minFlightSeconds=.12;
export const maxFlightTime=1.6;
export const minThrowSpeed=6;
export const maxThrowSpeed=12;
export const minAimDistance=.6;
export const maxAimDistance=24;
export const fallbackAimDistance=3;
export const maxSnowPatches=36;
export const patchRadius=.065;
export const splatRadius=.065;
// Radius of the ball in flight (m). Kept small so it reads as a snowball and
// does not fill the view as it leaves the camera; a charged ice ball is a little
// bigger than a soft snowball but well under a hand's width.
export const ballRadius=.015;
export const iceBallScale=1.2;
export const maxSplats=64;
export const associateDistance=1.1;
// A detected person only counts as a player when they are clearly closer to
// that player's phone than anyone/anything else is; these are the margins (m).
export const linkMargin=.5;
export const keepMargin=.3;
export const defaultTargetRadius=.34;
export const defaultTargetHeight=1.6;

export const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const length=a=>Math.hypot(a[0],a[1],a[2]);
export const unit=a=>{const l=length(a);return l>1e-9?mul(a,1/l):[0,0,0];};
export const distance=(a,b)=>length(sub(a,b));

export function transformPoint(m,p){
 const [x,y,z]=p;
 const w=m[3]*x+m[7]*y+m[11]*z+m[15]||1;
 return [
  (m[0]*x+m[4]*y+m[8]*z+m[12])/w,
  (m[1]*x+m[5]*y+m[9]*z+m[13])/w,
  (m[2]*x+m[6]*y+m[10]*z+m[14])/w,
 ];
}

// Inverse of a rigid (rotation + translation, no scale) column-major matrix.
export function invertRigid(m){
 const t=[m[12],m[13],m[14]];
 const r0=[m[0],m[1],m[2]],r1=[m[4],m[5],m[6]],r2=[m[8],m[9],m[10]];
 return [
  r0[0],r1[0],r2[0],0,
  r0[1],r1[1],r2[1],0,
  r0[2],r1[2],r2[2],0,
  -dot(r0,t),-dot(r1,t),-dot(r2,t),1,
 ];
}

export function translationMatrix(p){
 return [1,0,0,0, 0,1,0,0, 0,0,1,0, p[0],p[1],p[2],1];
}

// The camera looks down -Z in ARKit's convention.
export function cameraBasis(camera){
 return {
  position:[camera[12],camera[13],camera[14]],
  right:[camera[0],camera[1],camera[2]],
  up:[camera[4],camera[5],camera[6]],
  forward:mul([camera[8],camera[9],camera[10]],-1),
 };
}

const validNormal=n=>Array.isArray(n)&&n.length===3&&n.every(Number.isFinite)&&length(n)>1e-6;

// True when the camera transform from a frame is usable: ARKit has produced a
// pose (sixteen finite numbers with a real forward axis).
export function cameraReady(camera){
 if(!Array.isArray(camera)||camera.length!==16||!camera.every(Number.isFinite))return false;
 return length([camera[8],camera[9],camera[10]])>0.5;
}

// The crosshair is the centre of the screen, which is the camera's optical axis
// (-Z in ARKit's convention, and the portrait-only interface keeps it that way),
// so the aim ray is simply the camera forward vector.
export function crosshairRay(camera){
 const basis=cameraBasis(camera);
 const forward=unit(basis.forward);
 return {origin:basis.position,direction:length(forward)>0.5?forward:[0,0,-1]};
}

// Where the crosshair lands, in world metres. `surface` is the native ARKit
// answer for this frame ({point, normal, source}): the point is snapped onto our
// own crosshair ray and clamped to a sensible throw distance, so a rounded or
// stale reading can never send a throw sideways or into the floor at our feet.
// Without a surface the aim is a point straight ahead at `fallbackDistance`.
export function aimPoint({camera,surface=null,fallbackDistance=fallbackAimDistance}){
 const ray=crosshairRay(camera);
 let point=null,normal=null,source='ray';
 const surf=surface&&Array.isArray(surface.point)&&surface.point.length===3&&surface.point.every(Number.isFinite)?surface:null;
 if(surf){
  const along=dot(sub(surf.point,ray.origin),ray.direction);
  if(along>0){
   const distance=Math.max(minAimDistance,Math.min(maxAimDistance,along));
   point=add(ray.origin,mul(ray.direction,distance));
   source=typeof surf.source==='string'&&surf.source?surf.source:'surface';
   if(validNormal(surf.normal))normal=unit(surf.normal);
  }
 }
 if(!point)point=add(ray.origin,mul(ray.direction,fallbackDistance));
 // The snow lies on the side of the surface the player can see.
 if(!normal||dot(normal,ray.direction)>-.05)normal=mul(ray.direction,-1);
 return {point,normal,distance:distance(ray.origin,point),source,direction:ray.direction};
}

// Flight time for a throw: charge decides the speed (and therefore how flat the
// arc is) and the ball's kind through the Classic snowPower tiers. The landing
// point never changes with charge.
export function throwFlightTime({distance:gap,charge=0}){
 const t=Math.max(0,Math.min(1,charge));
 const speed=minThrowSpeed+(maxThrowSpeed-minThrowSpeed)*t;
 return Math.max(minFlightSeconds,Math.min(maxFlightTime,gap/speed));
}

// Straight-line launch velocity that makes the ball pass exactly through
// `target` at `flight` seconds under gravity:
//   p(t) = origin + v*t + 0.5*g*t^2   =>   v = (target - origin)/t - 0.5*g*t
export function ballisticVelocity({origin,target,flight}){
 const delta=sub(target,origin);
 return [
  delta[0]/flight,
  delta[1]/flight-.5*gravity*flight,
  delta[2]/flight,
 ];
}

export function launchThrow({camera,heldMs=0,surface=null,origin=null}){
 const power=snowPower(heldMs);
 const aim=aimPoint({camera,surface});
 const basis=cameraBasis(camera);
 const start=origin||add(basis.position,mul(basis.forward,.4));
 const gap=distance(start,aim.point);
 const flight=throwFlightTime({distance:gap,charge:power.charge});
 const velocity=ballisticVelocity({origin:start,target:aim.point,flight});
 return {power,aim,origin:start,target:aim.point,distance:gap,flight,velocity,kind:power.kind};
}

export function makeBall({camera,heldMs=0,surface=null,origin=null}){
 const launch=launchThrow({camera,heldMs,surface,origin});
 return {
  id:'ball-'+(++ballId),origin:launch.origin,position:launch.origin,previous:launch.origin,
  velocity:launch.velocity,age:0,flight:launch.flight,aim:launch.target,normal:launch.aim.normal,
  source:launch.aim.source,radius:launch.power.kind==='snow'?ballRadius:ballRadius*iceBallScale,kind:launch.power.kind,
  power:launch.power,
 };
}
let ballId=0;

// Exact ballistic position at time t. Independent of frame rate, so the preview
// and the live ball follow one curve and the ball reaches `aim` at `flight`.
export function ballPosition(ball,t){
 return [
  ball.origin[0]+ball.velocity[0]*t,
  ball.origin[1]+ball.velocity[1]*t+.5*gravity*t*t,
  ball.origin[2]+ball.velocity[2]*t,
 ];
}

export function ballVelocity(ball,t){
 return [ball.velocity[0],ball.velocity[1]+gravity*t,ball.velocity[2]];
}

// Advance one ball on the exact ballistic curve. Returns false once it has flown
// too long or fallen away.
export function stepProjectile(ball,dt=1/60){
 ball.previous=ball.position;
 ball.age+=dt;
 ball.position=ballPosition(ball,ball.age);
 return ball.age<maxFlightSeconds&&ball.position[1]>-2;
}

// Capsule collision with a vertical target centred on target.center.
export function collide(ball,target,radius=ball.radius??ballRadius){
 const half=Math.max(.05,(target.height??defaultTargetHeight)/2);
 const cy=Math.max(-half,Math.min(half,ball.position[1]-target.center[1]));
 const dx=ball.position[0]-target.center[0];
 const dz=ball.position[2]-target.center[2];
 const dy=ball.position[1]-(target.center[1]+cy);
 return Math.hypot(dx,dy,dz)<=Math.max(.05,target.radius??defaultTargetRadius)+radius;
}

// A falling ball that arrives above the target's upper half counts as from above,
// which bypasses shields in Classic and maps to the lob actions online.
export function struckFromAbove(ball,target){
 return ballVelocity(ball,ball.age)[1]<-.4&&ball.position[1]>=target.center[1]+(target.height??defaultTargetHeight)*.18;
}

// Simulate a complete throw. The ball flies the exact curve to the aim point; the
// first person capsule it touches on the way is hit, otherwise the throw lands on
// the surface at the aim point (which is always where the crosshair pointed).
export function simulateThrow({targets=[],camera,heldMs=0,surface=null,dt=1/120}){
 const ball=makeBall({camera,heldMs,surface});
 const launch={power:ball.power,origin:ball.origin,velocity:ball.velocity,flight:ball.flight,aim:ball.aim,normal:ball.normal,source:ball.source,kind:ball.kind};
 const trajectory=[ball.position];
 const steps=Math.max(1,Math.ceil(ball.flight/dt));
 const step=ball.flight/steps;
 for(let i=0;i<steps;i++){
  stepProjectile(ball,step);
  trajectory.push(ball.position);
  for(const target of targets){
   if(collide(ball,target)){
    return {hit:target,impact:ball.position,fromAbove:struckFromAbove(ball,target),trajectory,power:ball.power,flightMs:ball.age,launch,surfaceHit:null};
   }
  }
 }
 ball.position=ball.aim;
 trajectory.push(ball.aim);
 return {hit:null,impact:ball.aim,fromAbove:false,trajectory,power:ball.power,flightMs:ball.flight,launch,surfaceHit:{point:ball.aim,normal:ball.normal,source:ball.source}};
}

// Guide dots while charging: the same curve the ball will fly, ending exactly on
// the aim point under the crosshair.
export function aimTrajectory({camera,heldMs=0,surface=null,steps=18}){
 const launch=launchThrow({camera,heldMs,surface});
 const points=[];
 for(let i=0;i<steps;i++){
  const t=launch.flight*(steps>1?i/(steps-1):1);
  points.push(ballPosition({origin:launch.origin,velocity:launch.velocity},t));
 }
 points[points.length-1]=launch.target;
 return {points,power:launch.power,velocity:launch.velocity,aim:launch.target,flight:launch.flight};
}

// --- Snow accumulation -------------------------------------------------------

// A patch is stored in the target's own coordinate system, so it stays on the
// person when they move and their target transform changes.
export function addSnowPatch(target,worldPoint){
 const patches=target.patches||[];
 const index=(target.snowHits??patches.length)+1;
 const local=transformPoint(invertRigid(target.transform||translationMatrix(target.center)),worldPoint);
 const patch={id:`${target.id}|${index}`,local,radius:patchRadius};
 return {
  ...target,
  patches:patches.length>=maxSnowPatches?patches:[...patches,patch],
  snowHits:index,
 };
}

export function patchWorldPoint(target,patch){
 return transformPoint(target.transform||translationMatrix(target.center),patch.local);
}

// A splat of snow that sticks to a physical surface where the crosshair landed.
// The native side pins it with an ARKit world anchor, so it stays on that wall,
// TV or floor for the whole session, including after turning away. `position` is
// lifted a little off the surface along the normal so the snow is visible.
export function makeSplat({id,point,normal=[0,1,0],radius=splatRadius}){
 const n=validNormal(normal)?unit(normal):[0,1,0];
 return {
  id,
  position:add(point,mul(n,radius*.15)),
  normal:n,
  radius,
 };
}

// Keeps the surface-snow list bounded: the oldest splats are dropped first.
export function capSplats(splats=[],max=maxSplats){
 return splats.length<=max?splats:splats.slice(splats.length-max);
}

export function snowCount(target){
 return target.snowHits??((target.patches?.length??0)+(target.remotePatches?.length??0));
}

// Shared snow anchors received from other phones. Patches this phone already has
// (same id) are not counted twice.
export function reconcileSnow(targets,sharedPatches=[]){
 // A target that adopted another anchor's id is still the same target to the
 // other phone, which keeps sending patches under the old anchor name.
 const aliases=new Map();
 for(const target of targets)for(const alias of target.aliases||[])aliases.set(alias,target.id);
 const byTarget=new Map();
 for(const patch of sharedPatches){
  if(!patch?.targetId)continue;
  const targetId=aliases.get(patch.targetId)||patch.targetId;
  if(!byTarget.has(targetId))byTarget.set(targetId,[]);
  byTarget.get(targetId).push({...patch,targetId,id:patch.id?patch.id.replace(patch.targetId,targetId):patch.id});
 }
 return targets.map(target=>{
  const local=target.patches||[];
  const localIds=new Set(local.map(p=>p.id));
  const remote=(byTarget.get(target.id)||[]).filter(p=>!localIds.has(p.id));
  const total=local.length+remote.length;
  return {...target,remotePatches:remote,snowTotal:Math.max(target.snowHits??0,total)};
 });
}

// --- Target identity & players ----------------------------------------------

const kindGroup=kind=>kind==='player'?'person':kind;

// Local Vision targets and shared ARKit target anchors can describe the same
// person on two phones. Both phones converge on the smallest anchor id, keeping
// the loser's snow patches attached under the winning id.
export function reconcileTargets(localTargets,sharedTargets=[]){
 const adopted=new Set();
 const usedShared=new Set();
 const result=localTargets.map(local=>{
  const near=sharedTargets.filter(shared=>!usedShared.has(shared.id)&&
   kindGroup(shared.kind)===kindGroup(local.kind)&&
   distance(shared.center,local.center)<=associateDistance);
  if(!near.length)return local;
  const canonical=[local.id,...near.map(s=>s.id)].sort()[0];
  near.forEach(s=>usedShared.add(s.id));
  if(canonical===local.id)return local;
  adopted.add(canonical);
  return {
   ...local,
   id:canonical,
   shared:true,
   // Kept so shared snow patches that still name the old anchor are not lost.
   aliases:[...new Set([...(local.aliases||[]),local.id])],
   patches:(local.patches||[]).map(p=>({...p,id:p.id.replace(local.id,canonical)})),
  };
 });
 const extras=sharedTargets
  .filter(shared=>!usedShared.has(shared.id)&&!adopted.has(shared.id))
  // Whoever's phone saw this target says nothing about who it is: no account is
  // attached. Proximity linking runs afterwards, against the real participants.
  .map(shared=>({...shared,userId:null,source:'shared',patches:[],snowHits:shared.snowHits??0}));
 return [...result,...extras];
}

// Each connected player gets a visible beacon target even when no human is
// detected (phone held low, poor light), positioned at their ARKit participant
// anchor. That anchor is the peer's phone, which is held around chest height,
// so keep its actual height relative to the initial AR camera origin.
export function participantTargets(participants=[],roster=[]){
 const people=new Map(roster.map(p=>[p.userId,p]));
 return participants
  .filter(p=>p&&!p.isLocal&&Array.isArray(p.position)&&p.position.length===3&&p.position.every(Number.isFinite))
  .filter(p=>!roster.length||!p.userId||people.has(p.userId))
  .map(p=>{
   const record=people.get(p.userId);
   const at=p.position;
   const center=[...at];
   return {
    id:'player:'+(p.userId||p.id),
    kind:'player',userId:p.userId||null,
    name:record?.name||p.name||'Player',
    source:'participant',center,radius:.36,height:1.9,
    transform:translationMatrix(center),
    patches:[],snowHits:0,
    distance:p.distance??null,direction:p.direction||null,
   };
  });
}

// Manual links (chosen in the UI) win; otherwise a detected person near a
// player's beacon is that player, but only when the match is unambiguous. A
// person near two phones, or two people equally near one phone, gets no account
// attached — the caller then refuses to score a hit on them. Each account is
// linked to at most one target. `target.previousUserId` carries last frame's
// link and only lowers the margin slightly, so a link does not flicker at the
// edge of the margin.
export function associateTargets(targets,participants=[],roster=[],links={}){
 const people=new Map(roster.map(p=>[p.userId,p]));
 const allowed=id=>!roster.length||people.has(id);
 const markers=participantTargets(participants,roster).filter(m=>m.userId);
 const taken=new Set();
 const out=targets.map(target=>{
  const manual=links[target.id];
  if(manual&&allowed(manual)&&!taken.has(manual)){
   taken.add(manual);
   return {...target,userId:manual,name:people.get(manual)?.name??target.name,linked:'manual'};
  }
  return target;
 });
 const candidates=[];
 for(let index=0;index<targets.length;index++){
  const target=targets[index];
  if(out[index].userId||target.kind!=='person')continue;
  const gaps=markers.map(m=>({m,d:distance(m.center,target.center)}));
  for(const gap of gaps){
   if(gap.d>associateDistance)continue;
   const otherMarker=Math.min(...gaps.filter(o=>o.m.userId!==gap.m.userId).map(o=>o.d),Infinity);
   let otherPerson=Infinity;
   for(const other of targets){
    if(other===target||other.kind!=='person')continue;
    otherPerson=Math.min(otherPerson,distance(gap.m.center,other.center));
   }
   const margin=target.previousUserId===gap.m.userId?keepMargin:linkMargin;
   if(otherMarker-gap.d<margin||otherPerson-gap.d<margin)continue;
   candidates.push({index,userId:gap.m.userId,marker:gap.m,d:gap.d});
  }
 }
 candidates.sort((a,b)=>a.d-b.d);
 const assigned=new Map();
 for(const candidate of candidates){
  if(taken.has(candidate.userId)||assigned.has(candidate.index))continue;
  taken.add(candidate.userId);
  assigned.set(candidate.index,candidate);
 }
 return out.map((target,index)=>{
  const pick=assigned.get(index);
  if(!pick)return target;
  return {...target,userId:pick.userId,name:people.get(pick.userId)?.name??pick.marker.name,linked:'proximity'};
 });
}

// Moves one snow patch from the beacon onto the detected person. The new id
// carries the beacon patch's id, so migrating the same beacon again on a later
// frame is a no-op instead of painting the same snow over and over.
function migratePatch(target,source,patch){
 if(!patch||!Array.isArray(patch.local))return target;
 const id=`${target.id}|${patch.id}`;
 const patches=target.patches||[];
 if(patches.some(existing=>existing.id===id))return target;
 const local=transformPoint(invertRigid(target.transform||translationMatrix(target.center)),patchWorldPoint(source,patch));
 const next=patches.length>=maxSnowPatches?patches:[...patches,{...patch,id,local}];
 return {
  ...target,
  patches:next,
  snowHits:Math.max(target.snowHits??0,next.length),
 };
}

// A detected person linked to a connected player replaces that player's beacon:
// keeping both would show two nameplates, two hit capsules and two score paths
// for one person. Snow already on the beacon moves onto the person once.
export function dropShadowBeacons(targets=[]){
 const people=new Map();
 for(const target of targets)if(target&&target.kind!=='player'&&target.userId&&!people.has(target.userId))people.set(target.userId,target);
 const out=[];
 for(const target of targets){
  if(target.kind==='player'&&target.userId&&people.has(target.userId)){
   const person=people.get(target.userId);
   let next=person;
   for(const patch of target.patches||[])next=migratePatch(next,target,patch);
   next={...next,snowHits:Math.max(next.snowHits??0,target.snowHits??0),snowTotal:Math.max(next.snowTotal??0,target.snowTotal??0)};
   people.set(target.userId,next);
   const at=out.findIndex(entry=>entry.id===person.id);
   if(at>=0)out[at]=next;
   continue;
  }
  out.push(target);
 }
 return out;
}

// Previous frame targets indexed by id and by every id they absorbed, plus
// recently vanished targets so snow comes back if a target reappears.
function priorIndex(previous=[],retired=[]){
 const index=new Map();
 const add=(target,force)=>{
  if(!target?.id)return;
  if(force||!index.has(target.id))index.set(target.id,target);
  for(const alias of target.aliases||[])if(!index.has(alias))index.set(alias,target);
 };
 for(const target of retired)add(target,false);
 for(const target of previous)add(target,true);
 return index;
}

function carryPatches(old,target){
 const own=target.patches||[];
 if(own.length)return own;
 const from=old?.patches||[];
 if(!old||old.id===target.id)return from;
 return from.map(patch=>({...patch,id:String(patch.id).replace(old.id,target.id)}));
}

// Remember targets that disappeared so their snow survives a brief tracking
// loss or a peer dropping for a moment.
export function updateRetired({previous=[],retired=[],merged=[],now=Date.now(),maxAgeMs=6000}){
 const live=new Set(merged.map(target=>target.id));
 for(const target of merged)for(const alias of target.aliases||[])live.add(alias);
 const next=new Map();
 for(const target of retired){
  if(!target?.id||live.has(target.id))continue;
  if(now-(target.retiredAt??now)>maxAgeMs)continue;
  next.set(target.id,target);
 }
 for(const target of previous){
  if(!target?.id||live.has(target.id))continue;
  next.set(target.id,{...target,retiredAt:now});
 }
 return [...next.values()];
}

// Combine one frame of native observations with previously known targets, shared
// anchors, snow patches and player beacons. Keeps snow, lives and names across
// frames, including while a target is only visible to the other phone. Player
// links are decided afresh every frame from where the players really are (see
// associateTargets), never carried over from an earlier frame.
export function mergeRealTargets({
 previous=[],retired=[],observed=[],shared=[],sharedPatches=[],
 participants=[],roster=[],links={},
}){
 const prior=priorIndex(previous,retired);
 const kept=observed.map(obs=>{
  const old=prior.get(obs.id);
  return {
   ...obs,
   name:obs.name||(obs.kind==='person'?'Person':'Object'),
   // No account is attached here: association runs below against this frame's
   // participants, and an unlinked person must not keep an old name or link.
   userId:null,
   previousUserId:old?.userId??null,
   life:obs.life??old?.life??maxLife,
   patches:old?carryPatches(old,{...obs,patches:[]}):[],
   snowHits:Math.max(obs.snowHits??0,old?.snowHits??0),
   aliases:old&&old.id!==obs.id?[...new Set([...(old.aliases||[]),old.id])].filter(alias=>alias!==obs.id):(old?.aliases||[]),
   transform:obs.transform||translationMatrix(obs.center),
  };
 });
 const reconciled=reconcileTargets(kept,shared);
 const beacons=participantTargets(participants,roster).map(beacon=>{
  const old=prior.get(beacon.id);
  if(!old)return beacon;
  return {
   ...beacon,
   patches:carryPatches(old,beacon),
   snowHits:Math.max(old.snowHits??0,0),
   life:old.life??maxLife,
  };
 });
 const linked=dropShadowBeacons(associateTargets([...reconciled,...beacons],participants,roster,links));
 const restored=linked.map(target=>{
  const old=prior.get(target.id);
  if(!old)return target;
  const generic=!target.name||target.name===(target.kind==='person'?'Person':'Object');
  return {
   ...target,
   patches:carryPatches(old,target),
   snowHits:Math.max(target.snowHits??0,old.snowHits??0),
   aliases:[...new Set([...(old.aliases||[]),...(target.aliases||[])])].filter(alias=>alias!==target.id),
   userId:target.userId??null,
   // An unlinked person is a generic Person again, not last frame's player name.
   name:target.kind==='person'?target.name||'Person':(generic?old.name||target.name:target.name),
   life:target.life??old.life??maxLife,
  };
 });
 return reconcileSnow(restored,sharedPatches).map(withoutLinkHint);
}

function withoutLinkHint(target){
 if(!target||!('previousUserId' in target))return target;
 const copy={...target};
 delete copy.previousUserId;
 return copy;
}

// Scene rows the native renderer draws: the people in view (collision capsules)
// and the snow patches on them. Snow from this phone and snow received from
// peers are both drawn; duplicate patch ids are dropped.
export function renderRows(targets=[]){
 return targets.map(target=>{
  const seen=new Set(), patches=[];
  for(const patch of [...(target.patches||[]),...(target.remotePatches||[])]){
   if(!patch?.id||seen.has(patch.id)||!Array.isArray(patch.local))continue;
   seen.add(patch.id);
   patches.push({id:patch.id,local:patch.local,radius:patch.radius??patchRadius});
  }
  return {
   id:target.id,
   center:target.center,
   radius:target.radius??defaultTargetRadius,
   height:target.height??defaultTargetHeight,
   aliases:target.aliases||[],
   patches,
  };
 });
}

// A ball in flight with its current velocity (gravity included at this instant)
// so the native scene can keep it moving smoothly between sync frames.
export function ballRow(ball){
 const velocity=ball.origin&&ball.velocity?ballVelocity(ball,ball.age||0):(ball.velocity||[0,0,0]);
 return {id:ball.id,position:ball.position,velocity,radius:ball.radius??ballRadius,kind:ball.kind??'snow'};
}

// --- Scoring through the shared Classic engine -------------------------------

// Server action names understood by snow_room (same mapping as SnowOnline).
export function hitAction(kind='snow',fromAbove=false){
 return (fromAbove?'lob':'hit')+(kind&&kind!=='snow'?'_'+kind:'');
}

export function targetLife(target,life={}){
 return life[target.id]??target.life??maxLife;
}

// challenges[3] in snowball.js is "Land a perfect hit": the only Classic
// challenge reachable in Real mode, where a throw has one target, no shields
// and no gift. The others would stall the +40 bonus forever.
export const realChallenge=3;

// A solo (or local visual) hit: snow accumulation plus scoring, shields and
// challenges from the shared engine. Real mode has no shields, so passing an
// empty shield map means every hit lands.
export function applyHit({target,worldPoint,launch,fromAbove,streak=0,life={},challenge=realChallenge}){
 const snowed=addSnowPatch(target,worldPoint);
 const id=target.id;
 const health={...life};
 if(health[id]===undefined)health[id]=target.life??maxLife;
 const result=soloVolley([{userId:id,name:target.name||'Target'}],launch,streak,{},challenge,health,fromAbove);
 const remaining=result.life[id]??health[id];
 return {
  target:{...snowed,life:remaining},
  life:result.life,
  award:result.award,
  perHit:result.perHit,
  multiplier:result.multiplier,
  completed:result.completed,
  scored:result.scored.length>0,
  blocked:result.blocked>0,
  out:remaining===0,
  damaged:shotDamage(launch.kind),
  reward:snowReward(launch,streak),
 };
}

// The room's answer to a throw at a linked player. Only a hit the server
// accepted scores, vibrates and alerts the other phone — exactly once. A blocked
// hit (shield) or a failed request keeps the snow that was drawn and nothing
// else, so a rejected throw never buzzes or tells the other phone they were hit.
export function contactOutcome({next,target,kind='snow',label='Direct hit!'}){
 const player=next?.players?.find(p=>p.userId===target.userId);
 const accepted=next?.blocked===false&&next.accepted!==false&&Number.isFinite(next.award)&&next.award>0&&Number.isInteger(player?.life)&&player.life>=0;
 const award=next?.award??0;
 const out=player?.life===0;
 return {
  accepted,award,out,points:accepted?award:0,vibrate:accepted,
  alert:accepted?{userId:target.userId,kind}:null,
  message:!accepted&&!next?.blocked?'Hit not confirmed.':`${label}${next?.blocked?' · Blocked!':accepted?` +${award} pts`:''}${out?` ${target.name||'Target'} is out!`:''}`,
 };
}

// Whether a hit on a connected room player may be sent to snow_room, and why
// not. The server rejects throws from an out player and hits on an out rival,
// so check the same rules here before showing a misleading score.
export function roomHitCheck({target,room,phase='live'}){
 if(!room)return {send:false,local:true};
 if(phase==='countdown')return {send:false,reason:'Wait for the start.'};
 if(phase==='finished')return {send:false,reason:'The round is over.'};
 const me=room.players?.find(player=>player.userId===room.me);
 if(me&&me.life===0)return {send:false,reason:'You are out.'};
 if(!target?.userId||target.userId===room.me)return {send:false,local:true};
 const rival=room.players?.find(player=>player.userId===target.userId);
 if(!rival)return {send:false,reason:(target.name||'That player')+' left the room.'};
 if(rival.life===0)return {send:false,reason:(rival.name||target.name||'They')+' is already out.'};
 return {send:true,userId:target.userId};
}

// --- Screen projection for the web overlay ----------------------------------

export function projectPoint(matrix,point,size){
 const [x,y,z]=point;
 const cx=matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12];
 const cy=matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13];
 const cz=matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14];
 const cw=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
 if(cw<=.001)return null;
 const ndcX=cx/cw,ndcY=cy/cw,ndcZ=cz/cw;
 if(ndcZ<-1||ndcZ>1)return null;
 return {
  x:(ndcX+1)/2*size.width,
  y:(1-(ndcY+1)/2)*size.height,
  ndc:[ndcX,ndcY,ndcZ],
  onScreen:Math.abs(ndcX)<=1&&Math.abs(ndcY)<=1,
 };
}

// Clamped screen position and angle for an off-screen player chip.
export function edgeIndicator(matrix,point,size,margin=46){
 const [x,y,z]=point;
 let cx=matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12];
 let cy=matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13];
 let cw=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];
 if(cw<=.001){cx=-cx;cy=-cy;cw=-cw;if(cw<=.001)cw=.001;}
 let dx=cx/cw,dy=cy/cw;
 const angle=Math.atan2(-dy,dx);
 const inside=Math.abs(dx)<=.94&&Math.abs(dy)<=.94;
 if(!inside){
  const scale=1/Math.max(Math.abs(dx),Math.abs(dy),1e-6);
  dx*=scale*.94;dy*=scale*.94;
 }
 const x2=size.width/2+dx*size.width/2;
 const y2=size.height/2-dy*size.height/2;
 return {
  x:x2,y:y2,angle,onScreen:inside,
  marginX:Math.min(size.width-margin,Math.max(margin,x2)),
  marginY:Math.min(size.height-margin,Math.max(margin,y2)),
 };
}

export {maxChargeMs,maxLife,shotDamage,snowReward,snowPower};
