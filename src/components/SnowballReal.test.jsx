import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SnowballReal from './SnowballReal.jsx';
import {snowballAR} from '../lib/snowballAR.js';

vi.mock('../lib/snowballAR.js',()=>{
 const listeners=new Map();
 // The native frame: the camera looks down -Z from (0, 1.5, 0) and the ARKit
 // raycast under the crosshair found a wall 3 m ahead.
 const aim={point:[0,1.5,-3],normal:[0,0,1],source:'surface'};
 const frame={matrix:[1,0,0,0, 0,1,0,0, 0,0,-1,-1, 0,0,0,1],camera:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,1.5,0,1],width:390,height:844,tracking:'normal',aim,targets:[],shared:[],sharedPatches:[],participants:[],peers:[]};
 const ar={
  available:vi.fn(()=>true),
  start:vi.fn(async()=>{listeners.get('frame')?.({...frame,matrix:Array(16).fill(0),camera:Array(16).fill(0)});}),
  stop:vi.fn(async()=>{}),
  sync:vi.fn(async()=>{}),
  notifyHit:vi.fn(async()=>{}),
  addSplat:vi.fn(async()=>{}),
  openSettings:vi.fn(async()=>{}),
  addListener:vi.fn(async(event,callback)=>{listeners.set(event,callback);return {remove:()=>listeners.delete(event)};}),
  emit:(event,data)=>listeners.get(event)?.(data),
  frame,
 };
 return {snowballAR:ar,snowballARAvailable:ar.available};
});

const {showModal,close}=HTMLDialogElement.prototype;

beforeEach(()=>{
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.clearAllMocks();
 snowballAR.available.mockReturnValue(true);
});
afterEach(()=>{cleanup();Object.assign(HTMLDialogElement.prototype,{showModal,close});localStorage.clear();});

const PERSON={id:'person-1',kind:'person',center:[0,1.1,-1.2],radius:.36,height:1.6,confidence:.9};

describe('SnowballReal',()=>{
 it('explains that Real mode needs the iPhone app when the plugin is missing',()=>{
  snowballAR.available.mockReturnValue(false);
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  expect(screen.getByText(/this mode needs the iPhone app/i)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Play solo'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Create room'})).toBeDisabled();
 });

 it('starts the native session in solo and shows the camera overlay with a crosshair',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalledWith({roomCode:'',userId:'',name:'Player',players:[]}));
  expect(screen.getByRole('dialog',{name:'Real snowball'})).toBeInTheDocument();
  expect(screen.getByText(/Move slowly to scan the room/i)).toBeInTheDocument();
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  expect(screen.getByText(/Surface found/i)).toBeInTheDocument();
  // No object detection or manual target-selection controls anywhere in the flow.
  expect(document.querySelector('.snow-real-crosshair')).toBeTruthy();
  expect(document.querySelector('.snow-real-view')).toBeTruthy();
  expect(screen.queryByRole('button',{name:/target/i})).toBeNull();
  expect(screen.queryByText(/detect/i)).toBeNull();
  expect(screen.queryByText(/\+Target/i)).toBeNull();
 });

 it('throws the moment the player releases, with no drag or target selection',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  const view=document.querySelector('.snow-real-view');
  // Before ARKit has produced a camera pose a tap throws nothing.
  fireEvent.pointerDown(view,{pointerId:1,button:0,clientX:10,clientY:10});
  fireEvent.pointerUp(view,{pointerId:1,button:0,clientX:10,clientY:10});
  await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent(/camera is still starting/i));
  expect(snowballAR.addSplat).not.toHaveBeenCalled();
  // Once the camera is running, a tap: press and release on the camera view.
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  fireEvent.pointerDown(view,{pointerId:2,button:0,clientX:10,clientY:10});
  fireEvent.pointerUp(view,{pointerId:2,button:0,clientX:10,clientY:10});
  await waitFor(()=>expect(snowballAR.addSplat).toHaveBeenCalled());
  const splat=snowballAR.addSplat.mock.calls[0][0];
  expect(splat.position[0]).toBe(0);
  expect(splat.position[1]).toBe(1.5);
  expect(splat.position[2]).toBeCloseTo(-3+splat.radius*.15,6);
  expect(splat.normal).toEqual([0,0,1]);
  expect(splat.radius).toBeGreaterThan(0);
  expect(splat.id).toMatch(/^splat-/);
  // The throw lands on the wall: a splat pops at the crosshair, never a "Miss!".
  await waitFor(()=>expect(document.querySelector('.snow-splat')).toBeTruthy());
  expect(screen.getByRole('status')).not.toHaveTextContent(/Miss/i);
  expect(document.querySelector('.snow-reward')).toBeNull();
 });

 it('stops the native session when the overlay closes',async()=>{
  const onClose=vi.fn();
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={onClose}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button',{name:'Close game'}));
  await waitFor(()=>expect(snowballAR.stop).toHaveBeenCalled());
  expect(screen.getByRole('button',{name:'Play solo'})).toBeInTheDocument();
 });

 it('draws snow another phone scored on a shared target',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,targets:[PERSON]}));
  await waitFor(()=>expect(snowballAR.sync).toHaveBeenCalled());
  const patch={id:'person-1|7',targetId:'person-1',local:[0,.1,.1],radius:.11};
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,targets:[PERSON],sharedPatches:[patch]}));
  await waitFor(()=>expect(snowballAR.sync).toHaveBeenCalledWith(expect.objectContaining({
   targets:[expect.objectContaining({id:'person-1',patches:[expect.objectContaining({id:'person-1|7',local:[0,.1,.1]})]})],
  })));
  // The patch from the other phone pops a splat on the target, with no +points.
  await waitFor(()=>expect(document.querySelector('.snow-splat')).toBeTruthy());
  expect(document.querySelector('.snow-reward')).toBeNull();
 });

 it('flies a solo throw into a person in the way, covers them and scores',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,targets:[PERSON]}));
  const view=document.querySelector('.snow-real-view');
  fireEvent.pointerDown(view,{pointerId:1,button:0,clientX:195,clientY:400});
  fireEvent.pointerUp(view,{pointerId:1,button:0,clientX:195,clientY:400});
  await waitFor(()=>expect(screen.getByText(/Direct hit!/i)).toBeInTheDocument(),{timeout:4000});
  expect(screen.getByRole('status')).toHaveTextContent(/Direct hit!/);
  expect(screen.getByRole('status')).toHaveTextContent(/\+10/);
  expect(screen.getByText(/10 pts/)).toBeInTheDocument();
  // The person is in front of the wall, so the ball snowed them and no wall splat.
  expect(snowballAR.addSplat).not.toHaveBeenCalled();
  await waitFor(()=>expect(snowballAR.sync).toHaveBeenCalledWith(expect.objectContaining({
   targets:[expect.objectContaining({id:'person-1',patches:[expect.objectContaining({id:'person-1|1'})]})],
  })));
  expect(document.querySelector('.snow-splat')).toBeTruthy();
  expect(document.querySelector('.snow-reward')).toHaveTextContent('+10');
  // A solo player who is not linked to an account gets no nameplate clutter.
  expect(document.querySelector('.snow-real-plate')).toBeNull();
 });

 it('alerts the player when another phone snows them',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('hit',{name:'Bo',userId:'u-b'}));
  await waitFor(()=>expect(screen.getByText(/Bo snowed you!/)).toBeInTheDocument());
 });

 it('vibrates exactly once per accepted hit even when the alert is retried',async()=>{
  const vibrate=vi.fn();
  Object.defineProperty(navigator,'vibrate',{value:vibrate,configurable:true});
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('hit',{name:'Bo',userId:'u-b',kind:'snow',hitId:'hit-1'}));
  await waitFor(()=>expect(screen.getByText(/Bo snowed you!/)).toBeInTheDocument());
  expect(vibrate).toHaveBeenCalledTimes(1);
  // The same accepted hit arriving again (a retry) is not felt twice.
  act(()=>snowballAR.emit('hit',{name:'Bo',userId:'u-b',kind:'snow',hitId:'hit-1'}));
  expect(vibrate).toHaveBeenCalledTimes(1);
  // A second accepted hit is felt once more.
  act(()=>snowballAR.emit('hit',{name:'Bo',userId:'u-b',kind:'snow',hitId:'hit-2'}));
  expect(vibrate).toHaveBeenCalledTimes(2);
 });

 it('labels a linked player but leaves unlinked people and the room unlabelled',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,participants:[{id:'peer',userId:'u-b',name:'Bo',position:[-.3,1.2,-3]}]}));
  // The connected player is shown as a labelled beacon (Bo).
  await waitFor(()=>expect(document.querySelector('.snow-real-plate')).toBeTruthy());
  expect(document.querySelector('.snow-real-plate')).toHaveTextContent(/Bo/);
  // An unlinked person in view is not labelled, and nothing in the room is "Object".
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,targets:[PERSON]}));
  await waitFor(()=>expect(snowballAR.sync).toHaveBeenCalled());
  expect(document.querySelector('.snow-real-plate')).toBeNull();
  expect(document.body.textContent).not.toMatch(/Object/);
 });

 it('shows that a longer hold throws ice, and the ball in flight is small',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  const view=document.querySelector('.snow-real-view');
  // Press and keep holding: the badge under the crosshair starts at HOLD (snow),
  // and once the hold passes a second it says the release will throw ICE.
  fireEvent.pointerDown(view,{pointerId:1,button:0,clientX:195,clientY:420});
  await waitFor(()=>expect(document.querySelector('.snow-real-kind')).toHaveTextContent('HOLD'));
  expect(document.querySelector('.snow-real-kind').dataset.kind).toBe('snow');
  const feed=setInterval(()=>act(()=>snowballAR.emit('frame',snowballAR.frame)),180);
  try{await waitFor(()=>expect(document.querySelector('.snow-real-kind')).toHaveTextContent(/^ICE$/),{timeout:2500});}
  finally{clearInterval(feed);}
  expect(document.querySelector('.snow-real-kind').dataset.kind).toBe('ice');
  expect(document.querySelector('.snow-real-crosshair').dataset.charge).toBe('ice');
  expect(document.querySelector('.ice-meter')).toHaveTextContent(/ICE BALL/);
  fireEvent.pointerUp(view,{pointerId:1,button:0,clientX:195,clientY:420});
  // The release throws the ice ball the crosshair promised, and it is small.
  await waitFor(()=>{
   const thrown=snowballAR.sync.mock.calls.flatMap(call=>call[0].balls||[]);
   expect(thrown.length).toBeGreaterThan(0);
   expect(thrown[0].kind).toBe('ice');
   expect(thrown[0].radius).toBeCloseTo(.018,6);
  });
  expect(document.querySelector('.snow-real-kind')).toBeNull();
 });

 it('a throw at the wall with no surface reading still lands straight ahead',async()=>{
  render(<SnowballReal owner="owner-1" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  // No ARKit surface this frame: the JS falls back to 3 m along the crosshair ray.
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,aim:null}));
  const view=document.querySelector('.snow-real-view');
  fireEvent.pointerDown(view,{pointerId:1,button:0,clientX:195,clientY:500});
  fireEvent.pointerUp(view,{pointerId:1,button:0,clientX:195,clientY:500});
  await waitFor(()=>expect(snowballAR.addSplat).toHaveBeenCalled());
  const splat=snowballAR.addSplat.mock.calls[0][0];
  expect(splat.position[0]).toBe(0);
  expect(splat.position[2]).toBeCloseTo(-3+splat.radius*.15,6);
  expect(splat.normal[2]).toBeCloseTo(1,6);
 });
});

it('cancels a charge when AR is interrupted and requires a new tracked frame',async()=>{
 render(<SnowballReal owner="one" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
 await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
 const view=document.querySelector('.snow-real-view');
 act(()=>snowballAR.emit('frame',snowballAR.frame));
 fireEvent.pointerDown(view,{pointerId:3,button:0});
 act(()=>snowballAR.emit('status',{interrupted:true}));
 fireEvent.pointerUp(view,{pointerId:3,button:0});
 expect(document.querySelector('.snow-real-kind')).toBeNull();
 act(()=>snowballAR.emit('frame',{...snowballAR.frame,tracking:'limited'}));
 expect(screen.getByRole('status')).toHaveTextContent(/recover tracking/);
 expect(snowballAR.addSplat).not.toHaveBeenCalled();
 act(()=>snowballAR.emit('frame',{...snowballAR.frame,aim:{source:'ray'}}));
 expect(screen.getByRole('status')).toHaveTextContent(/Estimated distance/);
});

it('separates a nearby connection from an aligned participant and clears it on disconnect',async()=>{
 const api=await import('../lib/snowRealRoom.js');
 const roomApi=await import('../lib/snowRoom.js');
 const room={id:'private-room',code:'ABCDEF',ticket:'private-ticket',me:'a',host:'b',offset:0,revision:2,
  starts:new Date(Date.now()-1000).toISOString(),now:new Date().toISOString(),
  players:[{userId:'a',name:'Ann',life:6,points:0},{userId:'b',name:'Bo',life:6,points:0},{userId:'c',name:'Cal',life:6,points:0}]};
 const rpc=vi.spyOn(api,'realRoom').mockResolvedValue(room);
 const follow=vi.spyOn(roomApi,'followRoom').mockReturnValue(()=>{});
 try{
  render(<SnowballReal owner="ann" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:room.code}});
  fireEvent.click(screen.getByRole('button',{name:'Join'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalledWith(expect.objectContaining({roomCode:room.id,ticket:room.ticket})));
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  expect(screen.getByText(/Bo · Connecting/)).toBeInTheDocument();
  act(()=>snowballAR.emit('peers',{peers:[{userId:'b',ticket:'paired'}]}));
  expect(screen.getByText(/Bo · Scanning/)).toBeInTheDocument();
  act(()=>snowballAR.emit('frame',{...snowballAR.frame,participants:[{id:'b',userId:'b',position:[0,0,-2]}]}));
  expect(screen.getByText(/Bo · Aligned/)).toBeInTheDocument();
  expect(screen.getByText(/Connecting nearby phones/)).toBeInTheDocument();
  act(()=>snowballAR.emit('peers',{peers:[{userId:'b',ticket:'paired'},{userId:'c',ticket:'paired-c'}]}));
  expect(screen.getByText(/Aim all phones/)).toBeInTheDocument();
  act(()=>snowballAR.emit('peers',{peers:[]}));
  expect(screen.getByText(/Bo · Connecting/)).toBeInTheDocument();
 }finally{cleanup();rpc.mockRestore();follow.mockRestore();}
});

it('drops an in-flight throw and ignores camera frames while backgrounded',async()=>{
 render(<SnowballReal owner="one" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
 await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
 const view=document.querySelector('.snow-real-view');
 act(()=>snowballAR.emit('frame',snowballAR.frame));
 fireEvent.pointerDown(view,{pointerId:1,button:0});
 fireEvent.pointerUp(view,{pointerId:1,button:0});
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
 try{
  fireEvent(document,new Event('visibilitychange'));
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  hidden.mockReturnValue(false);
  fireEvent(document,new Event('visibilitychange'));
  expect(screen.getByRole('status')).toHaveTextContent(/Tracking paused/);
  expect(snowballAR.sync).toHaveBeenLastCalledWith({targets:[],balls:[]});
  expect(snowballAR.addSplat).not.toHaveBeenCalled();
  act(()=>snowballAR.emit('frame',snowballAR.frame));
  expect(screen.getByRole('status')).toHaveTextContent(/Surface found/);
 }finally{hidden.mockRestore();}
});

it('lets players leave after refusing camera permission without opening Settings',async()=>{
 render(<SnowballReal owner="one" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Play solo'}));
 await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
 act(()=>snowballAR.emit('status',{error:'camera_permission',permission:'denied'}));
 fireEvent.click(screen.getByRole('button',{name:'Back to Real menu'}));
 expect(screen.getByRole('button',{name:'Play solo'})).toBeInTheDocument();
 expect(snowballAR.stop).toHaveBeenCalled();
 expect(snowballAR.openSettings).not.toHaveBeenCalled();
});

it('keeps the streak unchanged through rejected and failed Real hits',async()=>{
 const api=await import('../lib/snowRealRoom.js');
 const roomApi=await import('../lib/snowRoom.js');
 const room={id:'pair',code:'ABCDEF',ticket:'mine',me:'a',host:'b',offset:0,revision:2,
  starts:new Date(Date.now()-1000).toISOString(),now:new Date().toISOString(),
  players:[{userId:'a',name:'Ann',life:6,points:0},{userId:'b',name:'Bo',life:6,points:0}]};
 const rpc=vi.spyOn(api,'realRoom').mockResolvedValue(room);
 const follow=vi.spyOn(roomApi,'followRoom').mockReturnValue(()=>{});
 const submit=vi.fn().mockResolvedValueOnce({...room,blocked:true,award:0})
  .mockRejectedValueOnce(Object.assign(Error('Offline'),{timedOut:true})).mockResolvedValueOnce({...room,revision:3,blocked:false,award:10,
   players:[room.players[0],{...room.players[1],life:5}]});
 const register=vi.spyOn(api,'registerThrow').mockReturnValue(submit);
 try{
  render(<SnowballReal owner="ann" photos={{}} onBack={()=>{}} onClose={()=>{}}/>);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:room.code}});
  fireEvent.click(screen.getByRole('button',{name:'Join'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  act(()=>snowballAR.emit('peers',{peers:[{userId:'b',ticket:'peer'}]}));
  const view=document.querySelector('.snow-real-view');
  for(const [i,label] of [/Blocked!/,/Offline/,/\+10 pts/].entries()){
   act(()=>snowballAR.emit('frame',{...snowballAR.frame,participants:[{id:'b',userId:'b',position:[0,1.2,-1.2]}]}));
   fireEvent.pointerDown(view,{pointerId:i+1,button:0});
   fireEvent.pointerUp(view,{pointerId:i+1,button:0});
   await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent(label));
   expect(document.querySelector('.snow-score b')).toBeNull();
   expect(snowballAR.notifyHit).toHaveBeenCalledTimes(i===2?1:0);
   if(i===1){
    expect(rpc).toHaveBeenLastCalledWith('state',room.code);
    expect(submit).toHaveBeenCalledTimes(2);
   }
  }
 }finally{cleanup();register.mockRestore();rpc.mockRestore();follow.mockRestore();}
});

it('signals Real shield losses once and leaves knockout feedback to the peer alert',async()=>{
 const api=await import('../lib/snowRealRoom.js');
 const roomApi=await import('../lib/snowRoom.js');
 const room={id:'pair',code:'ABCDEF',ticket:'mine',me:'a',host:'b',offset:0,revision:1,
  starts:new Date(Date.now()-1000).toISOString(),now:new Date().toISOString(),
  players:[{userId:'a',name:'Ann',life:6,shieldHP:3,points:0},{userId:'b',name:'Bo',life:6,points:0}]};
 const rpc=vi.spyOn(api,'realRoom').mockResolvedValue(room);
 const follow=vi.spyOn(roomApi,'followRoom').mockReturnValue(()=>{});
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 try{
  render(<SnowballReal owner="ann" photos={{}} onClose={()=>{}}/>);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:room.code}});
  fireEvent.click(screen.getByRole('button',{name:'Join'}));
  await waitFor(()=>expect(snowballAR.start).toHaveBeenCalled());
  for(const [revision,shieldHP,life] of [[2,2,6],[2,2,6],[3,0,6],[4,1,6],[5,0,0]]){
   rpc.mockResolvedValue({...room,revision,players:[{...room.players[0],shieldHP,life},room.players[1]]});
   await act(async()=>follow.mock.calls[0][1]());
  }
  act(()=>snowballAR.emit('hit',{name:'Bo',hitId:'final'}));
  expect(vibrate.mock.calls).toEqual([[35],[55],[25]]);
 }finally{rpc.mockRestore();follow.mockRestore();vi.unstubAllGlobals();}
});
