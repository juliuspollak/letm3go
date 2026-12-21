import {act,cleanup,fireEvent,render} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import SnowBattle from './SnowBattle.jsx';
import {syncBattle} from '../lib/snowBattle.js';

vi.mock('../lib/supabase.js',()=>({supabase:null}));
vi.mock('../lib/snowBattle.js',async original=>({...await original(),syncBattle:vi.fn()}));
const {showModal,close}=HTMLDialogElement.prototype;
afterEach(()=>{cleanup();Object.assign(HTMLDialogElement.prototype,{showModal,close});vi.unstubAllGlobals();vi.restoreAllMocks();});

it('clears charge on capture loss, system interruption and background without firing',()=>{
 HTMLDialogElement.prototype.showModal=vi.fn();
 HTMLDialogElement.prototype.close=vi.fn();
 vi.stubGlobal('matchMedia',()=>({matches:false}));
 let frame;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 1;});
 vi.stubGlobal('cancelAnimationFrame',()=>{});
 const players=['blue','red'].map(side=>({userId:side,name:side,side,life:6,points:0,shieldHP:3,x:180,y:460,dx:0,held:0}));
 const {container}=render(<SnowBattle room={{id:'r',players}} me={players[0]} setRoom={()=>{}} photos={{}}/>);
 const [,read,receive]=syncBattle.mock.calls.at(-1);
 act(()=>receive({accepted:true,players,balls:[],revision:1},0));
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 for(const [revision,shieldHP,spare] of [[2,2,true],[2,2,true],[1,3,true],[3,3,false],[4,0,false]]){
  act(()=>receive({accepted:true,players:[{...players[0],shieldHP,spare},players[1]],balls:[],revision},0));
 }
 expect(vibrate.mock.calls).toEqual([[35],[55],[55]]);
 const field=container.querySelector('.battle-field');
 field.setPointerCapture=vi.fn();
 field.getBoundingClientRect=()=>({left:0,top:0,width:360,height:600});
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
 const finger={pointerId:4,clientX:180,clientY:460,button:0,buttons:1};
 let now=performance.now();
 for(const interrupt of [()=>fireEvent.lostPointerCapture(field,finger),()=>fireEvent(window,new Event('blur')),
  ()=>fireEvent(window,new Event('pagehide')),()=>{hidden.mockReturnValue(true);fireEvent(document,new Event('visibilitychange'));hidden.mockReturnValue(false);}]){
  fireEvent.pointerDown(field,finger);
  fireEvent.pointerMove(field,{...finger,clientY:510});
  act(()=>frame(now+=100));
  expect(read().input).toBe('hold');
  interrupt();
  fireEvent.pointerUp(field,{...finger,clientY:510,buttons:0});
  expect(read().input).toBe('move');
 }
});

it('applies polled knockout before older simulation responses and clears pending fire',()=>{
 HTMLDialogElement.prototype.showModal=vi.fn();
 HTMLDialogElement.prototype.close=vi.fn();
 vi.stubGlobal('matchMedia',()=>({matches:false}));
 vi.stubGlobal('requestAnimationFrame',()=>1);
 vi.stubGlobal('cancelAnimationFrame',()=>{});
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 const players=['blue','red'].map(side=>({userId:side,name:side,side,life:6,points:0,shieldHP:3,x:180,y:460,dx:0,held:0}));
 const setRoom=vi.fn();
 const arena=room=><SnowBattle room={room} me={room.players[0]} setRoom={setRoom} photos={{}}/>;
 const {rerender,container}=render(arena({id:'r',revision:1,players}));
 const [,read,receive]=syncBattle.mock.calls.at(-1);
 act(()=>receive({accepted:true,players,balls:[],revision:1},0));
 const out=[{...players[0],life:0,shieldHP:0},players[1]];
 rerender(arena({id:'r',revision:3,players:out}));
 act(()=>receive({accepted:true,players,balls:[],revision:2},0));
 expect(setRoom).toHaveBeenCalledOnce();
 expect(container.querySelector('.pilot.local')).toBeNull();
 expect(read().input).toBe('move');
 act(()=>receive({accepted:true,players:out,balls:[],revision:3},0));
 expect(vibrate.mock.calls).toEqual([[55]]);
});
