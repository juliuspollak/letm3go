import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import SnowOnline from './SnowOnline.jsx';
import * as api from '../lib/snowRoom.js';

vi.mock('../lib/supabase.js',()=>({supabase:null}));
const {showModal,close}=HTMLDialogElement.prototype;
afterEach(()=>{cleanup();Object.assign(HTMLDialogElement.prototype,{showModal,close});vi.restoreAllMocks();vi.unstubAllGlobals();});
it('keeps classic shield feedback through arena exit and ignores duplicate or stale snapshots',async()=>{
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 const room={id:'pair',code:'ABCDEF',me:'a',host:'b',offset:0,revision:1,
  starts:new Date(Date.now()-1000).toISOString(),now:new Date().toISOString(),
  players:[{userId:'a',name:'Ann',life:6,shieldHP:3,points:0},{userId:'b',name:'Bo',life:6,points:0}]};
 const rpc=vi.spyOn(api,'snowRoom').mockResolvedValue(room);
 const follow=vi.spyOn(api,'followRoom').mockReturnValue(()=>{});
 render(<SnowOnline Arena={()=>null} photos={{}} onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Create classic room'}));
 await waitFor(()=>expect(follow).toHaveBeenCalled());
 for(const [revision,shieldHP,life] of [[2,1,6],[2,1,6],[1,3,6],[3,0,0]]){
  rpc.mockResolvedValue({...room,revision,players:[{...room.players[0],shieldHP,life},room.players[1]]});
  await act(async()=>follow.mock.calls[0][1]());
 }
 expect(vibrate.mock.calls).toEqual([[35],[55]]);
});
