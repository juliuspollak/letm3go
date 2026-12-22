import {WebGLRenderer,Scene,OrthographicCamera,DirectionalLight,HemisphereLight,DodecahedronGeometry,ConeGeometry,BoxGeometry,CylinderGeometry,Group,Mesh,MeshStandardMaterial,SphereGeometry} from 'three';
import {winterGrain} from './winterMaterial.js';
import {createPilot} from './slingPilot.js';
import {createCrawler} from './frostCrawler.js';

// Two shared WebGL contexts, independent of enemy count. Cache animation frames
// in 2D surfaces because a WebGL drawing buffer is discarded after compositing.
export function createModels(){
 const models=[],frames=new Map();
 function model(factory){
  const canvas=document.createElement('canvas');
  const instance=factory(canvas,()=>frames.clear());
  models.push(instance);
  return (key,time,...args)=>{
   let frame=frames.get(key);
   if(!frame){
    const copy=document.createElement('canvas');
    copy.width=canvas.width;copy.height=canvas.height;
    frame={copy,at:-Infinity};frames.set(key,frame);
   }
   if(time-frame.at>=50||time<frame.at){
    try{if(instance.draw(...args)===false)return null;}
    catch{return null;}
    const ctx=frame.copy.getContext('2d');
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(canvas,0,0);frame.at=time;
   }
   return frame.copy;
  };
 }
 function dispose(){models.forEach(m=>m.dispose());frames.clear();}
 let air;
 try{return {air:(kind,time)=>{if(air===null)return null;
  try{air??=model(createAirWing);return air(kind,time,kind,time);}
  catch{air=null;return null;}},pilot:model((canvas,redraw)=>createPilot(canvas,redraw,mountArsenal)),crawler:model(createCrawler),dispose};}
 catch(error){dispose();throw error;}
}

// The pilot's orthographic scene uses field pixels. Mount the receiver at
// the grip, letting the same lights illuminate the gloves and machined metal.
function mountArsenal(scene,resources){
 const parts=new Map();
 function own(resource){resources.push(resource);return resource;}
 const finish=(color,metalness=.4)=>own(winterGrain(new MeshStandardMaterial({color,roughness:.42,metalness})));
 const steel=finish(0x92b1c8),carbon=finish(0x223147),copper=finish(0xdd803c),grip=finish(0x51382c,0);
 const ice=own(new MeshStandardMaterial({color:0x91f5ff,emissive:0x158ada}));
 const plasma=own(new MeshStandardMaterial({color:0xffc056,emissive:0xfb4a0b}));
 function build(id){
  const gun=new Group(),rotor=new Group();
  scene.add(gun);gun.add(rotor);
  const put=(geometry,material,x,y,z,parent=gun)=>{
   const mesh=new Mesh(own(geometry),material);
   mesh.position.set(x,y,z);parent.add(mesh);return mesh;
  };
  const tube=(r,h,x,y,z,m,parent)=>put(new CylinderGeometry(r,r,h,16),m,x,y,z,parent);
  const box=(w,h,d,x,y,z,m)=>put(new BoxGeometry(w,h,d),m,x,y,z);
  const core=id==='nuke'?plasma:ice;
  tube(7,42,0,-1,0,grip);
  for(let i=0;i<5;i++)tube(7.6,2,0,-18+i*4,0,carbon);
  tube(10,32,0,19,0,carbon);
  if(id==='rifle'){
   tube(4,65,0,55,0,steel);
   tube(6,13,0,80,0,carbon);
   tube(5,3,0,70,0,ice);
   box(13,26,16,0,42,0,grip);
   box(5,16,8,8,29,4,steel);
   tube(5,25,11,34,6,carbon);
   tube(6,6,11,23,6,steel);
   tube(4,2,11,19,6,ice);
  }else if(id==='breaker'){
   for(const i of [-1,0,1]){
    const h=i?28:43;
    tube(6,h,12*i,31+h/2,0,steel);
    tube(7,8,12*i,30+h,0,carbon);
    tube(7,2,12*i,25+h,0,ice);
    put(new CylinderGeometry(0,4,12,5),ice,12*i,40+h,0);
   }
   box(36,19,19,0,25,0,carbon);
  }else if(id==='avalanche'){
   tube(18,31,0,24,0,carbon);
   for(let i=0;i<6;i++){
    const a=i*Math.PI/3;
    tube(4.6,37,10*Math.cos(a),55,10*Math.sin(a),steel,rotor);
   }
   for(const h of [40,63,70])tube(15,4,0,h,0,h===63?copper:carbon);
   for(const x of [-18,18])tube(6,28,x,21,0,copper);
  }else{
   tube(14,57,0,35,0,steel);
   for(const x of [-17,17]){
    tube(5,50,x,33,0,carbon);
    tube(5.5,26,x,33,0,core);
    for(const h of [18,48])tube(6,4,x,h,0,steel);
   }
   if(id==='nuke'){
    put(new SphereGeometry(17,20,15),plasma,0,35,10);
    for(const h of [16,54,63])tube(19,5,0,h,0,copper);
    for(const side of [-1,1])box(5,31,6,side*12,35,21,carbon);
   }else{
    for(let i=0;i<7;i++)tube(15,3,0,20+i*6,0,i%2?carbon:ice);
    put(new CylinderGeometry(7,15,13,12),carbon,0,70,0);
    tube(9,4,0,77,0,ice);
   }
  }
  for(const h of [4,12,32])tube(10.5,2,0,h,0,h===12?copper:steel);
  parts.set(id,{gun,rotor});
 }
 return (id,time,x,kick)=>{
  if(id!=='slingshot'&&!parts.has(id))build(id);
  for(const [key,{gun,rotor}] of parts){
   gun.visible=key===id;
   if(!gun.visible)continue;
   gun.position.set(0,-61-kick*6,23);
   gun.rotation.set(-.34-kick*.16,.42,-x*.011+.13);
   rotor.rotation.y=time*.002+kick*1.4;
  }
 };
}

// Reuse a single small render surface across all airborne units.
function createAirWing(canvas){
 const renderer=new WebGLRenderer({canvas,alpha:true,antialias:true});
 renderer.setSize(160,160,false);
 const scene=new Scene(),camera=new OrthographicCamera(-1.6,1.6,1.6,-1.6,.1,20);
 camera.position.set(0,1.9,6);camera.lookAt(0,0,0);
 const sun=new DirectionalLight(0xffefdb,2.7),rim=new DirectionalLight(0x65ccff,3.2);
 sun.position.set(4,6,3);rim.position.set(-3,1,-4);
 scene.add(sun,rim,new HemisphereLight(0xecfbff,0x669dee,1.6));
 const metal=(color)=>winterGrain(new MeshStandardMaterial({color,metalness:.36,roughness:.32}));
 const steel=metal(0x94adbc),dark=metal(0x243e60),ice=metal(0x93e1ff);
 const light=new MeshStandardMaterial({color:0xa1ffff,emissive:0x27bbff});
 const beacon=new MeshStandardMaterial({color:0xffb739,emissive:0xff6600});
 const groups={saucer:new Group(),drone:new Group(),meteor:new Group()};
 const rotors=[];
 const geos=[];
 function piece(parent,geo,mat,x,y,z){
  const item=new Mesh(geo,mat);geos.push(geo);
  item.position.set(x,y,z);parent.add(item);return item;
 }
 const {saucer,drone,meteor}=groups;
 scene.add(saucer,drone,meteor);
 for(const [y,r,h,m] of [[-.22,.49,.2,dark],[-.14,.8,.06,light],[0,1.19,.28,steel],[.1,1.17,.065,dark],[.19,.86,.08,steel]]){
  piece(saucer,new CylinderGeometry(r*.82,r,h,32),m,0,y,0);
 }
 piece(saucer,new SphereGeometry(.55,24,12),dark,0,.16,0);
 piece(saucer,new SphereGeometry(.45,24,12),light,0,.29,0);
 for(let i=0;i<14;i++){
  const a=i*Math.PI/7;
  piece(saucer,new BoxGeometry(.13,.08,.12),i%2?beacon:light,1.09*Math.cos(a),0,1.09*Math.sin(a)).rotation.y=-a;
 }
 piece(drone,new SphereGeometry(.64,16,12),steel,0,0,0).scale.set(1,.69,.78);
 piece(drone,new SphereGeometry(.31,16,10),dark,0,0,.37);
 piece(drone,new SphereGeometry(.18,12,10),beacon,0,0,.61);
 for(const side of [-1,1]){
  piece(drone,new BoxGeometry(.74,.18,.3),dark,side*.67,.05,0).rotation.z=side*.26;
  piece(drone,new CylinderGeometry(.23,.14,.44,12),steel,side*.94,.2,0);
  piece(drone,new CylinderGeometry(.15,.12,.15,12),light,side*.94,-.05,0);
  const rotor=new Group();drone.add(rotor);rotor.position.set(side*.94,.46,0);
  rotors.push(rotor);
  for(const angle of [0,Math.PI/2])piece(rotor,new BoxGeometry(1.05,.04,.12),dark,0,0,0).rotation.y=angle;
 }
 piece(meteor,new DodecahedronGeometry(.93),ice,0,0,0);
 for(let i=0;i<9;i++){
  const a=i*2.4;
  const shard=piece(meteor,new ConeGeometry(.28,.97,5),i%2?ice:steel,.75*Math.cos(a),.67*Math.sin(a),.3);
  shard.rotation.z=a-Math.PI/2;
 }
 return {draw(kind,time){
  for(const [id,group] of Object.entries(groups))group.visible=id===kind;
  saucer.rotation.set(Math.sin(time/500)*.17,time/850,.14);
  drone.rotation.z=.16*Math.sin(time/350);
  rotors.forEach(r=>r.rotation.y=time/36);
  meteor.rotation.set(time/930,time/480,time/750);renderer.render(scene,camera);
 },dispose(){
  for(const r of [...geos,steel,ice,dark,beacon,light])r.dispose();
  renderer.dispose();renderer.forceContextLoss();
 }};
}
