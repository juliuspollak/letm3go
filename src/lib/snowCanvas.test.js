import {afterEach,expect,it,vi} from 'vitest';
import {snowCanvas} from './snowCanvas.js';

afterEach(()=>vi.useRealTimers());
it('retries a transient exception even without an animation loop, and cancels retries on loss or exit',()=>{
 vi.useFakeTimers();
 const canvas=document.createElement('canvas'),host=document.createElement('div');
 host.append(canvas);
 const fail=()=>{throw Error('transient');};
 const model={draw:vi.fn().mockImplementationOnce(fail),dispose:vi.fn()};
 const renderer=snowCanvas(canvas,model,'ready',()=>renderer.draw());
 renderer.draw();
 renderer.draw();
 expect(model.draw).toHaveBeenCalledOnce();
 expect(canvas.style.visibility).toBe('hidden');
 vi.advanceTimersByTime(100);
 expect(host.dataset.ready).toBe('true');
 model.draw.mockImplementation(fail);
 renderer.draw();
 canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
 vi.advanceTimersByTime(500);
 expect(model.draw).toHaveBeenCalledTimes(3);
 canvas.dispatchEvent(new Event('webglcontextrestored'));
 renderer.dispose();
 vi.advanceTimersByTime(500);
 expect(model.draw).toHaveBeenCalledTimes(4);
 expect(model.dispose).toHaveBeenCalledOnce();
});
