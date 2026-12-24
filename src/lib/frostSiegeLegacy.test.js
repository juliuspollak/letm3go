import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {verifyFinishedRun,replayRun,supportedVersion} from './frostSiegeReplay.js';
import {levelConfig,RULES_VERSION} from './frostSiegeDefs.js';

// Ticketed runs recorded by builds that shipped rules v1, v2 and v3 must keep
// verifying to the same summary after the v4 rules land. These logs were
// recorded against the previous engine and are replayed here unchanged.
const fixtures=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-legacy-replays.json'),'utf8'));
// One full rules v5 run recorded on level 3 with the friends objective, so a
// later rule change cannot quietly alter the classic slingshot, the friend
// bubbles or the crawler throws.
const recorded=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v5-replays.json'),'utf8'));
// The rules v6 run as it was recorded by the build that shipped v6, restored
// from the commit that wrote it. Rules v7 changed combat, so this row is the
// proof that runs submitted by the installed v6 build still verify to exactly
// the summary they were played with.
const v6=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v6-replays.json'),'utf8'));
// The rules v7 run as it was recorded by the build that shipped v7. Rules v8
// changed what spawns into the flight, so this row is the proof that runs
// submitted by the installed v7 build still verify to exactly the summary they
// were played with.
const v7=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v7-replays.json'),'utf8'));
// Rules v8 runs, recorded with the same driver the app and the submit function
// use, so the current rules stay reproducible tick for tick.
const current=JSON.parse(readFileSync(resolve(process.cwd(),'tests/fixtures/frost-v8-replays.json'),'utf8'));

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
 expect(v6.length).toBeGreaterThan(0);
 for(const row of v6){
  // The v6 fixture keeps its own version: it is not re-recorded when the rules
  // move on, so a v6 replay from an installed build still verifies unchanged.
  expect(row.payload.v).toBe(6);
  const replay=verifyFinishedRun(row.payload);
  expect(replay.summary).toEqual(row.expect);
  expect(replay.summary.rules).toBe(6);
  expect(replay.summary.victory).toBe(true);
  // The run opened supplies and swapped between the loadout weapons.
  expect(replay.summary.counters.crates).toBeGreaterThan(0);
  expect(Object.keys(replay.summary.weaponStats).length).toBeGreaterThan(1);
  // Rules v7 changed combat, so the same inputs under v7 must NOT produce the
  // v6 summary; otherwise this fixture would no longer guard the version gate.
  const moved=replayRun({...row.payload,v:RULES_VERSION});
  expect(moved.summary).not.toEqual(row.expect);
 }
});

it('replays the recorded rules v7 run to exactly the summary it was saved with',()=>{
 expect(v7.length).toBeGreaterThan(0);
 for(const row of v7){
  // The v7 fixture keeps its own version: it is not re-recorded when the rules
  // move on, so a v7 replay from an installed build still verifies unchanged.
  expect(row.payload.v).toBe(7);
  const replay=verifyFinishedRun(row.payload);
  expect(replay.summary).toEqual(row.expect);
  expect(replay.summary.rules).toBe(7);
  expect(replay.summary.victory).toBe(true);
  // v7 summary has no knockout list; that arrived with the v8 spawning rules.
  expect(replay.summary).not.toHaveProperty('knockouts');
  // Rules v8 changed the bubbles, so the same inputs under v8 must NOT produce
  // the v7 summary; otherwise this fixture would no longer guard the version gate.
  const moved=replayRun({...row.payload,v:RULES_VERSION});
  expect(moved.summary).not.toEqual(row.expect);
 }
});

it('replays the recorded rules v8 run to exactly the summary it was saved with',()=>{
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
  // v8 runs may only use the three-weapon loadout, and the run knocked out a
  // real friend's bubble so the notification list is part of the summary.
  expect(new Set(Object.keys(replay.summary.weaponStats)).size).toBeGreaterThan(1);
  expect(replay.summary.knockouts.length).toBeGreaterThan(0);
  for(const entry of replay.summary.knockouts){
   expect(entry.count).toBeGreaterThan(0);
   expect(replay.run.people.map(person=>person.userId)).toContain(entry.userId);
  }
 }
});

it('keeps the submit function accepting every rules version including v6, v7 and v8',()=>{
 for(const version of [1,2,3,4,5,6,7,8])expect(supportedVersion(version),`v${version}`).toBe(true);
 expect(supportedVersion(0)).toBe(false);
 expect(supportedVersion(9)).toBe(false);
 expect(supportedVersion(RULES_VERSION+1)).toBe(false);
 expect(supportedVersion('6')).toBe(false);
 expect(supportedVersion(undefined)).toBe(false);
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
 // Rules v7 changed combat, not the campaign: the v6 and v7 configs agree.
 expect(levelConfig(11,6).rules).toBe(6);
 expect(levelConfig(11,6).crates).toBe(levelConfig(11).crates);
 expect(levelConfig(11,6).bubbles).toBe(levelConfig(11).bubbles);
 expect(levelConfig(11,6).waveCount).toBe(levelConfig(11).waveCount);
 expect(levelConfig(3).objective).toMatchObject({kind:'friends',friends:2});
 expect(levelConfig(3,3).objective.kind).toBe('clear');
 expect(levelConfig(21,3).boss).toBeNull();
});
