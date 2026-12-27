import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import PersonTimeline from './PersonTimeline.jsx';
import {buildTimeline,timelineTicks,timelineFix} from '../lib/personTimeline.js';
import {composeDay} from '../lib/personDay.js';
import {dayWindow} from '../lib/dayWindow.js';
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

const sessionRow=(id,points)=>({activity_id:id,title:id,activity:'Running',
 started_at:new Date(points[0][0]*1000).toISOString(),ended_at:new Date((points.at(-1)[0]+10)*1000).toISOString(),roads:{},
 points:points.map(([t,lat,lon,segment=0])=>({latitude:lat,longitude:lon,segment,t}))});
const span=(start,count,step)=>Array.from({length:count},(_,i)=>start+i*step);

it('follows overlapping iPhone and Apple Watch recordings consistently instead of interleaving them',()=>{
 const w=dayWindow('2026-11-10','UTC'),t=w.start;
 const iphone=span(t,13,10).map((at,i)=>[at,-34.5+i*0.0001,150+i*0.0001,0]);
 const watch=span(t+60,10,15).map((at,i)=>[at,-34.6+i*0.0002,150+i*0.0002,0]);
 const day=composeDay({date:'2026-11-10',timeZone:'UTC',rows:[
  sessionRow('iphone',iphone),sessionRow('watch',watch)]});
 const track=buildTimeline(day.samples);
 const ids=track.samples.map(s=>s.id);
 expect(ids.slice(0,6)).toEqual(Array(6).fill('iphone'));
 expect(ids.slice(6)).toEqual(Array(10).fill('watch'));
 expect(track.ticks.at(-1)).toBe(186);              // 50 s + selection break + 135 s, not 1 tick per sample
 const held=timelineFix(track,50.9),next=timelineFix(track,51),mid=timelineFix(track,60);
 expect(held.id).toBe('iphone');expect(held.lat).toBeCloseTo(-34.4995); // last iPhone fix before the switch, never blended
 expect(next.id).toBe('watch');
 expect(mid.id).toBe('watch');expect(mid.lat).toBeCloseTo(-34.6+0.0002*0.6);
 expect(mid.t).toBeCloseTo(t+60+15*0.6);
});

it('chooses the later day order consistently when both recordings start at the same time',()=>{
 const w=dayWindow('2026-11-10','UTC'),t=w.start;
 const iphone=span(t,7,5).map((at,i)=>[at,-34.5+i*0.0001,150,0]);
 const watch=span(t,4,10).map((at,i)=>[at,-34.6+i*0.0002,150,0]);
 const day=composeDay({date:'2026-11-10',timeZone:'UTC',rows:[
  sessionRow('iphone',iphone),sessionRow('watch',watch)]});
 const track=buildTimeline(day.samples);
 expect(new Set(track.samples.map(s=>s.id))).toEqual(new Set(['watch']));
 expect(track.ticks.at(-1)).toBe(30);               // the selected recording keeps real elapsed time
});

it('keeps GPS gaps and privacy cuts in the selected recording as one-tick breaks',()=>{
 const w=dayWindow('2026-11-10','UTC'),t=w.start;
 const iphone=span(t,25,5).map((at,i)=>[at,-34.5+i*0.0001,150,0]);
 const watch=[[t+60,-34.6,150,0],[t+75,-34.6002,150,0],[t+90,-34.6004,150,1],
  [t+100,-34.6006,150,1],[t+400,-34.601,150,1]];
 const day=composeDay({date:'2026-11-10',timeZone:'UTC',rows:[
  sessionRow('iphone',iphone),sessionRow('watch',watch)]});
 const track=buildTimeline(day.samples);
 expect(track.samples.filter(s=>s.t>=t+60).every(s=>s.id==='watch')).toBe(true);
 expect(track.ticks).toEqual([0,5,10,15,20,25,30,35,40,45,50,55,56,71,72,82,83]);
 const privacyCut=timelineFix(track,71.5),gpsGap=timelineFix(track,82.5);
 expect(privacyCut).toMatchObject({id:'watch',t:t+75,lat:-34.6002});
 expect(gpsGap).toMatchObject({id:'watch',t:t+100,lat:-34.6006});
 expect(timelineFix(track,83)).toMatchObject({id:'watch',t:t+400});
});
