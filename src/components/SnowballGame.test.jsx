import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import SnowballGame from './SnowballGame.jsx';

vi.mock('./SnowOnline.jsx',()=>({default:()=>null}));
vi.mock('./SnowballReal.jsx',()=>({default:()=>null}));
vi.mock('../lib/notifications.js',()=>({sendSnowball:vi.fn()}));
const {showModal,close}=HTMLDialogElement.prototype;
afterEach(()=>{cleanup();vi.useRealTimers();Object.assign(HTMLDialogElement.prototype,{showModal,close});vi.restoreAllMocks();vi.unstubAllGlobals();});
it('upgrades from shield hits, resets on a miss and allows a fresh round after defeat',()=>{
 vi.useFakeTimers();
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
 render(<SnowballGame people={[]} photos={{}} onClose={()=>{}}/>);
 const ball=screen.getByRole('button',{name:/Snowball\. Pull/});
 function shoot(pull){
  for(let i=0;i<pull;i++)fireEvent.keyDown(ball,{key:'ArrowDown'});
  fireEvent.keyDown(ball,{key:'Enter'});
  act(()=>{frame(performance.now()+4000);});
 }
 shoot(18);
 shoot(18);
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
 act(()=>vi.advanceTimersByTime(820));
 expect(screen.getByLabelText('3 hearts, 4 cover remaining')).toBeInTheDocument();
 expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-label',ring.getAttribute('aria-label'));
 for(let n=0;n<24;n++)tick();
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
 render(<SnowballGame people={[]} photos={{}} onClose={()=>{}}/>);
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
 },()=>fireEvent(window,new Event('blur')),()=>fireEvent(window,new Event('pagehide')),
  ()=>fireEvent.pointerCancel(document.body,finger),()=>fireEvent.lostPointerCapture(ball,finger)]){
  pull();
  interrupt();
  expect(frames.size).toBe(0);
  expect(ball.style.top).toBe(rest);
  expect(ball).toHaveAttribute('aria-disabled','false');
 }
 pull();
 fireEvent.pointerUp(document.body,{...finger,pointerId:8});
 expect(ball).toHaveAttribute('aria-disabled','false');
 fireEvent.pointerUp(document.body,finger);
 expect(ball).toHaveAttribute('aria-disabled','true');
 expect(frames.size).toBe(1);
});
