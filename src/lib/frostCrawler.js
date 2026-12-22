import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {crawlerLegs} from './crawlerLegs.js';
import {winterGrain} from './winterMaterial.js';
import {Scene,Group,Mesh,PerspectiveCamera,WebGLRenderer,MeshStandardMaterial,MeshBasicMaterial,
 SphereGeometry,CylinderGeometry,Vector3,DirectionalLight,HemisphereLight,PointLight} from 'three';

// A small transparent viewport keeps fill rate independent of the phone's resolution.
export function createCrawler(canvas){
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setSize(224,224,false);
 const scene=new Scene(),camera=new PerspectiveCamera(34,1,.1,30);
 camera.position.set(0,2.03,7.95);
 camera.lookAt(0,.83,0);
 const sun=new DirectionalLight(0xffeee0,2.17);
 sun.position.set(-3,6,4);
 const rim=new DirectionalLight(0x96e0ff,3.75);
 rim.position.set(1,4,-4);
 const fire=new PointLight(0xff4318,1,3);
 fire.position.set(0,.85,1.9);
 const root=new Group(),body=new Group();
 scene.add(root,sun,rim,fire,new HemisphereLight(0xe2edff,0x7f76d9,1.9));
 root.add(body);
 const shell=new SphereGeometry(1,16,12),rod=new CylinderGeometry(.76,1,1,12),tip=new CylinderGeometry(.025,1,1,7);
 const enamel=color=>winterGrain(new MeshStandardMaterial({color,roughness:.52,metalness:.04}));
 const dark=enamel(0x14152f),blue=enamel(0x3769b7),frost=enamel(0x619fe9),white=enamel(0xbadaff);
 const lava=new MeshBasicMaterial({color:0xff4319}),hot=new MeshBasicMaterial({color:0xfff2a0});
 // Taper the ends into hooked ice claws with a smooth bend.
 const claw=new CylinderGeometry(.015,1,1,12,12);
 const vertices=claw.attributes.position;
 for(let i=0;i<vertices.count;i++){
  const t=vertices.getY(i)+.5;
  vertices.setX(i,vertices.getX(i)+.67*Math.sin(Math.PI*t));
 }
 claw.computeVertexNormals();
 const V=(...args)=>new Vector3(...args);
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
 const eyes=new MeshBasicMaterial({color:0x28efff}),mouth=enamel(0x180d22),tongue=enamel(0xb63f43);
 oval(body,blue,0,.16,-.28,.86,.76,1.01);
 oval(body,frost,0,.15,.34,.81,.72,.75);
 oval(body,white,0,.35,.25,.77,.55,.71);
 body.scale.set(.95,1.04,.94);
 const jaw=new Group();body.add(jaw);
 const glow=new PointLight(0x23eaff,.46,1.12);glow.position.set(0,.2,1.45);body.add(glow);
 oval(jaw,mouth,0,-.32,.91,.397,.236,.20);
 oval(jaw,tongue,0,-.473,1.04,.23,.046,.062);
 horn([0,.68,.11],[0,1.35,.04],.204,white);
 for(let i=0;i<17;i++){
  const x=(i-8)*.084;
  const h=.83-x*x*.57;
  horn([x,h-.17,.43],[x*1.38,h+.08+.18*Math.sin(i*4)**2,.32],.096,i%2?frost:white);
 }
 const legs=crawlerLegs();
 const chitin=enamel(0xffffff);chitin.vertexColors=true;
 mesh(root,legs.geometry,chitin).frustumCulled=false;
 for(const side of [-1,1]){
  for(let j=0;j<3;j++){
   const x=.24+j*.2;
   horn([side*x,.66-j*.13,.19],[side*(x+.18),1.16-j*.16,.03-j*.14],.2,j===1?white:frost);
   horn([side*x,.62-j*.12,.38],[side*(x+.07),.91-j*.12,.51],.14,frost);
  }
  for(let j=0;j<4;j++){
   const x=.09+.16*j;
   horn([side*x,.48-x*x*.4,.83],[side*(x+.06),.74-x*x*.48,.7],.115,j%2?frost:white);
  }
  const fang=mesh(body,claw,white);
  segment(fang,V(side*.388,-.14,1.01),V(side*.29,-.589,1.13),.11);
  fang.scale.x*=side;
  oval(body,frost,side*.52,.55,.47,.22,.17,.18);
  oval(body,white,side*.26,.66,.51,.185,.135,.16);
  oval(body,frost,side*.44,.397,.89,.32,.114,.116).rotation.z=side*.56;
  for(const x of [.065,.18])horn([side*x,-.13,1.07],[side*x,-.235,1.12],.046,white);
  oval(body,dark,side*.309,.145,1.01,.248,.171,.125).rotation.z=side*.54;
  oval(body,eyes,side*.309,.145,1.11,.174,.116,.072).rotation.z=side*.54;
  oval(body,white,side*.31-.035,.18,1.17,.016,.015,.011);
 }
 // Bake rigid parts into body-local space once. Keep the moving jaw and
 // mirrored fangs separate (negative scales reverse triangle winding).
 const batches=[];
 for(const material of [blue,frost,white,dark,eyes]){
  const parts=body.children.filter(m=>m.material===material&&m.geometry!==claw);
  if(parts.length<2)continue;
  const geometry=mergeGeometries(parts.map(part=>{
   part.updateMatrix();
   return part.geometry.clone().applyMatrix4(part.matrix);
  }));
  if(!geometry)continue;
  body.remove(...parts);
  mesh(body,geometry,material);
  batches.push(geometry);
 }
 // A saddle-mounted Y fork. The pouch travels back along the barrel
 // axis; both elastic bands connect to its current position on every frame.
 const launcher=new Group();
 root.add(launcher);
 const bronze=enamel(0x9c542a);
 const bands=[];
 const bar=(a,b,r,mat)=>segment(mesh(launcher,rod,mat),new Vector3(...a),new Vector3(...b),r);
 bar([0,-.79,0],[0,-.28,0],.14,bronze);
 oval(launcher,dark,0,-.46,0,.24,.09,.22);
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
  root.rotation.y=-side*(.11+.19*walk)+.045*Math.sin(t*2);
  body.position.y=.94+.045*Math.sin(t*3)+.07*walk*Math.cos(phase*2)+(ready?.1:0);
  jaw.scale.y=.88+.12*Math.sin(t*4)+.29*draw;
  glow.intensity=.38+.14*Math.sin(t*4)+.45*draw;
  body.rotation.z=.035*Math.sin(t*2)+walk*.08*Math.sin(phase);
  body.rotation.x=ready?-.18+.06*Math.cos(t*4):.04*Math.sin(t*3);
  legs.update(t,phase,walk,body.position.y,draw);
  launcher.visible=ready||recoil>0;
  launcher.scale.setScalar(ready?Math.min(1,draw*5):recoil);
  launcher.position.set(0,body.position.y+.95-recoil*.18,.6);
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
  fire.intensity=draw*(1.8+.5*Math.sin(t*9));
  renderer.render(scene,camera);
 },dispose(){
  for(const item of [...batches,legs.geometry,chitin,shell,rod,tip,claw,dark,blue,frost,white,lava,hot,bronze,eyes,mouth,tongue])item.dispose();
  renderer.dispose();if(!renderer.getContext().isContextLost())renderer.forceContextLoss();
 }};
}
