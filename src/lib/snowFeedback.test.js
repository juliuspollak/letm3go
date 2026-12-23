import {afterEach,expect,it,vi} from 'vitest';
import {buzz} from './snowFeedback.js';

const impact=vi.hoisted(()=>vi.fn(async()=>{}));
const native=vi.hoisted(()=>({value:true}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>native.value},registerPlugin:()=>({impact})}));
afterEach(()=>{native.value=true;vi.clearAllMocks();vi.unstubAllGlobals();});

it('uses the native impact engine with the requested weight',()=>{
 buzz();
 buzz(55,true);
 expect(impact.mock.calls.map(call=>call[0])).toEqual([{heavy:false},{heavy:true}]);
});

it('falls back to vibration in a browser without the native plugin',()=>{
 native.value=false;
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 buzz(30,true);
 expect(impact).not.toHaveBeenCalled();
 expect(vibrate).toHaveBeenCalledWith(30);
});
