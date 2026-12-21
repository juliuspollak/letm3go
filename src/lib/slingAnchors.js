// Offsets in field pixels from the ball at rest, with positive Y down.
export const grip={x:0,y:62};
export const pilotRoot={x:-127,y:-22,scale:.275};
export function pilotPoint(x,y){
 return [(x-pilotRoot.x)/pilotRoot.scale,(pilotRoot.y-y)/pilotRoot.scale];
}
export function forkPose(x,y,still){
 const angle=still?0:x*.038-y*.046;
 const a=-angle*Math.PI/180;
 const dx=x-grip.x,dy=y-grip.y;
 return {angle,px:grip.x+dx*Math.cos(a)-dy*Math.sin(a),py:grip.y+dx*Math.sin(a)+dy*Math.cos(a)};
}
