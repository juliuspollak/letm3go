import {cleanup,renderHook} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useShieldBreak} from './snowFeedback.js';

const impact=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>true},registerPlugin:()=>({impact})}));
afterEach(()=>{cleanup();vi.clearAllMocks();});

it('gives a medium impact for each lost block and a heavy impact on the last one',()=>{
 const {rerender}=renderHook(remaining=>useShieldBreak(remaining),{initialProps:6});
 expect(impact).not.toHaveBeenCalled();
 for(let n=5;n>=0;n--){
  rerender(n);
  rerender(n);
  expect(impact).toHaveBeenCalledTimes(6-n);
  expect(impact).toHaveBeenLastCalledWith({heavy:n===0});
 }
 rerender(1);
 expect(impact).toHaveBeenCalledTimes(6);
 rerender(0);
 expect(impact).toHaveBeenCalledTimes(7);
 expect(impact).toHaveBeenLastCalledWith({heavy:true});
});
