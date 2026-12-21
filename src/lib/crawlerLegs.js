import {BufferGeometry,Color,Float32BufferAttribute,Vector3} from 'three';

// A continuous tapered shell across the hip, high knee, ankle and talon.
// All eight legs share one draw call and the same reusable vertex buffers.
const profile=[
 [0,.19,0x26457a],[.17,.15,0x568ccb],[.35,.14,0x639be0],
 [.41,.17,0x89bcfa],[.45,.17,0xb6daff],[.49,.155,0x87b7ed],
 [.58,.143,0x5896da],[.66,.145,0x4484d3],[.70,.126,0x477dbe],
 [.72,.135,0x264577],[.81,.119,0x2e5191],[.92,.066,0x3f699e],[1,.003,0x94bcdf],
];
const sides=10;
export function crawlerLegs(){
 const geometry=new BufferGeometry();
 const indices=[],colors=[],ring=[];
 for(let j=0;j<sides;j++)ring.push([Math.cos(j*2*Math.PI/sides),Math.sin(j*2*Math.PI/sides)]);
 for(let leg=0;leg<8;leg++){
  profile.forEach(([,radius,tint],i)=>{
   const color=new Color(tint);
   const offset=(leg*profile.length+i)*sides;
   for(let j=0;j<sides;j++){
    const a=offset+j,b=offset+(j+1)%sides;
    const shade=1+.12*Math.sin(j*2.5+i*3+radius);
    colors.push(color.r*shade,color.g*shade,color.b*shade);
    if(i)indices.push(a-sides,b-sides,a,b-sides,b,a);
   }
  });
 }
 const positions=new Float32BufferAttribute(new Float32Array(colors.length),3);
 geometry.setAttribute('position',positions);geometry.setAttribute('color',new Float32BufferAttribute(colors,3));
 geometry.setIndex(indices);
 const centre=profile.map(()=>new Vector3());
 const tangent=new Vector3(),normal=new Vector3(),binormal=new Vector3(),depth=new Vector3(0,0,1);
 function update(time,phase,walk,y,draw){
  for(let leg=0;leg<8;leg++){
   const s=leg<4?-1:1,i=leg%4;
   const a=phase+i*2.35+(s<0?Math.PI:0);
   const lift=Math.max(0,Math.sin(a))*walk;
   const z=(1.5-i)*.52;
   const kx=[1.03,1.21,1.04,.75][i]+.085*lift;
   const ky=[1.16,1.49,1.29,1.03][i]+.22*lift+.05*Math.sin(time*3+i)+draw*.12;
   const fx=[1.36,2.16,1.73,1.10][i];
   const fy=.01+.45*lift;
   const fz=z*1.68+.43*Math.cos(a)*walk;
   profile.forEach(([t],r)=>{
    if(t<=.45){
     const u=t/.45;
     centre[r].set(s*(.48+(kx-.48)*u),y-.07+(ky-y+.07)*u-.075*Math.sin(u*Math.PI),z*(.63+.55*u));
    }else{
     const u=(t-.45)/.55;
     centre[r].set(s*(kx+(fx-kx)*u+.19*Math.sin(Math.PI*u)),ky+(fy-ky)*u+.12*Math.sin(Math.PI*u),z*1.18*(1-u)+fz*u);
    }
   });
   profile.forEach(([,radius],r)=>{
    const p=centre[r];
    tangent.subVectors(centre[Math.min(r+1,profile.length-1)],centre[Math.max(0,r-1)]).normalize();
    normal.crossVectors(depth,tangent).normalize();binormal.crossVectors(tangent,normal);
    ring.forEach(([c,d],j)=>{
     const h=radius*c,w=radius*d;
     positions.setXYZ((leg*profile.length+r)*sides+j,p.x+h*normal.x+w*binormal.x,p.y+h*normal.y+w*binormal.y,p.z+h*normal.z+w*binormal.z);
    });
   });
  }
  positions.needsUpdate=true;geometry.computeVertexNormals();
 }
 return {geometry,update};
}
