import {it,vi,expect} from 'vitest';
import {matchTime,snowRoom,followRoom,rememberRoom,previousRoom,mirrorWindow,splitShot,availableMirror,newerSnapshot} from './snowRoom.js';

it('uses server time to switch from lobby to countdown, match and results',()=>{
 expect(matchTime(null).phase).toBe('lobby');
 const room={starts:new Date(12000).toISOString(),offset:2000};
 expect(matchTime(room,7000)).toEqual({phase:'countdown',seconds:3});
 expect(matchTime(room,10000)).toEqual({phase:'live',seconds:60});
 expect(matchTime(room,69999)).toEqual({phase:'live',seconds:1});
 expect(matchTime(room,70000)).toEqual({phase:'finished'});
});
it('submits the target without a caller identity or point value',async()=>{
 const client={rpc:vi.fn(()=>({abortSignal:async()=>({data:{now:new Date().toISOString(),award:10}})}))};
 expect(await snowRoom('hit','A0F41B','opponent',client)).toMatchObject({award:10});
 expect(client.rpc).toHaveBeenCalledWith('snow_room',{p_action:'hit',p_code:'A0F41B',p_target:'opponent'});
});
it('refreshes from private signals and polling, then stops both on exit',async()=>{
 vi.useFakeTimers();
 try{
  const read=vi.fn();
  const channel={on:vi.fn().mockReturnThis(),subscribe:vi.fn().mockReturnThis()};
  const client={channel:vi.fn(()=>channel),removeChannel:vi.fn(),realtime:{setAuth:vi.fn(async()=>{})}};
  const stop=followRoom('test',read,client);
  await vi.advanceTimersByTimeAsync(2500);
  expect(client.channel).toHaveBeenCalledWith('snow:test',{config:{private:true}});
  channel.on.mock.calls[0][2]();
  expect(read).toHaveBeenCalledTimes(2);
  stop();vi.advanceTimersByTime(5000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(client.removeChannel).toHaveBeenCalledWith(channel);
 }finally{vi.useRealTimers();}
});

it('only offers an interrupted match to the same account within its lifetime',()=>{
 vi.useFakeTimers();
 try{
  rememberRoom('a','BC01EF');
  expect(previousRoom('b')).toBeNull();
  expect(previousRoom('a')).toBe('BC01EF');
  vi.advanceTimersByTime(1800001);
  expect(previousRoom('a')).toBeNull();
  rememberRoom('a','ABC123');rememberRoom('a',null);
  expect(previousRoom('a')).toBeNull();
 }finally{vi.useRealTimers();}
});

it('opens five shared mirror windows and submits a whole volley in one request',async()=>{
 expect([60,55,54,49,48,12,7,6,0].map(mirrorWindow)).toEqual([0,0,null,null,1,4,4,null,null]);
 const client={rpc:vi.fn(()=>({abortSignal:async()=>({data:{now:new Date().toISOString(),award:85}})}))};
 await splitShot('ABCDEF',[{userId:'a'},{gift:true}],2,client);
 expect(client.rpc).toHaveBeenCalledExactlyOnceWith('snow_split',{p_code:'ABCDEF',p_targets:['a'],p_gift:true,p_wave:2});
});

it('only offers unspent mirror waves on upgraded rooms',()=>{
 expect(availableMirror(60,{shield:false})).toBeNull();
 expect(availableMirror(60,{shieldHP:0,lastMirror:0})).toBeNull();
 expect(availableMirror(48,{shieldHP:0,lastMirror:0})).toBe(1);
});

it('rejects stale polls and replies from other rooms',()=>{
 const current={id:'A',revision:4,now:new Date(60000).toISOString()};
 expect(newerSnapshot(current,{...current,now:new Date(59000).toISOString()})).toBe(current);
 expect(newerSnapshot(current,{...current,id:'B',revision:5})).toBe(current);
});

it('aborts a stalled scoring request without replaying the shot',async()=>{
 vi.useFakeTimers();
 try{
  const client={rpc:vi.fn(()=>({abortSignal:signal=>new Promise(resolve=>{
   signal.addEventListener('abort',()=>resolve({error:{code:'aborted'}}));
  })}))};
  const pending=expect(snowRoom('hit','ABCDEF','target',client)).rejects.toThrow('Connection interrupted');
  await vi.advanceTimersByTimeAsync(8000);
  await pending;
  expect(client.rpc).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});

it('bounds a request still awaiting authentication and ignores late success',async()=>{
 vi.useFakeTimers();
 try{
  let finish;
  const client={rpc:vi.fn(()=>({abortSignal:()=>new Promise(resolve=>{finish=resolve;})}))};
  const pending=expect(snowRoom('hit','ABCDEF','target',client)).rejects.toMatchObject({timedOut:true});
  await vi.advanceTimersByTimeAsync(8000);
  await pending;
  finish({data:{now:new Date().toISOString(),award:10}});
  expect(client.rpc).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
 }finally{vi.useRealTimers();}
});
