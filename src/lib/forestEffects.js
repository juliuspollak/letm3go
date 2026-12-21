// A lob that comes down inside the field meets the foreground snow before
// it can disappear below the sling. Off-screen shots have no local impact.
export function snowLanding(frames,{width,height}){
 const ground=Math.min(height*.81,height-145);
 for(let i=1;i<frames.length;i++){
  const a=frames[i-1][0],b=frames[i][0];
  if(!a||!b||a.y>ground||b.y<ground||a.y>=b.y)continue;
  const x=a.x+(b.x-a.x)*(ground-a.y)/(b.y-a.y);
  if(x<0||x>width)return null;
  return {x,y:ground,index:i};
 }
 return null;
}

// Screen fractions keep the marks attached to the terrain through a resize.
export function forestImpact(point,size,kind,id,burst=false){
 const x=point.x/size.width,y=point.y/size.height;
 const scale=(burst?1.6:kind==='perfect'?1.42:kind==='ice'?1.18:1)*Math.max(.72,Math.min(1.25,y*1.65));
 const tree=y<.51&&(x<.32||x>.68);
 // Keep permanent dents on the snow below the canopy, even for high hits.
 const depth=Math.max(0,Math.min(1,(y-.435)/.15));
 return {x,y,kind,id,burst,scale,tree,depth,groundY:Math.max(.46,y+.022*(1-depth))};
}
