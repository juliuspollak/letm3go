import {Scene,Group,Mesh,PerspectiveCamera,WebGLRenderer,MeshStandardMaterial,MeshBasicMaterial,
 IcosahedronGeometry,CylinderGeometry,Vector3,DirectionalLight,HemisphereLight,PointLight} from 'three';

// A small transparent viewport keeps fill rate independent of the phone's resolution.
export function createCrawler(canvas){
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setSize(360,360,false);
 const scene=new Scene(),camera=new PerspectiveCamera(34,1,.1,30);
 camera.position.set(0,2.55,7.8);
 camera.lookAt(0,.83,0);
 const sun=new DirectionalLight(0xffeee0,3.1);
 sun.position.set(-3,6,4);
 const rim=new DirectionalLight(0x65eaff,5);
 rim.position.set(1,4,-4);
 const fire=new PointLight(0xff4318,1,3);
 fire.position.set(0,.85,1.9);
 const root=new Group(),body=new Group();
 scene.add(root,sun,rim,fire,new HemisphereLight(0xe2edff,0x7f76d9,1.9));
 root.add(body);
 const shell=new IcosahedronGeometry(1,1),rod=new CylinderGeometry(.62,1,1,6),tip=new CylinderGeometry(.025,1,1,5);
 const enamel=color=>new MeshStandardMaterial({color,flatShading:true,roughness:.42,metalness:.19});
 const dark=enamel(0x14152f),blue=enamel(0x334d91),frost=enamel(0x6be6ff),white=enamel(0xe3fbff);
 const lava=new MeshBasicMaterial({color:0xff4319}),hot=new MeshBasicMaterial({color:0xfff2a0});
 const up=new Vector3(0,1,0);
 function mesh(parent,geo,mat){
  const m=new Mesh(geo,mat);parent.add(m);return m;
 }
 function oval(parent,mat,x,y,z,w,h,d){
  const m=mesh(parent,shell,mat);m.position.set(x,y,z);m.scale.set(w,h,d);return m;
 }
 function segment(m,a,b,r){
  const dir=b.clone().sub(a);
  m.position.lerpVectors(a,b,.5);m.scale.set(r,dir.length(),r);
  m.quaternion.setFromUnitVectors(up,dir.normalize());
 }
 function horn(a,b,r,mat){segment(mesh(body,tip,mat),new Vector3(...a),new Vector3(...b),r);}
 oval(body,dark,0,.18,-.48,.86,.69,1.06);
 oval(body,blue,0,.38,-.55,.85,.61,.98);
 oval(body,dark,0,0,.48,.82,.64,.76);
 oval(body,blue,0,.26,.5,.83,.49,.68);
 horn([0,.78,-.52],[0,1.65,-.99],.31,frost);
 const legs=[];
 for(const side of [-1,1]){
  for(let j=0;j<3;j++){
   const z=.02-j*.44;
   horn([side*.42,.6,z],[side*(.84+j*.06),1.22-j*.09,z-.4],.23,j===1?white:frost);
  }
  horn([side*.49,.29,.63],[side*.94,1.01,.45],.24,white);
  horn([side*.39,-.13,1],[side*.24,-.64,1.31],.13,white);
  const eye=oval(body,lava,side*.32,.035,1.145,.29,.15,.105);
  eye.rotation.z=side*.36;
  oval(body,hot,side*.29,.04,1.23,.16,.085,.05).rotation.z=side*.36;
  for(let i=0;i<4;i++)legs.push({side,i,upper:mesh(root,rod,blue),shin:mesh(root,tip,dark),
   armor:mesh(root,rod,frost),joint:oval(root,white,0,0,0,.145,.145,.145)});
 }
 // A saddle-mounted Y fork. The pouch travels back along the barrel
 // axis; both elastic bands connect to its current position on every frame.
 const launcher=new Group();
 root.add(launcher);
 const bronze=enamel(0xff8c31);
 const bands=[];
 const bar=(a,b,r,mat)=>segment(mesh(launcher,rod,mat),new Vector3(...a),new Vector3(...b),r);
 bar([0,-.72,0],[0,-.28,0],.14,bronze);
 for(const s of [-1,1]){
  bar([0,-.34,0],[s*.66,.23,0],.135,bronze);
  bar([s*.66,.21,0],[s*.75,.61,0],.12,bronze);
  oval(launcher,hot,s*.75,.58,0,.14,.125,.13);
  bands.push({tip:new Vector3(s*.75,.56,0),band:mesh(launcher,rod,dark)});
 }
 const ember=oval(launcher,lava,0,.47,0,.24,.24,.24);
 const core=oval(launcher,hot,0,.47,.19,.15,.15,.15);
 return {draw(time,age,side,draw,recoil,flying,still){
  const ready=draw>0;
  const t=still?0:time/1000;
  const walk=still?0:Math.max(0,1-Math.max(0,age-690)/260);
  const phase=age*.015;
  root.rotation.y=-side*(.24+.25*walk)+.045*Math.sin(t*2);
  body.position.y=.77+.045*Math.sin(t*3)+.07*walk*Math.cos(phase*2)+(ready?.1:0);
  body.rotation.z=.035*Math.sin(t*2)+walk*.08*Math.sin(phase);
  body.rotation.x=ready?-.18+.06*Math.cos(t*4):.04*Math.sin(t*3);
  for(const {side:s,i,upper,shin,armor,joint} of legs){
   const a=phase+i*2.35+(s<0?Math.PI:0);
   const lift=Math.max(0,Math.sin(a))*walk;
   const z=(1.5-i)*.53;
   const hip=new Vector3(s*.53,body.position.y,z*.72);
   const knee=new Vector3(s*(1.24+.17*Math.sin(i)+.07*lift),1.15+.22*lift+.07*Math.sin(t*3+i),z*1.35);
   const foot=new Vector3(s*(1.85-.18*Math.abs(i-1.5)),.02+.43*lift,z*1.86+.36*Math.cos(a)*walk);
   joint.position.copy(knee);
   segment(upper,hip,knee,.17);segment(shin,knee,foot,.19);
   segment(armor,knee,knee.clone().lerp(foot,.44),.195);
  }
  launcher.position.set(0,body.position.y+.94-recoil*.18,.72);
  launcher.rotation.x=-.08+draw*.31-recoil*.48;
  launcher.rotation.z=body.rotation.z*.7;
  const pouch=new Vector3(0,.46-draw*.19,-draw*.93+recoil*.47);
  for(const {tip,band} of bands)segment(band,tip,pouch,.053);
  ember.visible=core.visible=!flying;
  ember.position.copy(pouch);
  const r=.21+draw*.13;
  ember.scale.setScalar(r);core.scale.setScalar(r*.63);
  core.position.copy(pouch);core.position.z+=r*.65;
  fire.position.set(0,1.88,1.3);
  fire.intensity=.36+draw*(4+Math.sin(t*9));
  renderer.render(scene,camera);
 },dispose(){
  for(const item of [shell,rod,tip,dark,blue,frost,white,lava,hot,bronze])item.dispose();
  renderer.dispose();renderer.forceContextLoss();
 }};
}
