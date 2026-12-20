import {expect,it} from 'vitest';
import {snowPath} from './snowball.js';
import {sendSnowball} from './notifications.js';
it.each([[320,430],[390,650],[430,780]])('can reach each target on a %i wide field',(width,height)=>{
 const targets=[1/6,1/2,5/6].map((part,i)=>({x:width*part,y:height*(i%2?.31:.19),radius:29}));
 for(const target of targets){
  const t=.85;
  const pull={x:(width/2-target.x)/(5*t),y:67*((height-108-target.y)/height+.42*t*t)/t};
  expect(pull.y).toBeLessThanOrEqual(78);
  expect(snowPath({width,height},pull,targets).hit).toBe(target);
 }
 expect(snowPath({width,height},{x:0,y:13},targets).hit).toBeNull();
});
it('reports cooldown and failed requests without claiming delivery',async()=>{
 expect(await sendSnowball('a',{rpc:async()=>({error:{code:'P0001'}})})).toBe('cooldown');
 expect(await sendSnowball('a',null)).toBe('offline');
});
it('checks the position at impact, including players crossing the flight path',()=>{
 const field={width:390,height:650};
 const pull={x:0,y:72};
 const player={x:195,y:170,radius:29,drift:75,bob:0,rate:1.5,phase:0};
 expect(snowPath(field,pull,[player],0).hit).toBeNull();
 expect(snowPath(field,pull,[player],1500).hit).toBe(player);
 expect(snowPath(field,pull,[{...player,drift:0}],0).hit).toBeTruthy();
});
