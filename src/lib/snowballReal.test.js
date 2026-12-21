import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {snowPower,maxLife,shotDamage} from './snowball.js';
import {
 cameraBasis,crosshairRay,aimPoint,launchThrow,throwFlightTime,ballisticVelocity,ballPosition,makeBall,simulateThrow,
 aimTrajectory,stepProjectile,transformPoint,invertRigid,translationMatrix,addSnowPatch,patchWorldPoint,snowCount,
 reconcileSnow,reconcileTargets,participantTargets,associateTargets,dropShadowBeacons,mergeRealTargets,updateRetired,
 renderRows,ballRow,applyHit,hitAction,roomHitCheck,targetLife,projectPoint,edgeIndicator,maxSnowPatches,gravity,
 realChallenge,contactOutcome,distance,add,sub,mul,dot,length,unit,makeSplat,capSplats,splatRadius,maxSplats,
 ballRadius,iceBallScale,
 fallbackAimDistance,minAimDistance,maxAimDistance,minFlightSeconds,maxFlightTime,
} from './snowballReal.js';

const fixture=JSON.parse(readFileSync(`${process.cwd()}/tests/fixtures/snowball-real-frames.json`,'utf8'));
const basis=cameraBasis(fixture.camera);
const snow=snowPower(300),ice=snowPower(1500),perfect=snowPower(2600);
const CENTRE={x:fixture.size.width/2,y:fixture.size.height/2};

// A camera pose the way ARKit reports camera.transform: columns are right, up and
// back (the camera looks down -Z), orthonormal and right-handed. `yaw` turns the
// phone to the right, `pitch` tilts it down; both in radians.
function posedCamera({yaw=0,pitch=0,position=[0,1.5,0]}={}){
 const sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);
 const forward=[sy*cp,-sp,-cy*cp];
 const right=[cy,0,sy];
 const back=mul(forward,-1);
 const up=[back[1]*right[2]-back[2]*right[1],back[2]*right[0]-back[0]*right[2],back[0]*right[1]-back[1]*right[0]];
 return [...right,0, ...up,0, ...back,0, ...position,1];
}
// What the native raycast returns for a camera: the point under the crosshair on a
// surface `d` metres away, with the normal facing back at the player.
function surfaceAt(camera,d,normal=null){
 const ray=crosshairRay(camera);
 const point=add(ray.origin,mul(ray.direction,d));
 return {point,normal:normal||mul(ray.direction,-1),source:'surface'};
}
const apexY=trajectory=>trajectory.reduce((top,point)=>Math.max(top,point[1]),-Infinity);

describe('real snowball camera, crosshair and targets',()=>{
 it('reads the camera orientation so the crosshair is the direction the phone points',()=>{
  expect(basis.position).toEqual([0,1.5,0]);
  expect(basis.forward.map(Math.abs)).toEqual([0,0,1]);
  expect(basis.forward[2]).toBeLessThan(0);
  expect(basis.up).toEqual([0,1,0]);
  const turned=cameraBasis([0,0,1,0, 0,1,0,0, -1,0,0,0, 4,1.4,2,1]);
  expect(turned.forward[0]).toBeCloseTo(1,5);
  expect(turned.right[0]).toBeCloseTo(0,5);
 });

 it('inverts a rigid transform exactly, including rotation',()=>{
  const s=Math.SQRT1_2;
  const m=[s,0,s,0, 0,1,0,0, -s,0,s,0, 1,2,3,1];
  const back=transformPoint(invertRigid(m),transformPoint(m,[.4,-.7,2.1]));
  expect(back[0]).toBeCloseTo(.4,5);
  expect(back[1]).toBeCloseTo(-.7,5);
  expect(back[2]).toBeCloseTo(2.1,5);
 });

 it('puts targets from native frames on screen and marks the ones off screen',()=>{
  for(const check of fixture.project){
   const screen=projectPoint(fixture.projection,check.point,fixture.size);
   expect(Math.round(screen.x)).toBe(check.x);
   expect(Math.round(screen.y)).toBe(check.y);
   expect(screen.onScreen).toBe(check.onScreen);
  }
  expect(projectPoint(fixture.projection,[0,1.4,2],fixture.size)).toBeNull();
 });

 it('clamps an off-screen player chip to the edge and points toward them',()=>{
  const chip=edgeIndicator(fixture.projection,[1.1,1.3,-3],fixture.size);
  expect(chip.onScreen).toBe(false);
  expect(chip.marginX).toBeLessThanOrEqual(fixture.size.width-46);
  expect(chip.marginX).toBeGreaterThan(fixture.size.width/2);
  const behind=edgeIndicator(fixture.projection,[0,1.4,2],fixture.size);
  expect(behind.onScreen).toBe(false);
  expect(Number.isFinite(behind.angle)).toBe(true);
 });
});

describe('aiming: the crosshair decides where the snowball goes',()=>{
 const poses=[{yaw:0,pitch:0},{yaw:.6,pitch:-.3},{yaw:-1.1,pitch:.2},{yaw:.25,pitch:.55}];

 it('aims along the camera forward vector (the screen centre) for any pose',()=>{
  for(const pose of poses){
   const camera=posedCamera({...pose,position:[.4,1.3,-.2]});
   const ray=crosshairRay(camera);
   expect(length(ray.direction)).toBeCloseTo(1,6);
   expect(distance(ray.origin,[.4,1.3,-.2])).toBeLessThan(1e-6);
   // The crosshair ray agrees with the camera basis the frame carries.
   const b=cameraBasis(camera);
   expect(dot(ray.direction,b.forward)).toBeCloseTo(1,6);
   expect(dot(ray.direction,b.up)).toBeCloseTo(0,6);
   expect(dot(ray.direction,b.right)).toBeCloseTo(0,6);
   if(pose.yaw===0&&pose.pitch===0)expect(ray.direction[2]).toBeCloseTo(-1,6);
  }
 });

 it('uses the surface point the native raycast found under the crosshair',()=>{
  for(const pose of poses){
   for(const d of [1.2,2.5,4.2]){
    const camera=posedCamera(pose);
    const surface=surfaceAt(camera,d);
    const aim=aimPoint({camera,surface});
    expect(distance(aim.point,surface.point)).toBeLessThan(1e-6);
    expect(aim.distance).toBeCloseTo(d,5);
    expect(aim.source).toBe('surface');
   }
  }
 });

 it('snaps an off-axis surface reading back onto the crosshair ray',()=>{
  const camera=posedCamera({yaw:.3,pitch:-.2});
  const ray=crosshairRay(camera);
  const onRay=add(ray.origin,mul(ray.direction,3));
  const off=add(onRay,[.35,.2,0]);
  const aim=aimPoint({camera,surface:{point:off,normal:mul(ray.direction,-1),source:'surface'}});
  // The aim sits exactly on the ray, at the distance the reading projects to.
  expect(distance(aim.point,add(ray.origin,mul(ray.direction,aim.distance)))).toBeLessThan(1e-6);
  expect(aim.distance).toBeGreaterThan(2.5);
  expect(aim.distance).toBeLessThan(3.5);
  expect(dot(unit(sub(aim.point,ray.origin)),ray.direction)).toBeCloseTo(1,6);
 });

 it('falls straight ahead when there is no usable surface reading',()=>{
  const camera=posedCamera({yaw:.4,pitch:-.1});
  const ray=crosshairRay(camera);
  for(const surface of [null,undefined,{point:[NaN,0,0]},{point:[0,1.5,5]}]){
   const aim=aimPoint({camera,surface});
   expect(aim.source).toBe('ray');
   expect(aim.distance).toBeCloseTo(fallbackAimDistance,6);
   expect(distance(aim.point,add(ray.origin,mul(ray.direction,fallbackAimDistance)))).toBeLessThan(1e-6);
  }
 });

 it('clamps the aim distance to what a throw can reach',()=>{
  const camera=posedCamera();
  const near=aimPoint({camera,surface:surfaceAt(camera,.1)});
  expect(near.distance).toBeCloseTo(minAimDistance,6);
  const far=aimPoint({camera,surface:surfaceAt(camera,60)});
  expect(far.distance).toBeCloseTo(maxAimDistance,6);
  expect(distance(far.point,add([0,1.5,0],mul(crosshairRay(camera).direction,maxAimDistance)))).toBeLessThan(1e-5);
 });

 it('keeps the snow on the side of the surface the player can see',()=>{
  const camera=posedCamera();
  const ray=crosshairRay(camera);
  const flipped=aimPoint({camera,surface:{point:add(ray.origin,mul(ray.direction,2)),normal:ray.direction,source:'surface'}});
  expect(dot(flipped.normal,ray.direction)).toBeLessThan(-.99);
 });

 it('lands the recorded aims exactly where the fixture expects',()=>{
  for(const test of fixture.aims){
   const shot=simulateThrow({camera:fixture.camera,surface:test.surface,heldMs:300});
   expect(shot.hit,test.name).toBeNull();
   expect(shot.surfaceHit.point.every((v,i)=>Math.abs(v-test.expect[i])<1e-6),test.name).toBe(true);
  }
 });

 it('uses the classic snowPower charge tiers for the ball kind',()=>{
  const camera=posedCamera();
  const launch=launchThrow({camera,surface:{point:[0,1.5,-3],normal:[0,0,1],source:'surface'},heldMs:1500});
  expect(launch.power).toEqual(snowPower(1500));
  expect(launch.power.charge).toBeGreaterThan(snowPower(0).charge);
  expect(launch.velocity.every(Number.isFinite)).toBe(true);
 });
});

describe('throws travel exactly to the aim point with a predictable arc',()=>{
 it('passes the ball through the aim point for every aim, distance and charge',()=>{
  for(const pose of [{yaw:0,pitch:0},{yaw:.6,pitch:-.3},{yaw:-1.1,pitch:.2},{yaw:.25,pitch:.55}]){
   for(const d of [.9,2,3.5,8]){
    const camera=posedCamera(pose);
    const surface=surfaceAt(camera,d);
    for(const heldMs of [0,300,1500,2600,4000]){
     const shot=simulateThrow({camera,surface,heldMs});
     const aim=shot.launch.aim;
     const tag=`yaw ${pose.yaw} pitch ${pose.pitch} d ${d} held ${heldMs}`;
     expect(shot.hit,tag).toBeNull();
     expect(distance(shot.impact,aim),tag).toBeLessThan(1e-9);
     expect(distance(shot.surfaceHit.point,aim),tag).toBeLessThan(1e-9);
     // The solved launch velocity really is the ballistic solution.
     const predicted=ballPosition({origin:shot.launch.origin,velocity:shot.launch.velocity},shot.launch.flight);
     expect(distance(predicted,aim),tag).toBeLessThan(1e-9);
     // And the ball arrives in front of the camera.
     const b=cameraBasis(camera);
     expect(dot(sub(aim,b.position),b.forward),tag).toBeGreaterThan(0);
    }
   }
  }
 });

 it('regression: no fixed lift or drag steering pushes the throw off the aim point',()=>{
  // The old engine added a fixed upward "lift" and dragged the ball sideways from
  // the finger's horizontal travel, so a throw aimed at a point on a wall landed
  // above and beside it. Every aim now lands on the point under the crosshair.
  for(const pose of [{yaw:.5,pitch:-.25},{yaw:-.7,pitch:-.4},{yaw:0,pitch:.35}]){
   const camera=posedCamera(pose);
   for(const d of [1.5,3,5]){
    const surface=surfaceAt(camera,d);
    const shot=simulateThrow({camera,surface,heldMs:300});
    expect(distance(shot.impact,surface.point)).toBeLessThan(1e-9);
    expect(Math.abs(shot.impact[1]-surface.point[1])).toBeLessThan(1e-9);
    expect(shot.launch.velocity.every(Number.isFinite)).toBe(true);
   }
  }
 });

 it('charge changes the arc and the ball kind, never the landing point',()=>{
  const camera=posedCamera();
  const surface={point:[0,1.5,-6],normal:[0,0,1],source:'surface'};
  const soft=simulateThrow({camera,surface,heldMs:0});
  const gold=simulateThrow({camera,surface,heldMs:2600});
  expect(soft.power.kind).toBe('snow');
  expect(gold.power.kind).toBe('perfect');
  expect(distance(soft.impact,surface.point)).toBeLessThan(1e-9);
  expect(distance(gold.impact,surface.point)).toBeLessThan(1e-9);
  // A charged throw is faster and flatter: it gets there sooner and arcs less.
  expect(gold.launch.flight).toBeLessThan(soft.launch.flight);
  expect(apexY(gold.trajectory)).toBeLessThan(apexY(soft.trajectory));
  expect(throwFlightTime({distance:6,charge:1})).toBeLessThan(throwFlightTime({distance:6,charge:0}));
  // Flight time is bounded however far or near the aim is.
  expect(throwFlightTime({distance:100,charge:0})).toBe(maxFlightTime);
  expect(throwFlightTime({distance:.01,charge:1})).toBe(minFlightSeconds);
 });

 it('throws a small ball that turns into ice while the player holds',()=>{
  const camera=posedCamera();
  const wall={point:[0,1.5,-3],normal:[0,0,1],source:'surface'};
  const soft=makeBall({camera,surface:wall,heldMs:0});
  const cold=makeBall({camera,surface:wall,heldMs:1500});
  const gold=makeBall({camera,surface:wall,heldMs:2600});
  // Holding past a second changes the throw to ice; past 2.4 s to gold ice.
  expect(soft.kind).toBe('snow');
  expect(cold.kind).toBe('ice');
  expect(gold.kind).toBe('perfect');
  // A quick tap is a small snowball; an ice ball is a little bigger, both far
  // smaller than the old 0.098 m / 0.158 m radius that filled the view at release.
  expect(soft.radius).toBe(ballRadius);
  expect(cold.radius).toBeCloseTo(ballRadius*iceBallScale,6);
  expect(gold.radius).toBeCloseTo(ballRadius*iceBallScale,6);
  expect(soft.radius).toBeCloseTo(.015,6);
  expect(cold.radius).toBeCloseTo(.018,6);
  // The ball leaves the camera a little ahead of the lens, not against it.
  expect(distance(soft.origin,cameraBasis(camera).position)).toBeCloseTo(.4,6);
  // The renderer is told the kind, so the ice ball in flight is tinted ice.
  expect(ballRow(soft).kind).toBe('snow');
  expect(ballRow(cold).kind).toBe('ice');
  expect(ballRow(gold).kind).toBe('perfect');
  expect(ballRow(cold).radius).toBeCloseTo(ballRadius*iceBallScale,6);
  // ICE still lands on the crosshair, it just gets there faster.
  const shot=simulateThrow({camera,surface:wall,heldMs:1500});
  expect(distance(shot.impact,wall.point)).toBeLessThan(1e-9);
  expect(shot.power.kind).toBe('ice');
 });

 it('solves the same velocity the closed-form ballistic equation gives',()=>{
  const origin=[0,1.5,0],target=[1,2.2,-3],flight=.4;
  const v=ballisticVelocity({origin,target,flight});
  expect(v[0]).toBeCloseTo(1/flight,6);
  expect(v[1]).toBeCloseTo(.7/flight-.5*gravity*flight,6);
  expect(v[2]).toBeCloseTo(-3/flight,6);
  expect(distance(ballPosition({origin,velocity:v},flight),target)).toBeLessThan(1e-9);
  // The same curve at any frame rate: stepping in small and large steps agrees.
  const camera=posedCamera();
  const fine=makeBall({camera,heldMs:200,surface:{point:[0,1.5,-3],normal:[0,0,1],source:'surface'}});
  const coarse={...fine,position:fine.origin,age:0};
  for(let i=0;i<60;i++)stepProjectile(fine,1/60);
  for(let i=0;i<10;i++)stepProjectile(coarse,1/10);
  expect(distance(fine.position,coarse.position)).toBeLessThan(1e-6);
  expect(fine.age).toBeCloseTo(coarse.age,9);
  expect(gravity).toBeLessThan(0);
 });
});


describe('aim preview, people in the way and surface snow',()=>{
 it('draws the aim guide on the exact flight curve, ending on the crosshair',()=>{
  const camera=posedCamera({yaw:.2,pitch:-.1});
  const surface=surfaceAt(camera,3.4);
  const shot=simulateThrow({camera,surface,heldMs:900});
  const guide=aimTrajectory({camera,surface,heldMs:900,steps:16});
  expect(guide.points.length).toBe(16);
  expect(distance(guide.points[0],shot.trajectory[0])).toBeLessThan(1e-9);
  expect(distance(guide.points[guide.points.length-1],shot.impact)).toBeLessThan(1e-9);
  for(let i=0;i<guide.points.length;i++){
   const t=guide.flight*i/(guide.points.length-1);
   expect(distance(guide.points[i],ballPosition({origin:shot.launch.origin,velocity:shot.launch.velocity},t))).toBeLessThan(1e-6);
  }
  // On an upright camera at the origin the aim point projects to the exact screen
  // centre, so the last guide dot sits under the crosshair.
  const upright=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const straight=simulateThrow({camera:upright,surface:{point:[0,0,-3],normal:[0,0,1],source:'surface'},heldMs:300});
  const onScreen=projectPoint(fixture.projection,straight.impact,fixture.size);
  expect(onScreen.x).toBeCloseTo(CENTRE.x,3);
  expect(onScreen.y).toBeCloseTo(CENTRE.y,3);
 });

 it('hits a person on the way to the aim point and not one behind it',()=>{
  const camera=posedCamera();
  const ray=crosshairRay(camera);
  const onRay=d=>add(ray.origin,mul(ray.direction,d));
  const personAt=(d,id='p')=>({id,kind:'person',center:onRay(d),radius:.36,height:1.6});
  const far=simulateThrow({camera,surface:{point:onRay(4),normal:[0,0,1],source:'surface'},targets:[personAt(2)],heldMs:300});
  expect(far.hit?.id).toBe('p');
  // The ball stops on the front of the capsule, before the person's centre.
  expect(distance(far.impact,onRay(2))).toBeLessThan(.36+.13+.02);
  expect(dot(sub(far.impact,ray.origin),ray.direction)).toBeLessThan(2);
  // Aiming in front of the person: the ball has already landed, so they are safe.
  const near=simulateThrow({camera,surface:{point:onRay(1.5),normal:[0,0,1],source:'surface'},targets:[personAt(3)],heldMs:300});
  expect(near.hit).toBeNull();
  expect(distance(near.impact,onRay(1.5))).toBeLessThan(1e-9);
  // A person off to the side is not hit by a throw at the wall behind them.
  const aside={...personAt(2),center:add(onRay(2),[1.5,0,0])};
  const missed=simulateThrow({camera,surface:{point:onRay(4),normal:[0,0,1],source:'surface'},targets:[aside],heldMs:300});
  expect(missed.hit).toBeNull();
  expect(distance(missed.impact,onRay(4))).toBeLessThan(1e-9);
 });

 it('pins a splat at the aim point, a little proud of the surface',()=>{
  const splat=makeSplat({id:'s1',point:[0,1.5,-3],normal:[0,0,1],radius:.12});
  expect(splat.id).toBe('s1');
  expect(splat.normal).toEqual([0,0,1]);
  expect(splat.position[0]).toBe(0);
  expect(splat.position[1]).toBe(1.5);
  expect(splat.position[2]).toBeCloseTo(-3+.12*.15,6);
  // A floor splat lifts straight up along its normal.
  const floor=makeSplat({id:'s2',point:[1,.2,-2],normal:[0,1,0]});
  expect(floor.position[0]).toBe(1);
  expect(floor.position[1]).toBeGreaterThan(.2);
  expect(floor.normal).toEqual([0,1,0]);
 });

 it('normalises a wild normal and falls back to up',()=>{
  const splat=makeSplat({id:'s3',point:[0,0,0],normal:[0,0,7],radius:splatRadius});
  expect(splat.normal[2]).toBeCloseTo(1,6);
  expect(splat.radius).toBe(splatRadius);
  expect(makeSplat({id:'s4',point:[0,0,0],normal:[0,0,0]}).normal).toEqual([0,1,0]);
  expect(makeSplat({id:'s5',point:[0,0,0],normal:null}).normal).toEqual([0,1,0]);
 });

 it('caps the snow splat list, dropping the oldest first',()=>{
  const splats=Array.from({length:maxSplats+5},(_,i)=>({id:`s${i}`}));
  const kept=capSplats(splats);
  expect(kept.length).toBe(maxSplats);
  expect(kept[0].id).toBe('s5');
  expect(kept[kept.length-1].id).toBe(`s${maxSplats+4}`);
  expect(capSplats(splats.slice(0,3))).toHaveLength(3);
 });

 it('a finished throw on a wall yields one splat at the crosshair',()=>{
  const camera=posedCamera({yaw:.15,pitch:-.1});
  const surface=surfaceAt(camera,2.6);
  const shot=simulateThrow({camera,surface,heldMs:1200});
  expect(shot.hit).toBeNull();
  const splat=makeSplat({id:'s9',point:shot.surfaceHit.point,normal:shot.surfaceHit.normal});
  expect(distance(splat.position,shot.impact)).toBeCloseTo(splatRadius*.15,6);
  expect(dot(splat.normal,sub(surface.point,cameraBasis(camera).position))).toBeLessThan(0);
  expect(shot.surfaceHit.source).toBe('surface');
 });
});


describe('snow builds up on targets',()=>{
 const target=fixture.targets[0];
 it('stores a patch in the target frame so it follows the target when it moves',()=>{
  const hit=addSnowPatch(target,[-.25,1.4,-2.7]);
  expect(hit.snowHits).toBe(1);
  expect(snowCount(hit)).toBe(1);
  const world=patchWorldPoint(hit,hit.patches[0]);
  expect(world[0]).toBeCloseTo(-.25,5);
  expect(world[1]).toBeCloseTo(1.4,5);
  expect(world[2]).toBeCloseTo(-2.7,5);
  const moved={...hit,center:[1.75,1.1,-3],transform:translationMatrix([1.75,1.1,-3])};
  const after=patchWorldPoint(moved,moved.patches[0]);
  expect(after[0]).toBeCloseTo(world[0]+2,5);
  expect(after[2]).toBeCloseTo(world[2],5);
  expect(moved.patches[0].local).toEqual(hit.patches[0].local);
 });

 it('caps the patches on one target so the scene stays light',()=>{
  let snowed=target;
  for(let i=0;i<maxSnowPatches+8;i++)snowed=addSnowPatch(snowed,[-.25+i*.01,1.1,-2.9]);
  expect(snowed.patches.length).toBe(maxSnowPatches);
  expect(snowed.snowHits).toBe(maxSnowPatches+8);
 });

 it('counts patches thrown by other phones without double counting its own',()=>{
  const mine=addSnowPatch(target,[-.25,1.4,-2.7]);
  const shared=[
   {id:mine.patches[0].id,targetId:target.id,position:[-.25,1.4,-2.7]},
   {id:`${target.id}|9`,targetId:target.id,position:[.1,1.2,-2.8]},
   {id:'someone-else|1',targetId:'other',position:[0,0,0]},
  ];
  const [merged]=reconcileSnow([mine],shared);
  expect(merged.patches.length).toBe(1);
  expect(merged.remotePatches.length).toBe(1);
  expect(merged.remotePatches[0].id).toBe(`${target.id}|9`);
  expect(merged.snowTotal).toBe(2);
 });
});

describe('targets and players shared between phones',()=>{
 it('converges two phones that both detected the same person on one target',()=>{
  const mine={id:'zzz-local',kind:'person',center:[-.3,1.1,-3],radius:.36,height:1.6,patches:[{id:'zzz-local|1',local:[0,0,0],radius:.1}],snowHits:1};
  const theirs={id:'aaa-remote',kind:'person',center:[-.35,1.1,-3.05],radius:.36,height:1.6};
  const [won]=reconcileTargets([mine],[theirs]);
  expect(won.id).toBe('aaa-remote');
  expect(won.shared).toBe(true);
  expect(won.patches[0].id).toBe('aaa-remote|1');
  // The phone that already owns the canonical anchor ignores the duplicate.
  const other=reconcileTargets([{...theirs,patches:[],snowHits:0}],[mine]);
  expect(other.map(t=>t.id)).toEqual(['aaa-remote']);
 });

 it('keeps a target only the other phone can see',()=>{
  const far={id:'remote-only',kind:'object',center:[4,1,-6],radius:.3,height:1};
  const merged=reconcileTargets([fixture.targets[0]],[far]);
  expect(merged.map(t=>t.id)).toEqual(['person-1','remote-only']);
  expect(merged[1].source).toBe('shared');
 });

 it('never links a target only the other phone sees to that phone owner',()=>{
  const roster=[{userId:'u-a',name:'Ada'},{userId:'u-b',name:'Bo'}];
  const participants=[{id:'peer',userId:'u-b',position:[0,1.2,-2]}];
  const far={id:'remote-only',kind:'person',center:[4,1.1,-6],radius:.36,height:1.6,userId:'u-b'};
  const merged=mergeRealTargets({observed:[],shared:[far],participants,roster});
  const remote=merged.find(t=>t.id==='remote-only');
  expect(remote.userId??null).toBeNull();
  // The beacon is still the player, not the stranger that phone can see.
  expect(merged.find(t=>t.id==='player:u-b')?.userId).toBe('u-b');
 });
});

describe('players in the room',()=>{
 const roster=[{userId:'u-a',name:'Ada'},{userId:'u-b',name:'Bo'}];

 it('shows every connected player as a beacon, but only roster accounts',()=>{
  const participants=[
   {id:'me',userId:'u-a',isLocal:true,position:[0,0,0]},
   {id:'peer',userId:'u-b',position:[.8,1.3,-2],distance:2.1,direction:[.3,0,-.9]},
   {id:'stranger',userId:'u-x',position:[3,0,1]},
  ];
  const beacons=participantTargets(participants,roster);
  expect(beacons.length).toBe(1);
  expect(beacons[0].userId).toBe('u-b');
  expect(beacons[0].name).toBe('Bo');
  expect(beacons[0].id).toBe('player:u-b');
  // The ARKit participant anchor is the peer's phone, already at chest height.
  expect(beacons[0].center).toEqual([.8,1.3,-2]);
  expect(beacons[0].distance).toBe(2.1);
  expect(participantTargets([{id:'low',userId:'u-b',position:[0,-.1,-2]}],roster)[0].center[1]).toBe(-.1);
  expect(participantTargets([{id:'high',userId:'u-b',position:[0,2.6,-2]}],roster)[0].center[1]).toBe(2.6);
 });

 it('links a detected person to the nearby player and never to two targets',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.3,1.2,-3]}];
  const person=fixture.targets[0];
  const second={...person,id:'person-2',center:[1.4,1.1,-2.8]};
  const linked=associateTargets([person,second],participants,roster,{});
  expect(linked[0].userId).toBe('u-b');
  expect(linked[0].linked).toBe('proximity');
  expect(linked[1].userId??null).toBeNull();
 });

 it('never links a person standing between two phones',()=>{
  const participants=[
   {id:'a',userId:'u-a',position:[-.5,1.2,-3]},
   {id:'b',userId:'u-b',position:[.5,1.2,-3]},
  ];
  const between={id:'person-1',kind:'person',center:[0,1.1,-3],radius:.36,height:1.6};
  const none=associateTargets([between],participants,roster,{});
  expect(none[0].userId??null).toBeNull();
  const merged=mergeRealTargets({observed:[between],participants,roster});
  expect(merged.find(t=>t.id==='person-1').userId??null).toBeNull();
  // Every player is still visible as their own beacon instead.
  expect(merged.filter(t=>t.kind==='player').map(t=>t.userId).sort()).toEqual(['u-a','u-b']);
  // Clearly closer to one phone: that player, unambiguously.
  const nearer=associateTargets([{...between,center:[-.45,1.1,-3]}],participants,roster,{});
  expect(nearer[0].userId).toBe('u-a');
 });

 it('never links a player when two people are equally close to their phone',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[0,1.2,-3]}];
  const one={id:'person-1',kind:'person',center:[.3,1.1,-3],radius:.36,height:1.6};
  const two={...one,id:'person-2',center:[-.3,1.1,-3]};
  const none=associateTargets([one,two],participants,roster,{});
  expect(none.map(t=>t.userId??null)).toEqual([null,null]);
  // One of them clearly holds the phone.
  const clear=associateTargets([one,{...two,center:[-.9,1.1,-3]}],participants,roster,{});
  expect(clear[0].userId).toBe('u-b');
  expect(clear[1].userId??null).toBeNull();
 });

 it('keeps an existing link across a small wobble but not a marginal new one',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.3,1.2,-3]}];
  const person={...fixture.targets[0],center:[-.25,1.1,-3]};
  const rival={...person,id:'person-2',center:[-.25,1.1,-2.564]};
  const fresh=associateTargets([person,rival],participants,roster,{});
  expect(fresh.map(t=>t.userId??null)).toEqual([null,null]);
  const kept=associateTargets([{...person,previousUserId:'u-b'},rival],participants,roster,{});
  expect(kept[0].userId).toBe('u-b');
  expect(kept[1].userId??null).toBeNull();
  // A link claimed for a different account is not kept on this thin margin.
  const other=associateTargets([{...person,previousUserId:'u-a'},rival],participants,roster,{});
  expect(other[0].userId??null).toBeNull();
 });

 it('drops a player link when the person walks away or becomes ambiguous',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.3,1.2,-3]}];
  const person=fixture.targets[0];
  const first=mergeRealTargets({observed:[person],participants,roster});
  expect(first.find(t=>t.id==='person-1').userId).toBe('u-b');
  // The person moves away from the phone: the link and the player name go.
  const away=mergeRealTargets({previous:first,observed:[{...person,center:[2.5,1.1,-3]}],participants,roster});
  const walked=away.find(t=>t.id==='person-1');
  expect(walked.userId??null).toBeNull();
  expect(walked.name).toBe('Person');
  // A second person steps in close: neither is identified.
  const crowded=mergeRealTargets({previous:first,observed:[person,{...person,id:'person-2',center:[-.15,1.1,-3]}],participants,roster});
  expect(crowded.find(t=>t.id==='person-1').userId??null).toBeNull();
  expect(crowded.find(t=>t.id==='person-2').userId??null).toBeNull();
  expect(crowded.some(t=>t.kind==='player'&&t.userId==='u-b')).toBe(true);
  expect(crowded.some(t=>'previousUserId' in t)).toBe(false);
 });

 it('moves snow from a beacon to the person once, not every frame',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.25,1.1,-3]}];
  const beacon=mergeRealTargets({observed:[],participants,roster})[0];
  const hit=applyHit({target:beacon,worldPoint:[-.25,1.4,-2.9],launch:snow,fromAbove:false}).target;
  let previous=[hit],retired=[];
  let merged=[];
  for(let i=0;i<5;i++){
   merged=mergeRealTargets({previous,retired,observed:[fixture.targets[0]],participants,roster});
   retired=updateRetired({previous,retired,merged,now:i*16});
   previous=merged;
  }
  expect(merged.map(t=>t.id)).toEqual(['person-1']);
  expect(merged[0].patches).toHaveLength(1);
  expect(merged[0].snowHits).toBe(1);
  expect(merged[0].patches[0].id).toBe('person-1|player:u-b|1');
 });

 it('replaces the beacon with the detected person so one player is one target',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.3,1.2,-3]}];
  const merged=mergeRealTargets({observed:[fixture.targets[0]],participants,roster});
  const person=merged.find(t=>t.id==='person-1');
  expect(person.userId).toBe('u-b');
  expect(person.name).toBe('Bo');
  expect(merged.some(t=>t.kind==='player')).toBe(false);
  // With nobody in front of the camera the beacon stands in for the player.
  const alone=mergeRealTargets({observed:[],participants,roster});
  expect(alone.map(t=>t.id)).toEqual(['player:u-b']);
  expect(dropShadowBeacons(alone).map(t=>t.id)).toEqual(['player:u-b']);
 });

 it('moves snow that was on the beacon onto the detected person',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.25,1.1,-3]}];
  const withBeacon=mergeRealTargets({observed:[],participants,roster});
  const hit=applyHit({target:withBeacon[0],worldPoint:[-.25,1.4,-2.9],launch:snow,fromAbove:false});
  const merged=mergeRealTargets({previous:[hit.target],observed:[fixture.targets[0]],participants,roster});
  expect(merged.map(t=>t.id)).toEqual(['person-1']);
  expect(merged[0].userId).toBe('u-b');
  expect(merged[0].patches.length).toBe(1);
  expect(merged[0].snowHits).toBe(1);
 });

 it('lets the household pick who a target is, and rejects accounts outside the room',()=>{
  const participants=[{id:'peer',userId:'u-b',position:[-.4,1.2,-3]}];
  const person={...fixture.targets[0],center:[3,1.1,-4]};
  const manual=associateTargets([person],participants,roster,{[person.id]:'u-a'});
  expect(manual[0].userId).toBe('u-a');
  expect(manual[0].name).toBe('Ada');
  expect(manual[0].linked).toBe('manual');
  const bad=associateTargets([person],participants,roster,{[person.id]:'u-zzz'});
  expect(bad[0].userId??null).toBeNull();
 });

 it('keeps snow and player links across frames of native observations',()=>{
  const hit=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false});
  const participants=[{id:'peer',userId:'u-b',position:[-.3,1.2,-3]}];
  const first=mergeRealTargets({observed:fixture.targets,shared:[],sharedPatches:[],links:{},participants,roster});
  const snowed=first.map(t=>t.id===hit.target.id?hit.target:t);
  const second=mergeRealTargets({previous:snowed,observed:fixture.targets,shared:[],sharedPatches:[],participants,roster,links:{}});
  const person=second.find(t=>t.id==='person-1');
  expect(person.patches.length).toBe(1);
  expect(person.snowHits).toBe(1);
  expect(person.name).toBe('Bo');
  expect(person.userId).toBe('u-b');
  expect(second.filter(t=>t.userId==='u-b')).toHaveLength(1);
 });
});

describe('two phones see the same snow',()=>{
 it('draws snow patches other phones send next to the local ones',()=>{
  const local=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const shared=[
   {id:local.patches[0].id,targetId:'person-1',local:[9,9,9],radius:.11},
   {id:'person-1|5',targetId:'person-1',local:[.1,.2,.3],radius:.11},
   {id:'other|1',targetId:'person-1',local:[.2,0,0],radius:.11},
  ];
  const merged=mergeRealTargets({previous:[local],observed:fixture.targets,shared:[],sharedPatches:shared});
  const rows=renderRows(merged);
  const person=rows.find(row=>row.id==='person-1');
  expect(person.patches.map(p=>p.id)).toEqual(['person-1|1','person-1|5','other|1']);
  expect(person.patches[1].local).toEqual([.1,.2,.3]);
  expect(person.patches[0].local).not.toEqual([9,9,9]);
  expect(person.height).toBe(1.6);
 });

 it('keeps snow on a target only the other phone still sees',()=>{
  const snowed=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const sharedRows=[{id:'person-1',kind:'person',center:[-.25,1.1,-3],radius:.36,height:1.6,userId:'u-b'}];
  const next=mergeRealTargets({previous:[snowed],observed:[],shared:sharedRows});
  const person=next.find(t=>t.id==='person-1');
  expect(person.patches.length).toBe(1);
  expect(person.patches[0].id).toBe('person-1|1');
  expect(person.snowHits).toBe(1);
  expect(person.life).toBe(snowed.life);
  expect(renderRows(next)[0].patches[0].id).toBe('person-1|1');
 });

 it('keeps snow when this phone adopts the other phone id for the same person',()=>{
  const snowed=applyHit({target:{...fixture.targets[0],id:'zzz-local'},worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const theirs={id:'aaa-remote',kind:'person',center:[-.25,1.1,-3],radius:.36,height:1.6};
  const adopted=mergeRealTargets({previous:[snowed],observed:[{...fixture.targets[0],id:'zzz-local'}],shared:[theirs]});
  expect(adopted.map(t=>t.id)).toEqual(['aaa-remote']);
  expect(adopted[0].patches.map(p=>p.id)).toEqual(['aaa-remote|1']);
  expect(adopted[0].aliases).toContain('zzz-local');
  // The next frame only carries the peer's view of the person; snow stays.
  const again=mergeRealTargets({previous:adopted,observed:[],shared:[theirs]});
  expect(again[0].patches.map(p=>p.id)).toEqual(['aaa-remote|1']);
  expect(again[0].snowHits).toBe(snowed.snowHits);
 });

 it('restores snow by id or alias after a target vanishes for a moment',()=>{
  const L='local-1',C='aaa-remote';
  const snowed=applyHit({target:{...fixture.targets[0],id:L},worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const theirs={id:C,kind:'person',center:[-.25,1.1,-3],radius:.36,height:1.6};
  const adopted=mergeRealTargets({previous:[snowed],observed:[{...fixture.targets[0],id:L}],shared:[theirs]});
  expect(adopted[0].id).toBe(C);
  const empty=mergeRealTargets({previous:adopted,observed:[],shared:[]});
  expect(empty).toEqual([]);
  const retired=updateRetired({previous:adopted,retired:[],merged:empty,now:1000});
  expect(retired.map(t=>t.id)).toEqual([C]);
  const back=mergeRealTargets({previous:[],retired,observed:[{...fixture.targets[0],id:L}],shared:[]});
  expect(back[0].id).toBe(L);
  expect(back[0].patches.map(p=>p.id)).toEqual([`${L}|1`]);
  expect(back[0].aliases).toContain(C);
  expect(updateRetired({previous:[],retired,merged:[],now:10000})).toEqual([]);
 });

 it('sends ball velocity so the native scene can fly it smoothly',()=>{
  const ball=makeBall({camera:fixture.camera,surface:{point:[0,1.5,-3],normal:[0,0,1],source:'surface'},heldMs:300});
  const row=ballRow(ball);
  expect(row.id).toBe(ball.id);
  expect(row.position).toEqual(ball.position);
  expect(row.velocity).toEqual(ball.velocity);
  // Mid-flight the velocity sent includes gravity at that instant, so the native
  // side extrapolating with it keeps the ball on the ballistic curve.
  ball.age=.2;
  expect(ballRow(ball).velocity[1]).toBeCloseTo(ball.velocity[1]+gravity*.2,6);
  expect(ballRow({id:'b',position:[0,0,0]}).velocity).toEqual([0,0,0]);
 });
});

describe('scoring a real hit uses the classic rules',()=>{
 it('scores like a classic hit (reward, damage, lives)',()=>{
  const result=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:perfect,fromAbove:false,streak:2});
  expect(result.damaged).toBe(shotDamage('perfect'));
  expect(result.life['person-1']).toBe(maxLife-shotDamage('perfect'));
  expect(result.perHit).toBe(result.reward.points);
  expect(result.award).toBeGreaterThanOrEqual(result.perHit);
  expect(result.target.snowHits).toBe(1);
  expect(targetLife(result.target,result.life)).toBe(maxLife-3);
  expect(result.scored).toBe(true);
  expect(result.out).toBe(false);
 });

 it('completes the real-mode challenge only on a perfect hit',()=>{
  expect(realChallenge).toBe(3);
  const plain=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false});
  expect(plain.completed).toBe(false);
  const gold=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:perfect,fromAbove:false});
  expect(gold.completed).toBe(true);
  expect(gold.award).toBe(gold.reward.points+40);
 });

 it('remembers the remaining life on the target between frames',()=>{
  const first=applyHit({target:fixture.targets[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false});
  expect(first.target.life).toBe(maxLife-1);
  const [kept]=mergeRealTargets({previous:[first.target],observed:[fixture.targets[0]]});
  expect(kept.life).toBe(maxLife-1);
  expect(targetLife(kept)).toBe(maxLife-1);
 });

 it('knocks a target out after enough hits but still records the snow',()=>{
  let target=fixture.targets[0],life={};
  for(let i=0;i<3;i++){
   const hit=applyHit({target,worldPoint:[-.25+i*.05,1.4,-2.7],launch:ice,fromAbove:false,life,streak:i});
   target=hit.target;life=hit.life;
  }
  expect(life['person-1']).toBe(0);
  expect(target.snowHits).toBe(3);
  expect(target.life).toBe(0);
  const over=applyHit({target,worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false,life,streak:3});
  expect(over.award).toBe(0);
  expect(over.scored).toBe(false);
  expect(over.out).toBe(true);
  expect(over.target.snowHits).toBe(4);
 });

 it('maps a hit to the same room actions the online classic game sends',()=>{
  expect(hitAction('snow',false)).toBe('hit');
  expect(hitAction('perfect',false)).toBe('hit_perfect');
  expect(hitAction('ice',true)).toBe('lob_ice');
  expect(hitAction('snow',true)).toBe('lob');
 });

 it('checks the room rules before sending a hit to the server',()=>{
  const room={me:'u-a',players:[{userId:'u-a',name:'Ada',life:6},{userId:'u-b',name:'Bo',life:2}]};
  const target={id:'person-1',kind:'person',userId:'u-b',name:'Bo'};
  expect(roomHitCheck({target,room})).toEqual({send:true,userId:'u-b'});
  expect(roomHitCheck({target,room:{...room,players:[room.players[0],{...room.players[1],life:0}]}}).reason).toMatch(/already out/i);
  expect(roomHitCheck({target,room:{...room,players:[{...room.players[0],life:0},room.players[1]]}}).reason).toMatch(/you are out/i);
  expect(roomHitCheck({target,room,phase:'countdown'}).send).toBe(false);
  expect(roomHitCheck({target,room:{...room,players:[room.players[0]]}}).reason).toMatch(/left/i);
  expect(roomHitCheck({target:{id:'t',kind:'person'},room}).local).toBe(true);
  expect(roomHitCheck({target,room:null}).local).toBe(true);
 });
});

describe('snow on people moves with them and survives a short tracking loss',()=>{
 const person=fixture.targets[0];

 it('keeps the snow on the person as they move',()=>{
  const first=mergeRealTargets({observed:[person]});
  const hit=applyHit({target:first[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const moved=mergeRealTargets({previous:[hit],observed:[{...person,center:[-.1,1.1,-2.8],transform:translationMatrix([-.1,1.1,-2.8])}]});
  expect(moved[0].patches).toHaveLength(1);
  const world=patchWorldPoint(moved[0],moved[0].patches[0]);
  expect(world[0]).toBeCloseTo(-.1,5);
  expect(world[2]).toBeCloseTo(-2.5,5);
  expect(renderRows(moved)[0].patches[0].id).toBe('person-1|1');
 });

 it('keeps the snow when the person is gone for a moment',()=>{
  const first=mergeRealTargets({observed:[person]});
  const hit=applyHit({target:first[0],worldPoint:[-.25,1.4,-2.7],launch:snow,fromAbove:false}).target;
  const gone=mergeRealTargets({previous:[hit],observed:[]});
  expect(gone).toEqual([]);
  const retired=updateRetired({previous:[hit],retired:[],merged:gone,now:1000});
  const back=mergeRealTargets({previous:[],retired,observed:[person]});
  expect(back[0].id).toBe('person-1');
  expect(back[0].patches).toHaveLength(1);
  expect(back[0].snowHits).toBe(1);
 });

 it('a throw at a person with a wall behind them lands on the person',()=>{
  const shot=simulateThrow({targets:fixture.targets,camera:fixture.camera,surface:{point:[0,1.5,-4],normal:[0,0,1],source:'surface'},heldMs:300});
  expect(shot.hit?.id).toBe('person-1');
  expect(shot.surfaceHit).toBeNull();
  // The snow goes on the capsule, in front of the person.
  const local=applyHit({target:shot.hit,worldPoint:shot.impact,launch:shot.power,fromAbove:shot.fromAbove}).target.patches[0].local;
  expect(local[2]).toBeGreaterThan(0);
  // With nobody there, the same throw puts its snow on the wall instead.
  const wall=simulateThrow({targets:[],camera:fixture.camera,surface:{point:[0,1.5,-4],normal:[0,0,1],source:'surface'},heldMs:300});
  expect(wall.hit).toBeNull();
  expect(distance(wall.impact,[0,1.5,-4])).toBeLessThan(1e-9);
 });
});


describe('room hits are announced once and only when the server accepted them',()=>{
 const target={id:'person-1',kind:'person',userId:'u-b',name:'Bo'};

 it('an accepted hit gives one vibration, one alert and the points',()=>{
  const next={award:10,blocked:false,players:[{userId:'u-a',life:6},{userId:'u-b',life:5}]};
  const outcome=contactOutcome({next,target,kind:'ice',label:'Ice hit!'});
  expect(outcome.accepted).toBe(true);
  expect(outcome.vibrate).toBe(true);
  expect(outcome.points).toBe(10);
  expect(outcome.alert).toEqual({userId:'u-b',kind:'ice'});
  expect(outcome.out).toBe(false);
  expect(outcome.message).toBe('Ice hit! +10 pts');
 });

 it('a blocked hit neither vibrates nor alerts the other phone',()=>{
  const next={award:0,blocked:true,players:[{userId:'u-a',life:6},{userId:'u-b',life:6}]};
  const outcome=contactOutcome({next,target,kind:'snow',label:'Direct hit!'});
  expect(outcome.accepted).toBe(false);
  expect(outcome.vibrate).toBe(false);
  expect(outcome.points).toBe(0);
  expect(outcome.alert).toBeNull();
  expect(outcome.message).toBe('Direct hit! · Blocked!');
 });

 it('a failed request awards and announces nothing',()=>{
  const outcome=contactOutcome({next:null,target,kind:'snow',label:'Direct hit!'});
  expect(outcome.accepted).toBe(false);
  expect(outcome.vibrate).toBe(false);
  expect(outcome.alert).toBeNull();
  expect(outcome.points).toBe(0);
 });

 it('says when an accepted hit knocks the player out',()=>{
  const next={award:10,blocked:false,players:[{userId:'u-a',life:3},{userId:'u-b',life:0}]};
  const outcome=contactOutcome({next,target,kind:'perfect',label:'Gold hit!'});
  expect(outcome.out).toBe(true);
  expect(outcome.message).toBe('Gold hit! +10 pts Bo is out!');
 });
});
