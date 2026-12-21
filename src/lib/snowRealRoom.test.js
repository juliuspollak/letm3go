import {expect,it,vi} from 'vitest';
import {realRoom,registerThrow} from './snowRealRoom.js';

it('uses the Real endpoint for room actions and reports a server refusal',async()=>{
 const rpc=vi.fn(()=>({abortSignal:async()=>({error:{code:'P0001',message:'Player is not paired.'}})}));
 await expect(realRoom('state','ABCDEF',{},{rpc})).rejects.toThrow('not paired');
 expect(rpc).toHaveBeenCalledWith('snow_real',{p_action:'state',p_code:'ABCDEF',p_data:{}});
});
it('submits only relative metres and binds contact to the registered launch',async()=>{
 const request=vi.fn(async()=>({id:'shot'}));
 const ball={origin:[2,1,5],aim:[2,1,2],power:{charge:1},age:0};
 const send=registerThrow('ABCDEF',ball,request);
 ball.age=.22;
 await send({userId:'bob',center:[2,.75,2.4]},'paired');
 expect(request.mock.calls).toEqual([
  ['throw','ABCDEF',{held:3600,delta:[0,0,-3]}],
  ['impact','ABCDEF',{id:'shot',age:.22,target:'bob',ticket:'paired',center:[0,-.25,-2.6]}],
 ]);
});
it('does not submit a hit for an expired launch',async()=>{
 const request=vi.fn(async()=>{throw Error('reconnect');});
 const send=registerThrow('ABCDEF',{origin:[0,0,0],aim:[0,0,-2],power:{charge:0}},request);
 await expect(send({center:[0,0,-2]},'ticket')).rejects.toThrow(/reconnect/);
 expect(request).toHaveBeenCalledOnce();
});
