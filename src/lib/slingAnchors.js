// Offsets in field pixels from the ball at rest, with positive Y down.
export const grip={x:0,y:62};
// The pilot stands next to the launcher rather than a full body-width away,
// so both hands reach the sling and every weapon without stretching. The
// costume atlas is 468 px and the character is ~410 units tall.
export const pilotRoot={x:-76,y:-14,scale:.29};
export function pilotPoint(x,y){
 return [(x-pilotRoot.x)/pilotRoot.scale,(pilotRoot.y-y)/pilotRoot.scale];
}

// Fixed anatomical bone lengths in atlas units. Shoulder to grip is 154 units
// on a 410-unit character (0.38 of body height), which is a normal arm. The
// rig never stretches a bone to reach an anchor; the elbow bends instead.
export const BONES={upper:92,fore:70};
export const REACH=BONES.upper+BONES.fore;
// Shoulder sockets: the near arm holds the grip, the far arm supports the
// barrel. Both sit inside the parka silhouette, offset in depth for order.
export const SHOULDERS={near:{x:218,y:150,z:26},far:{x:168,y:152,z:-16}};

// Two-bone elbow solve. Returns the elbow on a circle that keeps both bones at
// their fixed lengths, bending toward the side the arm belongs to. If the hand
// is out of reach the returned hand stops at the reach limit instead of
// lengthening the arm.
export function solveArm(shoulder,hand,side){
 const dx=hand.x-shoulder.x,dy=hand.y-shoulder.y,dz=hand.z-shoulder.z;
 const full=Math.hypot(dx,dy,dz)||1e-6;
 const dir={x:dx/full,y:dy/full,z:dz/full};
 const reach=REACH-1;
 const clamped=full>reach;
 const gap=clamped?reach:full;
 const {upper:a,fore:b}=BONES;
 const cosA=Math.max(-1,Math.min(1,(a*a+gap*gap-b*b)/(2*a*gap)));
 const along=a*cosA,offset=a*Math.sqrt(Math.max(0,1-cosA*cosA));
 const hint={x:side>0?.5:-.5,y:-1,z:.12};
 const dot=hint.x*dir.x+hint.y*dir.y+hint.z*dir.z;
 let px=hint.x-dir.x*dot,py=hint.y-dir.y*dot,pz=hint.z-dir.z*dot;
 let length=Math.hypot(px,py,pz);
 if(length<1e-4){px=0;py=0;pz=-1;length=1;}
 px/=length;py/=length;pz/=length;
 const elbow={x:shoulder.x+dir.x*along+px*offset,y:shoulder.y+dir.y*along+py*offset,z:shoulder.z+dir.z*along+pz*offset};
 const handAt=clamped?{x:shoulder.x+dir.x*gap,y:shoulder.y+dir.y*gap,z:shoulder.z+dir.z*gap}:{x:hand.x,y:hand.y,z:hand.z};
 return {elbow,hand:handAt,clamped};
}

// Where each weapon is held, relative to its grip pivot: the barrel runs along
// local -Y, X is screen right. `fore` is the support hand, `muzzle` the tip.
// Rules v6 fields slingshot, rifle and avalanche; the breaker, cryo and nuke
// poses stay so a retired weapon id still has a rig to sit on.
export const ARSENAL={
 rifle:{grip:{x:0,y:0},fore:{x:-2,y:-33},muzzle:{x:0,y:-95},recoil:9,swing:.62},
 breaker:{grip:{x:0,y:0},fore:{x:0,y:-26},muzzle:{x:0,y:-66},recoil:7,swing:.58},
 avalanche:{grip:{x:0,y:0},fore:{x:-3,y:-30},muzzle:{x:0,y:-74},recoil:5,swing:.6},
 cryo:{grip:{x:0,y:0},fore:{x:-1,y:-24},muzzle:{x:0,y:-92},recoil:11,swing:.56},
 nuke:{grip:{x:0,y:0},fore:{x:-2,y:-26},muzzle:{x:0,y:-78},recoil:14,swing:.5},
};
// Guns are carried across the body at chest height, within reach of both arms.
const REST={x:-4,y:58,z:23};

// Shared weapon pose. The three.js gun and both of the pilot's hands are
// placed from this one result, so the gloves always stay on the weapon no
// matter how it is aimed, tilted or recoiling.
export function weaponPose(id,aim,kick=0){
 const spec=ARSENAL[id]||ARSENAL.rifle;
 const rest={...REST};
 const angle=aim?Math.max(-spec.swing,Math.min(spec.swing,
  Math.atan2((Number(aim.x)||0)-rest.x,-((Number(aim.y)||0)-rest.y)))):0;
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
