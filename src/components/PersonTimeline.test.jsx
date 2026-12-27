import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import PersonTimeline from './PersonTimeline.jsx';
import {timelineTicks,timelineFix} from '../lib/personTimeline.js';
import {appleMaps} from '../lib/appleMaps.js';
vi.mock('../lib/appleMaps.js',()=>({appleMaps:{playback:vi.fn().mockResolvedValue({})}}));
beforeEach(()=>appleMaps.playback.mockClear());
afterEach(cleanup);
const samples=[
 {t:100,lat:-34,lon:150,id:'ride',segment:0},
 {t:120,lat:-34.002,lon:150.002,id:'ride',segment:0,gapAfter:true},
 {t:800,lat:-34.1,lon:150.1,id:'ride',segment:1},
];
it('interpolates observed movement while skipping missing coverage',()=>{
 const ticks=timelineTicks(samples);
 expect(ticks).toEqual([0,20,21]);
 expect(timelineFix(samples,ticks,10).lat).toBeCloseTo(-34.001);
 expect(timelineFix(samples,ticks,20.9)).toBe(samples[1]);
 expect(timelineFix(samples,ticks,21)).toBe(samples[2]);
});
it('moves the native marker using only the selected position and clears it at the right edge',async()=>{
 render(<PersonTimeline embedded mapID="map" timeline={{samples,name:'Julia',scope:'friend-day',timeZone:'UTC'}}/>);
 const slider=screen.getByRole('slider',{name:'Recorded position'});
 fireEvent.change(slider,{target:{value:'10'}});
 await waitFor(()=>expect(appleMaps.playback).toHaveBeenLastCalledWith({mapID:'map',scope:'friend-day',activityID:'ride',point:[expect.closeTo(-34.001),expect.closeTo(150.001)],title:expect.stringContaining('Julia')}));
 fireEvent.change(slider,{target:{value:'22'}});
 await waitFor(()=>expect(appleMaps.playback).toHaveBeenLastCalledWith({mapID:'map',scope:'friend-day'}));
});

it('switches the highlighted activity at the first sample of the next numbered route',()=>{
 const next={...samples[2],id:'four'};
 const day=[...samples.slice(0,2),next,{...next,t:810}];
 const ticks=timelineTicks(day);
 expect([20.9,21,25].map(t=>timelineFix(day,ticks,t).id)).toEqual(['ride','four','four']);
});
it('clears the native marker when the scrubber unmounts',async()=>{
 const {unmount}=render(<PersonTimeline embedded mapID="map" timeline={{samples,name:'Julia',scope:'friend-day',timeZone:'UTC'}}/>);
 fireEvent.change(screen.getByRole('slider',{name:'Recorded position'}),{target:{value:'10'}});
 await waitFor(()=>expect(appleMaps.playback).toHaveBeenCalledWith(expect.objectContaining({point:expect.any(Array)})));
 appleMaps.playback.mockClear();
 unmount();
 expect(appleMaps.playback).toHaveBeenCalledWith({mapID:'map',scope:'friend-day'});
});
