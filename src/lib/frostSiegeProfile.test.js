import {expect,it} from 'vitest';
import {
 applyRun,achievementStates,emptyProfile,levelUnlocked,missionStates,profileProgress,selectedWeapon,weaponSelectable,weaponUnlocked,
} from './frostSiegeProfile.js';
import {buildRunPayload,newRunId,newSeed,replayRun,verifyFinishedRun,eligibleRun,validateRunPayload,STEP_MS} from './frostSiegeReplay.js';
import {aimPath,canRetreat,createRun,fire,retreat,runSummary,tick} from './frostSiegeEngine.js';
import {WEAPONS,LEGACY_WEAPON_IDS,levelConfig,rankForXp,runXp,weaponById,RULES_VERSION} from './frostSiegeDefs.js';

const NOW=new Date('2026-12-21T10:00:00.000Z');

// Coarse aim solver so the recorded run actually hits things without copying a bot.
function pullFor(state,target){
 let best=null;
 for(let px=-40;px<=40;px+=8)for(let py=24;py<=140;py+=14){
  const {points}=aimPath(state,{x:px,y:py},0);
  for(const point of points){
   const gap=Math.hypot(point.x-target.x,point.y-target.y);
   if(!best||gap<best.gap)best={gap,pull:{x:px,y:py,heldMs:0}};
  }
 }
 return best.pull;
}

function liveRun({level=1,weapon='slingshot',seed=12345,steps=400}={}){
 const state=createRun({level,weapon,seed,people:[],id:'fs-live-run-1',playedAt:NOW.toISOString()});
 const inputs=[];
 let step=0;
 for(;step<steps&&state.status==='playing';step++){
  const target=state.enemies.find(enemy=>!enemy.dead);
  if(step%12===6&&target){
   const input={step,...pullFor(state,target)};
   fire(state,input);
   inputs.push(input);
  }
  if(state.status==='playing')tick(state,STEP_MS);
 }
 return {state,inputs,steps:step};
}

it('replays a recorded run to exactly the summary the live engine produced',()=>{
 const live=liveRun();
 expect(live.inputs.length).toBeGreaterThan(3);
 const payload=buildRunPayload(live.state,{inputs:live.inputs,steps:live.steps});
 expect(payload.v).toBe(RULES_VERSION);
 const replayed=replayRun(payload);
 expect(replayed.summary).toEqual(runSummary(live.state));
 expect(replayed.finished).toBe(live.state.status!=='playing');
 expect(replayed.summary.hits).toBe(live.state.hits);
 expect(replayed.steps).toBeLessThanOrEqual(live.steps);
});

it('banks an Endless Storm run only after the minimum waves and logs the retreat',()=>{
 const state=createRun({level:21,weapon:'slingshot',seed:7,people:[],id:'fs-endless-1',playedAt:NOW.toISOString()});
 expect(canRetreat(state)).toBe(false);
 expect(retreat(state)).toMatchObject({ok:false,reason:'min-waves'});
 state.wavesCleared=levelConfig(21).minWaves;
 expect(canRetreat(state)).toBe(true);
 expect(retreat(state)).toMatchObject({ok:true});
 expect(state.status).toBe('victory');
 expect(state.retreated).toBe(true);
 expect(runSummary(state)).toMatchObject({victory:true,retreated:true,waves:levelConfig(21).minWaves});
 const payload=buildRunPayload(state,{inputs:[{step:0,retreat:true}],steps:1});
 expect(validateRunPayload(payload).inputs[0]).toEqual({step:0,retreat:true});
 // A retreat inside a campaign level is refused, so a replay can never bank one.
 expect(retreat(createRun({level:1,weapon:'slingshot',seed:7,people:[],id:'fs-campaign-1'})))
  .toMatchObject({ok:false,reason:'not-endless'});
});


it('rejects payloads the engine would never produce',()=>{
 const good={v:1,id:'fs-valid-id-1',level:1,weapon:'slingshot',seed:5,steps:10,people:[],inputs:[{step:2,x:0,y:40,heldMs:0}]};
 expect(validateRunPayload(good)).toMatchObject({id:'fs-valid-id-1',steps:10});
 expect(()=>validateRunPayload({...good,v:RULES_VERSION+1})).toThrow(/version/i);
 // Rules v5 runs are accepted and bounded to the classic pouch draw.
 const classic=validateRunPayload({...good,v:RULES_VERSION,inputs:[{step:2,x:90,y:96,heldMs:0}]});
 expect(classic.inputs[0]).toMatchObject({x:70,y:78});
 expect(()=>validateRunPayload({...good,id:'bad id'})).toThrow(/run id/i);
 expect(()=>validateRunPayload({...good,level:0})).toThrow(/level/i);
 expect(()=>validateRunPayload({...good,weapon:'laser'})).toThrow(/weapon/i);
 // Rules v6 and later field only the three-weapon loadout; older rules keep the six.
 expect(()=>validateRunPayload({...good,v:RULES_VERSION,weapon:'cryo'})).toThrow(/weapon/i);
 expect(validateRunPayload({...good,v:5,weapon:'cryo'}).weapon).toBe('cryo');
 expect(()=>validateRunPayload({...good,v:RULES_VERSION,inputs:[{step:2,equip:'nuke'}]})).toThrow(/switch/i);
 // The v6 build still posts v6 payloads, so v6 keeps its own arsenal and pouch.
 expect(validateRunPayload({...good,v:6}).v).toBe(6);
 expect(()=>validateRunPayload({...good,v:6,weapon:'cryo'})).toThrow(/weapon/i);
 expect(()=>validateRunPayload({...good,v:6,inputs:[{step:2,equip:'nuke'}]})).toThrow(/switch/i);
 expect(validateRunPayload({...good,v:6,inputs:[{step:2,x:90,y:96,heldMs:0}]}).inputs[0]).toMatchObject({x:70,y:78});
 expect(()=>validateRunPayload({...good,seed:'x'})).toThrow(/seed/i);
 expect(()=>validateRunPayload({...good,steps:0})).toThrow(/length/i);
 expect(()=>validateRunPayload({...good,inputs:[{step:10,x:0,y:0,heldMs:0}]})).toThrow(/input/i);
 expect(()=>validateRunPayload({...good,inputs:[{step:4,x:0,y:0},{step:3,x:0,y:0}]})).toThrow(/order/i);
 expect(()=>validateRunPayload(null)).toThrow(/payload/i);
 expect(()=>validateRunPayload({...good,inputs:[{step:0,x:0,y:90,heldMs:2400}]})).toThrow(/charge/);
 const clamped=validateRunPayload({...good,inputs:[{step:0,x:900,y:-50,heldMs:0}],people:[{name:'No id'},{userId:'u1',name:'Ada'}]});
 expect(clamped.inputs[0]).toMatchObject({x:52,y:0,heldMs:0});
 expect(clamped.people).toEqual([{userId:'u1',name:'Ada'}]);
});

it('applies a first clear, banks XP, unlocks the next level and tracks progress',()=>{
 const summary={id:'fs-run-a',level:1,weapon:'slingshot',victory:true,stars:3,score:1200,waves:3,
  durationMs:40000,shots:20,hits:16,enemiesDefeated:12,longestStreak:6,accuracy:.8,endless:false,counters:{}};
 const first=applyRun(emptyProfile(),summary,{now:NOW});
 expect(first.events.firstClear).toBe(true);
 expect(first.events.xp).toBe(runXp({score:1200,waves:3,stars:3,victory:true,firstClear:true}));
 expect(first.profile.levels['1']).toMatchObject({cleared:true,stars:3,bestScore:1200,plays:1});
 expect(first.profile.highestLevel).toBe(1);
 expect(levelUnlocked(first.profile,2)).toBe(true);
 expect(levelUnlocked(first.profile,3)).toBe(false);
 expect(first.events.unlockedLevel).toBe(2);
 expect(first.events.achievements).toContain('first_snow');
 expect(first.profile.xp).toBeGreaterThanOrEqual(first.events.xp);
 expect(profileProgress(first.profile)).toMatchObject({cleared:1,stars:3});

 const second=applyRun(first.profile,{...summary,score:400,stars:1},{now:NOW});
 expect(second.events.firstClear).toBe(false);
 expect(second.events.newBest).toBe(false);
 expect(second.profile.levels['1']).toMatchObject({cleared:true,stars:3,bestScore:1200,plays:2});
 expect(second.profile.levels['1'].clearedAt).toBe(first.profile.levels['1'].clearedAt);

 const lost=applyRun(emptyProfile(),{...summary,id:'fs-run-b',victory:false,stars:3,level:2},{now:NOW});
 expect(lost.profile.levels['2']).toMatchObject({cleared:false,stars:0});
 expect(lost.profile.highestLevel).toBe(0);
 expect(levelUnlocked(lost.profile,2)).toBe(false);
});

it('unlocks weapons by rank and reports mission and achievement progress',()=>{
 const base=emptyProfile();
 expect(weaponUnlocked(base,'slingshot')).toBe(true);
 expect(weaponUnlocked(base,'rifle')).toBe(false);
 expect(rankForXp(220).rank).toBe(2);
 expect(weaponUnlocked({...base,xp:220},'rifle')).toBe(true);
 expect(WEAPONS.rifle.unlockRank).toBe(2);

 const run={id:'fs-run-c',level:1,weapon:'slingshot',victory:true,stars:2,score:300,waves:2,
  durationMs:20000,shots:10,hits:5,enemiesDefeated:6,longestStreak:3,accuracy:.5,endless:false,
  counters:{enemies:6,spiders:5,stalkers:1,armoured:1,bombers:1,brutes:1,snipers:1,ufos:2,drones:1,
   meteors:2,bosses:2,bombsIntercepted:2,crates:2,waves:2,frozen:2,shattered:1,flawless:1,
   slingshotBoss:1,won:1,score:300,streak:3,bestScore:300,endlessWaves:0,nukes:1,bonus:1}};

 const {profile}=applyRun(base,run,{now:NOW});
 const daily=missionStates(profile,'daily',NOW);
 const weekly=missionStates(profile,'weekly',NOW);
 expect(daily.length).toBeGreaterThan(0);
 expect(weekly.length).toBeGreaterThan(0);
 for(const mission of [...daily,...weekly]){
  expect(mission.progress).toBeLessThanOrEqual(mission.target);
  expect(typeof mission.done).toBe('boolean');
 }
 expect(daily.some(mission=>mission.progress>0)).toBe(true);
 const goals=achievementStates(profile);
 expect(goals.find(row=>row.id==='first_snow').unlocked).toBe(true);
 expect(goals.find(row=>row.id==='sharpshooter').unlocked).toBe(false);
 expect(newSeed(1700000000000)).toBe(newSeed(1700000000000));
 expect(newRunId(1700000000000,()=>0.5)).toMatch(/^fs-[a-z0-9]+-[a-z0-9]+$/);
});



it('only verifies a replay ending on the recorded terminal tick',()=>{
 const payload={v:1,id:'fs-terminal-1',seed:7,level:1,weapon:'slingshot',steps:45000,inputs:[]};
 const {steps}=replayRun(payload);
 expect(()=>verifyFinishedRun({...payload,steps:steps-1})).toThrow(/final recorded step/);
 expect(verifyFinishedRun({...payload,steps}).finished).toBe(true);
 expect(()=>verifyFinishedRun({...payload,steps:steps+1})).toThrow(/final recorded step/);
 expect(()=>verifyFinishedRun({...payload,level:22})).toThrow(/level/);
});

it('keeps a retired weapon eligible for its replays but out of the live loadout',()=>{
 // A veteran profile holds enough XP for every retired weapon.
 const veteran={...emptyProfile(),xp:9000};
 for(const retired of LEGACY_WEAPON_IDS){
  expect(weaponUnlocked(veteran,retired)).toBe(true);
  expect(weaponSelectable(veteran,retired)).toBe(false);
 }
 // Even a save that still carries a retired weapon id starts on the slingshot.
 expect(selectedWeapon({...veteran,weapon:'nuke'})).toBe('slingshot');
 expect(selectedWeapon({...veteran,weapon:'cryo'})).toBe('slingshot');
 // Weapons the campaign still offers follow the normal rank unlock.
 expect(selectedWeapon({...veteran,weapon:'avalanche'})).toBe('avalanche');
 expect(weaponSelectable(veteran,'avalanche')).toBe(true);
 expect(weaponSelectable({...emptyProfile()},'rifle')).toBe(false);
 expect(selectedWeapon({...emptyProfile(),weapon:'rifle'})).toBe('slingshot');
 // Historical records still resolve the retired weapons.
 expect(weaponById('nuke').name).toBe('Frost Nuke');
});

it('requires both campaign and weapon unlocks on the stored profile',()=>{
 const run={level:2,weapon:'rifle'};
 expect(eligibleRun({...emptyProfile(),highestLevel:1},run)).toBe(false);
 expect(eligibleRun({...emptyProfile(),xp:900},run)).toBe(false);
 expect(eligibleRun({...emptyProfile(),highestLevel:1,xp:900},run)).toBe(true);
 // A retired weapon only counts for the six-weapon runs of v5 and earlier: v6
 // and the current rules keep the three-weapon loadout, so a v6 build's runs
 // verify against the same arsenal they were played with.
 const veteran={...emptyProfile(),highestLevel:20,xp:50000};
 expect(eligibleRun(veteran,{level:2,weapon:'cryo',v:5})).toBe(true);
 expect(eligibleRun(veteran,{level:2,weapon:'cryo',v:6})).toBe(false);
 expect(eligibleRun(veteran,{level:2,weapon:'cryo',v:RULES_VERSION})).toBe(false);
 expect(eligibleRun(veteran,{level:2,weapon:'rifle',v:6})).toBe(true);
 expect(eligibleRun(veteran,{level:2,weapon:'rifle',v:6,inputs:[{step:2,equip:'nuke'}]})).toBe(false);
});

it('keeps awarded accuracy achievements after a miss and aggregates weapon records',()=>{
 const shot={level:1,shots:100,hits:80,maxCombo:14,weaponStats:{rifle:{shots:100,hits:80,kills:32,score:800}}};
 const first=applyRun(emptyProfile(),shot,{now:NOW}).profile;
 const next=applyRun(first,{...shot,hits:0,weaponStats:{rifle:{shots:100,hits:0,kills:0,score:0}}}).profile;
 expect(achievementStates(next).find(a=>a.id==='sharpshooter')).toMatchObject({unlocked:true,unlockedAt:NOW.toISOString()});
 expect(next.arsenal.rifle).toEqual({runs:2,shots:200,hits:80,kills:32,best:800});
 expect(next.combo).toBe(14);
});

it('maintains deterministic flight and per-weapon stats through swaps',async()=>{
 const {equipWeapon}=await import('./frostSiegeEngine.js');
 const run=createRun({id:'fs-switch-test',seed:44,weapon:'rifle'});
 const inputs=[];
 const swaps={3:'avalanche',60:'slingshot',120:'rifle',240:'slingshot',360:'rifle'};
 const shots={0:{direct:true,x:180,y:40},14:{direct:true,x:180,y:40},70:{x:0,y:60},
  130:{direct:true,x:180,y:40},190:{direct:true,x:180,y:40},250:{x:8,y:74,heldMs:400},
  340:{x:0,y:92,heldMs:2400},370:{direct:true,x:180,y:40}};
 for(let step=0;step<420;step++){
  const weapon=swaps[step];
  if(weapon){
   expect(equipWeapon(run,weapon)).toBe(true);
   inputs.push({step,equip:weapon});
  }else if(shots[step]){
   const input={heldMs:0,...shots[step]};
   expect(fire(run,input).ok).toBe(true);
   inputs.push({step,...input});
   if(step===0)expect(run.hits).toBe(0);
   if(step===14)expect(run.projectiles.filter(s=>s.weapon==='avalanche').length).toBeGreaterThan(0);
  }
  tick(run,STEP_MS);
 }
 // Rules v6: only the three loadout weapons can be equipped.
 expect(equipWeapon(run,'cryo')).toBe(false);
 expect(equipWeapon(run,'nuke')).toBe(false);
 expect(equipWeapon(run,'breaker')).toBe(false);
 const replay=replayRun(JSON.parse(JSON.stringify(buildRunPayload(run,{steps:420,inputs}))));
 expect(replay.summary).toEqual(runSummary(run));
 expect(Object.keys(replay.summary.weaponStats).sort()).toEqual(['avalanche','rifle','slingshot']);
 // A profile below rank 3 cannot own the cannon the run swapped to.
 expect(eligibleRun({...emptyProfile(),xp:220},replay.run)).toBe(false);
 expect(eligibleRun({...emptyProfile(),xp:900},replay.run)).toBe(true);
});

it('enforces simulation-time charge and one input per step',()=>{
 const payload={v:1,id:'fs-gesture-test',level:1,weapon:'slingshot',seed:4,steps:80};
 for(const inputs of [
  [[0,1,20,40,0]],[[10,1,20,0,0],[10,2,36,0,0]],
  [[5,1,20,0,0],[60,1,20,2400,0]],[[60,1,20,1010,0]],
 ])expect(()=>validateRunPayload({...payload,inputs})).toThrow();
});

it('banks survival at the replay ceiling and awards only earned waves',()=>{
 const run=createRun({level:21,seed:21});
 run.time=1799960;run.wavesCleared=run.config.minWaves;run.nextWaveAt=Infinity;
 tick(run,40);
 expect(runSummary(run)).toMatchObject({victory:true,durationMs:1800000,waves:4});
});

it('only applies damage when a projectile reaches the current target position',async()=>{
 const {spawnEnemy}=await import('./frostSiegeEngine.js');
 const state=createRun({weapon:'rifle',seed:3});
 const target=spawnEnemy(state,'spider',2);target.y=100;
 fire(state,{direct:true,x:180,y:100});
 expect(target.hp).toBe(2);
 tick(state,40);
 expect(target.hp).toBe(2);
 target.lane=0;
 tick(state,160);
 expect(target.hp).toBe(2);
 expect(state.misses).toBe(1);
});
