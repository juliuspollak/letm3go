import {expect,it,vi} from 'vitest';
import {readyTeams,teamResult,spawn,steer,unpack,approach,tiltVector,flightPosition,syncBattle} from './snowBattle.js';

const players=['blue','red','red','red'].map((side,i)=>({side,userId:String(i),life:6,points:10}));
it('requires two sides, allows a solo defender and scores the entire team',()=>{
 expect(readyTeams(players)).toBe(true);
 expect(readyTeams(players.slice(1))).toBe(false);
 expect(readyTeams([...players,{side:null}])).toBe(false);
 expect(teamResult(players,false)).toBeNull();
 expect(teamResult(players,true)).toBe('Red wins!');
 expect(teamResult(players.slice(0,2),true)).toBe('Draw');
 expect(teamResult(players.map((p,i)=>({...p,life:i?0:1})),false)).toBe('Blue wins!');
});
it('spreads three allies, reflects opponent motion and bounds untrusted messages',()=>{
 expect(players.map(p=>spawn(players,p).x)).toEqual([180,90,180,270]);
 const packet={...steer(42,460),dx:-.4,held:1800};
 expect(unpack(packet,false)).toEqual(packet);
 expect(unpack(packet,true)).toEqual({...packet,y:140});
 expect(unpack({...packet,x:Infinity},true)).toBeNull();
 expect(unpack({...packet,y:0,held:9999},true)).toMatchObject({y:235,held:3600});
});
it('caps diagonal movement and prevents overlap with an ally',()=>{
 const start={x:100,y:380},end={x:200,y:480};
 const next=approach(start,end,100);
 expect(Math.hypot(next.x-100,next.y-380)).toBeCloseTo(24);
 expect(approach(start,end,100,[{x:155,y:435}])).toEqual(start);
 expect(tiltVector(22,0,0)).toEqual({x:1,y:0});
 expect(tiltVector(0,22,90)).toEqual({x:1,y:0});
 expect(tiltVector(0,22,-90)).toEqual({x:-1,y:0});
});
it('reflects the same server shot with a visible launch cue and shared flight time',()=>{
 const f={x:180,y:460,side:'red',dx:.2,held:1000,age:150};
 expect(flightPosition(f,'blue',100).y).toBe(140);
 expect(flightPosition(f,'red',650)).toMatchObject({x:220,y:260});
 expect(flightPosition(f,'blue',650)).toMatchObject({x:220,y:340});
});
it('acknowledges the delivered snapshot and drops stale receipts on packet loss',async()=>{
 vi.useFakeTimers();
 try{
  const replies=[{data:{receipt:'r1'}},{error:{}},{data:{receipt:'r2'}}];
  const rpc=vi.fn(()=>({abortSignal:async()=>replies.shift()}));
  const receive=vi.fn(),offline=vi.fn();
  const stop=syncBattle('room',()=>({x:110,y:460,dx:0,input:'move'}),receive,offline,{rpc});
  await vi.advanceTimersByTimeAsync(300);
  expect(rpc.mock.calls.map(([,p])=>p.p_receipt)).toEqual([null,'r1',null]);
  expect(offline).toHaveBeenCalledOnce();
  expect(receive).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(500);
  expect(rpc).toHaveBeenCalledTimes(3);
 }finally{vi.useRealTimers();}
});
