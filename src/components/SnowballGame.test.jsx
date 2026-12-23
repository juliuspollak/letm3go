import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import SnowballGame,{SnowArena} from './SnowballGame.jsx';

vi.mock('./SnowOnline.jsx',()=>({default:()=>null}));
vi.mock('./SnowballReal.jsx',()=>({default:()=>null}));
vi.mock('../lib/notifications.js',()=>({sendSnowball:vi.fn()}));
const {showModal,close}=HTMLDialogElement.prototype;
afterEach(()=>{cleanup();vi.useRealTimers();Object.assign(HTMLDialogElement.prototype,{showModal,close});vi.restoreAllMocks();vi.unstubAllGlobals();});
it('upgrades from shield hits, resets on a miss and allows a fresh round after defeat',()=>{
 vi.useFakeTimers();
 const vibrate=vi.fn();
 vi.stubGlobal('navigator',{vibrate});
 vi.spyOn(Math,'random').mockReturnValue(.1);
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.spyOn(Element.prototype,'clientWidth','get').mockReturnValue(390);
 vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(650);
 let frame;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 1;});
 vi.stubGlobal('cancelAnimationFrame',()=>{});
 render(<SnowArena people={[]} photos={{}} onClose={()=>{}}/>);
 const ball=screen.getByRole('button',{name:/Snowball\. Pull/});
 function shoot(pull){
  for(let i=0;i<pull;i++)fireEvent.keyDown(ball,{key:'ArrowDown'});
  fireEvent.keyDown(ball,{key:'Enter'});
  act(()=>{frame(performance.now()+4000);});
 }
 const charge=()=>screen.getByRole('progressbar',{name:'Pip shot charge'});
 act(()=>vi.advanceTimersByTime(1600));
 shoot(18); // Frost is in the centre.
 expect(charge()).toHaveAttribute('aria-valuenow','20');
 shoot(18); // Pip has rotated into the centre.
 expect(charge()).toHaveAttribute('aria-valuenow','0');
 expect(screen.getByText(/Charge reset/)).toBeInTheDocument();
 expect(screen.getByText('Frost +1')).toBeInTheDocument();
 expect(screen.getAllByLabelText('Forest raider')).toHaveLength(2);
 shoot(3);
 expect(screen.getByText('Sling +0')).toBeInTheDocument();
 const tick=()=>act(()=>vi.advanceTimersByTime(2500));
 const ring=screen.getByRole('progressbar');
 expect(ring).toHaveAttribute('aria-valuenow','0');
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
 fireEvent(document,new Event('visibilitychange'));
 tick();tick();
 expect(screen.getByText(/Raider approaching/)).toBeInTheDocument();
 expect(ring).toHaveAttribute('aria-valuenow','0');
 hidden.mockReturnValue(false);
 fireEvent(document,new Event('visibilitychange'));
 tick();
 expect(screen.getByText(/Raider aiming/)).toBeInTheDocument();
 tick();
 expect(screen.getByText('Incoming fire!')).toBeInTheDocument();
 tick();
 expect(screen.getByLabelText('3 hearts, 5 cover remaining')).toBeInTheDocument();
 expect(ring).toHaveAttribute('aria-valuenow','94');
 act(()=>vi.advanceTimersByTime(500));
 expect(screen.getByText(/fires back!/)).toBeInTheDocument();
 act(()=>vi.advanceTimersByTime(300));
 hidden.mockReturnValue(true);
 fireEvent(document,new Event('visibilitychange'));
 act(()=>vi.advanceTimersByTime(12000));
 expect(screen.getByLabelText('3 hearts, 5 cover remaining')).toBeInTheDocument();
 hidden.mockReturnValue(false);
 fireEvent(document,new Event('visibilitychange'));
 act(()=>vi.advanceTimersByTime(519));
 expect(screen.getByLabelText('3 hearts, 5 cover remaining')).toBeInTheDocument();
 act(()=>vi.advanceTimersByTime(1));
 expect(screen.getByLabelText('3 hearts, 4 cover remaining')).toBeInTheDocument();
 expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-label',ring.getAttribute('aria-label'));
 for(let n=0;n<24;n++)tick();
 expect(vibrate.mock.calls).toEqual([[35],[35],[35],[35],[35],[55]]);
 expect(ball).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:/Camp overrun/}));
 expect(ball).toBeEnabled();
 expect(screen.getByLabelText('3 hearts, 6 cover remaining')).toBeInTheDocument();
});

it('recovers interrupted pulls and releases exactly once outside the button',()=>{
 vi.useFakeTimers();
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.spyOn(Element.prototype,'clientWidth','get').mockReturnValue(390);
 vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(650);
 const frames=new Map();
 let id=0;
 vi.stubGlobal('requestAnimationFrame',fn=>{frames.set(++id,fn);return id;});
 vi.stubGlobal('cancelAnimationFrame',key=>frames.delete(key));
 render(<SnowArena people={[]} photos={{}} onClose={()=>{}}/>);
 const ball=screen.getByRole('button',{name:/Snowball\. Pull/});
 ball.setPointerCapture=vi.fn();
 const rest=ball.style.top;
 const finger={pointerId:7,pointerType:'touch',isPrimary:true,button:0,buttons:1,clientX:150,clientY:400};
 function pull(){
  fireEvent.pointerDown(ball,finger);
  fireEvent.pointerMove(ball,{...finger,clientY:450});
  expect(ball.style.top).not.toBe(rest);
  expect(frames.size).toBe(1);
 }
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
 for(const interrupt of [()=>{
  hidden.mockReturnValue(true);
  fireEvent(document,new Event('visibilitychange'));
  hidden.mockReturnValue(false);
  fireEvent(document,new Event('visibilitychange'));
 },()=>{
  fireEvent.touchEnd(window,{touches:[]});
  const callback=frames.get(id);
  frames.delete(id);
  act(()=>callback(performance.now()));
 },()=>fireEvent(window,new Event('blur')),()=>{fireEvent(window,new Event('pagehide'));fireEvent(window,new Event('pageshow'));},
  ()=>fireEvent.pointerCancel(document.body,finger),()=>fireEvent.lostPointerCapture(ball,finger)]){
  pull();
  interrupt();
  expect(frames.size).toBe(0);
  expect(ball.style.top).toBe(rest);
  expect(ball).toHaveAttribute('aria-disabled','false');
 }
 pull();
 // The guide samples the same flight time even as charge increases speed.
 const dots=()=>document.querySelectorAll('.snow-sling > circle');
 const normal=dots().length;
 const tick=frames.get(id);
 frames.delete(id);
 act(()=>tick(performance.now()+3600));
 expect(dots().length).toBeLessThan(normal);
 const predicted=Number(dots()[1].getAttribute('cy'));
 fireEvent.pointerUp(document.body,{...finger,pointerId:8});
 expect(ball).toHaveAttribute('aria-disabled','false');
 fireEvent.pointerUp(document.body,finger);
 expect(ball).toHaveAttribute('aria-disabled','true');
 expect(frames.size).toBe(1);
 act(()=>{void frames.get(id)(performance.now()+66);});
 expect(parseFloat(ball.style.top)).toBeCloseTo(predicted);
});

it('locks paging and new launches through flight and pending online scoring',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.spyOn(Element.prototype,'clientWidth','get').mockReturnValue(390);
 vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(650);
 let frame,reject;
 vi.stubGlobal('requestAnimationFrame',fn=>{frame=fn;return 1;});
 vi.stubGlobal('cancelAnimationFrame',()=>{});
 const contact=vi.fn(()=>new Promise((_,fail)=>{reject=fail;}));
 const people=['A','B','C','D'].map(name=>({userId:name,name,life:6,shieldHP:3}));
 render(<SnowArena people={people} photos={{}} online={{me:{life:6,points:0},wave:null,contact}}/>);
 const ball=screen.getByRole('button',{name:/Snowball\. Pull/});
 const next=screen.getByLabelText('Next friends');
 for(let i=0;i<18;i++)fireEvent.keyDown(ball,{key:'ArrowDown'});
 fireEvent.keyDown(ball,{key:'Enter'});
 expect(next).toBeDisabled();
 act(()=>{void frame(performance.now()+4000);});
 expect(contact).toHaveBeenCalledOnce();
 expect(next).toBeDisabled();
 fireEvent.keyDown(ball,{key:'ArrowDown'});
 fireEvent.keyDown(ball,{key:'Enter'});
 expect(ball).toHaveAttribute('aria-disabled','true');
 await act(async()=>reject(Error('Not scored')));
 expect(next).toBeEnabled();
 expect(ball).toHaveAttribute('aria-disabled','false');
 expect(screen.getByText(/Not scored/)).toBeInTheDocument();
});

it('opens directly into the campaign and keeps Online and Real accessible',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener(){},removeEventListener(){}}));
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.spyOn(Element.prototype,'clientWidth','get').mockReturnValue(390);
 vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(650);
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
 render(<SnowballGame owner="frost-test" people={[]} photos={{}} onClose={()=>{}}/>);
 await act(async()=>{});
 expect(screen.getByRole('button',{name:'Online'})).toBeEnabled();
 expect(screen.getByRole('button',{name:'Real'})).toBeEnabled();
 expect(screen.queryByText(/sync now|offline|practice mode|provisional/i)).toBeNull();
 fireEvent.click(screen.getByRole('tab',{name:'Levels'}));
 expect(screen.getByRole('button',{name:/Level 2 locked/})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Level 1'})).toBeEnabled();
 fireEvent.click(screen.getByRole('button',{name:'Play'}));
 fireEvent.click(screen.getByRole('button',{name:'Pause'}));
 fireEvent.click(screen.getByRole('button',{name:'Quit level'}));
 expect(screen.getByRole('button',{name:'Play'})).toBeEnabled();
});
