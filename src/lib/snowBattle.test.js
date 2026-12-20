import {expect,it,vi} from 'vitest';
import {readyTeams,teamResult,spawn,steer,unpack,advance,pilotStreams} from './snowBattle.js';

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
it('detects fast crossings and allows dodging from both perspectives',()=>{
 const shot={x:180,y:460,dx:0,held:2400};
 for(const down of [true,false]){
  const start={...shot,down,y:down?140:460};
  const p={x:180,y:down?460:140};
  expect(advance(start,610,[p]).hit).toBe(p);
  expect(advance(start,610,[{...p,x:230}]).hit).toBeNull();
 }
});
it('takes identity only from the private stream and releases every channel',async()=>{
 const channels=[],status=vi.fn(),receive=vi.fn();
 const client={realtime:{setAuth:async()=>{}},removeChannel:vi.fn(),channel(topic,options){
  const ch={topic,options,on(_,__,cb){this.cb=cb;return this;},subscribe(fn){fn('SUBSCRIBED');},send:vi.fn(async()=>{})};
  channels.push(ch);return ch;
 }};
 const link=pilotStreams('r',['a','b'],'a',receive,status,client);
 await Promise.resolve();
 expect(status).toHaveBeenLastCalledWith(true);
 expect(channels[1]).toMatchObject({topic:'pilot:r:b',options:{config:{private:true}}});
 channels[1].cb({payload:{userId:'a'}});
 expect(receive).toHaveBeenCalledWith('b',{userId:'a'});
 link.send({x:45});
 expect(channels[0].send).toHaveBeenCalledOnce();
 expect(channels[1].send).not.toHaveBeenCalled();
 link.close();
 expect(client.removeChannel).toHaveBeenCalledTimes(2);
});
