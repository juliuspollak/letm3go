// Offsets in field pixels from the ball at rest, with positive Y down.
export const grip={x:0,y:62};
export const pilotRoot={x:-127,y:-22,scale:.275};
export function pilotPoint(x,y){
 return [(x-pilotRoot.x)/pilotRoot.scale,(pilotRoot.y-y)/pilotRoot.scale];
}

// Where each weapon is held, relative to its grip pivot: the barrel runs along
// local -Y, X is screen right. `fore` is the support hand, `muzzle` the tip.
export const ARSENAL={
 rifle:{grip:{x:0,y:0},fore:{x:-2,y:-33},muzzle:{x:0,y:-95},recoil:9,swing:.62},
 breaker:{grip:{x:0,y:0},fore:{x:0,y:-26},muzzle:{x:0,y:-66},recoil:7,swing:.58},
 avalanche:{grip:{x:0,y:0},fore:{x:-3,y:-30},muzzle:{x:0,y:-74},recoil:5,swing:.6},
 cryo:{grip:{x:0,y:0},fore:{x:-1,y:-24},muzzle:{x:0,y:-92},recoil:11,swing:.56},
 nuke:{grip:{x:0,y:0},fore:{x:-2,y:-26},muzzle:{x:0,y:-78},recoil:14,swing:.5},
};
const REST={x:0,y:62,z:23};

// Shared weapon pose. The three.js gun and both of the pilot's hands are
// placed from this one result, so the gloves always stay on the weapon no
// matter how it is aimed, tilted or recoiling.
export function weaponPose(id,aim,kick=0){
 const spec=ARSENAL[id]||ARSENAL.rifle;
 const rest={...REST};
 const angle=aim?Math.max(-spec.swing,Math.min(spec.swing,Math.atan2(Number(aim.x)||0,-(Number(aim.y)||0)+rest.y))):0;
 const elevation=aim?Math.max(0,Math.min(1,(rest.y-(Number(aim.y)||0))/420)):0;
 const cos=Math.cos(angle),sin=Math.sin(angle);
 const back=(spec.recoil||8)*Math.max(0,Math.min(1,kick||0));
 const pivot={x:rest.x-sin*back,y:rest.y+cos*back,z:rest.z};
 const place=local=>({x:pivot.x+local.x*cos-local.y*sin,y:pivot.y+local.x*sin+local.y*cos});
 return {id,angle,elevation,recoil:back,pivot,
  grip:place(spec.grip),fore:place(spec.fore),muzzle:place(spec.muzzle),
  rotation:{x:-.3-elevation*.26-back*.022,y:.42,z:-angle+.06}};
}
export function forkPose(x,y,still){
 const angle=still?0:x*.038-y*.046;
 const a=-angle*Math.PI/180;
 const dx=x-grip.x,dy=y-grip.y;
 return {angle,px:grip.x+dx*Math.cos(a)-dy*Math.sin(a),py:grip.y+dx*Math.sin(a)+dy*Math.cos(a)};
}
