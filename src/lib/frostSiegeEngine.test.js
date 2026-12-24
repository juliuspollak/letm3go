import {it,expect} from 'vitest';
import {
 createRun,equipWeapon,fire,fireBlock,weaponStatus,arsenalStatus,aimPath,aimPoint,windDrift,refillWeapon,damageEnemy,killEnemy,freezeEnemy,
 damageCover,detonateBomb,detonateNuke,triggerHazard,advanceEnemy,tick,runSummary,retreat,canRetreat,
 eventsSince,spawnEnemy,spawnBomb,spawnCrate,spawnBonus,spawnFriend,hitFriend,
 spawnSupply,openSupply,supplyCadence,supplyPressure,pickSupplyType,resupplyArsenal,
} from './frostSiegeEngine.js';
import {
 WEAPONS,ENEMIES,HORIZON,FRONT,groundPoint,HAZARDS,CRATE_REWARDS,BONUS,FIELD,LANES,MAX_HEARTS,BARRICADE_MAX,
 SLING_ORIGIN,levelConfig,levelPlan,buildWave,seededRandom,bossForLevel,missionsFor,rankForXp,runXp,
 unlockedWeaponIds,WEAPON_IDS,ACHIEVEMENTS,COUNTER_KEYS,FRIEND,CREATURE,CREATURES,THROWERS,THROW_GAP,SUPPLIES,SUPPLY,OVERCHARGE,
} from './frostSiegeDefs.js';
import {snowArc} from '../../supabase/functions/_shared/frostSiege/trajectory.js';

// Coarse aim solver: enough to land a shot in tests without copying the bot.
function pullFor(state,target,heldMs=0){
 const classic=state.version>=5;
 let best=null;
 for(let px=classic?-70:-48;px<=(classic?70:48);px+=classic?5:4)
 for(let py=classic?12:20;py<=(classic?78:150);py+=classic?3:6){
  const {points}=aimPath(state,{x:px,y:py},heldMs);
  for(const point of points){
   const gap=Math.hypot(point.x-target.x,point.y-target.y);
   if(!best||gap<best.gap)best={gap,pull:{x:px,y:py,heldMs}};
  }
 }
 return best.pull;
}

function shoot(state,target,heldMs=0){
 const pull=pullFor(state,target,heldMs);
 return {result:fire(state,pull),pull};
}

// Kill everything as it appears so waves advance quickly to a real victory.
function clearRun(state,limit=6000){
 for(let step=0;step<limit&&state.status==='playing';step++){
  tick(state,40);
  for(const enemy of state.enemies)if(!enemy.dead)killEnemy(state,enemy);
 }
 return state;
}

// Same, but stops the moment the active wave has been cleared.
function runWave(state,limit=4000){
 for(let step=0;step<limit&&state.status==='playing';step++){
  tick(state,40);
  for(const enemy of state.enemies)if(!enemy.dead)killEnemy(state,enemy);
  if(state.waveIndex>=0&&!state.waveActive)return state;
 }
 return state;
}

// Advance the clock while keeping the field clear of attackers.
function advance(state,ms){
 const until=state.time+ms;
 while(state.time<until&&state.status==='playing'){
  tick(state,40);
  for(const enemy of state.enemies)if(!enemy.dead)killEnemy(state,enemy);
 }
 return state;
}

function types(state){return state.events.map(event=>event.type);}

it('builds a run from level data and the chosen weapon',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:7});
 expect(run.status).toBe('playing');
 expect(run.hearts).toBe(MAX_HEARTS);
 expect(run.cover).toBe(BARRICADE_MAX);
 expect(run.waves).toHaveLength(3);
 expect(run.waveIndex).toBe(-1);
 expect(Object.keys(run.counters).sort()).toEqual([...COUNTER_KEYS].sort());
 expect(createRun({level:3,weapon:'rifle',seed:1}).weaponState).toMatchObject({magazine:8,reserve:24,charges:0});
 // Rules v6 retired the six-weapon loadout, so those definitions only run
 // under the rules that shipped them.
 expect(createRun({version:5,level:3,weapon:'cryo',seed:1}).weaponState.charges).toBe(WEAPONS.cryo.charges);
 expect(createRun({version:5,level:3,weapon:'nuke',seed:1}).weaponState.charges).toBe(1);
 expect(createRun({level:3,weapon:'cryo',seed:1}).weapon).toBe('slingshot');
 expect(createRun({level:3,weapon:'nuke',seed:1}).weapon).toBe('slingshot');
});

it('plays the same seed to the same run',()=>{
 const script=[{x:0,y:110,heldMs:0},{x:24,y:90,heldMs:700},{x:-30,y:130,heldMs:1600},{x:8,y:60,heldMs:2600}];
 const a=createRun({level:7,weapon:'slingshot',seed:1234});
 const b=createRun({level:7,weapon:'slingshot',seed:1234});
 for(let step=0;step<600;step++){
  tick(a,40);tick(b,40);
  if(step%25===0&&!fireBlock(a)){const pull=script[(step/25)%script.length];fire(a,pull);fire(b,pull);}
 }
 expect(a.time).toBe(b.time);
 expect(a.score).toBe(b.score);
 expect(a.kills).toBe(b.kills);
 expect(a.enemies.map(enemy=>[enemy.type,Math.round(enemy.x),Math.round(enemy.y)])).toEqual(
  b.enemies.map(enemy=>[enemy.type,Math.round(enemy.x),Math.round(enemy.y)]));
 expect(a.objects.map(object=>object.kind)).toEqual(b.objects.map(object=>object.kind));
 expect(types(a)).toEqual(types(b));
});

it('splits a long frame into the same 40 ms steps',()=>{
 const one=createRun({level:4,weapon:'avalanche',seed:9});
 const three=createRun({level:4,weapon:'avalanche',seed:9});
 tick(one,600);
 for(let i=0;i<15;i++)tick(three,40);
 expect(one.time).toBe(three.time);
 expect(one.score).toBe(three.score);
 expect(one.waveIndex).toBe(three.waveIndex);
 expect(one.enemies.length).toBe(three.enemies.length);
 expect(tick(one,0)).toBe(one);
 expect(tick(one,-120).time).toBe(one.time);
});

it('ignores clock jumps once a run has finished',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:3});
 const time=run.time;
 damageCover(run,MAX_HEARTS+BARRICADE_MAX+5);
 expect(run.status).toBe('defeat');
 expect(run.outcome).toBe('defeat');
 tick(run,5000);
 expect(run.time).toBe(time);
 expect(fire(run,{x:0,y:120})).toEqual({ok:false,reason:'finished'});
 expect(damageCover(run,1)).toBe(0);
});

it('runs the rifle magazine, reload and resupply',()=>{
 const run=createRun({level:2,weapon:'rifle',seed:5});
 run.nextWaveAt=Infinity;
 for(let i=0;i<8;i++){
  expect(fire(run,{x:0,y:90}).ok).toBe(true);
  tick(run,160);
 }
 expect(run.weaponState.magazine).toBe(0);
 expect(run.weaponState.reloadUntil).toBeGreaterThan(0);
 expect(fireBlock(run)).toBe('reloading');
 expect(fire(run,{x:0,y:90})).toEqual({ok:false,reason:'reloading'});
 tick(run,WEAPONS.rifle.reloadMs+40);
 expect(run.weaponState.magazine).toBe(8);
 expect(run.weaponState.reserve).toBe(16);
 expect(fireBlock(run)).toBeNull();
 expect(weaponStatus(run).label).toBe('8 / 16');
 // Clearing a wave hands a spent rifle a fresh magazine's worth of rounds.
 const spent=createRun({level:2,weapon:'rifle',seed:5});
 runWave(spent);
 spent.weaponState.magazine=0;spent.weaponState.reserve=0;
 for(let step=0;step<200&&spent.waveIndex<1;step++)tick(spent,40);
 expect(spent.waveIndex).toBe(1);
 expect(eventsSince(spent,-1).some(event=>event.type==='resupply')).toBe(true);
 expect(spent.weaponState.reserve).toBe(WEAPONS.rifle.waveResupply);
});

it('trickles ammo back when a limited weapon runs dry',()=>{
 const rifle=createRun({level:2,weapon:'rifle',seed:5});
 rifle.nextWaveAt=Infinity;
 rifle.weaponState.magazine=0;rifle.weaponState.reserve=0;
 expect(fireBlock(rifle)).toBe('empty');
 expect(fire(rifle,{x:0,y:90}).reason).toBe('empty');
 tick(rifle,WEAPONS.rifle.trickleMs+80);
 expect(rifle.weaponState.reserve).toBe(1);
 expect(types(rifle)).toContain('ammoDrop');
 expect(fire(rifle,{x:0,y:90})).toEqual({ok:false,reason:'reloading'});
 tick(rifle,WEAPONS.rifle.reloadMs+40);
 expect(rifle.weaponState.magazine).toBe(1);
 expect(rifle.weaponState.reserve).toBe(0);
 const cryo=createRun({version:5,level:2,weapon:'cryo',seed:5});
 cryo.nextWaveAt=Infinity;
 cryo.weaponState.charges=0;
 expect(fire(cryo,{x:0,y:90}).reason).toBe('empty');
 tick(cryo,WEAPONS.cryo.trickleMs+80);
 expect(cryo.weaponState.charges).toBe(1);
 expect(types(cryo)).toContain('ammoDrop');
 const nuke=createRun({version:5,level:2,weapon:'nuke',seed:5});
 nuke.nextWaveAt=Infinity;
 expect(fire(nuke,{})).toEqual({ok:true,nuke:true});
 expect(nuke.weaponState.charges).toBe(0);
 tick(nuke,WEAPONS.nuke.cooldownMs+80);
 expect(fire(nuke,{})).toEqual({ok:false,reason:'empty'});
 tick(nuke,12000);
 expect(nuke.weaponState.charges).toBe(0);
});

it('cools the avalanche cannon and forces a vent at full heat',()=>{
 const run=createRun({level:2,weapon:'avalanche',seed:11});
 run.nextWaveAt=Infinity;
 const shotsToVent=Math.ceil(100/WEAPONS.avalanche.heatPerShot);
 for(let i=0;i<shotsToVent;i++){
  run.weaponState.readyAt=0;
  expect(fire(run,{x:0,y:60}).ok).toBe(true);
 }
 expect(run.weaponState.heat).toBe(100);
 expect(run.weaponState.overheatedUntil).toBeGreaterThan(0);
 expect(run.weaponState.readyAt).toBeGreaterThan(0);
 expect(fireBlock(run)).toBe('cooldown');
 run.weaponState.readyAt=0;
 expect(fireBlock(run)).toBe('overheated');
 expect(weaponStatus(run).label).toBe('Venting…');
 expect(fire(run,{x:0,y:60})).toEqual({ok:false,reason:'overheated'});
 tick(run,WEAPONS.avalanche.overheatMs+80);
 expect(run.weaponState.heat).toBe(0);
 expect(types(run)).toContain('vented');
 expect(fireBlock(run)).toBeNull();
 const cooled=createRun({level:2,weapon:'avalanche',seed:11});
 cooled.nextWaveAt=Infinity;
 fire(cooled,{x:0,y:60});
 const heat=cooled.weaponState.heat;
 tick(cooled,500);
 expect(cooled.weaponState.heat).toBeLessThan(heat);
 expect(cooled.weaponState.heat).toBeCloseTo(heat-WEAPONS.avalanche.coolPerSecond*.5,1);
});

it('re-cocks the breaker between fans',()=>{
 const run=createRun({version:5,level:2,weapon:'breaker',seed:12});
 expect(fire(run,{x:0,y:80}).ok).toBe(true);
 expect(fireBlock(run)).toBe('cooldown');
 expect(fire(run,{x:0,y:80}).reason).toBe('cooldown');
 tick(run,WEAPONS.breaker.cooldownMs+40);
 expect(fireBlock(run)).toBeNull();
 expect(weaponStatus(run).kind).toBe('fan');
});

it('applies each damage type to armour differently',()=>{
 const fresh=()=>{
  const run=createRun({level:6,weapon:'slingshot',seed:2});
  const enemy=spawnEnemy(run,'armoured',1);
  enemy.x=LANES[1];enemy.y=200;enemy.hp=3;enemy.maxHp=3;enemy.armour=6;enemy.maxArmour=6;
  return {run,enemy};
 };
 const impact=fresh();
 expect(damageEnemy(impact.run,impact.enemy,{damage:2,damageType:'impact'})).toMatchObject({blocked:true,killed:false});
 expect(impact.enemy.armour).toBe(4);
 expect(impact.enemy.hp).toBe(3);
 const pierce=fresh();
 damageEnemy(pierce.run,pierce.enemy,{damage:2,damageType:'pierce'});
 expect(pierce.enemy.hp).toBe(1);
 expect(pierce.enemy.armour).toBe(5);
 const shatter=fresh();
 damageEnemy(shatter.run,shatter.enemy,{damage:2,damageType:'shatter'});
 expect(shatter.enemy.armour).toBe(2);
 expect(shatter.enemy.hp).toBe(3);
 const blast=fresh();
 damageEnemy(blast.run,blast.enemy,{damage:3,damageType:'blast'});
 expect(blast.enemy.armour).toBe(3);
 expect(blast.enemy.hp).toBe(0);
 expect(blast.enemy.dead).toBe(true);
 const spill=fresh();
 spill.enemy.armour=1;
 damageEnemy(spill.run,spill.enemy,{damage:3,damageType:'impact'});
 expect(spill.enemy.armour).toBe(0);
 expect(spill.enemy.hp).toBe(1);
 expect(types(spill.run)).toContain('armourBroken');
});

it('multiplies damage for crits and frozen targets',()=>{
 const run=createRun({level:6,weapon:'slingshot',seed:2});
 const crit=spawnEnemy(run,'armoured',1);
 crit.y=200;
 damageEnemy(run,crit,{damage:2,damageType:'impact',crit:true});
 expect(crit.armour).toBe(3);
 const chilled=spawnEnemy(run,'armoured',2);
 chilled.y=200;
 freezeEnemy(run,chilled,1000);
 damageEnemy(run,chilled,{damage:2,damageType:'impact'});
 expect(chilled.armour).toBe(3);
 const both=spawnEnemy(run,'armoured',3);
 both.y=200;
 freezeEnemy(run,both,1000);
 damageEnemy(run,both,{damage:2,damageType:'impact',crit:true});
 expect(both.armour).toBe(1.5);
 expect(run.counters.frozen).toBe(2);
});

it('scores frozen kills higher and counts them',()=>{
 const run=createRun({level:2,weapon:'cryo',seed:4});
 const spider=spawnEnemy(run,'spider',2);
 spider.y=200;spider.hp=2;spider.maxHp=2;spider.armour=0;spider.maxArmour=0;
 freezeEnemy(run,spider,1000);
 const outcome=damageEnemy(run,spider,{damage:2,damageType:'frost'});
 expect(outcome.killed).toBe(true);
 expect(outcome.score).toBe(Math.round(ENEMIES.spider.score*1.5));
 expect(run.counters.shattered).toBe(1);
 expect(run.counters.spiders).toBe(1);
 expect(run.counters.enemies).toBe(1);
 const streak=createRun({level:2,weapon:'slingshot',seed:4});
 streak.combo=8;
 const plain=spawnEnemy(streak,'spider',2);
 plain.y=200;
 expect(killEnemy(streak,plain).score).toBe(ENEMIES.spider.score*3);
 expect(streak.counters.spiders).toBe(1);
});

it('chains nearby bombs, damages cover once and opens crates',()=>{
 const run=createRun({version:5,level:6,weapon:'slingshot',seed:8});
 run.nextWaveAt=Infinity;
 const first=spawnBomb(run,{x:120,y:300,targetX:120,damage:1});
 const second=spawnBomb(run,{x:150,y:310,targetX:150,damage:1});
 const crate=spawnCrate(run);
 crate.x=140;crate.y=320;
 const enemy=spawnEnemy(run,'armoured',2);
 enemy.x=130;enemy.y=300;enemy.hp=3;enemy.maxHp=3;enemy.armour=6;enemy.maxArmour=6;
 run.random=()=>0;
 const cover=run.cover;
 expect(detonateBomb(run,first,{intercepted:false})).toBe(0);
 expect(first.dead).toBe(true);
 expect(second.dead).toBe(true);
 expect(crate.dead).toBe(true);
 expect(enemy.dead).toBe(true);
 expect(run.cover).toBe(cover-1);
 expect(run.score).toBe(60*(1+1)+CRATE_REWARDS.ammo.score+ENEMIES.armoured.score);
 expect(run.counters.bombsIntercepted).toBe(1);
 expect(run.counters.crates).toBe(1);
 const blasts=run.events.filter(event=>event.type==='bombBlast');
 expect(blasts.map(event=>event.chain)).toEqual([0,1]);
 expect(blasts[1]).toMatchObject({intercepted:true,points:120});
});

it('opens supply crates with weighted rewards',()=>{
 const run=createRun({version:5,level:6,weapon:'rifle',seed:16});
 run.nextWaveAt=Infinity;
 const crate=spawnCrate(run);
 crate.x=100;crate.y=200;
 run.random=()=>0;
 run.weaponState.magazine=3;run.weaponState.reserve=0;
 fire(run,{direct:true,x:100,y:200});tick(run,300);
 expect(crate.dead).toBe(true);
 expect(run.weaponState.reserve).toBe(WEAPONS.rifle.magazine);
 expect(run.counters.crates).toBe(1);
 expect(run.score).toBe(CRATE_REWARDS.ammo.score);
 const trapped=createRun({version:5,level:6,weapon:'rifle',seed:16});
 trapped.nextWaveAt=Infinity;
 const trap=spawnCrate(trapped);
 trap.x=100;trap.y=200;
 trapped.random=()=>.99;
 fire(trapped,{direct:true,x:100,y:200});tick(trapped,300);
 expect(trap.dead).toBe(true);
 expect(trapped.counters.traps).toBe(1);
 expect(trapped.cover).toBe(BARRICADE_MAX-1);
 expect(trapped.score).toBe(0);
 expect(trapped.events.find(event=>event.type==='crate').effect).toBe('trap');
});

it('detonates the frost nuke across the field and damages the barricade',()=>{
 const run=createRun({version:5,level:10,weapon:'nuke',seed:14});
 run.nextWaveAt=Infinity;
 const boss=spawnEnemy(run,'boss',2,{bossDef:run.config.boss});
 const bossMax=boss.maxHp;
 const brute=spawnEnemy(run,'brute',3);
 brute.y=180;brute.hp=8;brute.maxHp=8;brute.armour=8;brute.maxArmour=8;
 const spider=spawnEnemy(run,'spider',0);
 spider.y=120;spider.hp=2;spider.maxHp=2;spider.armour=0;spider.maxArmour=0;
 const bomb=spawnBomb(run,{x:100,y:260,targetX:100,damage:1});
 const crate=spawnCrate(run);
 crate.x=200;crate.y=240;
 run.random=()=>0;
 const cover=run.cover;
 expect(fire(run,{})).toEqual({ok:true,nuke:true});
 expect(types(run)).toContain('nuke');
 expect(run.counters.nukes).toBe(1);
 expect(run.cover).toBe(cover-2);
 expect(spider.dead).toBe(true);
 expect(brute.dead).toBe(true);
 expect(bomb.dead).toBe(true);
 expect(crate.dead).toBe(true);
 // 14 boss damage is multiplied by the 1.5 brittle bonus and armour soaks 12.
 expect(boss.frozenUntil).toBeGreaterThan(0);
 expect(boss.armour).toBe(0);
 expect(boss.hp).toBe(bossMax-(14*1.5*2-12)/2);
 expect(boss.dead).not.toBe(true);
 expect(run.status).toBe('playing');
});

it('sends a friend bonus across the field for points',()=>{
 const run=createRun({level:4,weapon:'slingshot',seed:6,people:[{name:'Ada',userId:'u-ada'}]});
 run.nextWaveAt=Infinity;
 const bonus=spawnBonus(run);
 expect(bonus.name).toBe('Ada');
 bonus.x=FIELD.width/2;bonus.baseY=200;bonus.y=200;
 const result=fire(run,{x:0,y:120});
 expect(result.ok).toBe(true);
 expect(bonus.dead).not.toBe(true);tick(run,360);
 expect(bonus.dead).toBe(true);
 expect(run.score).toBe(BONUS.score);
 expect(run.counters.bonus).toBe(1);
 expect(types(run)).toContain('bonus');
});

it('warns, drifts shots, then lifts a blizzard',()=>{
 const run=createRun({level:11,weapon:'slingshot',seed:31});
 const calm=createRun({level:11,weapon:'slingshot',seed:31});
 // Keep the field empty so the test only measures the hazard.
 run.nextWaveAt=Infinity;calm.nextWaveAt=Infinity;
 const pull={x:0,y:120};
 expect(triggerHazard(run,'blizzard')).toBe(true);
 expect(triggerHazard(run,'blizzard')).toBe(false);
 expect(run.hazard).toMatchObject({type:'blizzard',phase:'warn'});
 expect(windDrift(run)).toBe(0);
 expect(aimPath(run,pull).points[40].x).toBeCloseTo(aimPath(calm,pull).points[40].x,5);
 advance(run,HAZARDS.blizzard.warnMs+40);
 expect(run.hazard.phase).toBe('active');
 expect(windDrift(run)).toBe(run.hazard.wind);
 const drift=aimPath(run,pull).points[40].x-aimPath(calm,pull).points[40].x;
 expect(Math.sign(drift)).toBe(run.hazard.wind);
 expect(Math.abs(drift)).toBeGreaterThan(8);
 expect(types(run)).toContain('hazard');
 advance(run,HAZARDS.blizzard.durationMs+80);
 expect(run.hazard).toBeNull();
 expect(windDrift(run)).toBe(0);
 expect(aimPath(run,pull).points[40].x).toBeCloseTo(aimPath(calm,pull).points[40].x,5);
});

it('drops an avalanche when the plug survives and stops it when the plug breaks',()=>{
 const run=createRun({level:16,weapon:'slingshot',seed:33});
 expect(triggerHazard(run,'avalanche')).toBe(true);
 const plug=run.objects.find(object=>object.kind==='plug');
 expect(plug).toBeTruthy();
 expect(plug.hp).toBe(HAZARDS.avalanche.plugHp);
 expect(plug.x).toBe(groundPoint(LANES[run.hazard.lane],0,0).x);
 const doomed=spawnEnemy(run,'spider',run.hazard.lane);
 doomed.y=140;doomed.hp=2;doomed.maxHp=2;
 const cover=run.cover;
 advance(run,HAZARDS.avalanche.warnMs+80);
 expect(run.hazard).toBeNull();
 expect(run.cover).toBe(cover-HAZARDS.avalanche.damage);
 expect(doomed.dead).toBe(true);
 expect(run.objects.some(object=>object.kind==='plug')).toBe(false);
 expect(types(run)).toContain('avalanche');
 const saved=createRun({version:5,level:16,weapon:'nuke',seed:33});
 expect(triggerHazard(saved,'avalanche')).toBe(true);
 const before=saved.score;
 expect(fire(saved,{})).toEqual({ok:true,nuke:true});
 expect(saved.hazard).toBeNull();
 expect(types(saved)).toContain('avalancheStopped');
 expect(saved.score-before).toBe(200);
 tick(saved,HAZARDS.avalanche.warnMs+80);
 expect(saved.cover).toBe(BARRICADE_MAX-2);
});

it('leaves off-screen enemies alone until they step onto the field',()=>{
 const run=createRun({version:5,level:11,weapon:'cryo',seed:51});
 run.nextWaveAt=Infinity;
 const visible=spawnEnemy(run,'spider',2);
 visible.x=LANES[2];visible.y=40;visible.hp=2;visible.maxHp=2;
 const hidden=spawnEnemy(run,'meteor',1);
 hidden.dropAt=500;
 hidden.x=-50;hidden.y=40;hidden.hp=2;hidden.maxHp=2;
 expect(fire(run,{x:0,y:120}).ok).toBe(true);
 tick(run,300);
 expect(visible.frozenUntil).toBeGreaterThan(0);
 expect(hidden.frozenUntil).toBe(0);
 expect(run.counters.frozen).toBe(1);
});

it('holds a frozen enemy in place until the cold wears off',()=>{
 const run=createRun({level:2,weapon:'cryo',seed:4});
 const enemy=spawnEnemy(run,'spider',2);
 enemy.y=200;enemy.hp=2;enemy.maxHp=2;
 freezeEnemy(run,enemy,800);
 advanceEnemy(run,enemy,40);
 expect(enemy.state).toBe('frozen');
 expect(enemy.y).toBe(200);
 run.time=900;
 advanceEnemy(run,enemy,40);
 expect(enemy.state).toBe('approach');
 expect(enemy.y).toBeGreaterThan(200);
 expect(enemy.dead).not.toBe(true);
});

it('lands a solved gold shot, chills the target and counts accuracy',()=>{
 const run=createRun({level:6,weapon:'slingshot',seed:61});
 run.nextWaveAt=Infinity;
 const enemy=spawnEnemy(run,'spider',2);
 enemy.y=230;enemy.hp=10;enemy.maxHp=10;enemy.armour=0;enemy.maxArmour=0;
 const {result,pull}=shoot(run,{x:enemy.x,y:enemy.y},2500);
 expect(pull.heldMs).toBe(2500);
 expect(result.ok).toBe(true);
 expect(run.hits).toBe(0);tick(run,480);
 expect(run.shots).toBe(1);
 expect(run.hits).toBe(1);
 expect(run.misses).toBe(0);
 expect(run.streak).toBe(0);
 expect(run.combo).toBe(1);
 expect(run.maxCombo).toBe(1);
 expect(enemy.frozenUntil).toBeGreaterThan(0);
 expect(enemy.hp).toBeLessThan(10);
 expect(enemy.hp).toBeGreaterThan(0);
 expect(run.counters.frozen).toBe(1);
 expect(types(run)).toContain('frozen');
 expect(types(run)).toContain('hit');
});

it('refills limited ammo without overfilling',()=>{
 const rifle=createRun({level:7,weapon:'rifle',seed:3});
 const ws=rifle.weaponState;
 ws.reserve=0;ws.magazine=0;ws.reloadUntil=999;
 expect(refillWeapon(rifle)).toBe(true);
 expect(ws.reserve).toBe(WEAPONS.rifle.magazine);
 expect(ws.reloadUntil).toBe(0);
 ws.magazine=0;ws.reserve=WEAPONS.rifle.reserve;
 expect(refillWeapon(rifle,{full:true})).toBe(true);
 expect(ws.reserve).toBe(WEAPONS.rifle.reserve);
 ws.magazine=WEAPONS.rifle.magazine;
 expect(refillWeapon(rifle)).toBe(false);
 const cryo=createRun({version:5,level:7,weapon:'cryo',seed:3});
 cryo.weaponState.charges=0;
 expect(refillWeapon(cryo)).toBe(true);
 expect(cryo.weaponState.charges).toBe(2);
 cryo.weaponState.charges=WEAPONS.cryo.charges;
 expect(refillWeapon(cryo)).toBe(false);
 cryo.weaponState.charges=WEAPONS.cryo.charges-1;
 expect(refillWeapon(cryo,{full:true})).toBe(true);
 expect(cryo.weaponState.charges).toBe(WEAPONS.cryo.charges);
 const nuke=createRun({version:5,level:7,weapon:'nuke',seed:3});
 nuke.weaponState.charges=0;
 expect(refillWeapon(nuke)).toBe(false);
 expect(nuke.weaponState.charges).toBe(0);
 expect(refillWeapon(nuke)).toBe(false);
 expect(refillWeapon(createRun({level:7,weapon:'slingshot',seed:3}))).toBe(false);
});

it('walks a boss through its phases, summons and strikes',()=>{
 const run=createRun({level:5,weapon:'slingshot',seed:51});
 const boss=spawnEnemy(run,'boss',2,{bossDef:run.config.boss});
 boss.y=200;
 expect(boss.kind).toBe('boss');
 expect(boss.phaseIndex).toBe(0);
 expect(boss.name).toBe('Frost Queen');
 expect(types(run)).toContain('bossSpawn');
 const max=boss.maxHp;
 boss.armour=2;
 boss.hp=Math.floor(max*.66);
 advanceEnemy(run,boss,40);
 expect(boss.phaseIndex).toBe(1);
 expect(types(run)).toContain('bossPhase');
 expect(boss.armour).toBe(6);
 expect(boss.maxArmour).toBe(8);
 expect(boss.speed).toBe(10);
 expect(boss.attackIndex).toBe(0);
 expect(boss.state).toBe('approach');
 expect(boss.nextAttackAt).toBe(run.time+900);
 run.time=boss.nextAttackAt;
 advanceEnemy(run,boss,40);
 expect(run.enemies.filter(enemy=>enemy.type==='stalker')).toHaveLength(2);
 expect(types(run)).toContain('summon');
 run.time=boss.nextAttackAt;
 advanceEnemy(run,boss,40);
 expect(run.objects.filter(object=>object.kind==='bomb')).toHaveLength(2);
 boss.hp=Math.floor(max*.33);
 advanceEnemy(run,boss,40);
 expect(boss.phaseIndex).toBe(2);
 expect(boss.attackIndex).toBe(0);
 expect(boss.state).toBe('approach');
 run.time=boss.nextAttackAt;
 advanceEnemy(run,boss,40);
 expect(run.enemies.filter(enemy=>enemy.type==='bomber')).toHaveLength(2);
 run.time=boss.nextAttackAt;
 advanceEnemy(run,boss,40);
 expect(boss.state).toBe('windup');
 expect(boss.pendingAttack).toMatchObject({damage:2});
 const cover=run.cover;
 run.time=boss.strikeAt;
 advanceEnemy(run,boss,40);
 expect(run.cover).toBe(cover-2);
 expect(boss.state).toBe('approach');
 expect(boss.pendingAttack).toBeNull();
 expect(types(run)).toContain('strike');
});

it('finishes a level with a victory summary and xp',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:21});
 clearRun(run);
 expect(run.status).toBe('victory');
 expect(run.wavesCleared).toBe(3);
 const summary=runSummary(run);
 expect(summary).toMatchObject({victory:true,outcome:'victory',level:1,waves:3,waveCount:3,stars:3,weapon:'slingshot'});
 expect(summary.counters.won).toBe(1);
 expect(summary.counters.flawless).toBe(1);
 expect(summary.counters.waves).toBe(3);
 expect(summary.counters.endlessWaves).toBe(0);
 expect(summary.xp).toBe(runXp({score:run.score,waves:3,stars:3,victory:true}));
 expect(summary.stars).toBe(run.score>=run.config.starScores[1]?3:run.score>=run.config.starScores[0]?2:1);
 expect(types(run)).toContain('waveClear');
 expect(types(run)).toContain('end');
});

it('grades level stars against the score thresholds',()=>{
 const run=createRun({level:4,weapon:'slingshot',seed:23});
 const [two,three]=run.config.starScores;
 const grade=score=>{
  run.status='victory';run.outcome='victory';run.score=score;
  return runSummary(run);
 };
 expect(grade(0).stars).toBe(1);
 expect(grade(two-1).stars).toBe(1);
 expect(grade(two).stars).toBe(2);
 expect(grade(three).stars).toBe(3);
 expect(grade(three).xp).toBe(runXp({score:three,waves:0,stars:3,victory:true}));
 const lost=createRun({level:4,weapon:'slingshot',seed:23});
 damageCover(lost,BARRICADE_MAX+MAX_HEARTS);
 const defeat=runSummary(lost);
 expect(defeat).toMatchObject({victory:false,outcome:'defeat',stars:0});
 expect(defeat.counters.won).toBe(0);
 expect(defeat.xp).toBe(runXp({score:lost.score,waves:0,stars:0,victory:false}));
});

it('lets an endless run retreat only after the minimum waves',()=>{
 const run=createRun({level:21,weapon:'slingshot',seed:41});
 expect(run.config.endless).toBe(true);
 expect(run.waves).toHaveLength(0);
 expect(canRetreat(run)).toBe(false);
 expect(retreat(run)).toEqual({ok:false,reason:'min-waves'});
 expect(run.status).toBe('playing');
 run.wavesCleared=run.config.minWaves;
 expect(canRetreat(run)).toBe(true);
 expect(retreat(run)).toEqual({ok:true});
 expect(run.status).toBe('victory');
 expect(run.retreated).toBe(true);
 const summary=runSummary(run);
 expect(summary).toMatchObject({endless:true,victory:true,retreated:true,waveCount:null,stars:1});
 expect(summary.counters.endlessWaves).toBe(run.config.minWaves);
 expect(summary.counters.won).toBe(1);
 expect(retreat(run)).toEqual({ok:false,reason:'finished'});
 const level=createRun({level:4,weapon:'slingshot',seed:41});
 expect(canRetreat(level)).toBe(false);
 expect(retreat(level)).toEqual({ok:false,reason:'not-endless'});
 expect(level.status).toBe('playing');
});

it('starts endless waves on demand and adds a boss every fifth wave',()=>{
 const run=createRun({level:21,weapon:'slingshot',seed:43});
 const config=run.config;
 const plain=buildWave(21,0,seededRandom('endless'),config);
 expect(plain.boss).toBe(false);
 expect(plain.bossDef).toBeNull();
 expect(plain.enemies).toHaveLength(config.sizes[0]);
 for(const entry of plain.enemies){
  expect(entry.at).toBeGreaterThanOrEqual(0);
  expect(entry.lane).toBeGreaterThanOrEqual(0);
  expect(entry.lane).toBeLessThan(LANES.length);
  expect(ENEMIES[entry.type]).toBeTruthy();
 }
 const boss=buildWave(21,4,seededRandom('endless'),config);
 expect(boss.boss).toBe(true);
 expect(boss.bossDef.name).toBe('Frost Queen');
 expect(boss.enemies[0]).toMatchObject({type:'boss',lane:2});
 expect(buildWave(21,9,seededRandom('endless'),config).bossDef.id).toBe('glacier_titan');
 expect(types(run)).not.toContain('waveStart');
 tick(run,940);
 expect(run.waveIndex).toBe(0);
 expect(types(run)).toContain('waveStart');
});

it('maps levels to bosses and plans',()=>{
 expect(bossForLevel(1)).toBeNull();
 expect(bossForLevel(5)).toBe('frost_queen');
 expect(bossForLevel(10)).toBe('glacier_titan');
 expect(bossForLevel(15)).toBe('sky_fortress');
 expect(bossForLevel(20)).toBe('storm_hydra');
 expect(bossForLevel(25)).toBe('frost_queen');
 expect(bossForLevel(21)).toBeNull();
 const plan=levelPlan(5,seededRandom(3));
 expect(plan.waves).toHaveLength(3);
 expect(plan.config.waveCount).toBe(3);
 const last=plan.waves.at(-1);
 expect(last.boss).toBe(true);
 expect(last.bossDef.name).toBe('Frost Queen');
 expect(last.enemies[0]).toMatchObject({type:'boss'});
 expect(plan.waves.slice(0,-1).every(wave=>!wave.boss)).toBe(true);
 const endless=levelConfig(21);
 expect(endless).toMatchObject({endless:true,waveCount:null,starScores:null,minWaves:4,starWaves:[4,7,10]});
 expect(endless.boss).toBeNull();
 expect(levelConfig(1).starScores[0]).toBeLessThan(levelConfig(1).starScores[1]);
 expect(levelConfig(30).boss.name).toBe('Glacier Titan');
 expect(levelConfig(30).boss.hp).toBeGreaterThan(levelConfig(10).boss.hp);
});

it('builds identical waves from the same seed',()=>{
 const a=levelPlan(12,seededRandom('daily-12'));
 const b=levelPlan(12,seededRandom('daily-12'));
 const c=levelPlan(12,seededRandom('other'));
 expect(a).toEqual(b);
 expect(JSON.stringify(a.waves)).not.toBe(JSON.stringify(c.waves));
 expect(buildWave(12,1,seededRandom(99))).toEqual(buildWave(12,1,seededRandom(99)));
});

it('rotates missions deterministically and ranks by xp',()=>{
 const day=new Date('2026-01-07T12:00:00Z');
 const daily=missionsFor('daily',day);
 expect(daily).toHaveLength(3);
 expect(new Set(daily.map(mission=>mission.id)).size).toBe(3);
 expect(daily).toEqual(missionsFor('daily',day));
 expect(daily[0]).toMatchObject({kind:'daily',period:'2026-01-07'});
 expect(daily[0].key).toBe(`2026-01-07:${daily[0].id}`);
 expect(missionsFor('daily',new Date('2026-01-08T12:00:00Z'))[0].period).toBe('2026-01-08');
 const weekly=missionsFor('weekly',day);
 expect(weekly).toHaveLength(3);
 expect(weekly[0].period).toBe('2026-W02');
 expect(rankForXp(0)).toMatchObject({rank:1,name:'Snow Scout',next:220,progress:0});
 expect(rankForXp(219).rank).toBe(1);
 expect(rankForXp(220)).toMatchObject({rank:2,name:'Frost Cadet'});
 expect(rankForXp(99999)).toMatchObject({rank:8,next:null,progress:1});
 expect(unlockedWeaponIds(1)).toEqual(['slingshot']);
 expect(unlockedWeaponIds(3)).toEqual(['slingshot','rifle','avalanche']);
 expect(unlockedWeaponIds(6)).toEqual(WEAPON_IDS);
 expect(WEAPON_IDS).toEqual(['slingshot','rifle','avalanche']);
 expect(runXp({score:1000,waves:5,stars:3,victory:true})).toBe(120+40+75+20);
 expect(runXp({score:1000,waves:5,stars:3,victory:true,firstClear:true})).toBe(120+40+75+50);
 expect(runXp({})).toBe(0);
 const arsenal=ACHIEVEMENTS.find(entry=>entry.id==='arsenal');
 expect(arsenal.goal).toBe(3);
 expect(arsenal.value({weaponsUnlocked:3})).toBe(arsenal.goal);
 expect(arsenal.value({weaponsUnlocked:2})).toBe(2);
 const sharpshooter=ACHIEVEMENTS.find(entry=>entry.id==='sharpshooter');
 expect(sharpshooter.value({shots:99,accuracy:1})).toBe(0);
 expect(sharpshooter.value({shots:100,accuracy:.8})).toBe(1);
 expect(ACHIEVEMENTS.every(entry=>typeof entry.value==='function'&&entry.goal>0)).toBe(true);
});

it('keeps ticketed v1 timing while v2 cools and resupplies stowed weapons',()=>{
 for(const version of [1,2]){
  const state=createRun({version,level:12,weapon:'breaker',seed:4});
  state.nextWaveAt=1800;
  fire(state,{x:0,y:80});
  tick(state,800);
  expect(fireBlock(state)).toBe(version===1?null:'cooldown');
  expect(equipWeapon(state,'cryo')).toBe(true);
  tick(state,400);
  state.weaponState.charges=3;
  expect(equipWeapon(state,'avalanche')).toBe(true);
  tick(state,400);
  state.weaponState.heat=80;
  expect(equipWeapon(state,'slingshot')).toBe(true);

  tick(state,400);
  expect(state.inventory.cryo.charges).toBe(version===2?14:3);
  expect(state.inventory.avalanche.heat<80).toBe(version===2);
 }
});

it('launches every slingshot pull away from the finger in one continuous arc',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:5});
 run.nextWaveAt=Infinity;
 // Drag down and to the right: the ball leaves up and to the left.
 const right=aimPath(run,{x:40,y:60},0).points;
 expect(right.length).toBeGreaterThan(20);
 expect(right.at(-1).x).toBeLessThan(SLING_ORIGIN.x-10);
 expect(right.at(-1).y).toBeLessThan(SLING_ORIGIN.y);
 // Mirroring the drag mirrors the arc, so direction is never reversed.
 const left=aimPath(run,{x:-40,y:60},0).points;
 expect(left.at(-1).x).toBeGreaterThan(SLING_ORIGIN.x+10);
 expect(right.at(-1).x+left.at(-1).x).toBeCloseTo(SLING_ORIGIN.x*2,5);
 // Longer pulls always reach at least as high: no gravity switch, no drop back.
 const apex=pull=>Math.min(...aimPath(run,pull,0).points.map(point=>point.y));
 expect(apex({x:0,y:25})).toBeLessThan(apex({x:0,y:18}));
 expect(apex({x:0,y:35})).toBeLessThan(apex({x:0,y:25}));
 expect(apex({x:0,y:50})).toBeLessThan(apex({x:0,y:35}));
 expect(apex({x:0,y:78})).toBeLessThan(apex({x:0,y:50}));
 // Pulling past the draw limit cannot change the shot.
 expect(aimPath(run,{x:0,y:150},0).points).toEqual(aimPath(run,{x:0,y:78},0).points);
 // A sideways pull is a fair shot, not a rejected gesture.
 expect(apex({x:34,y:4})).toBeLessThan(SLING_ORIGIN.y);
});

it('draws the exact path the projectile will fly',()=>{
 for(const version of [3,4]){
  const run=createRun({version,level:7,weapon:'slingshot',seed:9});
  run.nextWaveAt=Infinity;
  const pull={x:-22,y:70};
  const guide=aimPath(run,pull,1200).points;
  expect(fire(run,pull)).toMatchObject({ok:true});
  const shot=run.projectiles[0];
  expect(shot.points).toEqual(guide);
  expect(shot.points[0]).toEqual({x:SLING_ORIGIN.x,y:SLING_ORIGIN.y});
 }
 const legacy=createRun({version:3,level:7,weapon:'slingshot',seed:9});
 legacy.nextWaveAt=Infinity;
 expect(aimPath(legacy,{x:0,y:120},0).points).toEqual(snowArc({width:FIELD.width,height:FIELD.height},{x:0,y:120}));
});

it('snaps direct fire to the target under the finger and keeps earlier rules exact',()=>{
 const run=createRun({level:2,weapon:'rifle',seed:4});
 run.nextWaveAt=Infinity;
 const spider=spawnEnemy(run,'spider',2);
 spider.x=180;spider.y=210;
 const near=aimPoint(run,{x:196,y:222});
 expect(near).toMatchObject({x:180,y:210,snapped:spider.id});
 const far=aimPoint(run,{x:280,y:222});
 expect(far).toEqual({x:280,y:222});
 const aimed=aimPath(run,{direct:true,x:196,y:222},0).points;
 expect(aimed.at(-1)).toEqual({x:180,y:210});
 expect(fire(run,{direct:true,x:196,y:222})).toMatchObject({ok:true});
 expect(run.projectiles[0].points).toEqual(aimed);
 // Rules v3 never snap: the shot lands exactly where the finger was.
 const legacy=createRun({version:3,level:2,weapon:'rifle',seed:4});
 legacy.nextWaveAt=Infinity;
 const old=spawnEnemy(legacy,'spider',2);
 old.x=180;old.y=210;
 expect(aimPoint(legacy,{x:196,y:222})).toEqual({x:196,y:222});
});

it('asks for moving friend bubbles on selected levels and holds them open until they are hit',()=>{
 expect(levelConfig(3).objective).toMatchObject({kind:'friends',friends:2});
 expect(levelConfig(8).objective).toMatchObject({kind:'friends',friends:3});
 expect(levelConfig(12).objective.kind).toBe('friends');
 expect(levelConfig(18).objective).toMatchObject({kind:'friends',friends:4});
 expect(levelConfig(1).objective.kind).toBe('clear');
 expect(levelConfig(5).objective.kind).toBe('boss');
 // Rules v4: floating bonus bubbles drift above the snow line.
 const legacy=createRun({version:4,level:3,weapon:'slingshot',seed:12,people:[{userId:'u-ada',name:'Ada'}]});
 expect(legacy.objective).toEqual({kind:'friends',friends:2});
 advance(legacy,BONUS.v4.firstMs+120);
 const bubbles=legacy.objects.filter(object=>object.kind==='bonus');
 expect(bubbles.length).toBeGreaterThan(0);
 expect(bubbles[0].radius).toBe(BONUS.v4.radius);
 expect(bubbles[0].y).toBeLessThan(HORIZON);
 expect(bubbles[0].name).toBe('Ada');
 // Rules v5: the bubbles are the friends themselves, each on its own loop.
 const run=createRun({level:3,weapon:'slingshot',seed:12,people:[{userId:'u-ada',name:'Ada'}]});
 expect(run.objective).toEqual({kind:'friends',friends:2});
 advance(run,FRIEND.firstMs+FRIEND.gapMs*5);
 const squad=run.objects.filter(object=>object.kind==='friend');
 expect(squad.length).toBeGreaterThanOrEqual(FRIEND.minCount);
 expect(squad[0].radius).toBe(FRIEND.radius);
 expect(squad[0].y).toBeLessThan(HORIZON);
 // Rules v8: Ada owns the one real bubble; the rest of the flight is creatures.
 const friends=squad.filter(friend=>!friend.creature),creatures=squad.filter(friend=>friend.creature);
 expect(friends).toHaveLength(1);
 expect(friends[0]).toMatchObject({userId:'u-ada',name:'Ada',shield:FRIEND.shield,hp:FRIEND.life,creature:false});
 expect(creatures.length).toBe(squad.length-1);
 for(const creature of creatures){
  expect(creature.userId).toBeNull();
  expect(creature.radius).toBe(CREATURE.radius);
  expect(creature.shield).toBe(CREATURE.shield);
  expect(creature.periodMs).toBeLessThan(Math.min(...friends.map(friend=>friend.periodMs)));
 }
 expect(new Set(squad.map(friend=>friend.periodMs)).size).toBeGreaterThan(1);
 const before=squad.map(friend=>({x:friend.x,y:friend.y}));
 advance(run,900);
 expect(squad.some((friend,index)=>Math.hypot(friend.x-before[index].x,friend.y-before[index].y)>2)).toBe(true);
 // Clear every wave; the level waits for the friend targets.
 for(let step=0;step<4000&&run.wavesCleared<run.config.waveCount;step+=1){
  tick(run,40);
  for(const enemy of run.enemies)if(!enemy.dead)killEnemy(run,enemy);
 }
 expect(run.status).toBe('playing');
 expect(run.wavesCleared).toBe(run.config.waveCount);
 run.counters.bonus=2;
 tick(run,40);
 expect(run.status).toBe('victory');
 expect(runSummary(run).objective).toEqual({kind:'friends',friends:2,hit:2,done:true});
 const solo=createRun({level:3,weapon:'slingshot',seed:12,people:[]});
 solo.nextWaveAt=Infinity;
 advance(solo,FRIEND.firstMs+FRIEND.gapMs*5);
 // Rules v8 fills an empty flight with snow creatures, never a stand-in friend.
 expect(solo.objects.some(object=>object.kind==='friend'&&object.creature)).toBe(true);
 expect(solo.objects.some(object=>object.kind==='friend'&&!object.creature)).toBe(false);
 expect(solo.objects.some(object=>object.kind==='friend'&&object.name==='Snow pal')).toBe(false);
 expect(solo.bonusTargets).toEqual([]);
});

it('gives every level its own formations, pace and objective',()=>{
 const shapes=[];
 for(let level=1;level<=20;level+=1){
  const config=levelConfig(level);
  const plan=levelPlan(level,seededRandom(`shape-${level}`));
  shapes.push(JSON.stringify([config.tier,config.objective,config.crates,config.meteors,config.hazards,
   plan.waves.map(wave=>wave.enemies.map(entry=>[entry.type,entry.lane,entry.at]))]));
  // Bosses still close levels 5, 10, 15 and 20.
  expect(!!config.boss).toBe(level%5===0);
  expect(plan.waves.at(-1).boss).toBe(!!config.boss);
  // Early levels ramp up without simply inflating enemy health.
  expect(config.hpScale).toBe(1);
 }
 expect(new Set(shapes).size).toBe(shapes.length);
 const size=level=>levelPlan(level,seededRandom('size')).waves.reduce((sum,wave)=>sum+wave.enemies.length,0);
 expect(size(20)).toBeGreaterThan(size(1));
});

it('moves enemies on their own terms: flanks, standoff fire, guards and coordinated strikes',()=>{
 const run=createRun({level:9,weapon:'slingshot',seed:31});
 run.nextWaveAt=Infinity;
 // Same type, different tempos, so arrivals do not march in lockstep.
 const squad=[0,1,2,3].map(lane=>spawnEnemy(run,'spider',lane));
 expect(new Set(squad.map(enemy=>enemy.speedJitter)).size).toBeGreaterThan(1);
 // A flanker changes lane while it advances, and stays on the snow field.
 const flanker=spawnEnemy(run,'stalker',0);
 const start=flanker.laneFloat;
 advanceEnemy(run,flanker,40);
 for(let step=0;step<80;step+=1){run.time+=40;advanceEnemy(run,flanker,40);}
 expect(Math.abs(flanker.laneFloat-start)).toBeGreaterThan(.4);
 expect(flanker.foot).toBeGreaterThanOrEqual(HORIZON);
 expect(flanker.y+flanker.radius).toBeCloseTo(flanker.foot,5);
 // A sniper stops short and fires a bolt the player can shoot down.
 const sniper=spawnEnemy(run,'sniper',4);
 let fired=false;
 for(let step=0;step<400&&!fired;step+=1){
  run.time+=40;advanceEnemy(run,sniper,40);
  fired=run.objects.some(object=>object.kind==='bolt');
 }
 expect(fired).toBe(true);
 expect(sniper.depth).toBeLessThan(.9);
 expect(sniper.travel).toBeLessThanOrEqual(sniper.stopDepth+.001);
 // Armoured enemies brace before striking, brutes slam from range and rush once hurt.
 const guard=spawnEnemy(run,'armoured',2);
 for(let step=0;step<1400&&guard.state!=='guard';step+=1){run.time+=40;advanceEnemy(run,guard,40);}
 expect(guard.state).toBe('guard');
 expect(guard.depth).toBeLessThan(1);
 expect(guard.stopDepth).toBeLessThan(1);
 const brute=spawnEnemy(run,'brute',3);
 brute.travel=brute.stopDepth;
 for(let step=0;step<120;step+=1){run.time+=40;advanceEnemy(run,brute,40);}
 expect(brute.nextAttackAt).toBeGreaterThan(0);
 const hurt=createRun({level:16,weapon:'slingshot',seed:7});
 hurt.nextWaveAt=Infinity;
 const wounded=spawnEnemy(hurt,'brute',1);
 wounded.travel=wounded.stopDepth;wounded.hp=2;
 for(let step=0;step<80;step+=1){hurt.time+=40;advanceEnemy(hurt,wounded,40);}
 expect(wounded.charged).toBe(true);
 expect(types(hurt)).toContain('charge');
 // Rules v4: two nearby attackers are pulled into the same beat.
 const pair=createRun({version:4,level:1,weapon:'slingshot',seed:3});
 pair.nextWaveAt=Infinity;
 const [first,second]=[spawnEnemy(pair,'spider',1),spawnEnemy(pair,'spider',2)];
 pair.time=1000;first.travel=1;second.travel=1;
 first.nextAttackAt=1000;second.nextAttackAt=51000;
 advanceEnemy(pair,second,40);
 advanceEnemy(pair,first,40);
 expect(first.state).toBe('windup');
 expect(types(pair)).toContain('coordinate');
 expect(second.nextAttackAt-first.strikeAt).toBeLessThanOrEqual(80);
});

// Rules v5 tests. The class rules are the classic slingshot: the same target
// can be reached by a flat line drive or a lob that drops onto it, friends fly
// their own bubbles with shields and throw back, and crawlers throw from range.
function arcsTo(state,target,radius){
 const arcs=[];
 for(let py=14;py<=78;py+=4)for(let px=-70;px<=70;px+=5){
  const {points}=aimPath(state,{x:px,y:py},0);
  let gap=Infinity,apex=Infinity;
  for(const point of points){
   gap=Math.min(gap,Math.hypot(point.x-target.x,point.y-target.y));
   apex=Math.min(apex,point.y);
  }
  if(gap<=radius)arcs.push({pull:{x:px,y:py},apex,gap});
 }
 return arcs;
}

it('rules v5: the same crawler can be hit by a low line drive or a high lob',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:9});
 run.nextWaveAt=Infinity;
 const scout=spawnEnemy(run,'spider',2);
 advanceEnemy(run,scout,40);
 freezeEnemy(run,scout,8000);
 const arcs=arcsTo(run,{x:scout.x,y:scout.y},scout.radius);
 expect(arcs.length).toBeGreaterThan(2);
 const low=arcs.reduce((a,b)=>a.apex>b.apex?a:b),lob=arcs.reduce((a,b)=>a.apex<b.apex?a:b);
 expect(low.apex-lob.apex).toBeGreaterThan(120);
 expect(lob.pull.y).toBeGreaterThan(low.pull.y);
 for(const arc of [low,lob]){
  const shot=createRun({level:1,weapon:'slingshot',seed:9});
  shot.nextWaveAt=Infinity;
  const spider=spawnEnemy(shot,'spider',2);
  advanceEnemy(shot,spider,40);
  freezeEnemy(shot,spider,8000);
  const hp=spider.hp;
  expect(fire(shot,arc.pull)).toMatchObject({ok:true});
  for(let step=0;step<120&&!spider.dead&&spider.hp===hp;step+=1)tick(shot,40);
  expect(spider.dead||spider.hp<hp).toBe(true);
 }
});

// Pins one real friend bubble at a known spot and parks the rest of the flight
// out of the way, so a single shot can be traced against it. Rules v8 spawns a
// creature when no friend is waiting, so the pinned player is offered first.
function pinFriend(state,x,y){
 state.bonusTargets=[...(state.bonusTargets||[]),{userId:'u-pin',name:'Pin'}];
 const keep=spawnFriend(state);
 state.bonusTargets=state.bonusTargets.filter(person=>person.userId!=='u-pin');
 state.objects=state.objects.filter(object=>object.kind!=='friend'||object===keep);
 Object.assign(keep,{cx:x,baseY:y,drift:0,bob:0,x,y});
 let parked=1;
 while(parked<FRIEND.minCount){
  const extra=spawnFriend(state);
  Object.assign(extra,{cx:30,baseY:50,drift:0,bob:0,x:30,y:50});
  parked+=1;
 }
 return keep;
}

it('rules v5: a ball dropping from above slips behind a friend shield and over a plate',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:4});
 run.nextWaveAt=Infinity;
 const friend=pinFriend(run,246,146);
 // Find a pull whose arc comes down onto the bubble; the way up passes wide.
 let lob=null;
 for(let py=40;py<=78&&!lob;py+=2)for(let px=-70;px<=70;px+=4){
  const {points}=aimPath(run,{x:px,y:py},0);
  let below=Infinity,passing=false,under=false;
  for(let i=1;i<points.length;i++){
   const point=points[i],gap=Math.hypot(point.x-friend.x,point.y-friend.y);
   if(point.y>points[i-1].y){if(gap<below){below=gap;under=point.y<=friend.y;}}
   else if(gap<30)passing=true;
  }
  if(below<6&&under&&!passing){lob={x:px,y:py};break;}
 }
 expect(lob).toBeTruthy();
 expect(fire(run,lob)).toMatchObject({ok:true});
 for(let step=0;step<120&&friend.hp===FRIEND.life;step+=1)tick(run,40);
 expect(friend.shield).toBe(FRIEND.shield);
 expect(friend.hp).toBeLessThan(FRIEND.life);
 expect(run.events.some(event=>event.type==='friendHit'&&event.fromAbove)).toBe(true);
 // A side-on ball chips a bubble's shield instead.
 const sideRun=createRun({level:1,weapon:'slingshot',seed:4});
 sideRun.nextWaveAt=Infinity;
 const side=pinFriend(sideRun,246,146);
 const straight=arcsTo(sideRun,{x:side.x,y:side.y},side.radius)[0];
 expect(straight).toBeTruthy();
 expect(fire(sideRun,straight.pull)).toMatchObject({ok:true});
 for(let step=0;step<120&&side.shield===FRIEND.shield;step+=1)tick(sideRun,40);
 expect(side.shield).toBe(FRIEND.shield-1);
 expect(side.hp).toBe(FRIEND.life);
 expect(types(sideRun)).toContain('friendShield');
 // Plates behave the same way: a lob goes over the plate, a level shot does not.
 const guard=spawnEnemy(run,'armoured',3);
 expect(damageEnemy(run,guard,{damage:1,damageType:'impact'})).toMatchObject({blocked:true});
 expect(guard.hp).toBe(guard.maxHp);
 const plate=guard.armour;
 damageEnemy(run,guard,{damage:2,damageType:'impact',fromAbove:true});
 expect(guard.armour).toBe(plate);
 expect(guard.hp).toBe(guard.maxHp-2);
 expect(types(run)).toContain('shieldBypass');
});

it('rules v5: friends charge a throw, can be interrupted and respawn after a knockout',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:8,people:[{userId:'u-ada',name:'Ada'}]});
 run.nextWaveAt=Infinity;
 const friend=spawnFriend(run);
 Object.assign(friend,{drift:0,bob:0,nextThrowAt:run.time+80});
 let bolt=null,charge=null;
 for(let step=0;step<400&&!bolt;step+=1){
  tick(run,40);
  if(friend.windupUntil>run.time&&!charge)charge={at:run.time,until:friend.windupUntil,chargeAt:friend.chargeAt};
  bolt=run.objects.find(object=>object.kind==='bolt'&&object.source==='friend');
 }
 expect(charge).toBeTruthy();
 expect(charge.until-charge.chargeAt).toBe(FRIEND.chargeMs);
 expect(bolt).toBeTruthy();
 expect(bolt.damage).toBe(1);
 expect(bolt.shootable).toBe(true);
 expect(types(run)).toContain('friendWindup');
 expect(types(run)).toContain('friendThrow');
 // Only one bubble charges at a time, even with a full flight of them.
 const squad=run.objects.filter(object=>object.kind==='friend');
 expect(squad.length).toBeGreaterThan(1);
 expect(squad.filter(object=>object.windupUntil>run.time).length).toBeLessThanOrEqual(1);
 // A hit cancels a charge ring instead of letting the throw land.
 run.friendChargeAt=run.time;friend.nextThrowAt=run.time;
 for(let step=0;step<400&&!(friend.windupUntil>run.time);step+=1)tick(run,40);
 expect(friend.windupUntil).toBeGreaterThan(run.time);
 expect(run.friendCharge).toBe(friend.id);
 hitFriend(run,friend,{damage:1});
 expect(friend.windupUntil).toBe(0);
 expect(run.friendCharge).not.toBe(friend.id);
 expect(types(run)).toContain('friendReset');
 // Body hits knock the bubble out; it floats back at full health.
 hitFriend(run,friend,{damage:friend.hp,fromAbove:true});
 expect(friend.down).toBe(true);
 expect(friend.respawnAt).toBe(run.time+FRIEND.respawnMs);
 expect(run.counters.bonus).toBe(1);
 expect(types(run)).toContain('friendDown');
 tick(run,FRIEND.respawnMs+80);
 expect(friend.down).toBe(false);
 expect(friend.hp).toBe(FRIEND.life);
 expect(friend.shield).toBe(FRIEND.shield);
 expect(types(run)).toContain('friendUp');
});

it('rules v5: crawlers throw from range on staggered beats and claw at the wall',()=>{
 const run=createRun({level:1,weapon:'slingshot',seed:5});
 run.nextWaveAt=Infinity;
 const spider=spawnEnemy(run,'spider',1);
 const stalker=spawnEnemy(run,'stalker',3);
 expect(THROWERS.stalker.from).toBeLessThan(THROWERS.spider.from);
 expect(THROWERS.spider.from).toBeLessThan(.5);
 const marks={};
 let seen=0;
 for(let step=0;step<900&&!(marks.spider&&marks.stalker);step+=1){
  run.time+=40;
  advanceEnemy(run,spider,40);advanceEnemy(run,stalker,40);
  while(seen<run.events.length){
   const event=run.events[seen++];
   if(event.type!=='throwFire'||marks[event.kind])continue;
   const thrower=event.enemyId===spider.id?spider:stalker;
   marks[event.kind]={travel:thrower.travel,at:run.time};
  }
 }
 expect(Object.keys(marks).sort()).toEqual(['spider','stalker']);
 for(const mark of Object.values(marks))expect(mark.travel).toBeLessThan(.7);
 // Staggered: one throw leaves at a time, with a gap the player can answer.
 const times=Object.values(marks).map(mark=>mark.at).sort((a,b)=>a-b);
 expect(times[1]-times[0]).toBeGreaterThanOrEqual(THROW_GAP[0]-80);
 expect(run.events.some(event=>event.type==='enemyWindup'&&event.kind==='throw')).toBe(true);
 for(const bolt of run.objects.filter(object=>object.kind==='bolt')){
  expect(['spider','stalker','friend']).toContain(bolt.source);
  expect(bolt.shootable).toBe(true);
  expect(bolt.startY).toBeGreaterThan(HORIZON);
 }
 // A crawler that reaches the barricade stops throwing and claws instead.
 const wall=createRun({level:1,weapon:'slingshot',seed:6});
 wall.nextWaveAt=Infinity;
 const claw=spawnEnemy(wall,'spider',2);
 claw.travel=1;claw.nextAttackAt=wall.time+40;
 const cover=wall.cover;
 for(let step=0;step<140;step+=1){wall.time+=40;advanceEnemy(wall,claw,40);}
 expect(wall.events.some(event=>event.type==='enemyWindup'&&event.kind==='claw')).toBe(true);
 expect(wall.cover).toBeLessThan(cover);
});

it('projects every footstep, hit radius and crate onto the snow while flyers stay above it',()=>{
 for(const level of [1,7,12,18,21]){
  const state=createRun({level,seed:17});
  const crawler=spawnEnemy(state,'spider',0);
  const drone=spawnEnemy(state,'drone',3);
  const crate=spawnCrate(state);
  expect(crate.foot).toBeGreaterThan(HORIZON);
  expect(crate.y+crate.radius).toBeCloseTo(crate.foot);
  for(let i=0;i<650;i++){
   const previous={...crawler};
   state.time+=40;
   advanceEnemy(state,crawler,40);
   advanceEnemy(state,drone,40);
   expect(drone.y+drone.radius).toBeLessThanOrEqual(HORIZON);
   expect(crawler.y+crawler.radius).toBeCloseTo(crawler.foot);
   expect(crawler.foot).toBeGreaterThanOrEqual(HORIZON);
   expect(crawler.foot).toBeGreaterThanOrEqual(previous.foot);
   expect(crawler.radius).toBeGreaterThanOrEqual(previous.radius);
   if(crawler.foot===FRONT)break;
  }
  expect(crawler.foot).toBe(FRONT);
 }
});

// ---------------------------------------------------------------------------
// Rules v6: battlefield supplies, the nuke crate and the three-weapon loadout.
it('rules v6: each supply gives its own effect and reports what it did',()=>{
 const run=createRun({level:10,weapon:'slingshot',seed:21});
 run.nextWaveAt=Infinity;
 const ship=type=>{
  run.objects.length=0;
  const supply=spawnSupply(run,{type,x:120,depth:.5});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  return supply;
 };
 // Shield Repair rebuilds one barricade block and never overfills the wall.
 run.cover=4;
 const shield=ship('shield');
 expect(openSupply(run,shield)).toMatchObject({killed:true});
 expect(run.cover).toBe(5);
 expect(run.events.at(-1)).toMatchObject({type:'supply',supply:'shield',effect:'repaired',cover:5});
 run.cover=BARRICADE_MAX;
 const spare=ship('shield');
 expect(openSupply(run,spare).killed).toBe(true);
 expect(run.cover).toBe(BARRICADE_MAX);
 expect(run.events.at(-1)).toMatchObject({effect:'unused'});
 // A barricade that is nearly gone gets two blocks back from one repair.
 run.cover=1;
 expect(openSupply(run,ship('shield')).killed).toBe(true);
 expect(run.cover).toBe(3);
 expect(run.events.at(-1)).toMatchObject({supply:'shield',effect:'repaired',repaired:2,cover:3});
 // Recovery restores a heart, and is wasted at full health.
 run.hearts=1;
 expect(openSupply(run,ship('heal')).killed).toBe(true);
 expect(run.hearts).toBe(2);
 expect(run.events.at(-1)).toMatchObject({supply:'heal',effect:'healed',hearts:2});
 run.hearts=MAX_HEARTS;
 expect(openSupply(run,ship('heal')).killed).toBe(true);
 expect(run.hearts).toBe(MAX_HEARTS);
 expect(run.events.at(-1)).toMatchObject({effect:'unused'});
 // Deep Freeze chills everything on the field.
 const spider=spawnEnemy(run,'spider',2);
 spider.y=140;spider.hp=2;spider.maxHp=2;
 expect(openSupply(run,ship('freeze')).killed).toBe(true);
 expect(spider.frozenUntil).toBeGreaterThan(run.time+1000);
 expect(run.events.at(-1)).toMatchObject({supply:'freeze',effect:'frozen'});
 // Overcharge arms a timed window that makes the next shot heavier.
 expect(openSupply(run,ship('overcharge')).killed).toBe(true);
 expect(run.overchargeUntil).toBe(run.time+OVERCHARGE.durationMs);
 expect(run.events.at(-1)).toMatchObject({supply:'overcharge',effect:'overcharged'});
 const big=spawnEnemy(run,'brute',3);
 big.y=180;big.hp=20;big.maxHp=20;big.armour=0;big.maxArmour=0;big.frozenUntil=0;
 // Hold the brute mid-swing so the measurement is the shot, not its walk.
 big.state='windup';big.strikeAt=run.time+600000;
 run.random=()=>.5;
 shoot(run,{x:big.x,y:big.y},0);
 tick(run,1200);
 expect(20-big.hp).toBeCloseTo(OVERCHARGE.damage,2);
 run.overchargeUntil=0;
 big.hp=20;big.frozenUntil=0;big.state='windup';big.strikeAt=run.time+600000;
 shoot(run,{x:big.x,y:big.y},0);
 tick(run,1200);
 expect(big.hp).toBeCloseTo(19,2);
 // Weapon Supplies refills the rifle and vents the cannon.
 run.inventory.rifle={...run.inventory.rifle,magazine:0,reserve:3,reloadUntil:run.time+900};
 run.inventory.avalanche={...run.inventory.avalanche,heat:80,overheatedUntil:run.time+1500};
 expect(openSupply(run,ship('weapons')).killed).toBe(true);
 expect(run.inventory.rifle.magazine).toBe(WEAPONS.rifle.magazine);
 expect(run.inventory.rifle.reserve).toBe(WEAPONS.rifle.reserve);
 expect(run.inventory.avalanche.heat).toBe(80-SUPPLY.ventHeat);
 expect(run.inventory.avalanche.overheatedUntil).toBeLessThan(run.time+1500);
 // Every supply is a crate on the snow that scores and counts.
 expect(run.counters.crates).toBe(8);
 expect(run.score).toBeGreaterThan(0);
});

it('rules v6: the frost nuke is a crate the player shoots to detonate',()=>{
 const run=createRun({level:10,weapon:'slingshot',seed:31});
 run.nextWaveAt=Infinity;
 const drop=(type,x,depth)=>{
  const supply=spawnSupply(run,{type,x,depth});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  return supply;
 };
 const nuke=drop('nuke',180,.55);
 const far=drop('heal',340,.95);
 const boss=spawnEnemy(run,'boss',2,{bossDef:run.config.boss});
 const spider=spawnEnemy(run,'spider',0);
 spider.y=150;spider.hp=2;spider.maxHp=2;spider.armour=0;spider.maxArmour=0;
 const cover=run.cover;
 run.random=()=>.5;
 const shot=shoot(run,{x:nuke.x,y:nuke.y},0);
 expect(shot.result.ok).toBe(true);
 tick(run,900);
 expect(nuke.dead).toBe(true);
 expect(types(run)).toContain('nuke');
 expect(run.counters.nukes).toBe(1);
 expect(spider.dead).toBe(true);
 expect(boss.dead).not.toBe(true);
 expect(run.cover).toBe(cover-SUPPLY.coverDamage);
 expect(!!far.dead).toBe(false);
 expect(run.events.some(event=>event.type==='nuke'&&event.source==='supply')).toBe(true);
 // Supplies inside the blast radius are wrecked; far ones survive.
 const blast=createRun({level:10,weapon:'slingshot',seed:31});
 blast.nextWaveAt=Infinity;
 const src=spawnSupply(blast,{type:'nuke',x:180,depth:.55});
 const near=spawnSupply(blast,{type:'shield',x:200,depth:.6});
 const away=spawnSupply(blast,{type:'heal',x:340,depth:.95});
 for(const supply of [src,near,away]){supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;}
 openSupply(blast,src);
 expect(near.dead).toBe(true);
 expect(!!away.dead).toBe(false);
 expect(blast.events.some(event=>event.type==='supplyLost'&&event.reason==='nuke')).toBe(true);
 // With the wall already gone the blast costs a heart instead.
 const bare=createRun({level:10,weapon:'slingshot',seed:31});
 bare.nextWaveAt=Infinity;
 bare.cover=1;
 const own=spawnSupply(bare,{type:'nuke',x:180,depth:.55});
 own.chute=false;own.falling=false;own.dropMs=0;own.y=own.dropTo;
 bare.random=()=>.5;
 shoot(bare,{x:own.x,y:own.y},0);
 tick(bare,900);
 expect(own.dead).toBe(true);
 expect(bare.cover).toBe(0);
 expect(bare.hearts).toBe(MAX_HEARTS-1);
});

it('rules v6: supply drops react to difficulty, pressure and health',()=>{
 const calm=createRun({level:1,weapon:'slingshot',seed:3});
 calm.nextWaveAt=Infinity;
 const deep=createRun({level:18,weapon:'slingshot',seed:3});
 deep.nextWaveAt=Infinity;
 expect(supplyCadence(deep).max).toBeLessThan(supplyCadence(calm).max);
 const hurt=createRun({level:1,weapon:'slingshot',seed:3});
 hurt.nextWaveAt=Infinity;
 hurt.cover=0;hurt.hearts=1;
 expect(supplyPressure(hurt).pressure).toBeGreaterThan(supplyPressure(calm).pressure);
 expect(supplyCadence(hurt).max).toBeLessThan(supplyCadence(calm).max);
 for(const enemy of ['spider','stalker','armoured','bomber','brute','sniper'])spawnEnemy(hurt,enemy,2);
 expect(supplyPressure(hurt).crowd).toBeGreaterThan(0);
 expect(supplyPressure(hurt).pressure).toBeGreaterThan(supplyPressure({...hurt,enemies:[]}).pressure);
 // A full-health camp is rarely offered Recovery; a hurt one is.
 const seen=new Set();
 for(let roll=0;roll<1;roll+=.05){
  seen.add(pickSupplyType({...hurt,time:SUPPLY.nukeGapMs+1,nukeAt:0,enemies:[],objects:[],random:()=>roll}));
 }
 expect(seen.has('heal')).toBe(true);
 expect(seen.has('shield')).toBe(true);
 // That camp has no barricade left, so it is never handed a blast whose cost
 // would come straight out of its last heart.
 expect(seen.has('nuke')).toBe(false);
 const able={...hurt,cover:BARRICADE_MAX};
 const blast=new Set();
 for(let roll=0;roll<1;roll+=.05){
  blast.add(pickSupplyType({...able,time:SUPPLY.nukeGapMs+1,nukeAt:0,enemies:[],objects:[],random:()=>roll}));
 }
 expect(blast.has('nuke')).toBe(true);
 expect(pickSupplyType({...calm,time:60e3,nukeAt:1e9,enemies:[],objects:[],random:()=>.999})).not.toBe('heal');
 // The level's own budget plus emergency drops keep a bad level 10 recoverable.
 expect(levelConfig(10).crates).toBeGreaterThan(levelConfig(10,5).crates);
 const run=createRun({level:10,weapon:'slingshot',seed:17});
 run.nextWaveAt=Infinity;
 run.cover=2;run.hearts=1;
 advance(run,60000);
 const spawns=run.events.filter(event=>event.type==='supplySpawn');
 expect(spawns.length).toBeGreaterThanOrEqual(4);
 expect(spawns.some(event=>event.chute)).toBe(true);
 expect(spawns.some(event=>event.emergency)).toBe(true);
});

it('rules v6: supplies land by parachute, drop from enemies and expire',()=>{
 const run=createRun({level:4,weapon:'slingshot',seed:5});
 run.nextWaveAt=Infinity;
 run.random=()=>.01;
 const supply=spawnSupply(run,{type:'shield'});
 expect(supply.chute).toBe(true);
 expect(supply.y).toBe(-36);
 advance(run,SUPPLY.chuteMs+120);
 expect(supply.falling).toBe(false);
 expect(supply.y).toBeCloseTo(supply.dropTo,4);
 expect(supply.expiresAt).toBeGreaterThan(supply.landAt);
 advance(run,SUPPLY.ttlMs+200);
 expect(supply.dead).toBe(true);
 expect(run.events.some(event=>event.type==='supplyLost'&&event.reason==='expired')).toBe(true);
 // A defeated crawler can leave a crate behind where it fell.
 const loot=createRun({level:4,weapon:'slingshot',seed:6});
 loot.nextWaveAt=Infinity;
 loot.random=()=>.01;
 const enemy=spawnEnemy(loot,'spider',1);
 enemy.y=200;enemy.depth=.5;enemy.hp=2;enemy.maxHp=2;enemy.armour=0;
 killEnemy(loot,enemy);
 const dropped=loot.objects.find(object=>object.kind==='crate');
 expect(dropped).toBeTruthy();
 expect(dropped.dropped).toBe(true);
 expect(dropped.supply).toBeTruthy();
 expect(dropped.foot).toBeGreaterThan(HORIZON);
});

it('rules v6: reports every loadout weapon with its own ammo and heat',()=>{
 const run=createRun({level:2,weapon:'slingshot',seed:9});
 run.nextWaveAt=Infinity;
 const list=arsenalStatus(run);
 expect(list.map(weapon=>weapon.id)).toEqual(['slingshot','rifle','avalanche']);
 expect(list.find(weapon=>weapon.id==='slingshot')).toMatchObject({equipped:true,ready:true});
 expect(list.find(weapon=>weapon.id==='rifle')).toMatchObject({equipped:false,magazine:8,reserve:24});
 expect(list.find(weapon=>weapon.id==='avalanche').label).toBe('Heat 0%');
 expect(equipWeapon(run,'rifle')).toBe(true);
 run.weaponState.magazine=3;
 expect(arsenalStatus(run).find(weapon=>weapon.id==='rifle')).toMatchObject({equipped:true,magazine:3});
 expect(arsenalStatus(run).find(weapon=>weapon.id==='slingshot')).toMatchObject({equipped:false,ready:true});
 // A stowed cannon still cools while another weapon is held.
 tick(run,400);
 expect(equipWeapon(run,'avalanche')).toBe(true);
 run.weaponState.heat=60;
 tick(run,400);
 expect(equipWeapon(run,'slingshot')).toBe(true);
 tick(run,400);
 expect(run.inventory.avalanche.heat).toBeLessThan(60);
 run.inventory.rifle.magazine=WEAPONS.rifle.magazine;
 run.inventory.avalanche.heat=0;run.inventory.avalanche.overheatedUntil=0;
 expect(resupplyArsenal(run)).toBe(false);
 expect(SUPPLIES.nuke.label).toBe('Frost Nuke');
});

// Rules v7: a supply is opened by the player's own shot. Nothing the enemy does
// may set one off, least of all the Frost Nuke: its two cover cost would land on
// a camp that never chose to pay it.
it('rules v7: a bomb blast or an avalanche wrecks a supply instead of opening it',()=>{
 const run=createRun({level:10,weapon:'slingshot',seed:41});
 run.nextWaveAt=Infinity;
 const landed=(type,x,depth)=>{
  const supply=spawnSupply(run,{type,x,depth});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  return supply;
 };
 const nuke=landed('nuke',180,.55);
 const heal=landed('heal',190,.6);
 run.hearts=2;run.cover=5;
 const before={cover:run.cover,hearts:run.hearts,crates:run.counters.crates,nukes:run.counters.nukes};
 run.random=()=>.5;
 const bomb=spawnBomb(run,{x:180,y:nuke.y-6,targetX:180,fallMs:120,damage:1});
 Object.assign(bomb,{x:180,y:nuke.y,targetX:180,targetY:nuke.y});
 tick(run,240);
 expect(nuke.dead).toBe(true);
 expect(heal.dead).toBe(true);
 // No detonation, no cover and no hearts from the supplies: only the bomb's own
 // blast costs anything, and nothing counts as an opened crate.
 expect(types(run)).not.toContain('nuke');
 expect(run.counters.nukes).toBe(before.nukes);
 expect(run.counters.crates).toBe(before.crates);
 expect(run.cover).toBe(before.cover-1);
 expect(run.hearts).toBe(before.hearts);
 expect(run.events.filter(event=>event.type==='supplyLost'&&event.reason==='blast').length).toBe(2);
 // An avalanche buries what it lands on for the same price.
 const lane=createRun({level:16,weapon:'slingshot',seed:41});
 lane.nextWaveAt=Infinity;
 lane.hearts=2;lane.cover=5;
 const buried=spawnSupply(lane,{type:'heal',x:LANES[2],depth:.5});
 buried.chute=false;buried.falling=false;buried.dropMs=0;buried.y=buried.dropTo;
 const wall=lane.cover;
 lane.hazard={type:'avalanche',phase:'warn',lane:2,activeAt:lane.time};
 tick(lane,80);
 expect(buried.dead).toBe(true);
 expect(lane.hearts).toBe(2);
 expect(lane.counters.crates).toBe(0);
 expect(lane.events.some(event=>event.type==='supplyLost'&&event.reason==='avalanche')).toBe(true);
 // The avalanche still costs its own cover.
 expect(lane.cover).toBe(wall-HAZARDS.avalanche.damage);
 // A shot of the player's own opens the very same crate.
 const shot=createRun({level:10,weapon:'slingshot',seed:41});
 shot.nextWaveAt=Infinity;
 shot.cover=4;
 const hit=spawnSupply(shot,{type:'shield',x:180,depth:.55});
 hit.chute=false;hit.falling=false;hit.dropMs=0;hit.y=hit.dropTo;
 shot.random=()=>.5;
 shoot(shot,{x:hit.x,y:hit.y},0);
 tick(shot,900);
 expect(hit.dead).toBe(true);
 expect(shot.cover).toBe(5);
 expect(shot.counters.crates).toBe(1);
});

// Rules v6 opened a supply whatever touched it, so a v6 run recorded by an
// installed build has to keep doing exactly that: a blast or an avalanche that
// lands on a crate spends it, nuke and all.
it('rules v6: a blast or an avalanche still opens a supply',()=>{
 const run=createRun({version:6,level:10,weapon:'slingshot',seed:41});
 run.nextWaveAt=Infinity;
 run.hearts=MAX_HEARTS;run.cover=5;
 const landed=(type,x,depth)=>{
  const supply=spawnSupply(run,{type,x,depth});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  return supply;
 };
 const nuke=landed('nuke',180,.55);
 run.random=()=>.5;
 const bomb=spawnBomb(run,{x:180,y:nuke.y-6,targetX:180,fallMs:120,damage:1});
 Object.assign(bomb,{x:180,y:nuke.y,targetX:180,targetY:nuke.y});
 tick(run,240);
 expect(nuke.dead).toBe(true);
 // The v6 blast set the nuke off and counted it as an opened crate.
 expect(types(run)).toContain('nuke');
 expect(run.counters.nukes).toBe(1);
 expect(run.counters.crates).toBe(1);
 expect(run.events.filter(event=>event.type==='supplyLost').length).toBe(0);
 expect(run.cover).toBe(5-1-SUPPLY.coverDamage);
 // An avalanche buries a crate open for the same price under v6.
 const lane=createRun({version:6,level:16,weapon:'slingshot',seed:41});
 lane.nextWaveAt=Infinity;
 lane.hearts=2;lane.cover=5;
 const buried=spawnSupply(lane,{type:'heal',x:LANES[2],depth:.5});
 buried.chute=false;buried.falling=false;buried.dropMs=0;buried.y=buried.dropTo;
 const wall=lane.cover;
 lane.hazard={type:'avalanche',phase:'warn',lane:2,activeAt:lane.time};
 tick(lane,80);
 expect(buried.dead).toBe(true);
 expect(lane.counters.crates).toBe(1);
 expect(lane.hearts).toBe(3);
 expect(lane.events.some(event=>event.type==='supplyLost'&&event.reason==='avalanche')).toBe(false);
 expect(lane.cover).toBe(wall-HAZARDS.avalanche.damage);
});

// The rules v6 arsenal lived in the inventory, so a v6 camp that opens Weapon
// Supplies has the missing entries written even when there was nothing to top
// up. The v6 supply picker reads those entries, so the write is part of the v6
// rules and a recorded v6 run depends on it.
it('rules v6: weapon supplies still writes the inventory it inspects',()=>{
 const open=version=>{
  const run=createRun({version,level:6,weapon:'slingshot',seed:12});
  run.nextWaveAt=Infinity;
  const supply=spawnSupply(run,{type:'weapons',x:120,depth:.5});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  expect(run.inventory.rifle).toBeUndefined();
  expect(run.inventory.avalanche).toBeUndefined();
  openSupply(run,supply);
  return run;
 };
 const legacy=open(6);
 expect(legacy.inventory.rifle).toMatchObject({magazine:WEAPONS.rifle.magazine,reserve:WEAPONS.rifle.reserve});
 expect(legacy.inventory.avalanche).toMatchObject({heat:0});
 expect(legacy.events.at(-1)).toMatchObject({supply:'weapons',effect:'unused'});
 // Rules v7 reads the weapon in hand instead and never writes the inventory.
 const current=open(7);
 expect(current.inventory.rifle).toBeUndefined();
 expect(current.inventory.avalanche).toBeUndefined();
 expect(current.events.at(-1)).toMatchObject({supply:'weapons',effect:'unused'});
});

// Rules v7: Weapon Supplies has to read the weapon in the player's hands, and it
// must never arrive when there is nothing for it to give, or when the camp
// cannot pay the cover a nuke costs to fire.
it('rules v7: supply selection reads the weapon in hand and skips empty ammunition',()=>{
 const run=createRun({level:6,weapon:'slingshot',seed:12});
 run.nextWaveAt=Infinity;
 const offered=state=>{
  const seen=new Set();
  for(let roll=0;roll<=1;roll+=.02)seen.add(pickSupplyType({...state,time:12000,nukeAt:1e9,enemies:[],objects:[],random:()=>roll}));
  return seen;
 };
 // Neither gun has been touched, so an ammunition crate would be a dud.
 expect(offered(run).has('weapons')).toBe(false);
 // The rifle in hand has burned through its rounds. Its live state is the run's
 // weapon state, while the inventory entry is still missing at this point.
 expect(equipWeapon(run,'rifle')).toBe(true);
 expect(run.inventory.rifle).toBeUndefined();
 run.weaponState.magazine=1;run.weaponState.reserve=2;
 expect(offered(run).has('weapons')).toBe(true);
 expect(resupplyArsenal(run)).toBe(true);
 expect(run.weaponState.magazine).toBe(WEAPONS.rifle.magazine);
 expect(run.weaponState.reserve).toBe(WEAPONS.rifle.reserve);
 expect(offered(run).has('weapons')).toBe(false);
 // A stowed rifle still counts, and a hot cannon counts with a full rifle.
 const stowed=createRun({level:6,weapon:'slingshot',seed:12});
 stowed.nextWaveAt=Infinity;
 expect(equipWeapon(stowed,'rifle')).toBe(true);
 stowed.weaponState.reserve=4;
 tick(stowed,400);
 expect(equipWeapon(stowed,'avalanche')).toBe(true);
 expect(offered(stowed).has('weapons')).toBe(true);
 const hot=createRun({level:6,weapon:'slingshot',seed:12});
 hot.nextWaveAt=Infinity;
 expect(equipWeapon(hot,'avalanche')).toBe(true);
 hot.weaponState.heat=91;
 expect(offered(hot).has('weapons')).toBe(true);
 // A forced vent counts as well as heat: the cannon has something to lose.
 hot.weaponState.heat=20;hot.weaponState.overheatedUntil=hot.time+1200;
 expect(offered(hot).has('weapons')).toBe(true);
 hot.weaponState.overheatedUntil=0;hot.weaponState.heat=0;
 expect(offered(hot).has('weapons')).toBe(false);
 // Rules v6 read only the inventory, so untouched guns looked half spent and
 // Weapon Supplies was always on offer, even with nothing to give.
 const legacy=createRun({version:6,level:6,weapon:'slingshot',seed:12});
 legacy.nextWaveAt=Infinity;
 expect(offered(legacy).has('weapons')).toBe(true);
 // A nuke is only in the roll once its timer allows one; so let it.
 const withNuke=state=>{
  const seen=new Set();
  for(let roll=0;roll<=1;roll+=.02){
   seen.add(pickSupplyType({...state,time:SUPPLY.nukeGapMs+1,nukeAt:0,enemies:[],objects:[],random:()=>roll}));
  }
  return seen;
 };
 // A v6 camp with no barricade left could still be handed a nuke.
 expect(withNuke({...legacy,cover:0}).has('nuke')).toBe(true);
 // The same state under v7 offers neither: there is nothing for Weapon Supplies
 // to give, and no cover left to pay for a blast.
 const current={...legacy,version:7,cover:0};
 expect(offered(current).has('weapons')).toBe(false);
 expect(withNuke(current).has('nuke')).toBe(false);
 expect(withNuke({...current,cover:BARRICADE_MAX}).has('nuke')).toBe(true);
});

it('rules v7: a camp on its last heart or block still gets help beside an unrelated supply',()=>{
 const run=createRun({level:12,weapon:'slingshot',seed:23});
 run.nextWaveAt=Infinity;
 run.cratesLeft=0;
 // An unrelated supply is already on the snow. It cannot restore anything, so
 // the camp gets an emergency drop of its own.
 const idle=spawnSupply(run,{type:'freeze',x:60,depth:.5});
 idle.chute=false;idle.falling=false;idle.dropMs=0;idle.y=idle.dropTo;
 run.hearts=1;run.cover=1;
 advance(run,400);
 const first=run.events.filter(event=>event.type==='supplySpawn');
 expect(first.length).toBe(2);
 expect(first[1].emergency).toBe(true);
 // A supply that can already recover the camp is enough: nothing stacks on top
 // of it, and the field never holds more than its limit.
 const recovering=spawnSupply(run,{type:'heal',x:120,depth:.5});
 recovering.chute=false;recovering.falling=false;recovering.dropMs=0;recovering.y=recovering.dropTo;
 run.pressureAt=run.time;
 advance(run,400);
 expect(run.events.filter(event=>event.type==='supplySpawn').length).toBe(3);
 for(let cycle=0;cycle<40;cycle+=1){
  run.cratesLeft=0;
  advance(run,400);
  expect(run.objects.filter(object=>object.kind==='crate'&&!object.dead).length)
   .toBeLessThanOrEqual(SUPPLY.maxOnField);
 }
 // Rules v6 only dropped for an empty field, so the same camp waited for the
 // unrelated supply to be shot or to expire.
 const legacy=createRun({version:6,level:12,weapon:'slingshot',seed:23});
 legacy.nextWaveAt=Infinity;
 legacy.cratesLeft=0;
 const ignored=spawnSupply(legacy,{type:'freeze',x:60,depth:.5});
 ignored.chute=false;ignored.falling=false;ignored.dropMs=0;ignored.y=ignored.dropTo;
 legacy.hearts=1;legacy.cover=1;
 advance(legacy,400);
 expect(legacy.events.filter(event=>event.type==='supplySpawn').length).toBe(1);
});


it('rules v7: the frost nuke catches flying friend bubbles and knocks them out',()=>{
 const run=createRun({level:12,weapon:'slingshot',seed:31});
 run.nextWaveAt=Infinity;
 const friend=pinFriend(run,200,120);
 const before=run.counters.bonus;
 detonateNuke(run,{x:180,y:150,source:'supply',cover:0});
 // The shield takes the first hit and the friend inside takes the second, so a
 // knockout still runs through the normal down and respawn path. The blast
 // reaches the whole field, so every bubble flying in it goes down.
 const downed=run.objects.filter(object=>object.kind==='friend'&&object.down);
 expect(downed.length).toBeGreaterThanOrEqual(FRIEND.minCount);
 expect(friend.shield).toBe(0);
 expect(friend.down).toBe(true);
 expect(friend.shootable).toBe(false);
 expect(friend.respawnAt).toBe(run.time+FRIEND.respawnMs);
 expect(run.counters.bonus).toBe(before+downed.length);
 expect(run.events.some(event=>event.type==='friendShield'&&event.broken)).toBe(true);
 expect(run.events.some(event=>event.type==='friendDown')).toBe(true);
 tick(run,FRIEND.respawnMs+160);
 expect(friend.down).toBe(false);
 expect(friend.shootable).toBe(true);
 expect(friend.hp).toBe(FRIEND.life);
 expect(friend.shield).toBe(FRIEND.shield);
 // Rules v6 and older left bubbles out of the blast, and they still do.
 for(const version of [5,6]){
  const legacy=createRun({version,level:3,weapon:'slingshot',seed:31});
  legacy.nextWaveAt=Infinity;
  const bubble=spawnFriend(legacy);
  detonateNuke(legacy,{source:'weapon'});
  expect(bubble.down,`v${version}`).toBe(false);
  expect(bubble.hp).toBe(FRIEND.life);
  expect(bubble.shield).toBe(FRIEND.shield);
 }
});

it('rules v7: overcharge tells the truth on splash damage and on friend bubbles',()=>{
 const run=createRun({level:12,weapon:'slingshot',seed:44});
 run.nextWaveAt=Infinity;
 run.random=()=>.5;
 const brute=(state,x,y)=>{
  const enemy=spawnEnemy(state,'brute',2);
  return Object.assign(enemy,{x,y,hp:40,maxHp:40,armour:0,maxArmour:0,frozenUntil:0,
   state:'windup',strikeAt:state.time+600000});
 };
 const target=brute(run,180,180);
 const beside=brute(run,206,180);
 run.overchargeUntil=run.time+OVERCHARGE.durationMs;
 shoot(run,{x:180,y:180},1500);
 tick(run,2000);
 // The target took the heavier shot, and every body inside the wider blast took
 // the same share of it.
 const hits=run.events.filter(event=>event.type==='enemyHit'&&event.body>0);
 expect(hits.length).toBeGreaterThan(1);
 expect(hits.every(event=>event.overcharge)).toBe(true);
 const bodies=hits.map(event=>event.body).sort((a,b)=>b-a);
 // An ice charge lands for two, and the wider blast beside it for one, both
 // carrying the overcharge share.
 expect(bodies[0]).toBeCloseTo(2*OVERCHARGE.damage,2);
 expect(bodies.at(-1)).toBeCloseTo(OVERCHARGE.damage,2);
 expect(40-target.hp).toBeCloseTo(2*OVERCHARGE.damage,2);
 expect(40-beside.hp).toBeCloseTo(OVERCHARGE.damage,2);
 // Without the supply the same shot leaves its splash at the plain damage.
 const plain=createRun({level:12,weapon:'slingshot',seed:44});
 plain.nextWaveAt=Infinity;
 plain.random=()=>.5;
 brute(plain,180,180);
 const bystander=brute(plain,206,180);
 shoot(plain,{x:180,y:180},1500);
 tick(plain,2000);
 const plainHits=plain.events.filter(event=>event.type==='enemyHit'&&event.body>0);
 expect(plainHits.every(event=>!event.overcharge)).toBe(true);
 expect(plainHits.map(event=>event.body).sort((a,b)=>b-a).at(-1)).toBeCloseTo(1,2);
 expect(40-bystander.hp).toBeCloseTo(1,2);
 // A friend bubble takes the overcharged share too: one plain snowball costs
 // three quarters of a shield pip instead of a whole one.
 const bubble=pinFriend(run,150,110);
 hitFriend(run,bubble,{damage:1,overcharge:true});
 expect(bubble.shield).toBeCloseTo(FRIEND.shield-OVERCHARGE.damage,2);
 expect(bubble.hp).toBe(FRIEND.life);
 // The remainder shatters on the next hit, which is when the body takes damage.
 expect(hitFriend(run,bubble,{damage:1})).toMatchObject({blocked:true});
 expect(bubble.shield).toBe(0);
 expect(bubble.hp).toBe(FRIEND.life);
 expect(hitFriend(run,bubble,{damage:1})).toMatchObject({blocked:false});
 expect(bubble.hp).toBe(FRIEND.life-1);
 // Rules v6 left the blast and the ice shield at plain damage, however heavy
 // the shot was.
 const legacy=createRun({version:6,level:12,weapon:'slingshot',seed:44});
 legacy.nextWaveAt=Infinity;
 legacy.random=()=>.5;
 legacy.overchargeUntil=legacy.time+OVERCHARGE.legacyMs;
 brute(legacy,180,180);
 const besideOld=brute(legacy,206,180);
 shoot(legacy,{x:180,y:180},1500);
 tick(legacy,2000);
 const legacyHits=legacy.events.filter(event=>event.type==='enemyHit'&&event.body>0);
 // The shot itself is overcharged under v6 too; only the blast beside it is not.
 expect(legacyHits.some(event=>event.overcharge)).toBe(true);
 expect(legacyHits.some(event=>!event.overcharge)).toBe(true);
 expect(40-besideOld.hp).toBeCloseTo(1,2);
 const oldBubble=pinFriend(legacy,150,110);
 hitFriend(legacy,oldBubble,{damage:1,overcharge:true});
 expect(oldBubble.shield).toBeCloseTo(FRIEND.shield-1,2);
});

it('rules v7: the overcharge window is long enough to be worth a slingshot draw',()=>{
 // A deliberate player lands about eight slingshot shots in nine seconds and
 // thirteen in fifteen, so the window is sized for the slowest weapon.
 expect(OVERCHARGE.durationMs).toBeGreaterThanOrEqual(15000);
 expect(SUPPLIES.overcharge.blurb).toContain(String(OVERCHARGE.durationMs/1000));
 // The window is version-gated: a v6 crate keeps the nine seconds it was
 // recorded with, a v7 crate arms the fifteen-second window.
 expect(OVERCHARGE.legacyMs).toBe(9000);
 const window=version=>{
  const run=createRun({version,level:10,weapon:'slingshot',seed:21});
  run.nextWaveAt=Infinity;
  const supply=spawnSupply(run,{type:'overcharge',x:120,depth:.5});
  supply.chute=false;supply.falling=false;supply.dropMs=0;supply.y=supply.dropTo;
  openSupply(run,supply);
  return run.overchargeUntil-run.time;
 };
 expect(window(6)).toBe(OVERCHARGE.legacyMs);
 expect(window(7)).toBe(OVERCHARGE.durationMs);
});

// ---------------------------------------------------------------------------
// Rules v8: one bubble per real player, snow creatures for the rest.
const v8People=[
 {userId:'u-ada',name:'Ada'},
 {userId:'u-bo',name:'Bo'},
 {userId:'u-cy',name:'Cy'},
];
const wingOf=state=>state.objects.filter(object=>object.kind==='friend');
const realOf=state=>wingOf(state).filter(object=>!object.creature);
const creatureOf=state=>wingOf(state).filter(object=>object.creature);

it('rules v8: each real player owns one bubble and the flight is filled with snow creatures',()=>{
 const run=createRun({version:8,level:3,weapon:'slingshot',seed:12,people:v8People});
 run.nextWaveAt=Infinity;
 advance(run,FRIEND.firstMs+FRIEND.gapMs*8);
 const wing=wingOf(run),real=realOf(run),creatures=creatureOf(run);
 expect(wing).toHaveLength(FRIEND.minCount);
 // All three friends are represented, each exactly once, by user id.
 expect(real.map(friend=>friend.userId).sort()).toEqual(['u-ada','u-bo','u-cy']);
 expect(real.map(friend=>friend.name).sort()).toEqual(['Ada','Bo','Cy']);
 expect(new Set(real.map(friend=>friend.id)).size).toBe(real.length);
 // The missing fourth slot is a snow creature, not a copy of anybody.
 expect(creatures).toHaveLength(FRIEND.minCount-v8People.length);
 for(const creature of creatures){
  expect(creature).toMatchObject({userId:null,creature:true,radius:CREATURE.radius,shield:CREATURE.shield,hp:CREATURE.life});
  expect(CREATURES.map(species=>species.name)).toContain(creature.name);
  expect(v8People.map(person=>person.name)).not.toContain(creature.name);
  // Faster loops: every creature's period is shorter than every friend's.
  expect(creature.periodMs).toBeLessThan(Math.min(...real.map(friend=>friend.periodMs)));
 }
 // Creature species vary so an offline flight never looks like clones.
 const solo=createRun({version:8,level:3,weapon:'slingshot',seed:12,people:[]});
 solo.nextWaveAt=Infinity;
 advance(solo,FRIEND.firstMs+FRIEND.gapMs*8);
 expect(realOf(solo)).toEqual([]);
 expect(new Set(creatureOf(solo).map(creature=>creature.species)).size).toBe(creatureOf(solo).length);
 // Identity is the user id: two people with the same display name get a bubble each.
 const twins=createRun({version:8,level:3,weapon:'slingshot',seed:12,
  people:[{userId:'u-one',name:'Sam'},{userId:'u-two',name:'Sam'}]});
 twins.nextWaveAt=Infinity;
 advance(twins,FRIEND.firstMs+FRIEND.gapMs*8);
 expect(realOf(twins).map(friend=>friend.userId).sort()).toEqual(['u-one','u-two']);
 // A full circle of eight is all friends, with no creatures in the flight.
 const full=Array.from({length:8},(_,index)=>({userId:`u-${index}`,name:`Friend ${index}`}));
 const crowded=createRun({version:8,level:3,weapon:'slingshot',seed:12,people:full});
 crowded.nextWaveAt=Infinity;
 advance(crowded,FRIEND.firstMs+FRIEND.gapMs*10);
 expect(realOf(crowded)).toHaveLength(FRIEND.maxCount);
 expect(creatureOf(crowded)).toEqual([]);
 expect(new Set(realOf(crowded).map(friend=>friend.userId)).size).toBe(FRIEND.maxCount);
 // Sensible spacing: no two bubbles spawn on the same spot.
 expect(new Set(wing.map(friend=>`${Math.round(friend.cx)}:${Math.round(friend.baseY)}`)).size).toBe(wing.length);
});

it('rules v8: a knocked-out friend respawns in their own bubble and never doubles',()=>{
 const run=createRun({version:8,level:3,weapon:'slingshot',seed:12,people:v8People});
 run.nextWaveAt=Infinity;
 advance(run,FRIEND.firstMs+FRIEND.gapMs*8);
 const ada=realOf(run).find(friend=>friend.userId==='u-ada');
 const before=wingOf(run).length;
 for(let round=0;round<3;round+=1){
  hitFriend(run,ada,{damage:ada.hp,fromAbove:true});
  expect(ada.down).toBe(true);
  tick(run,FRIEND.respawnMs+80);
  expect(ada.down).toBe(false);
  expect(ada.hp).toBe(FRIEND.life);
  expect(ada.shield).toBe(FRIEND.shield);
  // Still one Ada, still the same bubble, and nobody new joined to fill a slot.
  expect(realOf(run).filter(friend=>friend.userId==='u-ada')).toHaveLength(1);
  expect(realOf(run).find(friend=>friend.userId==='u-ada').id).toBe(ada.id);
  expect(wingOf(run).length).toBe(before);
 }
 expect(run.counters.bonus).toBe(3);
 // The knockouts are counted per real player; creatures never appear.
 expect(runSummary(run).knockouts).toEqual([{userId:'u-ada',count:3}]);
});

it('rules v8: snow creatures pay bonus points and count for the friends objective',()=>{
 const run=createRun({version:8,level:3,weapon:'slingshot',seed:12,people:v8People});
 run.nextWaveAt=Infinity;
 advance(run,FRIEND.firstMs+FRIEND.gapMs*8);
 const friend=realOf(run)[0],creature=creatureOf(run)[0];
 expect(friend.shield).toBe(FRIEND.shield);
 // A lob knocks a creature out in one shot: its single shield sits below the
 // bubble, so the body takes the whole hit, and it pays a bonus over a friend.
 const before=run.score;
 expect(hitFriend(run,creature,{damage:creature.hp*2,fromAbove:true})).toMatchObject({blocked:false,killed:true});
 expect(run.score-before).toBe(CREATURE.score.body+CREATURE.score.down);
 expect(CREATURE.score.down).toBeGreaterThan(FRIEND.score.down);
 expect(run.counters.bonus).toBe(1);
 // A creature's knockout counts for the objective but never reaches the
 // notification list, because it has no user id.
 expect(runSummary(run).knockouts).toEqual([]);
 // A friend pays the friend scale and is listed.
 const friendBefore=run.score;
 hitFriend(run,friend,{damage:friend.hp*2,fromAbove:true});
 expect(run.score-friendBefore).toBe(FRIEND.score.body+FRIEND.score.down);
 expect(runSummary(run).knockouts).toEqual([{userId:friend.userId,count:1}]);
});

it('rules v7 and earlier keep the old duplicate bubbles and the old summary shape',()=>{
 const legacy=createRun({version:7,level:3,weapon:'slingshot',seed:12,people:[{userId:'u-ada',name:'Ada'}]});
 legacy.nextWaveAt=Infinity;
 advance(legacy,FRIEND.firstMs+FRIEND.gapMs*8);
 // v7 fills the flight with copies of Ada; v8 is the version that stops it.
 expect(legacy.objects.filter(object=>object.kind==='friend'&&object.name==='Ada').length).toBeGreaterThan(1);
 for(const object of legacy.objects.filter(object=>object.kind==='friend'))expect(object.creature).toBeUndefined();
 const bubble=legacy.objects.find(object=>object.kind==='friend');
 hitFriend(legacy,bubble,{damage:bubble.hp*2,fromAbove:true});
 const summary=runSummary(legacy);
 expect(summary.rules).toBe(7);
 expect(summary).not.toHaveProperty('knockouts');
});