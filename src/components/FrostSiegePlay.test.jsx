import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import FrostSiegePlay from './FrostSiegePlay.jsx';
import {radialOffsets} from '../lib/frostSiegeView.js';
import {verifyFinishedRun} from '../lib/frostSiegeReplay.js';
import {RULES_VERSION} from '../lib/frostSiegeDefs.js';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

// Drives the play surface the way the phone does: stub animation frames,
// painted engine frames and pointer events in canvas pixels.
function mountPlay({weapon='slingshot',level=20,seed=41,people=[],available}={}){
 let frame,stamp=1000;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 1;});
 vi.stubGlobal('cancelAnimationFrame',vi.fn());
 vi.stubGlobal('matchMedia',()=>({matches:true}));
 vi.stubGlobal('PointerEvent',MouseEvent);
 const noop=()=>{};
 const gradient=()=>({addColorStop:noop});
 const context=new Proxy({createLinearGradient:gradient,createRadialGradient:gradient},{get:(target,key)=>target[key]??noop});
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context);
 const finish=vi.fn();
 render(<FrostSiegePlay level={level} weapon={weapon} seed={seed} runId="fs-controls-01" people={people}
  available={available} settings={{sound:false,haptics:false}} onFinish={finish}/>);
 const canvas=screen.getByTestId('frost-canvas');
 const frames=count=>act(()=>{for(let i=0;i<count&&!finish.mock.calls.length;i+=1)frame(stamp+=120);});
 const runUntilFinished=()=>{for(let i=0;i<60&&!finish.mock.calls.length;i+=1)frames(50);};
 return {canvas,finish,frames,runUntilFinished};
}

it('records a slingshot pull as a reversed drag, and ignores a tap',()=>{
 const {canvas,finish,frames,runUntilFinished}=mountPlay({weapon:'slingshot'});
 frames(2);
 // A tap that barely moves the pouch is cancelled, not fired.
 fireEvent.pointerDown(canvas,{clientX:180,clientY:300,pointerId:1});
 fireEvent.pointerMove(canvas,{clientX:184,clientY:303,pointerId:1});
 fireEvent.pointerUp(canvas,{clientX:184,clientY:303,pointerId:1});
 frames(2);
 // A real pull: down and to the right, held for a moment.
 fireEvent.pointerDown(canvas,{clientX:180,clientY:300,pointerId:2});
 fireEvent.pointerMove(canvas,{clientX:220,clientY:360,pointerId:2});
 frames(3);
 fireEvent.pointerUp(canvas,{clientX:220,clientY:360,pointerId:2});
 runUntilFinished();
 const {payload}=finish.mock.calls[0][0];
 expect(payload.v).toBe(RULES_VERSION);
 const shots=payload.inputs.filter(Array.isArray);
 expect(shots).toHaveLength(1);
 expect(shots[0].slice(1,3)).toEqual([40,60]);
 expect(shots[0][4]).toBe(0);
 expect(shots[0][3]).toBeGreaterThan(0);
 expect(shots[0][3]%40).toBe(0);
});

it('rules v5: bounds a slingshot drag to the classic draw in the payload',()=>{
 const {canvas,finish,frames,runUntilFinished}=mountPlay({weapon:'slingshot'});
 frames(2);
 fireEvent.pointerDown(canvas,{clientX:120,clientY:200,pointerId:1});
 fireEvent.pointerMove(canvas,{clientX:360,clientY:440,pointerId:1});
 frames(2);
 fireEvent.pointerUp(canvas,{clientX:360,clientY:440,pointerId:1});
 runUntilFinished();
 const {payload}=finish.mock.calls[0][0];
 const shots=payload.inputs.filter(Array.isArray);
 expect(shots).toHaveLength(1);
 expect(shots[0].slice(1,3)).toEqual([70,78]);
 expect(payload.v).toBe(RULES_VERSION);
});

it('aims direct-fire weapons at the finger, following it before the release',()=>{
 const {canvas,finish,frames,runUntilFinished}=mountPlay({weapon:'rifle'});
 frames(2);
 fireEvent.pointerDown(canvas,{clientX:120,clientY:200,pointerId:1});
 fireEvent.pointerMove(canvas,{clientX:140,clientY:220,pointerId:1});
 frames(1);
 fireEvent.pointerMove(canvas,{clientX:200,clientY:150,pointerId:1});
 fireEvent.pointerUp(canvas,{clientX:200,clientY:150,pointerId:1});
 runUntilFinished();
 const {payload}=finish.mock.calls[0][0];
 const shots=payload.inputs.filter(Array.isArray);
 expect(shots).toHaveLength(1);
 expect(shots[0].slice(1)).toEqual([200,150,0,1]);
});

it('fires the avalanche cannon continuously while the finger stays down and tracks it',()=>{
 const {canvas,finish,frames,runUntilFinished}=mountPlay({weapon:'avalanche'});
 frames(2);
 fireEvent.pointerDown(canvas,{clientX:120,clientY:200,pointerId:1});
 frames(4);
 fireEvent.pointerMove(canvas,{clientX:250,clientY:170,pointerId:1});
 frames(4);
 fireEvent.pointerUp(canvas,{clientX:250,clientY:170,pointerId:1});
 runUntilFinished();
 const {payload}=finish.mock.calls[0][0];
 const shots=payload.inputs.filter(Array.isArray);
 expect(shots.length).toBeGreaterThanOrEqual(4);
 expect(shots.every(shot=>shot[4]===1)).toBe(true);
 expect(new Set(shots.map(shot=>shot[1])).size).toBeGreaterThan(1);
 // Every shot is a direct aim at the finger, never a slingshot pull.
 expect(shots.some(shot=>shot[1]===250&&shot[2]===170)).toBe(true);
});

it('cancels interrupted gestures and saves a terminal tick without waiting for an animation',()=>{
 let frame,stamp=1000;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 1;});
 const cancel=vi.fn();
 vi.stubGlobal('cancelAnimationFrame',cancel);
 vi.stubGlobal('matchMedia',()=>({matches:true}));
 vi.stubGlobal('PointerEvent',MouseEvent);
 const noop=()=>{};
 const gradient=()=>({addColorStop:noop});
 const context=new Proxy({createLinearGradient:gradient,createRadialGradient:gradient},{get:(target,key)=>target[key]??noop});
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context);
 const finish=vi.fn();
 render(<FrostSiegePlay level={1} weapon="slingshot" seed={77} runId="fs-interrupt-01" people={[]}
  settings={{sound:false,haptics:false}} onFinish={finish}/>);
 const canvas=screen.getByTestId('frost-canvas');
 const frames=count=>act(()=>{for(let i=0;i<count&&!finish.mock.calls.length;i++)frame(stamp+=120);});
 frames(2);
 fireEvent.pointerDown(canvas,{clientX:180,clientY:300});
 fireEvent.pointerMove(canvas,{clientX:180,clientY:420});
 frames(15);
 fireEvent.blur(window);
 expect(cancel).toHaveBeenCalledWith(1);
 const stopped=frame;
 frames(30);
 expect(frame).toBe(stopped);
 fireEvent.click(screen.getByRole('button',{name:'Resume'}));
 fireEvent.pointerUp(canvas,{clientX:180,clientY:420});
 fireEvent.pointerDown(canvas,{clientX:180,clientY:300});
 fireEvent.pointerUp(canvas,{clientX:180,clientY:420});
 fireEvent.click(screen.getByRole('button',{name:'Pause'}));
 fireEvent.click(screen.getByRole('button',{name:'Resume'}));
 frames(900);
 expect(finish).toHaveBeenCalledTimes(1);
 const {payload,summary}=finish.mock.calls[0][0];
 expect(payload.inputs).toEqual([]);
 expect(verifyFinishedRun(payload).summary).toEqual(summary);
});

it('rules v6: opens the radial weapon selector and records the swap',()=>{
 const {finish,frames,runUntilFinished}=mountPlay({weapon:'slingshot',level:1,seed:9,
  available:['slingshot','rifle','avalanche']});
 frames(2);
 // Closed by default: only the equipped weapon chip is on screen, with its ammo badge.
 const hub=screen.getByRole('button',{name:/Classic Slingshot/});
 expect(hub.getAttribute('aria-expanded')).toBe('false');
 expect(screen.queryByRole('button',{name:/Avalanche Cannon/})).toBeNull();
 expect(screen.getByText('∞')).toBeTruthy();
 fireEvent.click(hub);
 expect(hub.getAttribute('aria-expanded')).toBe('true');
 // The radial shows every unlocked weapon with its own ammunition or heat label.
 const rifle=screen.getByRole('button',{name:/Frost Rifle, 8 \/ 24/});
 const cannon=screen.getByRole('button',{name:/Avalanche Cannon, Heat 0%/});
 expect(screen.getByRole('button',{name:/Classic Slingshot equipped/})).toBeTruthy();
 fireEvent.click(rifle);
 // Picking closes the wheel again and leaves the battlefield clear.
 expect(screen.queryByRole('button',{name:/Avalanche Cannon/})).toBeNull();
 frames(3);
 expect(screen.getByRole('button',{name:/Frost Rifle: 8 \/ 24/})).toBeTruthy();
 expect(cannon).toBeTruthy();
 runUntilFinished();
 const {payload,summary}=finish.mock.calls[0][0];
 const equip=payload.inputs.find(input=>input.equip);
 expect(equip).toMatchObject({equip:'rifle'});
 expect(payload.v).toBe(RULES_VERSION);
 // The recorded swap replays to exactly the run that was played.
 expect(verifyFinishedRun(payload).summary).toEqual(summary);
});

it('rules v6: the radial fan never laps its own buttons on a phone',()=>{
 // Every button keeps a clear gap from its neighbours and from the hub, so a
 // one-thumb tap can only ever land on the weapon the player meant.
 const boxesFor=count=>{
  const boxes=radialOffsets(count).map(([dx,dy])=>({left:dx,right:dx+68,bottom:dy,top:dy+86}));
  if(count>1)boxes.push({left:0,right:60,bottom:0,top:60});
  return boxes;
 };
 for(const count of [2,3]){
  const boxes=boxesFor(count);
  expect(radialOffsets(count)).toHaveLength(count);
  for(let a=0;a<boxes.length;a+=1){
   for(let b=a+1;b<boxes.length;b+=1){
    const first=boxes[a],second=boxes[b];
    const lapped=first.left<second.right&&second.left<first.right
     &&first.bottom<second.top&&second.bottom<first.top;
    expect(lapped,`${count} weapons, buttons ${a} and ${b}`).toBe(false);
   }
  }
 }
 expect(radialOffsets(1)).toEqual([[0,0]]);
 // The component hands those offsets to the stylesheet, which turns them into
 // the button's own left and bottom edges.
 const {frames}=mountPlay({weapon:'slingshot',level:1,seed:17,available:['slingshot','rifle','avalanche']});
 frames(2);
 fireEvent.click(screen.getByRole('button',{name:/Classic Slingshot/}));
 const items=document.querySelectorAll('.frost-radial-item');
 expect(items).toHaveLength(3);
 expect([...items].map(item=>[item.style.getPropertyValue('--dx'),item.style.getPropertyValue('--dy')]))
  .toEqual(radialOffsets(3).map(([dx,dy])=>[`${dx}px`,`${dy}px`]));
});

it('rules v6: a rapid double switch lands on the second pick and never fires',()=>{
 const {canvas,finish,frames,runUntilFinished}=mountPlay({weapon:'slingshot',level:1,seed:13,
  available:['slingshot','rifle','avalanche']});
 frames(2);
 const hub=()=>screen.getByRole('button',{name:/: .* weapon selector/});
 // Open the selector, then pick the rifle: the swap is recorded on the next step.
 fireEvent.click(screen.getByRole('button',{name:/Classic Slingshot/}));
 fireEvent.click(screen.getByRole('button',{name:/Frost Rifle, 8 \/ 24/}));
 frames(2);
 expect(hub().getAttribute('aria-label')).toMatch(/^Frost Rifle: 8 \/ 24/);
 // While the selector is open the battlefield ignores every touch, so a stray
 // tap can neither fire the weapon behind it nor leave a drag to release later.
 fireEvent.click(hub());
 fireEvent.pointerDown(canvas,{clientX:180,clientY:300,pointerId:1});
 fireEvent.pointerMove(canvas,{clientX:220,clientY:360,pointerId:1});
 fireEvent.pointerUp(canvas,{clientX:220,clientY:360,pointerId:1});
 frames(1);
 expect(hub().getAttribute('aria-expanded')).toBe('true');
 fireEvent.click(screen.getByRole('button',{name:'Close weapon selector'}));
 // Pick again inside the 320 ms switch window: the request waits its turn
 // instead of being swallowed by the cool-down.
 fireEvent.click(hub());
 fireEvent.click(screen.getByRole('button',{name:/Avalanche Cannon, Heat 0%/}));
 frames(3);
 expect(hub().getAttribute('aria-label')).toMatch(/^Avalanche Cannon: Heat 0%/);
 runUntilFinished();
 const {payload,summary}=finish.mock.calls[0][0];
 const swaps=payload.inputs.filter(input=>input.equip).map(input=>input.equip);
 expect(swaps).toEqual(['rifle','avalanche']);
 expect(payload.inputs.filter(Array.isArray)).toHaveLength(0);
 expect(verifyFinishedRun(payload).summary).toEqual(summary);
});

it('rules v6: a locked weapon never appears in the radial selector',()=>{
 const {frames}=mountPlay({weapon:'slingshot',level:1,seed:11,available:['slingshot','rifle']});
 frames(2);
 fireEvent.click(screen.getByRole('button',{name:/Classic Slingshot/}));
 expect(screen.getByRole('button',{name:/Frost Rifle/})).toBeTruthy();
 expect(screen.queryByRole('button',{name:/Avalanche Cannon/})).toBeNull();
 // Tapping the backdrop closes the selector without firing or switching.
 fireEvent.click(screen.getByRole('button',{name:'Close weapon selector'}));
 expect(screen.getByRole('button',{name:/Classic Slingshot/}).getAttribute('aria-expanded')).toBe('false');
});
