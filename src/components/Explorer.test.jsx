import {act,cleanup,render,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import Explorer from './Explorer.jsx';

const model=vi.hoisted(()=>({draw:vi.fn(),dispose:vi.fn()}));
vi.mock('../lib/slingPilot.js',()=>({createPilot:()=>model}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks();});

it('follows the pouch, recoils once per throw and releases the renderer on exit',async()=>{
 vi.stubGlobal('WebGL2RenderingContext',class{});
 let frame;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 17;});
 vi.stubGlobal('cancelAnimationFrame',vi.fn());
 const {rerender,unmount}=render(<Explorer x={0} y={0} firing={false} still={false}/>);
 await waitFor(()=>expect(model.draw).toHaveBeenCalled());
 rerender(<Explorer x={-39} y={68} firing={false} still={false}/>);
 const now=performance.now();
 act(()=>frame(now+50));
 expect(model.draw.mock.lastCall.slice(1)).toEqual([-39,68,false,0]);
 rerender(<Explorer x={0} y={0} firing still={false}/>);
 act(()=>frame(now+100));
 expect(model.draw.mock.lastCall[4]).toBeGreaterThan(0);
 act(()=>frame(now+500));
 expect(model.draw.mock.lastCall[4]).toBe(0);
 unmount();
 expect(model.dispose).toHaveBeenCalledOnce();
 expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
});
it('updates the grip without running an idle loop under reduced motion',async()=>{
 vi.stubGlobal('WebGL2RenderingContext',class{});
 vi.stubGlobal('requestAnimationFrame',vi.fn());
 const {rerender}=render(<Explorer x={0} y={0} firing={false} still/>);
 await waitFor(()=>expect(model.draw).toHaveBeenCalled());
 rerender(<Explorer x={40} y={51} firing={false} still/>);
 expect(model.draw).toHaveBeenLastCalledWith(0,40,51,false,0);
 expect(requestAnimationFrame).not.toHaveBeenCalled();
});

it('shows artwork during context loss and only reveals a successful restored frame',async()=>{
 vi.stubGlobal('WebGL2RenderingContext',class{});
 const {container,unmount}=render(<Explorer x={0} y={0} firing={false} still/>);
 const canvas=container.querySelector('canvas'),host=canvas.parentElement;
 await waitFor(()=>expect(host.dataset.ready).toBe('true'));
 const loss=new Event('webglcontextlost',{cancelable:true});
 canvas.dispatchEvent(loss);
 expect(loss.defaultPrevented).toBe(true);
 expect(host.dataset.ready).toBeUndefined();
 expect(canvas.style.visibility).toBe('hidden');
 model.draw.mockImplementationOnce(()=>{throw Error('GPU unavailable');});
 canvas.dispatchEvent(new Event('webglcontextrestored'));
 expect(host.dataset.ready).toBeUndefined();
 canvas.dispatchEvent(new Event('webglcontextrestored'));
 expect(host.dataset.ready).toBe('true');
 expect(canvas.style.visibility).toBe('');
 unmount();
 model.draw.mockClear();
 canvas.dispatchEvent(new Event('webglcontextrestored'));
 expect(model.draw).not.toHaveBeenCalled();
});
