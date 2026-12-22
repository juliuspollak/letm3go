import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import FrostSiegePlay from './FrostSiegePlay.jsx';
import {verifyFinishedRun} from '../lib/frostSiegeReplay.js';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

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
