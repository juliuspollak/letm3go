import {BufferGeometry,Float32BufferAttribute,Scene,Group,Mesh,OrthographicCamera,
 WebGLRenderer,MeshStandardMaterial,MeshBasicMaterial,TextureLoader,SRGBColorSpace,
 CylinderGeometry,Vector3,DirectionalLight,HemisphereLight,PointLight} from 'three';
import {pilotRoot,pilotPoint,grip as handle,weaponPose,BONES,SHOULDERS,solveArm} from './slingAnchors.js';
import artwork from '../assets/snowball/explorer.webp';

// Each row describes an elliptical cross section of a solid in the 468px
// costume atlas: vertical station, left and right edges, front-to-back radius.
// The atlas supplies albedo for the visible side, not the joint animation.
export function loft(rows,pivot,horizontal=false){
 const positions=[],uv=[],indices=[],n=32;
 for(const [i,[v,left,right,depth]] of rows.entries()){
  for(let j=0;j<n;j++){
   const a=j*Math.PI*2/n;
   const u=(left+right)/2+(right-left)*.5*Math.sin(a);
   const [x,y]=horizontal?[v,u]:[u,v];
   positions.push(x-pivot[0],pivot[1]-y,depth*Math.cos(a));
   uv.push(x/468,1-y/468);
   if(i){
    const b=i*n+j,c=i*n+(j+1)%n;
    if(horizontal)indices.push(b-n,c,b,c,b-n,c-n);
    else indices.push(b-n,b,c,c,c-n,b-n);
   }
  }
 }
 const geo=new BufferGeometry();
 geo.setAttribute('position',new Float32BufferAttribute(positions,3));
 geo.setAttribute('uv',new Float32BufferAttribute(uv,2));
 geo.setIndex(indices);geo.computeVertexNormals();
 return geo;
}

export function createPilot(canvas,repaint,mount){
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setSize(480,288,false);
 const camera=new OrthographicCamera(-155,85,36,-108,1,500);camera.position.z=220;
 const scene=new Scene(),root=new Group(),body=new Group();
 scene.add(root);root.add(body);
 root.scale.setScalar(pilotRoot.scale);root.position.set(pilotRoot.x,-pilotRoot.y,0);
 const sun=new DirectionalLight(0xffe8d7,1.24),rim=new DirectionalLight(0x94dfff,2.1);
 sun.position.set(3,6,7);rim.position.set(-4,5,-4);
 scene.add(sun,rim,new HemisphereLight(0xffffff,0xb6ceff,2.03));
 let disposed=false,loaded=false;
 const atlas=new TextureLoader().load(artwork,()=>{
  loaded=true;
  if(!disposed)repaint();
 });
 atlas.colorSpace=SRGBColorSpace;
 const cloth=new MeshStandardMaterial({map:atlas,alphaTest:.45,roughness:.82});
 const resources=[atlas,cloth];
 function piece(parent,rows,pivot,z,horizontal=false){
  const geo=loft(rows,pivot,horizontal);resources.push(geo);
  const m=new Mesh(geo,cloth);parent.add(m);m.position.set(pivot[0],-pivot[1],z);return m;
 }
 // Independent trouser legs and boots keep both soles planted as the hips dip.
 const rear=piece(root,[[239,176,178,0],[265,129,221,28],[303,103,205,42],[337,74,174,38],[362,59,148,31],[381,51,128,23],[400,49,119,12],[407,89,91,0]],[85,383],-16);
 const front=piece(root,[[223,219,221,0],[247,163,269,30],[280,195,307,46],[313,240,330,41],[338,255,350,37],[365,270,362,35],[386,280,366,26],[403,289,363,20],[414,322,324,0]],[320,389],1);
 piece(root,[[359,93,94,0],[370,65,121,19],[390,50,117,29],[412,40,105,29],[430,35,118,31],[442,35,116,17],[450,43,108,2]],[77,399],8);
 piece(root,[[371,319,322,0],[389,280,360,22],[407,294,369,35],[430,297,404,35],[451,282,408,26],[460,295,396,2]],[326,410],13);
 const parka=piece(body,[[78,157,158,0],[94,96,208,22],[123,77,228,51],[165,98,244,63],[207,116,246,64],[249,112,266,53],[277,112,231,31],[294,124,181,6],[297,147,148,0]],[179,230],12);
 const head=piece(body,[[4,126,147,4],[11,106,204,22],[23,98,222,41],[43,95,237,55],[55,101,248,58],[65,125,245,55],[77,148,231,47],[91,158,235,38],[110,177,228,22],[119,202,212,1]],[173,102],40);
 piece(body,[[61,111,133,5],[70,93,164,18],[87,69,196,28],[103,67,219,32],[123,75,204,28],[145,123,160,4]],[119,122],68);
 const pack=piece(body,[[139,113,131,4],[150,82,152,23],[177,66,168,40],[215,51,182,51],[244,48,185,45],[274,47,178,37],[292,55,145,20],[300,74,110,1]],[121,165],90);
 const lamp=piece(body,[[172,142,146,0],[182,128,161,10],[199,125,172,14],[220,134,177,14],[228,144,164,2]],[146,178],139);
 const light=new PointLight(0xff9123,38,18);lamp.add(light);light.position.set(6,-33,24);
 const sleeve=[[189,148,151,0],[207,125,180,21],[228,120,184,30],[250,127,182,28],[280,125,181,27],[303,116,178,25],[329,108,169,24],[352,99,161,19],[360,116,145,5]];
 const glove=[[331,135,136,0],[341,111,158,18],[363,103,151,25],[389,97,142,24],[412,97,132,17],[421,105,121,4]];
 // A skeleton: every arm is two bones of the fixed lengths in BONES plus a
 // mitten. The sleeve mesh spans 171 atlas units along its own axis, so it is
 // scaled by the bone length over 171 and never stretched past the bone.
 const SLEEVE=171;
 const arms=[-1,1].map(side=>({
  side,upper:piece(root,sleeve,[202,152],0,true),lower:piece(root,sleeve,[202,152],0,true),
  glove:piece(root,glove,[421,123],0,true)
 }));
 const loop=new Mesh(new CylinderGeometry(1,1,1,10),new MeshBasicMaterial({color:0x653629}));
 resources.push(loop.geometry,loop.material);root.add(loop);
 const axis=new Vector3(1,0,0),up=new Vector3(0,1,0);
 function pose(m,a,b){
  const delta=b.clone().sub(a);
  m.position.copy(a);m.scale.set(delta.length()/SLEEVE,1,1);
  m.quaternion.setFromUnitVectors(axis,delta.normalize());
 }
 const poseEquipment=mount?.(scene,resources);
 return {draw(time,x,y,firing,kick,weapon,aim){
  if(!loaded)return false;
  const t=time/1000;
  const armed=!!weapon&&weapon!=='slingshot';
  const weaponPoseResult=armed?weaponPose(weapon,aim||{x:0,y:-160},kick):null;
  const pull=armed?0:Math.min(1,y/75),breath=Math.sin(t*2.7);
  // Lean into the aim and absorb recoil. The body pivots at the waist so the
  // shoulders keep their distance from the hands.
  const bend=armed?-weaponPoseResult.angle*.24-.05*kick:.055*pull-.07*kick;
  body.rotation.z=bend;
  body.position.set(180-180*Math.cos(bend)-240*Math.sin(bend)+kick*10,
   -240-180*Math.sin(bend)+240*Math.cos(bend)-pull*12+breath*4,0);
  head.rotation.y=.13*Math.sin(t*1.65)+x*.002+(armed?weaponPoseResult.angle*.22:0);
  head.rotation.z=-.21*pull+.12*kick+.026*breath;
  parka.rotation.y=.08*pull;pack.rotation.z=.05*breath+pull*.09;
  lamp.rotation.z=.1*Math.sin(t*3.1)+kick*.52;
  front.rotation.z=pull*.06;rear.rotation.z=-pull*.075;
  body.updateMatrix();
  for(const arm of arms){
   const grip=arm.side>0;
   const socket=grip?SHOULDERS.near:SHOULDERS.far;
   const shoulder=new Vector3(socket.x,-socket.y,socket.z).applyMatrix4(body.matrix);
   const hand=new Vector3();
   if(armed){
    // Both gloves sit on the weapon's own grip and support points, so they
    // follow the aim and the recoil with the model.
    const anchor=grip?weaponPoseResult.grip:weaponPoseResult.fore;
    const [px,py]=pilotPoint(anchor.x,anchor.y);
    hand.set(px,py,grip?40:26);
    loop.visible=false;
   }else{
    const pouch=new Vector3(...pilotPoint(x,y),12);
    hand.set(...pilotPoint(handle.x,handle.y),34);
    if(!grip){
     const dir=pouch.clone().sub(shoulder);
     // Reach toward the pouch only as far as the arm goes; the elastic band
     // covers the rest instead of the arm stretching to the ball.
     hand.copy(shoulder).addScaledVector(dir.clone().normalize(),Math.min(BONES.upper+BONES.fore-14,Math.max(24,dir.length()-70)));
     if(firing)hand.set(282+kick*53,-118+kick*49,-9);
     loop.visible=!firing&&pouch.distanceTo(hand)>64;
     if(loop.visible){
      loop.position.lerpVectors(hand,pouch,.5);
      loop.scale.set(5,hand.distanceTo(pouch),5);
      loop.quaternion.setFromUnitVectors(up,dir.copy(pouch).sub(hand).normalize());
     }
    }else loop.visible=false;
   }
   const {elbow,hand:at}=solveArm(shoulder,hand,grip?1:-1);
   const elbowAt=new Vector3(elbow.x,elbow.y,elbow.z),handAt=new Vector3(at.x,at.y,at.z);
   pose(arm.upper,shoulder,elbowAt);pose(arm.lower,elbowAt,handAt);
   arm.glove.position.copy(handAt);arm.glove.quaternion.copy(arm.lower.quaternion);
   arm.glove.scale.set(.88,1,1);
  }
  poseEquipment?.(weapon,time,x,kick,weaponPoseResult);
  renderer.render(scene,camera);
 },dispose(){disposed=true;resources.forEach(r=>r.dispose());renderer.dispose();if(!renderer.getContext().isContextLost())renderer.forceContextLoss();}};
}
