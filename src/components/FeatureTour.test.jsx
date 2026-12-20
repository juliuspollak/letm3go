import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import FeatureTour from './FeatureTour.jsx';
import {needsTour} from '../lib/featureTour.js';

const {showModal,close}=HTMLDialogElement.prototype;
beforeEach(()=>{
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 HTMLDialogElement.prototype.close=function(){this.open=false;};
 vi.spyOn(Element.prototype,'clientHeight','get').mockReturnValue(600);
 vi.spyOn(Element.prototype,'getBoundingClientRect').mockImplementation(function(){
  if(this.matches('.record-control'))return new DOMRect(140,500,54,54);
  if(this.matches('.header-avatar'))return new DOMRect(280,20,32,32);
  return new DOMRect();
 });
});
afterEach(()=>{cleanup();Object.assign(HTMLDialogElement.prototype,{showModal,close});vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();});

function setup(record=true){
 const close=vi.fn();
 render(<>{record&&<div className="mobile-nav-record"><button className="record-control"/></div>}
  <button className="header-avatar"/><FeatureTour owner="me" onClose={close}/></>);
 return close;
}

it('points at Record and then Profile and remembers completion per account',()=>{
 const close=setup();
 const tip=screen.getByRole('dialog').querySelector('section');
 expect(tip).toHaveFocus();
 expect(tip.dataset.side).toBe('above');
 fireEvent.click(screen.getByText('Next'));
 expect(tip.dataset.side).toBe('below');
 expect(screen.getByText('Your notifications')).toBeVisible();
 fireEvent.click(screen.getByText('Done'));
 expect(close).toHaveBeenCalledOnce();
 expect(needsTour('me')).toBe(false);
 expect(needsTour('someone else')).toBe(true);
});

it('skips unavailable controls and remembers Skip',()=>{
 const close=setup(false);
 expect(screen.queryByText('Play with friends')).toBeNull();
 fireEvent.click(screen.getByText('Skip'));
 expect(close).toHaveBeenCalledOnce();
 expect(needsTour('me')).toBe(false);
});

it('skips the game tip during a recording even when the record control is visible',()=>{
 render(<><div className="mobile-nav-record"><button className="record-control"/></div>
  <button className="header-avatar"/><FeatureTour owner="me" canPlay={false} onClose={vi.fn()}/></>);
 expect(screen.getByText('Your notifications')).toBeTruthy();
 expect(screen.getByText('Done')).toBeTruthy();
});
