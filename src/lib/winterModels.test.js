import {expect,it} from 'vitest';
import {crawlerLegs} from './crawlerLegs.js';
import {loft} from './slingPilot.js';

it('builds curved, outward-facing meshes for both orientations of costume pieces',()=>{
 for(const horizontal of [false,true]){
  const mesh=loft([[0,10,30,8],[20,10,30,8],[40,10,30,8]],[20,20],horizontal);
  const {position,normal,uv}=mesh.attributes;
  expect(position.getZ(32)).toBe(8);
  expect(position.getZ(48)).toBe(-8);
  expect(normal.getZ(32)).toBeGreaterThan(.99);
  expect(uv.getX(32)).toBeCloseTo(20/468);
  expect(uv.getY(32)).toBeCloseTo(1-20/468);
  mesh.dispose();
 }
});
it('animates all eight feet on one reusable mesh with planted feet at rest',()=>{
 const {geometry,update}=crawlerLegs();
 const positions=geometry.attributes.position;
 const stride=positions.count/8;
 update(0,0,0,.94,0);
 const feet=Array.from({length:8},(_,i)=>(i+1)*stride-1);
 for(const i of feet)expect(positions.getY(i)).toBeCloseTo(.01,1);
 update(1,1,1,1.02,.9);
 expect(geometry.attributes.position).toBe(positions);
 expect(feet.some(i=>positions.getY(i)>.35)).toBe(true);
 expect(feet.some(i=>positions.getY(i)<.03)).toBe(true);
 expect(geometry.attributes.normal.array.every(Number.isFinite)).toBe(true);
 geometry.dispose();
});

it('keeps both the grip and pouch aligned through the SVG and pilot transforms',async()=>{
 const {pilotPoint,pilotRoot,grip,forkPose}=await import('./slingAnchors.js');
 for(const [x,y] of [[0,0],[70,78],[-94,76],[45,30]]){
  const {angle,px,py}=forkPose(x,y,false);
  const a=angle*Math.PI/180;
  expect(grip.x+(px-grip.x)*Math.cos(a)-(py-grip.y)*Math.sin(a)).toBeCloseTo(x);
  expect(grip.y+(px-grip.x)*Math.sin(a)+(py-grip.y)*Math.cos(a)).toBeCloseTo(y);
  for(const point of [grip,{x,y}]){
   const [u,v]=pilotPoint(point.x,point.y);
   expect(pilotRoot.x+u*pilotRoot.scale).toBeCloseTo(point.x);
   expect(pilotRoot.y-v*pilotRoot.scale).toBeCloseTo(point.y);
  }
 }
});

it('reaches every hand anchor with fixed bones instead of stretching an arm',async()=>{
 const {weaponPose,ARSENAL,SHOULDERS,BONES,solveArm,pilotPoint,REACH}=await import('./slingAnchors.js');
 // The pilot is authored in atlas space (u right, v down); three.js uses y = -v.
 const socket=which=>{
  const point=which==='near'?SHOULDERS.near:SHOULDERS.far;
  return {x:point.x,y:-point.y,z:point.z};
 };
 const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 // A normal arm: both bones together stay well under the character's height.
 expect(REACH).toBeGreaterThan(140);
 expect(REACH).toBeLessThan(190);
 for(const id of Object.keys(ARSENAL)){
  for(const aim of [{x:0,y:-220},{x:150,y:60},{x:-150,y:60},{x:0,y:40}]){
   for(const kick of [0,1]){
    const pose=weaponPose(id,aim,kick);
    const span=Math.hypot(pose.fore.x-pose.grip.x,pose.fore.y-pose.grip.y);
    // The support hand stays a fixed distance from the grip, in front of it.
    expect(span).toBeCloseTo(Math.hypot(ARSENAL[id].fore.x,ARSENAL[id].fore.y),5);
    expect(span).toBeGreaterThan(18);
    // Both gloves sit on the weapon and both arms reach them, bent at the elbow.
    for(const [which,hand,z,side] of [['near',pose.grip,40,1],['far',pose.fore,26,-1]]){
     const [u,v]=pilotPoint(hand.x,hand.y);
     const anchor={x:u,y:v,z};
     const shoulder=socket(which);
     expect(length(shoulder,anchor)).toBeLessThan(REACH-1);
     const solved=solveArm(shoulder,anchor,side);
     expect(solved.clamped).toBe(false);
     expect(length(shoulder,solved.elbow)).toBeCloseTo(BONES.upper,5);
     expect(length(solved.elbow,solved.hand)).toBeCloseTo(BONES.fore,5);
     expect(length(solved.hand,anchor)).toBeCloseTo(0,6);
     // The elbow sits off the straight line, so the arm reads as bent.
     const chord={x:anchor.x-shoulder.x,y:anchor.y-shoulder.y,z:anchor.z-shoulder.z};
     const t=((solved.elbow.x-shoulder.x)*chord.x+(solved.elbow.y-shoulder.y)*chord.y
      +(solved.elbow.z-shoulder.z)*chord.z)/(chord.x**2+chord.y**2+chord.z**2);
     const nearest={x:shoulder.x+chord.x*t,y:shoulder.y+chord.y*t,z:shoulder.z+chord.z*t};
     expect(t).toBeGreaterThan(.05);
     expect(length(solved.elbow,nearest)).toBeGreaterThan(5);
    }
   }
   const pose=weaponPose(id,aim,0);
   // The barrel stays ahead of the grip and swings toward the side being aimed.
   expect(pose.muzzle.y).toBeLessThan(pose.grip.y-30);
   const barrel={x:pose.muzzle.x-pose.grip.x,y:pose.muzzle.y-pose.grip.y};
   const barrelLength=Math.hypot(barrel.x,barrel.y);
   expect(barrelLength).toBeCloseTo(Math.hypot(ARSENAL[id].muzzle.x,ARSENAL[id].muzzle.y),5);
   expect(barrel.x/barrelLength).toBeCloseTo(Math.sin(pose.angle),6);
   expect(barrel.y/barrelLength).toBeCloseTo(-Math.cos(pose.angle),6);
   if(aim.x>80)expect(pose.angle).toBeGreaterThan(.2);
   if(aim.x<-80)expect(pose.angle).toBeLessThan(-.2);
   if(!aim.x)expect(Math.abs(pose.angle)).toBeLessThan(.3);
   expect(Math.abs(pose.angle)).toBeLessThanOrEqual(ARSENAL[id].swing+.001);
  }
  // Recoil pushes the weapon back toward the shoulder and pitches the muzzle up.
  const aimed=weaponPose(id,{x:120,y:60},0);
  const kick=weaponPose(id,{x:120,y:60},1);
  const forward={x:Math.sin(aimed.angle),y:-Math.cos(aimed.angle)};
  const travel=(kick.grip.x-aimed.grip.x)*forward.x+(kick.grip.y-aimed.grip.y)*forward.y;
  expect(travel).toBeLessThan(-2);
  expect(kick.rotation.x).toBeLessThan(aimed.rotation.x);
  expect(weaponPose(id,null,0).muzzle.x).toBeCloseTo(weaponPose(id,null,0).grip.x,6);
 }
});
