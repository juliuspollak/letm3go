import {expect,it} from 'vitest';
import {rivalrySummary,sanitizeRivals} from './frostSiegeRivals.js';

it('keeps one clean row per player and drops empty, duplicate or nameless rows',()=>{
 const rows=sanitizeRivals([null,{userId:'',wins:1,losses:1},{userId:'bob',name:'  Bob  ',wins:3.8,losses:-2},
  {userId:'bob',name:'Other Bob',wins:9,losses:9},{userId:'zero',name:'Ghost',wins:0,losses:0},
  {userId:'no-name',name:'   ',wins:1,losses:0}]);
 expect(rows).toEqual([{userId:'bob',name:'Bob',wins:3,losses:0},{userId:'no-name',name:'Player',wins:1,losses:0}]);
});

it('orders rivals by contests, then my knockouts, and names the biggest rival',()=>{
 const summary=rivalrySummary([{userId:'ann',name:'Ann',wins:0,losses:2},{userId:'bob',name:'Bob',wins:3,losses:1},
  {userId:'cam',name:'Cam',wins:4,losses:0},{userId:'dan',name:'Dan',wins:0,losses:0}]);
 expect(summary.rows.map(row=>row.name)).toEqual(['Cam','Bob','Ann']);
 expect(summary.defeated).toBe(2);
 expect(summary.rival).toMatchObject({name:'Cam',wins:4,losses:0,total:4});
 expect(rivalrySummary([])).toEqual({defeated:0,rival:null,rows:[]});
});

it('caps the compact list at 25 rivals',()=>{
 const rows=Array.from({length:30},(_,index)=>({userId:`p${index}`,name:`Player ${index}`,wins:1,losses:0}));
 expect(sanitizeRivals(rows)).toHaveLength(25);
 expect(rivalrySummary(rows).rows).toHaveLength(25);
});
