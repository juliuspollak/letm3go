import {afterEach,expect,it,vi} from 'vitest';
import {snowClock} from './snowClock.js';

afterEach(()=>vi.useRealTimers());
it('pauses flight time and damage together, even through repeated backgrounding',()=>{
 vi.useFakeTimers();
 const clock=snowClock(),hit=vi.fn(),cancelled=vi.fn();
 const start=clock.time();
 clock.after(820,hit);
 vi.advanceTimersByTime(300);
 clock.pause();
 clock.pause();
 const cancel=clock.after(5,cancelled);
 vi.advanceTimersByTime(10000);
 expect(clock.time()-start).toBe(300);
 cancel();
 clock.resume();
 vi.advanceTimersByTime(200);
 clock.pause();
 vi.advanceTimersByTime(5000);
 clock.resume();
 vi.advanceTimersByTime(319);
 expect(hit).not.toHaveBeenCalled();
 vi.advanceTimersByTime(1);
 expect(hit).toHaveBeenCalledExactlyOnceWith(start+820);
 expect(cancelled).not.toHaveBeenCalled();
});
