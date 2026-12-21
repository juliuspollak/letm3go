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
