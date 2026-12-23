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

it('keeps both hands on the weapon through every aim angle and recoil',async()=>{
 const {weaponPose,ARSENAL,pilotRoot}=await import('./slingAnchors.js');
 // Pilot-local (atlas) coordinates to field offsets, the inverse of pilotPoint.
 const field=(u,v)=>({x:pilotRoot.x+u*pilotRoot.scale,y:pilotRoot.y-v*pilotRoot.scale});
 const shoulder=field(217,-146);
 const reach=2*145*pilotRoot.scale;
 expect(Math.hypot(shoulder.x,shoulder.y-62)).toBeLessThan(reach+3);
 for(const id of Object.keys(ARSENAL)){
  for(const aim of [{x:0,y:-220},{x:150,y:60},{x:-150,y:60},{x:0,y:40}]){
   const pose=weaponPose(id,aim,0);
   const span=Math.hypot(pose.fore.x-pose.grip.x,pose.fore.y-pose.grip.y);
   // The support hand stays a fixed distance from the grip, in front of it.
   expect(span).toBeCloseTo(Math.hypot(ARSENAL[id].fore.x,ARSENAL[id].fore.y),5);
   expect(span).toBeGreaterThan(18);
   // Both gloves stay within the pilot's arm reach.
   for(const hand of [pose.grip,pose.fore]){
    expect(Math.hypot(hand.x-shoulder.x,hand.y-shoulder.y)).toBeLessThan(reach+14);
   }
   // The barrel swings toward the aim point and stays ahead of the grip.
   expect(pose.muzzle.y).toBeLessThan(pose.grip.y-30);
   if(aim.x>80)expect(pose.muzzle.x).toBeGreaterThan(pose.grip.x+8);
   if(aim.x<-80)expect(pose.muzzle.x).toBeLessThan(pose.grip.x-8);
   if(aim.x===0)expect(pose.muzzle.x).toBeCloseTo(pose.grip.x,5);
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
