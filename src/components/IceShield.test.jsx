import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import IceShield from './IceShield.jsx';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('adds fractures and removes one meter segment per hit, then shatters once',()=>{
 vi.stubGlobal('matchMedia',()=>({matches:false}));
 const {container,rerender}=render(<IceShield hp={0}/>);
 const fragments=container.querySelectorAll('.shield-fragments i');
 const animate=vi.fn();
 fragments.forEach(piece=>{piece.animate=animate;});
 for(const hp of [3,2,1]){
  rerender(<IceShield hp={hp}/>);
  const shield=screen.getByRole('img',{name:`Shield, ${hp} of 3 hits remaining`});
  expect(shield.querySelectorAll('.intact')).toHaveLength(hp);
  expect(shield.querySelectorAll('.shield-crack')).toHaveLength(3-hp);
 }
 expect(animate).not.toHaveBeenCalled();
 rerender(<IceShield hp={0}/>);
 expect(screen.queryByRole('img')).toBeNull();
 rerender(<IceShield hp={0}/>);
 expect(animate).toHaveBeenCalledTimes(fragments.length);
});

it('removes a broken shield without a burst under reduced motion',()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true}));
 const {container,rerender}=render(<IceShield hp={1}/>);
 const animate=vi.fn();
 container.querySelectorAll('.shield-fragments i').forEach(piece=>{piece.animate=animate;});
 rerender(<IceShield hp={0}/>);
 expect(animate).not.toHaveBeenCalled();
 expect(screen.queryByRole('img')).toBeNull();
});

it('shows an intact single-use shield in older rooms',()=>{
 const {container}=render(<IceShield hp={1} capacity={1}/>);
 expect(screen.getByRole('img').getAttribute('aria-label')).toContain('1 of 1');
 expect(container.querySelector('.shield-crack')).toBeNull();
});
