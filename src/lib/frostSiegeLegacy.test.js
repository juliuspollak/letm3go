import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {verifyFinishedRun} from './frostSiegeReplay.js';
import {levelConfig,RULES_VERSION} from './frostSiegeDefs.js';

// Ticketed runs recorded by builds that shipped rules v1, v2 and v3 must keep
// verifying to the same summary after the v4 rules land. These logs were
// recorded against the previous engine and are replayed here unchanged.
const fixtures=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-legacy-replays.json'),'utf8'));
// One full rules v5 run recorded on level 3 with the friends objective, so a
// later rule change cannot quietly alter the classic slingshot, the friend
// bubbles or the crawler throws.
const recorded=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v5-replays.json'),'utf8'));
// One rules v6 run, recorded with the three-weapon loadout and the supply
// drops, so the current rules stay reproducible tick for tick.
const current=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v6-replays.json'),'utf8'));

it('replays the recorded rules v5 run to exactly the summary it was saved with',()=>{
 expect(recorded.length).toBeGreaterThan(0);
 for(const row of recorded){
  // v5 replays keep verifying under their own rules after the v6 bump.
  expect(row.payload.v).toBe(5);
  const replay=verifyFinishedRun(row.payload);
  expect(replay.summary).toEqual(row.expect);
  expect(replay.summary.rules).toBe(5);
  expect(replay.summary.objective).toMatchObject({kind:'friends',done:true});
  // The run exercised the v5 mechanics that have no earlier equivalent.
  expect(replay.summary.counters.bonus).toBeGreaterThan(0);
 }
});

it('replays the recorded rules v6 run to exactly the summary it was saved with',()=>{
 expect(current.length).toBeGreaterThan(0);
 for(const row of current){
  expect(row.payload.v).toBe(RULES_VERSION);
  const replay=verifyFinishedRun(row.payload);
  expect(replay.summary).toEqual(row.expect);
  expect(replay.summary.rules).toBe(RULES_VERSION);
  expect(replay.summary.victory).toBe(true);
  // The run opened supplies and swapped between the loadout weapons.
  expect(replay.summary.counters.crates).toBeGreaterThan(0);
  expect(Object.keys(replay.summary.weaponStats).length).toBeGreaterThan(1);
 }
});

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
 expect(levelConfig(11).rules).toBe(RULES_VERSION);
 expect(levelConfig(11).objective.kind).toBe('clear');
 expect(levelConfig(3).objective).toMatchObject({kind:'friends',friends:2});
 expect(levelConfig(3,3).objective.kind).toBe('clear');
 expect(levelConfig(21,3).boss).toBeNull();
});
