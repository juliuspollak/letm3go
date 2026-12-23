import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {verifyFinishedRun} from './frostSiegeReplay.js';
import {levelConfig} from './frostSiegeDefs.js';

// Ticketed runs recorded by builds that shipped rules v1, v2 and v3 must keep
// verifying to the same summary after the v4 rules land. These logs were
// recorded against the previous engine and are replayed here unchanged.
const fixtures=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-legacy-replays.json'),'utf8'));

it('keeps every recorded v1, v2 and v3 run verifying to its original summary',()=>{
 expect(fixtures.length).toBeGreaterThanOrEqual(12);
 expect(new Set(fixtures.map(row=>row.v))).toEqual(new Set([1,2,3]));
 for(const fixture of fixtures){
  const payload={v:fixture.v,id:'fs-legacy-0001',level:fixture.level,weapon:fixture.weapon,
   seed:fixture.seed,steps:fixture.steps,inputs:fixture.inputs};
  const replay=verifyFinishedRun(payload);
  const {summary}=replay;
  expect({outcome:summary.outcome,score:summary.score,waves:summary.waves,stars:summary.stars,
   hits:summary.hits,shots:summary.shots,enemies:summary.enemiesDefeated,kills:summary.counters.enemies,
   xp:summary.xp,accuracy:Number(summary.accuracy.toFixed(4)),durationMs:summary.durationMs},`v${fixture.v} L${fixture.level}`)
   .toEqual(fixture.expect);
  expect(summary.rules).toBe(fixture.v);
 }
});

it('keeps the older tier tables and enemy rules behind the version gate',()=>{
 expect(levelConfig(11,3).rules).toBe(3);
 expect(levelConfig(11,3).waveCount).toBe(4);
 expect(levelConfig(11,3).objective).toMatchObject({kind:'clear',friends:0});
 expect(levelConfig(11).rules).toBe(4);
 expect(levelConfig(11).objective.kind).toBe('clear');
 expect(levelConfig(3).objective).toMatchObject({kind:'friends',friends:2});
 expect(levelConfig(3,3).objective.kind).toBe('clear');
 expect(levelConfig(21,3).boss).toBeNull();
});
