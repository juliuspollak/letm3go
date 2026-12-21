import {Scene,Group,Mesh,OrthographicCamera,WebGLRenderer,MeshStandardMaterial,
 SphereGeometry,TubeGeometry,CatmullRomCurve3,Vector3,DirectionalLight,HemisphereLight} from 'three';

// CSS pixels relative to the pouch. The pilot pulls by a short leather loop
// so the mittens can stay within reach even at the edges of the aiming area.
export function createPilot(canvas){
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setSize(800,400,false);
 const camera=new OrthographicCamera(-160,160,52,-108,1,500);
 camera.position.z=220;
 const scene=new Scene(),body=new Group(),head=new Group();
 scene.add(body);body.add(head);
 const sun=new DirectionalLight(0xffebcd,2.15),rim=new DirectionalLight(0xb3faff,3);
 sun.position.set(-4,7,6);rim.position.set(2,4,-4);
 scene.add(sun,rim,new HemisphereLight(0xfffaff,0xc1b8ec,1.75));
 const sphere=new SphereGeometry(1,28,20),resources=new Set([sphere]);
 function paint(color,roughness=.78){
  const material=new MeshStandardMaterial({color,roughness});resources.add(material);return material;
 }
 const teal=paint(0x087b88),light=paint(0x16a8ad),navy=paint(0x142343),red=paint(0xe23724),
  gold=paint(0xffad31),cream=paint(0xffefcf),skin=paint(0xffb27d),hair=paint(0x42202a),
  eye=paint(0x211325,.18),white=paint(0xffffff),rose=paint(0xff7263),leather=paint(0x713631);
 function shape(parent,mat,x,y,z,w,h,d,angle=0){
  const m=new Mesh(sphere,mat);parent.add(m);m.position.set(x,y,z);m.scale.set(w,h,d);m.rotation.z=angle;return m;
 }
 function curve(parent,mat,r,points){
  const path=new CatmullRomCurve3(points.map(p=>new Vector3(...p)));
  const geo=new TubeGeometry(path,18,r,8,false);resources.add(geo);parent.add(new Mesh(geo,mat));
 }
 for(const s of [-1,1]){
  shape(body,navy,s*9,-15,0,8,13,8);
  shape(body,leather,s*11,-24,2,11,7,11);
  shape(body,navy,s*11,-28,3,11,3.4,12);
  shape(body,cream,s*10,-20,2,9,3,10);
 }
 shape(body,teal,0,0,0,20,20,14);
 shape(body,light,0,0,5,18,17,12);
 shape(body,cream,0,-11,3,19,4,13);
 for(const y of [-5,2])shape(body,gold,2,y,17,2,2,1);
 const tail=shape(body,red,-22,7,0,17,5,4,.36);
 shape(body,red,0,12,6,22,7,16);
 shape(body,gold,0,9,7,20,2,15);
 head.position.set(0,40,1);
 // Two-tone lined hood with a scalloped ring of fleece.
 for(const s of [-1,1]){
  shape(head,teal,s*21,21,-2,10,11,8);
  shape(head,cream,s*21,21,3,6,7,5);
 }
 shape(head,teal,0,1,0,32,31,24);
 shape(head,light,0,2,6,30,29,21);
 shape(head,cream,0,0,12,28,26,17);
 for(let i=0;i<24;i++){
  const a=i*Math.PI/12;
  shape(head,cream,24*Math.cos(a),21.5*Math.sin(a),17,4.9,5,5);
 }
 shape(head,hair,0,1,18,22.5,21,13);
 shape(head,skin,0,-2,21,21,18.7,13);
 for(const s of [-1,1]){
  shape(head,rose,s*13,-7,31,4,2.3,1.2);
  shape(head,eye,s*8.5,-2,33,3.1,4.8,2.4);
  shape(head,white,s*8.5-1,-.5,35.2,1.12,1.3,.5);
  shape(head,hair,s*9,5,32.5,4,.9,1,s*.14);
 }
 shape(head,hair,-11,12,28,11,5,5,.5);
 shape(head,hair,3,14,28,10,5,5,-.35);
 shape(head,hair,15,10,26,6,4,5,-.82);
 shape(head,skin,0,-6,34,2,1.65,1.8);
 curve(head,hair,.96,[[-4,-9,32.8],[0,-11,32.6],[4,-9,32.8]]);
 const grip=shape(scene,navy,-20,-45,26,8,8,7);
 const gripThumb=shape(scene,gold,-23,-40,31,3.6,4,3);
 const sleeve=shape(scene,teal,0,0,0,1,1,1);
 const mitt=shape(scene,navy,0,0,0,8,8,8),thumb=shape(scene,gold,0,0,0,4,4,4);
 const fore=shape(scene,light,0,0,0,1,1,1),upper=shape(scene,teal,0,0,0,1,1,1);
 const loop=shape(scene,leather,0,0,0,1,1,1);
 const axis=new Vector3(0,1,0);
 function link(mesh,a,b,r){
  const delta=b.clone().sub(a);
  mesh.position.lerpVectors(a,b,.5);mesh.scale.set(r,delta.length()/2+r*.55,r);
  mesh.quaternion.setFromUnitVectors(axis,delta.normalize());
 }
 return {draw(x,y,kick,firing){
  const pull=y/78;
  // Lean out of the pouch's path on shallow leftward pulls.
  const dodge=Math.min(1,Math.max(0,-x/57))*Math.min(1,Math.max(0,(76-y)/36));
  body.position.set(-63+Math.max(-7,Math.min(15,x*.22))-dodge*19,-65-pull*6+kick*4+dodge*18,0);
  head.position.x=-dodge*17;
  body.rotation.z=.025+pull*.1-kick*.1+dodge*.22;
  head.rotation.y=.23+x*.0015;head.rotation.x=-.06+pull*.19;head.rotation.z=-.08-pull*.12;
  tail.rotation.z=.36+pull*.22-kick*.32;
  body.updateMatrixWorld();
  const anchor=new Vector3(14,4,8).applyMatrix4(body.matrixWorld);
  grip.position.set(-19-dodge*24,-45+dodge*12,26);
  gripThumb.position.copy(grip.position).add(new Vector3(-3,5,5));
  link(sleeve,anchor,grip.position,7);
  const shoulder=new Vector3(9,0,20).applyMatrix4(body.matrixWorld);
  const pouch=firing?new Vector3(-14,-30+kick*26,30):new Vector3(x,-y,30);
  const delta=pouch.clone().sub(shoulder);
  const reach=Math.min(39,Math.max(0,delta.length()-19));
  const hand=shoulder.clone().addScaledVector(delta.normalize(),reach);
  hand.y+=kick*7;
  const elbow=shoulder.clone().lerp(hand,.5);
  elbow.y-=Math.sqrt(Math.max(0,400-reach*reach/4))*.74;
  link(upper,shoulder,elbow,7);link(fore,elbow,hand,7);
  mitt.position.copy(hand);thumb.position.copy(hand).add(new Vector3(-3,4,4));
  loop.visible=!firing&&hand.distanceTo(pouch)>22;
  if(loop.visible)link(loop,hand,pouch,2.5);
  renderer.render(scene,camera);
 },dispose(){for(const item of resources)item.dispose();renderer.dispose();renderer.forceContextLoss();}};
}
