import {it,expect} from 'vitest';
import {forestImpact,snowLanding} from './forestEffects.js';
import {snowPower,snowVolley} from './snowball.js';
const size={width:390,height:650};
it('stops a descending high shot on the snow and ignores the rising part',()=>{
 const shot=snowVolley(size,{x:0,y:77},[],0,snowPower(0),null);
 const landing=snowLanding(shot.frames,size);
 expect(landing.x).toBe(195);
 expect(landing.y).toBeLessThan(size.height-108);
 expect(shot.frames[landing.index-1][0].y).toBeLessThan(landing.y);
 expect(snowLanding(shot.frames.slice(0,4),size)).toBeNull();
 expect(snowLanding([[{x:-20,y:400}],[{x:-40,y:550}]],size)).toBeNull();
});
it('distinguishes tree line impacts from snow and scales up charged strikes',()=>{
 const point={x:71,y:290};
 const snow=forestImpact(point,size,'snow',1);
 expect(snow.tree).toBe(true);
 expect(forestImpact({x:310,y:290},size,'snow',1).tree).toBe(true);
 expect(forestImpact({x:195,y:290},size,'snow',1).tree).toBe(false);
 expect(forestImpact({x:71,y:430},size,'snow',1).tree).toBe(false);
 expect(forestImpact(point,size,'perfect',2).scale).toBeGreaterThan(snow.scale);
});

it('grounds distant marks below the trees and preserves foreground detail',()=>{
 const far=forestImpact({x:65,y:260},size,'ice',1,true);
 expect(far.groundY).toBe(.46);
 expect(far.depth).toBe(0);
 const near=forestImpact({x:65,y:455},size,'ice',2,true);
 expect(near.groundY).toBe(near.y);
 expect(near.depth).toBe(1);
});
