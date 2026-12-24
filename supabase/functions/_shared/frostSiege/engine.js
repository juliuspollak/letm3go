// Frost Siege combat engine. A single deterministic state machine drives every
// level: waves, weapons, enemy AI, hazards, rewards and scoring read their
// numbers from defs.js. State is a plain object mutated in place so the React
// layer can render it at animation speed without copying.
import {snowArc,flightArc,snowPower,ballScale,PULL_MAX,classicPull,PULL_MIN,PULL_X,PULL_Y} from './trajectory.js';
export {PULL_MAX,PULL_X,PULL_Y,classicPull,PULL_MIN};
import {
 FIELD,LANES,laneX,groundPoint,HORIZON,FRONT,STOP_Y,WEAPONS,weaponById,ENEMIES,HAZARDS,CRATE,CRATE_REWARDS,BONUS,SLING_ORIGIN,
 RUN_LIMIT_MS,levelPlan,buildWave,seededRandom,clamp,COUNTER_KEYS,BARRICADE_MAX,runXp,RULES_VERSION,ROLES,STOP_DEPTH,
 FRIEND,CREATURE,CREATURES,THROWERS,THROW_GAP,WEAPON_IDS,SUPPLIES,SUPPLY,OVERCHARGE,MAX_HEARTS,
} from './defs.js';

// How each damage type meets armour. impact splats and only spills once the
// plate is gone, pierce carries full damage into the body, shatter strips plate
// twice as fast, frost freezes, blast does both armour and body damage.
const ARMOUR_RULES={
 impact:{toArmour:1,toBody:0},
 pierce:{toArmour:.5,toBody:1},
 shatter:{toArmour:2,toBody:0},
 frost:{toArmour:1,toBody:0},
 blast:{toArmour:1,toBody:1},
};
const BOMB_BLAST_DAMAGE=3;
const TYPE_COUNTER={spider:'spiders',stalker:'stalkers',armoured:'armoured',bomber:'bombers',
 brute:'brutes',sniper:'snipers',saucer:'ufos',drone:'drones',meteor:'meteors'};
const MIN_PULL=14;

let fallbackId=0;

export function createRun({version=RULES_VERSION,level=1,weapon='slingshot',seed=Date.now(),people=[],playedAt,id}={}){
 const rules=Number(version)||RULES_VERSION;
 const random=seededRandom(seed);
 const plan=levelPlan(level,random,rules);
 const config=plan.config;
 const requested=weaponById(weapon);
 // Rules v6 only launch with the three-weapon loadout; a retired weapon id
 // falls back to the slingshot so a stale saved selection can never start a run.
 const def=rules>=6&&!WEAPON_IDS.includes(requested.id)?WEAPONS.slingshot:requested;
 const targets=(Array.isArray(people)?people:[]).filter(person=>person&&(person.userId||person.id)).slice(0,8);
 fallbackId+=1;
 const goal=config.objective||{kind:'clear',friends:0};
 const bonusAt=rules>=5?FRIEND.firstMs:rules>=4?BONUS.v4.firstMs:BONUS.firstMs;
 return {
  // The fallback id uses Math.random so the seeded stream stays untouched: a
  // replay that supplies the id must draw the exact same random sequence.
  runId:id||`fs-${config.level}-${fallbackId}-${Math.floor(Math.random()*0xffffffff).toString(36)}`,
  version:rules,seed, level:config.level, config, startWeapon:def.id, weapon:def.id, weaponDef:def,
  random, time:0, playedAt:playedAt||new Date().toISOString(),
  status:'playing', outcome:null, retreated:false,
  hearts:config.hearts, cover:config.cover,
  score:0, combo:0, maxCombo:0, streak:0, bestStreak:0, misses:0,
  shots:0, hits:0, kills:0,
  counters:Object.fromEntries(COUNTER_KEYS.map(key=>[key,0])),
  enemies:[], objects:[], nextId:1, events:[], eventSeq:0,
  waves:plan.waves, waveIndex:-1, wave:null, waveQueue:[], waveActive:false,
  waveStartedAt:0, wavesCleared:0, nextWaveAt:900,
  weaponState:initialWeaponState(def),inventory:{},projectiles:[],weaponStats:{},switchAt:0,
  hazard:null, hazardAt:Object.fromEntries(config.hazards.map(type=>[type,HAZARDS[type].firstMs])),
  nextMeteorAt:4200, nextCrateAt:rules>=6?SUPPLY.firstMs:CRATE.firstMs, cratesLeft:config.crates,
  // Rules v6: supply pressure timer, the next allowed nuke crate and the
  // overcharge window.
  pressureAt:0, nukeAt:SUPPLY.nukeGapMs, overchargeUntil:0,
  nextBonusAt:bonusAt, bonusTargets:targets, bonusIndex:0,
  // Rules v5: friend bubbles, a stagger counter and the shared enemy throw gate.
  // Rules v8: how often each real friend's bubble was knocked out in this run,
  // keyed by user id. Snow creatures never appear here (they have no user id).
  friendCount:0, nextFriendAt:0, nextThrowAt:0, friendCharge:null, friendChargeAt:0, friendKnockouts:{},
  objective:{kind:goal.kind||'clear',friends:goal.kind==='friends'?goal.friends||0:0},
  lastShot:null, lastPull:null,
 };
}

export function equipWeapon(state,id){
 if(!Object.prototype.hasOwnProperty.call(WEAPONS,id)||state.weapon===id||state.status!=='playing'||state.time<state.switchAt)return false;
 // Rules v6: the retired weapons are no longer part of the loadout.
 if(state.version>=6&&!WEAPON_IDS.includes(id))return false;
 state.inventory[state.weapon]=state.weaponState;
 state.weapon=id;
 state.weaponDef=WEAPONS[id];
 state.weaponState=state.inventory[id]??initialWeaponState(state.weaponDef);
 state.switchAt=state.time+320;
 state.weaponState.readyAt=Math.max(state.switchAt,state.weaponState.readyAt);
 return true;
}

function usage(state,id){
 return state.weaponStats[id]??={shots:0,hits:0,kills:0,score:0};
}

function initialWeaponState(def){
 return {
  readyAt:0, heat:0, overheatedUntil:0, reloadUntil:0,
  magazine:def.magazine||0, reserve:def.reserve||0, charges:def.charges||0,
  nextTrickleAt:0,
 };
}

export function pushEvent(state,event){
 const entry={id:state.eventSeq++,...event,at:event.at??state.time};
 state.events.push(entry);
 if(state.events.length>120)state.events.splice(0,state.events.length-120);
 return entry;
}
export function eventsSince(state,id){
 return state.events.filter(event=>event.id>id);
}

export function fireBlock(state){
 if(state.status!=='playing')return 'finished';
 return blockFor(state.weaponDef,state.weaponState,state.time);
}

// Why a weapon state cannot fire right now. Shared by the live weapon and by
// the stowed ones the radial selector reports on.
function blockFor(def,ws,now){
 if(now<ws.readyAt)return 'cooldown';
 if(def.kind==='rounds'&&now<ws.reloadUntil)return 'reloading';
 if(def.kind==='rapid'&&now<ws.overheatedUntil)return 'overheated';
 if(def.kind==='rounds'&&ws.magazine<=0&&ws.reserve<=0)return 'empty';
 if(def.kind==='freeze'&&ws.charges<=0)return 'empty';
 if(def.kind==='nuke'&&ws.charges<=0)return 'empty';
 return null;
}

function startReload(state){
 const def=state.weaponDef, ws=state.weaponState;
 if(ws.reloadUntil||ws.reserve<=0||ws.magazine>=def.magazine)return;
 ws.reloadUntil=state.time+def.reloadMs;
 ws.nextTrickleAt=0;
 pushEvent(state,{type:'reload',until:ws.reloadUntil});
}

function describeWeapon(state,def,ws,blocked){
 const now=state.time;
 let ammo=1, label='Unlimited';
 if(def.kind==='rounds'){
  ammo=(ws.magazine+ws.reserve)/Math.max(1,def.magazine+def.reserve);
  label=ws.reloadUntil&&now<ws.reloadUntil?'Reloading…':`${ws.magazine} / ${ws.reserve}`;
 } else if(def.kind==='freeze'){
  ammo=ws.charges/Math.max(1,def.charges);
  label=`${ws.charges} / ${def.charges} charges`;
 } else if(def.kind==='nuke'){
  ammo=ws.charges;
  label=ws.charges?'Ready':'Spent';
 } else if(def.kind==='rapid'){
  ammo=1-ws.heat/100;
  label=ws.overheatedUntil&&now<ws.overheatedUntil?'Venting…':`Heat ${Math.round(ws.heat)}%`;
 } else if(def.kind==='fan'){
  const wait=Math.max(0,ws.readyAt-now);
  ammo=wait>0?1-wait/(state.version===1?740:def.cooldownMs):1;
  label=wait>0?'Re-cocking…':'Ready';
 } else if(def.charge){
  label='Hold to charge';
 }
 return {id:def.id,name:def.name,short:def.short,icon:def.icon,tint:def.tint,kind:def.kind,charge:!!def.charge,
  blocked,ready:!blocked,ammo:clamp(ammo,0,1),label,heat:ws.heat,
  charges:ws.charges,magazine:ws.magazine,reserve:ws.reserve};
}

export function weaponStatus(state){
 return describeWeapon(state,state.weaponDef,state.weaponState,fireBlock(state));
}

// Every selectable weapon with its own ammo, heat and readiness, so the radial
// selector can show truthful indicators for weapons that are put away.
export function arsenalStatus(state){
 return WEAPON_IDS.map(id=>{
  const def=WEAPONS[id];
  const ws=weaponStateFor(state,id);
  const blocked=state.status!=='playing'?'finished':blockFor(def,ws,state.time);
  return {...describeWeapon(state,def,ws,blocked),equipped:state.weapon===id};
 });
}

export function windDrift(state){
 return state.hazard?.type==='blizzard'&&state.hazard.phase==='active'?state.hazard.wind:0;
}

// How far a tap may land from a target and still pick it. Rules v4 only: a
// finger is wider than a lane, so direct-fire weapons snap to the nearest
// shootable target inside that reach. The aim guide and the shot both resolve
// their aim through this function, so they can never disagree.
const SNAP_REACH={rapid:14,rounds:26,fan:30,freeze:34};
const DEFAULT_SNAP=16;

export function aimPoint(state,pull){
 const rawX=Number(pull.x)||0,rawY=Number(pull.y)||0;
 // Older rules aimed straight at the recorded coordinate, even when a fan
 // shard sat a few pixels outside the field.
 if(state.version<4)return {x:rawX,y:rawY};
 const x=clamp(rawX,0,FIELD.width),y=clamp(rawY,14,390);
 const reach=SNAP_REACH[state.weaponDef.kind]??DEFAULT_SNAP;
 let best=null,gap=Infinity;
 for(const target of shootableTargets(state)){
  const distance=Math.hypot(target.x-x,target.y-y)-target.radius;
  if(distance<=reach&&distance<gap){gap=distance;best=target;}
 }
 return best?{x:best.x,y:best.y,snapped:best.id}:{x,y};
}

export function aimPath(state,pull,heldMs=0){
 const def=state.weaponDef;
 const power=snowPower(def.charge?heldMs:0);
 let base;
 if(pull.direct){
  const aim=aimPoint(state,pull);
  const distance=Math.hypot(aim.x-SLING_ORIGIN.x,aim.y-SLING_ORIGIN.y);
  const frames=Math.max(1,Math.ceil(distance/5));
  base=Array.from({length:frames+1},(_,i)=>({
   x:SLING_ORIGIN.x+(aim.x-SLING_ORIGIN.x)*i/frames,
   y:SLING_ORIGIN.y+(aim.y-SLING_ORIGIN.y)*i/frames,
  }));
 }else if(state.version>=5)base=snowArc(FIELD,classicPull(pull));
 else base=state.version>=4?flightArc(FIELD,pull):snowArc(FIELD,pull);
 const drift=windDrift(state);
 const points=drift?base.map((point,index)=>{
  const t=index/60;
  return {x:clamp(point.x+drift*t*t*34,0,FIELD.width),y:point.y};
 }):base;
 return {points,power};
}

// Targets that are still off the playfield (walkers edge in from above, flyers
// slide in from the sides) cannot be hit yet. Without this guard a freeze
// blast near the top edge can pin an off-screen enemy in place forever.
const onField=target=>target.y>=-6&&target.x>=-6&&target.x<=FIELD.width+6;

function shootableTargets(state){
 const list=[];
 for(const enemy of state.enemies)if(!enemy.dead&&onField(enemy))list.push(enemy);
 for(const object of state.objects)if(!object.dead&&object.shootable&&onField(object))list.push(object);
 return list;
}

function launch(state,pull,heldMs,options,volley){
 const {points,power}=aimPath(state,pull,heldMs);
 const weapon=state.weapon;
 const frameMs=state.weaponDef.charge?power.frameMs:weapon==='rifle'?2:weapon==='avalanche'?3:5;
 const radius=(state.weaponDef.charge?power.radius:13)*(options.radiusBoost??1);
 state.projectiles.push({points,weapon,options,volley,radius,frameMs,age:0,index:0,...points[0]});
 return {points};
}

export function projectileRadius(shot,y){
 return shot.radius*ballScale(y,FIELD.height);
}

function advanceProjectiles(state,dt){
 if(!state.projectiles.length)return;
 const targets=shootableTargets(state);
 state.projectiles=state.projectiles.filter(shot=>{
  shot.age+=dt;
  const end=Math.min(shot.points.length-1,Math.floor(shot.age/shot.frameMs));
  while(shot.index<end){
   const point=shot.points[++shot.index];
   const previous=shot.points[shot.index-1]||point;
   shot.x=point.x;shot.y=point.y;
   const r=projectileRadius(shot,point.y);
   // Rules v5: a ball that is coming down can drop past an ice shield and
   // strike the body underneath. Anything else meets the shield first.
   const descending=point.y>previous.y+.01;
   const target=targets.find(t=>{
    if(t.dead)return false;
    const reach=t.kind==='friend'&&t.shield>0?t.radius*1.18:t.radius;
    return Math.hypot(t.x-point.x,t.y-point.y)<=reach+r;
   });
   if(!target&&shot.index<shot.points.length-1)continue;
   const fromAbove=!!target&&descending&&point.y<=target.y;
   const before=state.score,kills=state.kills;
   state.impactWeapon=shot.weapon;
   resolveShot(state,{target,point,points:shot.points,fromAbove},shot.options,shot.volley);
   state.impactWeapon=null;
   const stats=usage(state,shot.weapon);
   stats.score+=state.score-before;stats.kills+=state.kills-kills;
   return false;
  }
  return true;
 });
}

function comboMultiplier(state){
 return 1+Math.min(4,Math.floor(state.combo/4));
}
function registerMiss(state){
 state.combo=0;
 state.streak=0;
 state.misses+=1;
 pushEvent(state,{type:'miss'});
}
function registerHit(state){
 state.hits+=1;
 state.combo+=1;
 state.maxCombo=Math.max(state.maxCombo,state.combo);
}
function resolveShot(state,cast,options,volley){
 volley.left-=1;
 const point=cast.point;
 if(options.freezeRadius)freezeArea(state,point.x,point.y,options.freezeRadius,options.freezeMs??1800);
 if(cast.target){
  if(!volley.hit){registerHit(state);usage(state,volley.weapon).hits+=1;volley.hit=true;}
  const crit=state.random()<.1;
  const target=cast.target;
  // A gold charge chills what it hits; the area-freeze weapon already froze it
  // above, so only non-area shots top the target up here.
  if(options.freezeMs>0&&!options.freezeRadius)freezeEnemy(state,target,options.freezeMs);
  const outcome=hitTarget(state,target,point,{...options,crit,fromAbove:!!cast.fromAbove});
  pushEvent(state,{type:'hit',x:point.x,y:point.y,kind:target.kind,targetId:target.id,crit,
   blocked:outcome.blocked,killed:outcome.killed,score:outcome.score,fromAbove:!!cast.fromAbove,
   damageType:options.damageType||'impact',overcharge:!!options.overcharge});
  if(options.splash>0)splashDamage(state,point,options.splash*(options.splashBoost??1),new Set([target.id]),options);
  return {hit:true,point,points:cast.points,killed:outcome.killed,score:outcome.score};
 }
 if(!volley.left&&!volley.hit)registerMiss(state);
 if(options.splash>0)splashDamage(state,point,options.splash*(options.splashBoost??1)*.6,new Set(),options);
 return {hit:false,point,points:cast.points,killed:false,score:0};
}
// Rules v7: splash inherits the overcharge of the shot that caused it, so a
// heavier projectile carries the same punch everywhere it lands. Earlier rules
// left the blast at the plain damage and armour share.
function splashDamage(state,point,radius,exclude,shot={}){
 const overcharge=state.version>=7&&!!shot.overcharge;
 const options={damage:1,damageType:'impact',crit:false,splash:true};
 if(overcharge)Object.assign(options,{overcharge:true,armourBonus:OVERCHARGE.armourBonus});
 for(const enemy of [...state.enemies]){
  if(enemy.dead||exclude.has(enemy.id)||!onField(enemy))continue;
  if(Math.hypot(enemy.x-point.x,enemy.y-point.y)<=radius+enemy.radius)hitTarget(state,enemy,point,options);
 }
 for(const object of [...state.objects]){
  if(object.dead||!object.shootable||exclude.has(object.id)||!onField(object))continue;
  if(Math.hypot(object.x-point.x,object.y-point.y)<=radius+object.radius)hitTarget(state,object,point,options);
 }
}
function hitTarget(state,target,point,options){
 if(target.kind==='enemy'||target.kind==='boss')return damageEnemy(state,target,options);
 return hitObject(state,target,options);
}

const BOMB_BLAST=78;

function hitObject(state,object,options={}){
 if(object.dead)return {blocked:false,killed:false,score:0};
 const damage=options.damage??1;
 if(object.kind==='bomb'){
  const score=detonateBomb(state,object,{intercepted:true});
  return {blocked:false,killed:true,score};
 }
 if(object.kind==='bolt'){
  object.hp-=damage;
  if(object.hp<=0){
   object.dead=true;
   state.score+=15;
   pushEvent(state,{type:'boltDown',x:object.x,y:object.y,score:15});
   return {blocked:false,killed:true,score:15};
  }
  return {blocked:true,killed:false,score:0};
 }
 if(object.kind==='crate')return popCrate(state,object);
 if(object.kind==='plug'){
  object.hp-=damage;
  if(object.hp<=0){
   object.dead=true;
   const score=stopAvalanche(state,object);
   return {blocked:false,killed:true,score};
  }
  pushEvent(state,{type:'plugHit',x:object.x,y:object.y,hp:object.hp,maxHp:object.maxHp});
  return {blocked:true,killed:false,score:0};
 }
 if(object.kind==='bonus'){
  object.dead=true;
  state.score+=BONUS.score;
  state.counters.bonus+=1;
  pushEvent(state,{type:'bonus',x:object.x,y:object.y,name:object.name,score:BONUS.score});
  return {blocked:false,killed:true,score:BONUS.score};
 }
 if(object.kind==='friend')return hitFriend(state,object,options);
 return {blocked:false,killed:false,score:0};
}

// Any hit on a friend bubble interrupts its throw: the six-second charge ring
// empties and the friend has to wind up again.
function cancelFriendCharge(state,friend){
 if(!friend.windupUntil&&state.friendCharge!==friend.id)return false;
 friend.windupUntil=0;friend.chargeAt=0;
 if(state.friendCharge===friend.id)state.friendCharge=null;
 friend.nextThrowAt=Math.max(friend.nextThrowAt,state.time+FRIEND.throwEvery[0]);
 return true;
}

// A friend bubble carries its own ice shield. Side-on shots chip and finally
// shatter the shield; a ball coming down onto the bubble from above slips
// behind the shield and hits the friend inside. Enough body hits knock the
// friend out for a few seconds and that knockout counts towards a friends
// objective.
export function hitFriend(state,friend,options={}){
 if(friend.dead||friend.down)return {blocked:false,killed:false,score:0};
 // Rules v7: an Overcharge supply makes every projectile heavier, so a bubble
 // takes the same share of the extra damage an enemy would. Earlier rules hit
 // a bubble for the plain damage of the shot.
 const overcharge=state.version>=7&&!!options.overcharge;
 const damage=overcharge
  ?Math.max(1,Math.round((options.damage??1)*OVERCHARGE.damage*100)/100)
  :Math.max(1,Math.round(options.damage??1));
 const fromAbove=!!options.fromAbove;
 const now=state.time;
 // Snow creatures (rules v8) pay their own bonus scale instead of a friend's.
 const scoring=friend.creature?CREATURE.score:FRIEND.score;
 const interrupted=cancelFriendCharge(state,friend);
 if(interrupted)pushEvent(state,{type:'friendReset',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId});
 if(!fromAbove&&friend.shield>0){
  friend.shield=Math.max(0,friend.shield-damage);
  friend.shieldHitAt=now;
  const broken=friend.shield===0;
  const points=broken?scoring.break:scoring.shield;
  state.score+=points;
  pushEvent(state,{type:'friendShield',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId,
   shield:friend.shield,maxShield:friend.maxShield,broken,points});
  return {blocked:true,killed:false,score:points};
 }
 friend.hp=Math.max(0,friend.hp-damage);
 const down=friend.hp<=0;
 let points=scoring.body;
 if(down){
  friend.down=true;friend.shootable=false;friend.windupUntil=0;
  friend.respawnAt=now+FRIEND.respawnMs;friend.downAt=now;
  state.counters.bonus+=1;
  // Rules v8: a real player's knockout is counted per user id so the verified
  // summary can tell that player (and tally the rivalry). Creatures have no
  // user id and never appear here.
  if(state.version>=8&&friend.userId){
   const tally=state.friendKnockouts??={};
   tally[friend.userId]=(tally[friend.userId]||0)+1;
  }
  points+=scoring.down;
 }
 state.score+=points;
 pushEvent(state,{type:down?'friendDown':'friendHit',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId,
  hp:friend.hp,maxHp:friend.maxHp,fromAbove,points,respawnAt:friend.respawnAt});
 return {blocked:false,killed:down,score:points};
}

export function detonateBomb(state,bomb,{chain=0,seen=new Set(),intercepted=false}={}){
 if(bomb.dead)return 0;
 seen.add(bomb.id);
 bomb.dead=true;
 let points=0;
 if(intercepted){
  points=60*(chain+1);
  state.score+=points;
  state.counters.bombsIntercepted+=1;
 }
 pushEvent(state,{type:'bombBlast',x:bomb.x,y:bomb.y,radius:BOMB_BLAST,chain,points,intercepted});
 for(const enemy of [...state.enemies]){
  if(enemy.dead)continue;
  if(Math.hypot(enemy.x-bomb.x,enemy.y-bomb.y)<=BOMB_BLAST+enemy.radius){
   hitTarget(state,enemy,{x:bomb.x,y:bomb.y},{damage:BOMB_BLAST_DAMAGE,damageType:'blast',crit:false,blast:true});
  }
 }
 for(const object of [...state.objects]){
  if(object.dead||object.kind==='bonus'||object.kind==='plug')continue;
  if(Math.hypot(object.x-bomb.x,object.y-bomb.y)>BOMB_BLAST+object.radius)continue;
  if(object.kind==='bomb'){
   if(!seen.has(object.id))detonateBomb(state,object,{chain:chain+1,seen,intercepted:true});
  } else if(object.kind==='crate')popCrate(state,object,{source:'blast'});
  else if(object.kind==='bolt')object.dead=true;
 }
 if(!intercepted)damageCover(state,bomb.damage||1,{source:'bomb'});
 return points;
}

// `source` says what broke the container: a shot of the player's own, a bomb
// blast or an avalanche. Rules v7 let the source decide whether a supply opens
// or is wrecked; rules v6 and earlier opened a crate whatever touched it.
function popCrate(state,crate,{source='player'}={}){
 return state.version>=6?openSupply(state,crate,{source}):openCrate(state,crate);
}

function pickCrateReward(random){
 const rewards=CRATE.rewards;
 const total=rewards.reduce((sum,[,weight])=>sum+weight,0);
 let roll=random()*total;
 for(const [id,weight] of rewards){
  roll-=weight;
  if(roll<=0)return id;
 }
 return rewards[0][0];
}

function openCrate(state,crate){
 if(crate.dead)return {blocked:false,killed:false,score:0};
 crate.dead=true;
 const reward=pickCrateReward(state.random);
 const entry=CRATE_REWARDS[reward]||CRATE_REWARDS.points;
 state.counters.crates+=1;
 if(reward==='trap'){
  state.counters.traps+=1;
  pushEvent(state,{type:'crate',reward,x:crate.x,y:crate.y,label:entry.label,color:entry.color,score:0,effect:'trap'});
  damageCover(state,1,{source:'trap'});
  return {blocked:false,killed:true,score:0};
 }
 let effect='';
 if(reward==='ammo')effect=refillWeapon(state)?'refilled':'missed';
 else if(reward==='repair'){
  if(state.cover<BARRICADE_MAX){state.cover+=1;effect='repaired';}
  else effect='missed';
 } else if(reward==='freeze'){freezeAll(state,2600);effect='frozen';}
 state.score+=entry.score;
 pushEvent(state,{type:'crate',reward,x:crate.x,y:crate.y,label:entry.label,color:entry.color,
  score:entry.score,effect});
 return {blocked:false,killed:true,score:entry.score};
}

export function refillWeapon(state,{full=false}={}){
 const def=state.weaponDef, ws=state.weaponState;
 if(def.kind==='rounds'){
  if(ws.reserve>=def.reserve&&ws.magazine>=def.magazine)return false;
  ws.reserve=Math.min(def.reserve,ws.reserve+(full?def.magazine*2:def.magazine));
  ws.reloadUntil=0;
  return true;
 }
 if(def.kind==='freeze'){
  if(ws.charges>=def.charges)return false;
  ws.charges=Math.min(def.charges,ws.charges+(full?def.charges:2));
  return true;
 }
 if(def.kind==='nuke')return false;
 return false;
}

// ---------------------------------------------------------------------------
// Rules v6 battlefield supplies. The crate object is the same container the
// earlier rules used; a supply adds its `supply` id, emblem and effect. All of
// the scheduling below reads only engine state and the seeded random stream, so
// a replay spawns the same supplies at the same spots as the live run.
export function supplyPressure(state){
 const health=(MAX_HEARTS-state.hearts)/Math.max(1,MAX_HEARTS-1);
 const cover=(BARRICADE_MAX-state.cover)/BARRICADE_MAX;
 const live=state.enemies.filter(enemy=>!enemy.dead).length;
 const crowd=clamp(live/9,0,1);
 const boss=state.enemies.some(enemy=>!enemy.dead&&enemy.kind==='boss')?1:0;
 return {health:clamp(health,0,1),cover:clamp(cover,0,1),crowd,
  pressure:clamp(.42*health+.3*cover+.2*crowd+.08*boss,0,1)};
}

// How long until the next supply. Harder tiers drop sooner, and a camp in
// trouble gets them sooner still.
export function supplyCadence(state){
 const tier=clamp(state.config?.tier||1,1,5);
 const {pressure}=supplyPressure(state);
 const max=Math.max(9000,SUPPLY.everyMs[1]-tier*1600);
 const min=Math.max(5600,max-5000);
 const hurry=1-.38*pressure;
 return {min:Math.round(min*hurry),max:Math.round(max*hurry),pressure};
}

// The live state of one loadout weapon: the held weapon carries it on the run
// itself, a stowed one keeps it in the inventory and a weapon the player has
// not touched yet is still full. Reading only the inventory hid the rifle's
// real ammunition while it was the weapon in hand.
export function weaponStateFor(state,id){
 if(state.weapon===id)return state.weaponState;
 const stored=state.inventory?.[id];
 return stored??initialWeaponState(WEAPONS[id]);
}

// Which supply is worth sending right now: repairs when the barricade is thin,
// recovery only when hearts are missing, ammunition when the guns run dry, and
// a nuke only occasionally and never on top of another one.
//
// Rules v7: the picker reads the weapon in hand as well as the stowed ones, so
// Weapon Supplies is only offered when a gun has something to take, and a camp
// that cannot pay the nuke's cover cost is never handed one. Rules v6 kept the
// original weights, which read only the inventory and always allowed a nuke.
export function pickSupplyType(state){
 const now=state.time;
 const p=supplyPressure(state);
 const current=state.version>=7;
 const rifle=current?weaponStateFor(state,'rifle'):state.inventory?.rifle;
 const cannon=current?weaponStateFor(state,'avalanche'):state.inventory?.avalanche;
 const spentNow=rifle?1-(rifle.magazine+rifle.reserve)/Math.max(1,WEAPONS.rifle.magazine+WEAPONS.rifle.reserve):.5;
 const spent=current?clamp(spentNow,0,1):spentNow;
 const heat=cannon?clamp(cannon.heat/100+(cannon.overheatedUntil>now?.5:0),0,1):.3;
 // With loaded guns there is nothing for Weapon Supplies to give, so it is left
 // out instead of landing as an empty crate the player has to shoot twice.
 const dry=spent>.02||heat>.02;
 const nukeLive=state.objects.some(object=>object.kind==='crate'&&!object.dead&&object.supply==='nuke');
 const affordable=state.cover>SUPPLY.coverDamage;
 const weights=[
  ['shield',2+9*p.cover+(p.cover>=1?3:0)],
  ['heal',state.hearts<MAX_HEARTS?3+12*p.health*(state.hearts===1?1.3:1):0],
  ['overcharge',2.4+5.5*p.crowd],
  ['freeze',1.6+7*p.crowd],
  ['weapons',!current||dry?1.2+6*spent+4*heat:0],
  ['nuke',now>=(state.nukeAt??0)&&!nukeLive&&(!current||affordable)?(.7+2.4*p.pressure):0],
 ];
 let total=0;
 for(const [,weight] of weights)total+=weight;
 let roll=state.random()*total;
 for(const [id,weight] of weights){roll-=weight;if(roll<=0&&weight>0)return id;}
 return 'shield';
}

// Weapon Supplies tops up the rifle and vents the cannon, whichever one the
// player is holding when the crate is hit. Rules v7 reads the weapon in hand as
// well; rules v6 kept the arsenal in the inventory and created a missing entry
// as it topped it up, which the supply picker then saw.
export function resupplyArsenal(state){
 let changed=false;
 for(const id of ['rifle','avalanche']){
  const def=WEAPONS[id];
  const ws=state.version>=7?weaponStateFor(state,id)
   :id===state.weapon?state.weaponState:(state.inventory[id]??(state.inventory[id]=initialWeaponState(def)));
  if(def.kind==='rounds'){
   if(ws.magazine<def.magazine||ws.reserve<def.reserve){
    ws.magazine=def.magazine;ws.reserve=def.reserve;ws.reloadUntil=0;ws.nextTrickleAt=0;changed=true;
   }
  } else if(def.kind==='rapid'){
   const venting=ws.overheatedUntil>state.time;
   if(ws.heat>0||venting){
    ws.heat=Math.max(0,ws.heat-SUPPLY.ventHeat);
    ws.overheatedUntil=venting?Math.max(0,ws.overheatedUntil-SUPPLY.ventMs):0;
    changed=true;
   }
  }
 }
 return changed;
}

// A supply is a container the player chooses to open with a shot. Rules v7: a
// blast or an avalanche only wrecks it, so an enemy bomb can never set off the
// Frost Nuke and nothing out of the player's hands may spend cover or hearts.
// Rules v6 and earlier opened a supply whatever touched it.
export function openSupply(state,crate,{source='player'}={}){
 if(crate.dead)return {blocked:false,killed:false,score:0};
 const kind=SUPPLIES[crate.supply]?crate.supply:'shield';
 const def=SUPPLIES[kind];
 if(source!=='player'&&state.version>=7){
  crate.dead=true;
  pushEvent(state,{type:'supplyLost',reason:source,supply:kind,x:crate.x,y:crate.y});
  return {blocked:false,killed:true,score:0};
 }
 if(kind==='nuke'){
  crate.dead=true;
  state.counters.crates+=1;
  state.counters.nukes+=1;
  detonateNuke(state,{x:crate.x,y:crate.y,source:'supply',cover:SUPPLY.coverDamage});
  return {blocked:false,killed:true,score:0};
 }
 crate.dead=true;
 state.counters.crates+=1;
 let effect='',repaired=0;
 if(kind==='shield'){
  if(state.cover<BARRICADE_MAX){
   // A wall that is nearly gone gets two blocks back, so one repair can turn a
   // lost position around; a scratched wall gets one.
   repaired=Math.min(BARRICADE_MAX-state.cover,state.cover<=2?2:1);
   state.cover+=repaired;effect='repaired';
  }
  else effect='unused';
 } else if(kind==='heal'){
  if(state.hearts<MAX_HEARTS){state.hearts+=1;effect='healed';}
  else effect='unused';
 } else if(kind==='overcharge'){
  // Rules v7 widened the window from nine seconds to fifteen.
  state.overchargeUntil=state.time+(state.version>=7?OVERCHARGE.durationMs:OVERCHARGE.legacyMs);effect='overcharged';
 } else if(kind==='freeze'){
  freezeAll(state,SUPPLY.freezeMs);effect='frozen';
 } else if(kind==='weapons'){
  effect=resupplyArsenal(state)?'resupplied':'unused';
 }
 state.score+=def.score;
 pushEvent(state,{type:'supply',supply:kind,x:crate.x,y:crate.y,label:def.label,color:def.color,
  glyph:def.glyph,score:def.score,effect,repaired,cover:state.cover,hearts:state.hearts,
  until:kind==='overcharge'?state.overchargeUntil:0});
 return {blocked:false,killed:true,score:def.score};
}

// A varied, reachable spot on the snow: any lane, any depth between the far
// snow line and the barricade, never on top of another supply.
function supplySpot(state,radius){
 let spot=null;
 for(let attempt=0;attempt<6;attempt+=1){
  const lane=Math.floor(state.random()*LANES.length);
  const depth=.3+state.random()*.5;
  const x=clamp(laneX(lane)+(state.random()-.5)*30,32,FIELD.width-32);
  spot=groundPoint(x,depth,radius);
  const crowded=state.objects.some(object=>object.kind==='crate'&&!object.dead&&
   Math.hypot(object.x-spot.x,(object.foot??object.y)-spot.foot)<46);
  if(!crowded)break;
 }
 return spot;
}

export function spawnSupply(state,{type=null,x=null,depth=null,dropped=false,emergency=false}={}){
 const supply=type&&SUPPLIES[type]?type:pickSupplyType(state);
 const def=SUPPLIES[supply];
 const spot=Number.isFinite(x)&&Number.isFinite(depth)
  ?groundPoint(x,depth,def.radius):supplySpot(state,def.radius);
 const now=state.time;
 // Most supplies land on the snow; a few drift down under a parachute.
 const chute=!dropped&&state.random()<SUPPLY.chuteChance;
 const landAt=chute?now+SUPPLY.chuteMs:now;
 const object={id:state.nextId++,kind:'crate',supply,shootable:true,
  x:spot.x,y:chute?-36:spot.y,foot:spot.foot,depth:spot.depth,radius:spot.radius,hp:1,
  spawnedAt:now,landAt,expiresAt:landAt+(def.ttlMs??SUPPLY.ttlMs),
  dropMs:chute?SUPPLY.chuteMs:0,dropFrom:-36,dropTo:spot.y,falling:chute,
  chute,dropped:!!dropped,emergency:!!emergency};
 state.objects.push(object);
 if(supply==='nuke')state.nukeAt=now+SUPPLY.nukeGapMs;
 if(!dropped&&!emergency){
  state.cratesLeft=Math.max(0,state.cratesLeft-1);
  const cadence=supplyCadence(state);
  state.nextCrateAt=now+randRange(state.random,[cadence.min,cadence.max]);
 }
 pushEvent(state,{type:'supplySpawn',supply,x:object.x,y:object.y,until:object.expiresAt,
  label:def.label,color:def.color,chute,dropped,emergency});
 return object;
}

// The level's own supply budget runs on a difficulty-aware cadence. Once that
// budget is spent, a camp under real pressure still gets an emergency drop; it
// is spaced out so a bad moment cannot turn into an endless stream of crates.
// Rules v7: a camp down to its last heart or its last block of cover is helped
// even while an unrelated supply is still lying on the snow, because waiting
// for that one to be shot can be the difference between a recovery and a lost
// run. A supply that can already recover the camp still counts, so the help
// never stacks. Rules v6 only dropped for an empty field.
function advanceSupplies(state){
 const now=state.time;
 const crates=state.objects.filter(object=>object.kind==='crate'&&!object.dead);
 if(crates.length>=SUPPLY.maxOnField)return;
 if(state.cratesLeft>0&&now>=state.nextCrateAt){spawnSupply(state);return;}
 const threshold=SUPPLY.emergencyAt-(state.config.boss?SUPPLY.bossEase:0);
 const critical=state.version>=7&&(state.hearts<=1||state.cover<=1);
 const able=crates.some(object=>
  (object.supply==='heal'&&state.hearts<MAX_HEARTS)||(object.supply==='shield'&&state.cover<BARRICADE_MAX));
 if((!crates.length||(critical&&!able))&&supplyPressure(state).pressure>=threshold&&now>=state.pressureAt){
  spawnSupply(state,{emergency:true});
  state.pressureAt=now+SUPPLY.emergencyGapMs;
 }
}

export function damageEnemy(state,enemy,options={}){
 if(enemy.dead)return {blocked:false,killed:false,score:0};
 const damageType=options.damageType||'impact';
 const rule=ARMOUR_RULES[damageType]||ARMOUR_RULES.impact;
 let amount=Math.max(0,options.damage??0);
 if(options.crit)amount*=1.5;
 const frozen=enemy.frozenUntil>state.time;
 if(frozen)amount*=1.5;
 // Rules v6: an Overcharge supply turns every shot into a heavier round that
 // breaks plate the way the retired Ice Breaker did.
 if(options.overcharge)amount*=OVERCHARGE.damage;
 let body=amount;
 let blocked=false;
 if(state.version>=5&&options.fromAbove&&enemy.armour>0){
  // Rules v5: a shot dropping onto the enemy from above goes over its plate
  // and into the body underneath.
  pushEvent(state,{type:'shieldBypass',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name});
 } else if(enemy.armour>0){
  const armourDamage=amount*rule.toArmour*(options.armourBonus??1);
  const spent=Math.min(enemy.armour,armourDamage);
  enemy.armour=Math.round((enemy.armour-spent)*100)/100;
  const spill=rule.toArmour>0?(armourDamage-spent)/rule.toArmour:0;
  body=rule.toBody*amount+spill;
  if(enemy.armour<=0){
   enemy.armour=0;
   pushEvent(state,{type:'armourBroken',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name});
  }
  if(enemy.armour>0&&body<=0)blocked=true;
 }
 enemy.hp-=body;
 pushEvent(state,{type:'enemyHit',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name,
  body:Math.round(body*100)/100,crit:!!options.crit,blocked,frozen,damageType,splash:!!options.splash,
  overcharge:!!options.overcharge});
 if(enemy.hp<=1e-6)return killEnemy(state,enemy,{frozen});
 // v4: light enemies flinch away from a hit that does not kill them.
 if(state.version>=4&&enemy.kind==='enemy'&&(enemy.role==='flanker'||enemy.role==='sniper')&&state.random()<.45){
  enemy.retreatUntil=state.time+560;
 }
 return {blocked,killed:false,score:0};
}

export function killEnemy(state,enemy,{frozen=false,source='shot'}={}){
 if(enemy.dead)return {blocked:false,killed:true,score:0};
 enemy.dead=true;
 const isBoss=enemy.kind==='boss';
 state.kills+=1;
 state.streak+=1;
 state.bestStreak=Math.max(state.bestStreak,state.streak);
 let points=Math.round(enemy.score*comboMultiplier(state)*(frozen?1.5:1));
 if(source==='avalanche')points=Math.round(enemy.score*.5);
 state.score+=points;
 state.counters.enemies+=1;
 const counter=TYPE_COUNTER[enemy.type];
 if(counter)state.counters[counter]+=1;
 if(isBoss){
  state.counters.bosses+=1;
  if((state.impactWeapon||state.weapon)==='slingshot')state.counters.slingshotBoss+=1;
  pushEvent(state,{type:'bossDown',x:enemy.x,y:enemy.y,name:enemy.name,points});
 }
 if(frozen)state.counters.shattered+=1;
 pushEvent(state,{type:'kill',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name,boss:isBoss,points,frozen});
 // Rules v6: a defeated crawler can leave a supply behind; bosses always do.
 if(state.version>=6&&source!=='avalanche')supplyDropFromEnemy(state,enemy);
 return {blocked:false,killed:true,score:points};
}

// A dropped supply lands where the enemy fell, so clearing a tough wave is
// also how the field restocks.
function supplyDropFromEnemy(state,enemy){
 const boss=enemy.kind==='boss';
 const chance=boss?SUPPLY.bossDrop:SUPPLY.dropChance;
 if(state.random()>=chance)return null;
 const live=state.objects.filter(object=>object.kind==='crate'&&!object.dead).length;
 if(live>=SUPPLY.maxOnField)return null;
 const depth=clamp(enemy.depth??(enemy.y/STOP_Y),.18,.9);
 return spawnSupply(state,{x:enemy.x,depth,dropped:true});
}

export function freezeEnemy(state,enemy,ms){
 if(enemy.dead||ms<=0)return;
 if(enemy.kind!=='enemy'&&enemy.kind!=='boss')return;
 if(enemy.frozenUntil<=state.time)state.counters.frozen+=1;
 enemy.frozenUntil=Math.max(enemy.frozenUntil,state.time+ms);
 enemy.strikeAt=0;
 enemy.pendingAttack=null;
 enemy.armingUntil=0;
 if(enemy.kind==='enemy')enemy.state='approach';
 enemy.nextAttackAt=Math.max(enemy.nextAttackAt||0,enemy.frozenUntil+400);
 pushEvent(state,{type:'frozen',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name,until:enemy.frozenUntil});
}
function freezeArea(state,x,y,radius,ms){
 for(const enemy of state.enemies){
  if(enemy.dead||!onField(enemy))continue;
  if(Math.hypot(enemy.x-x,enemy.y-y)<=radius+enemy.radius)freezeEnemy(state,enemy,ms);
 }
}
function freezeAll(state,ms){
 for(const enemy of state.enemies)if(onField(enemy))freezeEnemy(state,enemy,ms);
}

export function damageCover(state,amount,{source='enemy'}={}){
 if(state.status!=='playing')return 0;
 let remaining=Math.max(0,Math.round(amount));
 if(remaining<=0)return 0;
 const absorbed=Math.min(state.cover,remaining);
 state.cover-=absorbed;
 remaining-=absorbed;
 const lost=Math.min(state.hearts,remaining);
 state.hearts-=lost;
 const total=absorbed+lost;
 state.counters.damageTaken+=total;
 pushEvent(state,{type:'damage',amount:total,absorbed,lost,source,cover:state.cover,hearts:state.hearts});
 if(state.hearts<=0)finishRun(state,'defeat');
 return total;
}

// The blast numbers always come from the Frost Nuke entry, so the retired
// weapon and the v6 nuke supply share one definition. Rules v6 detonates the
// supply where it lies: everything on the field is caught, nearby supplies are
// wrecked, and the shockwave costs cover that can spill into hearts.
export function detonateNuke(state,{x=FIELD.width/2,y=FIELD.height*.42,source='weapon',cover=0}={}){
 const def=WEAPONS.nuke;
 pushEvent(state,{type:'nuke',x,y,source,blast:SUPPLY.nukeBlast,cover});
 for(const enemy of [...state.enemies]){
  if(enemy.dead)continue;
  freezeEnemy(state,enemy,def.freezeMs||0);
  const damage=enemy.kind==='boss'?(def.bossDamage??def.damage):def.damage;
  hitTarget(state,enemy,{x:enemy.x,y:enemy.y},{damage,damageType:def.damageType,crit:false});
 }
 for(const object of [...state.objects]){
  if(object.dead||object.kind==='bonus')continue;
  // Rules v7: flying friend bubbles are on the battlefield too. The blast
  // reaches every side of a bubble, so the ice shield takes the first hit and
  // the friend inside takes the second, and a knockout still follows the usual
  // down-and-respawn path. Rules v6 and earlier left bubbles alone.
  if(object.kind==='friend'){
   if(state.version<7)continue;
   hitFriend(state,object,{damage:def.damage,damageType:def.damageType});
   if(!object.dead&&!object.down)hitFriend(state,object,{damage:def.damage,damageType:def.damageType,fromAbove:true});
   continue;
  }
  if(object.kind==='crate'){
   const near=Math.hypot(object.x-x,(object.foot??object.y)-y)<=SUPPLY.nukeBlast;
   if(source==='supply'&&!near)continue;
   object.dead=true;
   pushEvent(state,source==='supply'
    ?{type:'supplyLost',reason:'nuke',supply:object.supply||null,x:object.x,y:object.y}
    :{type:'bombBlast',x:object.x,y:object.y,radius:40});
  }
  else if(object.kind==='plug'){object.hp=0;object.dead=true;stopAvalanche(state,object);}
  else object.dead=true;
 }
 if(cover>0)damageCover(state,cover,{source:'nuke'});
}

// Shard pulls for a fan shot, shared by fire() and the aim preview.
export function shardPulls(state,pull){
 const def=state.weaponDef;
 const shards=Math.max(1,def.shards||1);
 const limit=state.version>=5?70:52;
 return Array.from({length:shards},(_,i)=>{
  const offset=(i-(shards-1)/2)*(def.spread||0);
  return {centre:!offset,pull:pull.direct?{...pull,x:pull.x+offset*4}:{x:clamp(pull.x+offset,-limit,limit),y:pull.y}};
 });
}

export function fire(state,{x=0,y=0,heldMs=0,direct=false}={}){
 if(state.status!=='playing')return {ok:false,reason:'finished'};
 const def=state.weaponDef, ws=state.weaponState, now=state.time;
 const classic=state.version>=5;
 const pull=direct&&!def.charge?{direct:true,x:clamp(x,0,360),y:clamp(y,14,390)}
  :classic?classicPull({x,y})
  :{x:clamp(Number(x)||0,-52,52),y:clamp(Number(y)||0,0,150)};
 if(def.kind==='nuke'){
  const blocked=fireBlock(state);
  if(blocked)return {ok:false,reason:blocked};
  ws.charges-=1;
  ws.readyAt=now+def.cooldownMs;
  state.shots+=1;
  state.counters.nukes+=1;
  const stats=usage(state,def.id),before=state.score,kills=state.kills;
  stats.shots+=1;
  if(state.enemies.some(e=>!e.dead)){stats.hits+=1;registerHit(state);}
  detonateNuke(state);
  stats.score+=state.score-before;stats.kills+=state.kills-kills;
  damageCover(state,2,{source:'nuke'});
  return {ok:true,nuke:true};
 }
 // A pull is measured along the finger's drag: v4 accepted any direction as
 // long as the pouch moved, v5 and earlier count the vertical draw like the
 // classic pouch.
 const pulled=classic?pull.y:state.version>=4?Math.hypot(pull.x,pull.y):pull.y;
 if(pulled<(classic?PULL_MIN:MIN_PULL))return {ok:false,reason:'pull'};
 if(def.kind==='rounds'&&ws.magazine<=0){
  if(ws.reserve>0){startReload(state);return {ok:false,reason:'reloading'};}
  return {ok:false,reason:'empty'};
 }
 const blocked=fireBlock(state);
 if(blocked)return {ok:false,reason:blocked};
 state.shots+=1;
 ws.readyAt=now+(state.version===1&&def.kind==='fan'?740:def.cooldownMs);
 if(def.kind==='rounds'){
  ws.magazine-=1;
  ws.nextTrickleAt=0;
  if(ws.magazine<=0&&ws.reserve>0)startReload(state);
 } else if(def.kind==='freeze'){
  ws.charges-=1;
  ws.nextTrickleAt=0;
 } else if(def.kind==='rapid'){
  ws.heat=Math.min(100,ws.heat+def.heatPerShot);
  if(ws.heat>=100){
   ws.overheatedUntil=now+def.overheatMs;
   pushEvent(state,{type:'overheat',until:ws.overheatedUntil});
  }
 }
 state.lastPull=pull;
 usage(state,def.id).shots+=1;
 const volley={weapon:def.id,left:def.shards||1,hit:false};
 if(def.kind==='fan'){
  const results=[];
  for(const shard of shardPulls(state,pull)){
   results.push(launch(state,shard.pull,heldMs,{
    damage:shard.centre?def.damage:1,damageType:def.damageType,armourBonus:def.armourBonus,radiusBoost:.85,
   },volley));
  }
  return {ok:true,points:results[Math.floor(results.length/2)].points};
 }
 const power=def.charge?snowPower(heldMs):null;
 const tier=power?power.kind:null;
 const damage=typeof def.damage==='object'?def.damage[tier]:def.damage;
 const splash=def.splash?(typeof def.splash==='object'?def.splash[tier]:def.splash):0;
 const freezeMs=def.kind==='freeze'?def.freezeMs:(tier==='perfect'?1800:0);
 // Rules v6: an active Overcharge supply makes every shot heavier and wider.
 const charged=state.version>=6&&state.overchargeUntil>state.time;
 const result=launch(state,pull,heldMs,{
  damage,damageType:def.damageType,radiusBoost:def.radiusBoost||1,splash,freezeMs,
  freezeRadius:def.kind==='freeze'?def.freezeRadius:0,
  overcharge:charged,armourBonus:charged?OVERCHARGE.armourBonus:undefined,splashBoost:charged?OVERCHARGE.splash:1,
 },volley);
 return {ok:true,points:result.points};
}

export function canRetreat(state){
 return state.status==='playing'&&state.config.endless&&state.wavesCleared>=state.config.minWaves;
}
export function retreat(state){
 if(state.status!=='playing')return {ok:false,reason:'finished'};
 if(!state.config.endless)return {ok:false,reason:'not-endless'};
 if(state.wavesCleared<state.config.minWaves)return {ok:false,reason:'min-waves'};
 state.retreated=true;
 finishRun(state,'victory');
 return {ok:true};
}

function finishRun(state,outcome){
 if(state.status!=='playing')return;
 state.status=outcome;
 state.outcome=outcome;
 state.endedAt=state.time;
 pushEvent(state,{type:'end',outcome});
}

function randRange(random,[min,max]){
 return min+random()*(max-min);
}

function spawnEnemy(state,type,lane,{bossDef=null,delay=0}={}){
 const def=bossDef||ENEMIES[type];
 if(!def)return null;
 const boss=!!bossDef;
 const config=state.config;
 const laneIndex=((Math.floor(Number(lane)||0)%LANES.length)+LANES.length)%LANES.length;
 const kind=def.kind;
 const hp=Math.max(1,Math.round(def.hp*(boss?1:config.hpScale)));
 const armour=boss?def.armour:Math.round((def.armour||0)*config.hpScale);
 const enemy={
  id:state.nextId++,kind:boss?'boss':'enemy',type:boss?def.id:type,def,
  name:def.name,lane:laneIndex,x:laneX(laneIndex),y:-def.radius,radius:def.radius,
  hp,maxHp:hp,armour,maxArmour:armour,
  armourScale:boss?Math.max(1,armour/(def.phases[0].armour||1)):1,
  speed:boss?def.phases[0].speed:Math.round(def.speed*(kind==='sniper'?1:config.speed)*100)/100,
  score:def.score,damage:def.damage||1,
  state:'approach',nextAttackAt:0,strikeAt:0,pendingAttack:null,armingUntil:0,
  phaseIndex:0,attackIndex:0,frozenUntil:0,spawnedAt:state.time,
  altitude:0,direction:1,standY:0,bobPhase:state.random()*Math.PI*2,
  dropAt:0,dropFrom:0,dropTo:0,dropMs:0,
 };
 if(kind==='saucer'||kind==='drone'){
  const range=typeof def.altitude==='number'?[def.altitude,def.altitude]
   :Array.isArray(def.altitude)?def.altitude:[96,150];
  enemy.altitude=range[0]+state.random()*Math.max(1,range[1]-range[0]);
  enemy.direction=laneIndex<2?1:-1;
  enemy.x=enemy.direction>0?-def.radius:FIELD.width+def.radius;
  if(state.version>=3)enemy.altitude=Math.min(enemy.altitude,HORIZON-def.radius-18);
  enemy.y=enemy.altitude;
  enemy.nextAttackAt=state.time+1900+state.random()*1400;
 } else if(kind==='sniper'){
  // v4 snipers pick their own standoff depth, so no two shoot from the same spot.
  const range=state.version>=4?[110,296]:Array.isArray(def.standY)?def.standY:[126,214];
  enemy.standY=range[0]+state.random()*Math.max(1,range[1]-range[0]);
  enemy.speed=56*Math.min(1.4,config.speed);
 } else if(kind==='meteor'){
  enemy.dropAt=state.time+delay;
  enemy.dropFrom=-def.radius*1.5;
  enemy.dropTo=state.version>=3?FRONT:STOP_Y+52;
  enemy.dropMs=def.fallMs||3000;
  enemy.y=enemy.dropFrom;
  pushEvent(state,{type:'meteorSpawn',x:enemy.x,y:enemy.dropFrom,until:enemy.dropAt+enemy.dropMs});
 }
 if(state.version>=4){
  // Rules v4: every enemy gets its own role, tempo and speed so a wave spreads
  // out even when the same types keep coming.
  const role=boss?'boss':(ROLES[type]||'walker');
  enemy.role=role;
  enemy.laneFloat=laneIndex;
  enemy.laneGoal=laneIndex;
  enemy.speedJitter=Math.round((.94+state.random()*.26)*1000)/1000;
  enemy.stopDepth=role==='walker'||role==='flanker'?1:STOP_DEPTH[role]??1;
  enemy.guardUntil=0;enemy.charged=false;
  enemy.nextLaneAt=state.time+(role==='flanker'?380+state.random()*380:1100+state.random()*1600);
  if(role==='flanker'&&(laneIndex===0||laneIndex===LANES.length-1)){
   // Flankers step in from the edge of the field.
   enemy.laneFloat=laneIndex+(laneIndex===0?-.55:.55);
   enemy.laneGoal=laneIndex;
  }
 }
 if(state.version>=3&&!['drone','saucer','meteor'].includes(kind)){
  if(kind==='sniper')enemy.standDepth=(enemy.standY+def.radius)/(STOP_Y+def.radius);
  if(state.version>=4&&kind==='sniper')enemy.stopDepth=enemy.standDepth;
  Object.assign(enemy,groundPoint(laneX(laneIndex),0,def.radius));
  if(state.version>=4&&enemy.laneFloat!==laneIndex)Object.assign(enemy,groundPoint(lanePosition(enemy.laneFloat),0,def.radius));
 }
 if(boss)pushEvent(state,{type:'bossSpawn',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:def.name,title:def.title,hp:enemy.maxHp});
 state.enemies.push(enemy);
 return enemy;
}

// Field x for a fractional lane index, so flankers and drifting walkers move
// smoothly between lanes instead of snapping. A value just outside the lanes
// puts an enemy at the very edge of the field.
function lanePosition(value){
 const max=LANES.length-1;
 const v=clamp(Number(value)||0,-.72,max+.72);
 if(v<0)return LANES[0]+v*(LANES[1]-LANES[0]);
 if(v>max)return LANES[max]+(v-max)*(LANES[max]-LANES[max-1]);
 const lower=Math.floor(v),upper=Math.min(max,lower+1),t=v-lower;
 return LANES[lower]+(LANES[upper]-LANES[lower])*t;
}

function spawnBoss(state,lane=2){
 const wave=state.wave;
 const def=wave?.bossDef||state.config.boss;
 if(!def)return null;
 if(state.enemies.some(enemy=>enemy.kind==='boss'&&!enemy.dead))return null;
 return spawnEnemy(state,'boss',lane,{bossDef:def});
}

function spawnBomb(state,{x,y,targetX,fallMs=2600,damage=1}){
 const object={id:state.nextId++,kind:'bomb',shootable:true,
  x,y,startX:x,startY:y,targetX:clamp(targetX,26,FIELD.width-26),targetY:state.version>=3?FRONT:STOP_Y+52,
  dropAt:state.time,fallMs,radius:15,hp:1,damage};
 state.objects.push(object);
 return object;
}

function spawnBolt(state,{x,y,targetX,windupMs=900,travelMs=640,damage=1,source='sniper'}){
 const object={id:state.nextId++,kind:'bolt',shootable:true,source,
  x,y,startX:x,startY:y,targetX:clamp(targetX,26,FIELD.width-26),targetY:state.version>=3?FRONT:STOP_Y+52,
  dropAt:state.time,launchAt:state.time+windupMs,travelMs,radius:12,hp:1,damage};
 state.objects.push(object);
 return object;
}

function spawnCrate(state){
 const y=150+state.random()*160;
 const object={id:state.nextId++,kind:'crate',shootable:true,
  x:clamp(laneX(Math.floor(state.random()*LANES.length))+(state.random()-.5)*24,30,FIELD.width-30),
  y,radius:CRATE.radius,hp:1,expiresAt:state.time+CRATE.ttlMs,spawnedAt:state.time};
 if(state.version>=3)Object.assign(object,groundPoint(object.x,y/STOP_Y,CRATE.radius));
 state.cratesLeft-=1;
 state.objects.push(object);
 state.nextCrateAt=state.time+randRange(state.random,CRATE.everyMs);
 pushEvent(state,{type:'crateSpawn',x:object.x,y:object.y,until:object.expiresAt});
 return object;
}

function spawnBonus(state){
 const targets=state.bonusTargets||[];
 const fast=state.version>=4;
 let person=null;
 if(targets.length){
  person=targets[state.bonusIndex%targets.length];
  state.bonusIndex+=1;
 }else if(fast)person={name:'Snow pal',userId:null};
 else return null;
 const direction=state.random()<.5?1:-1;
 // v4 bubbles cross the sky above the snow line so they never hide behind the
 // advancing line of enemies.
 const baseY=fast?56+state.random()*(HORIZON-96):78+state.random()*118;
 const object={id:state.nextId++,kind:'bonus',shootable:true,
  name:person.name||(fast?'Snow pal':'Friend'),userId:person.userId||person.id||null,
  radius:fast?BONUS.v4.radius:BONUS.radius,
  x:direction>0?16:FIELD.width-16,baseY,y:baseY,direction,
  speed:fast?BONUS.v4.speed:BONUS.speed,
  expiresAt:state.time+(fast?BONUS.v4.ttlMs:13000),phase:state.random()*Math.PI*2};
 state.objects.push(object);
 pushEvent(state,{type:'bonusSpawn',x:object.x,y:object.y,name:object.name});
 return object;
}

// Rules v5 friend bubble: one per available friend avatar, topped up with snow
// pals so a friends objective never stalls offline. Every bubble owns its own
// loop (centre, drift, bob, period, phase), so they never move as a group.
function friendPosition(friend,now){
 const angle=now/friend.periodMs*Math.PI*2+friend.phase;
 const x=clamp(friend.cx+Math.sin(angle)*friend.drift,friend.radius+8,FIELD.width-friend.radius-8);
 const y=clamp(friend.baseY+Math.sin(angle*1.3+friend.phase*1.7)*friend.bob,46,HORIZON-friend.radius-8);
 return {x,y};
}

export function spawnFriend(state){
 const targets=state.bonusTargets||[];
 const index=state.friendCount||0;
 state.friendCount=index+1;
 if(state.version>=8)return spawnWing(state,index);
 const person=targets.length?targets[index%targets.length]:null;
 const band=index%3;
 const wait=FRIEND.throwEvery[0]+state.random()*(FRIEND.throwEvery[1]-FRIEND.throwEvery[0]);
 const friend={
  id:state.nextId++,kind:'friend',shootable:true,
  name:person?(person.name||'Friend'):'Snow pal',userId:person?(person.userId||person.id||null):null,
  radius:FRIEND.radius,hp:FRIEND.life,maxHp:FRIEND.life,shield:FRIEND.shield,maxShield:FRIEND.shield,
  cx:clamp(180+(index%2?1:-1)*(50+22*Math.floor(index/2)),74,286),
  baseY:[64,104,144][band]+(state.random()-.5)*14,
  drift:FRIEND.drift[0]+state.random()*(FRIEND.drift[1]-FRIEND.drift[0]),
  bob:FRIEND.bob[0]+state.random()*(FRIEND.bob[1]-FRIEND.bob[0]),
  periodMs:FRIEND.periodMs[0]+state.random()*(FRIEND.periodMs[1]-FRIEND.periodMs[0]),
  phase:state.random()*Math.PI*2,
  down:false,respawnAt:0,downAt:0,shieldHitAt:0,windupUntil:0,
  nextThrowAt:state.time+wait,bornAt:state.time,
 };
 Object.assign(friend,friendPosition(friend,state.time));
 state.objects.push(friend);
 pushEvent(state,{type:'friendSpawn',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId});
 return friend;
}

// Rules v8: the next real friend who does not already own a bubble. Identity is
// the user id, never the display name, and a knocked-out player keeps their
// bubble (it is still in the flight), so a missing player is never replaced by
// a copy of somebody else.
function nextFriendTarget(state){
 const taken=new Set();
 for(const object of state.objects)if(object.kind==='friend'&&object.userId)taken.add(object.userId);
 for(const person of state.bonusTargets||[]){
  const id=person&&(person.userId||person.id);
  if(id&&!taken.has(id))return person;
 }
 return null;
}

// One v8 spawn: a friend's single bubble while friends are still waiting for
// their turn, then a snow creature to fill the flight. The loop owns the same
// slot pattern and random draws as v5-v7, so the flight keeps its spacing and
// the seeded stream stays in the same shape.
function spawnWing(state,index){
 const person=nextFriendTarget(state);
 const band=index%3;
 const species=person?null:CREATURES[index%CREATURES.length];
 const stats=species?CREATURE:FRIEND;
 const wait=FRIEND.throwEvery[0]+state.random()*(FRIEND.throwEvery[1]-FRIEND.throwEvery[0]);
 const friend={
  id:state.nextId++,kind:'friend',shootable:true,
  name:person?(person.name||'Friend'):species.name,userId:person?(person.userId||person.id||null):null,
  creature:!!species,species:species?species.id:null,
  radius:stats.radius,hp:stats.life,maxHp:stats.life,shield:stats.shield,maxShield:stats.shield,
  cx:clamp(180+(index%2?1:-1)*(50+22*Math.floor(index/2)),74,286),
  baseY:[64,104,144][band]+(state.random()-.5)*14,
  drift:stats.drift[0]+state.random()*(stats.drift[1]-stats.drift[0]),
  bob:stats.bob[0]+state.random()*(stats.bob[1]-stats.bob[0]),
  periodMs:stats.periodMs[0]+state.random()*(stats.periodMs[1]-stats.periodMs[0]),
  phase:state.random()*Math.PI*2,
  down:false,respawnAt:0,downAt:0,shieldHitAt:0,windupUntil:0,
  nextThrowAt:state.time+wait,bornAt:state.time,
 };
 Object.assign(friend,friendPosition(friend,state.time));
 state.objects.push(friend);
 pushEvent(state,{type:'friendSpawn',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId,
  creature:friend.creature,species:friend.species});
 return friend;
}

function maintainFriends(state){
 const now=state.time;
 const targets=state.bonusTargets||[];
 const wanted=Math.max(FRIEND.minCount,Math.min(FRIEND.maxCount,targets.length));
 const live=state.objects.filter(object=>object.kind==='friend'&&!object.dead).length;
 if(live>=wanted)return;
 if(!state.nextFriendAt)state.nextFriendAt=now;
 if(now<state.nextFriendAt)return;
 spawnFriend(state);
 state.nextFriendAt=now+FRIEND.gapMs;
}

// Friends fly their loop, charge and throw snowballs at the camp, and stand
// back up after their respawn delay.
function advanceFriends(state){
 const now=state.time;
 for(const friend of [...state.objects]){
  if(friend.dead||friend.kind!=='friend')continue;
  if(friend.down){
   if(now<friend.respawnAt)continue;
   friend.down=false;friend.shootable=true;friend.hp=friend.maxHp;friend.shield=friend.maxShield;
   friend.windupUntil=0;
   friend.nextThrowAt=now+FRIEND.throwEvery[0]+state.random()*(FRIEND.throwEvery[1]-FRIEND.throwEvery[0]);
   Object.assign(friend,friendPosition(friend,now));
   pushEvent(state,{type:'friendUp',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId});
   continue;
  }
  Object.assign(friend,friendPosition(friend,now));
  if(friend.windupUntil){
   if(now<friend.windupUntil)continue;
   friend.windupUntil=0;friend.chargeAt=0;
   if(state.friendCharge===friend.id)state.friendCharge=null;
   friend.nextThrowAt=now+FRIEND.throwEvery[0]+state.random()*(FRIEND.throwEvery[1]-FRIEND.throwEvery[0]);
   // The whole flight rests between throws, so a gang of friends never turns
   // into a firing squad.
   state.friendChargeAt=now+FRIEND.throwEvery[0]+state.random()*(FRIEND.throwEvery[1]-FRIEND.throwEvery[0]);
   const lane=Math.floor(state.random()*LANES.length);
   spawnBolt(state,{x:friend.x,y:friend.y+friend.radius*.35,targetX:laneX(lane),
    windupMs:0,travelMs:FRIEND.throwTravelMs,damage:1,source:'friend'});
   pushEvent(state,{type:'friendThrow',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId});
   continue;
  }
  // Only one friend charges at a time, so the camp faces a steady stream of
  // telegraphed throws rather than a volley from every bubble at once.
  if(!state.friendCharge&&now>=(state.friendChargeAt||0)&&now>=friend.nextThrowAt){
   friend.windupUntil=now+FRIEND.chargeMs;friend.chargeAt=now;
   state.friendCharge=friend.id;
   pushEvent(state,{type:'friendWindup',x:friend.x,y:friend.y,name:friend.name,userId:friend.userId,until:friend.windupUntil,chargeMs:FRIEND.chargeMs});
  }
 }
}

export function triggerHazard(state,type,{source='schedule'}={}){
 const def=HAZARDS[type];
 if(!def||state.status!=='playing'||state.hazard)return false;
 if(type==='blizzard'){
  state.hazard={type:'blizzard',phase:'warn',wind:state.random()<.5?1:-1,source,
   startedAt:state.time,activeAt:state.time+def.warnMs,endsAt:state.time+def.warnMs+def.durationMs};
  pushEvent(state,{type:'hazard',hazard:'blizzard',stage:'warning',name:def.name,
   until:state.hazard.activeAt,wind:state.hazard.wind,blurb:def.blurb});
  return true;
 }
 if(type==='avalanche'){
  const lane=Math.floor(state.random()*LANES.length);
  const plug={id:state.nextId++,kind:'plug',shootable:true,lane,x:laneX(lane),y:92,radius:20,
   hp:def.plugHp,maxHp:def.plugHp,avalancheAt:state.time+def.warnMs};
  if(state.version>=3)Object.assign(plug,groundPoint(plug.x,0,plug.radius));
  state.objects.push(plug);
  state.hazard={type:'avalanche',phase:'warn',lane,plugId:plug.id,source,
   startedAt:state.time,activeAt:plug.avalancheAt};
  pushEvent(state,{type:'hazard',hazard:'avalanche',stage:'warning',name:def.name,lane,
   x:plug.x,y:plug.y,until:plug.avalancheAt,plugId:plug.id,plugHp:plug.hp,blurb:def.blurb});
  return true;
 }
 return false;
}

function stopAvalanche(state,plug){
 const points=200;
 state.score+=points;
 if(state.hazard?.type==='avalanche')state.hazard=null;
 pushEvent(state,{type:'avalancheStopped',x:plug.x,y:plug.y,lane:plug.lane,points});
 return points;
}

function crashAvalanche(state,hazard){
 const def=HAZARDS.avalanche;
 const x=laneX(hazard.lane);
 for(const object of [...state.objects]){
  if(object.dead)continue;
  if(object.kind==='plug'&&object.lane===hazard.lane)object.dead=true;
  else if(object.kind==='crate'&&(object.depth==null?Math.abs(object.x-x)<40:Math.abs(object.x-groundPoint(x,object.depth,0).x)<40*object.radius/CRATE.radius))popCrate(state,object,{source:'avalanche'});
  else if(object.kind==='bomb'&&Math.abs(object.x-x)<40)detonateBomb(state,object,{intercepted:false});
 }
 for(const enemy of [...state.enemies]){
  if(enemy.dead)continue;
  if(enemy.depth==null?Math.abs(enemy.x-x)<=36:enemy.lane===hazard.lane)killEnemy(state,enemy,{source:'avalanche',frozen:enemy.frozenUntil>state.time});
 }
 pushEvent(state,{type:'avalanche',x,y:STOP_Y,lane:hazard.lane,damage:def.damage});
 state.hazard=null;
 damageCover(state,def.damage,{source:'avalanche'});
}

function advanceHazards(state){
 const now=state.time;
 const hazard=state.hazard;
 if(hazard){
  if(hazard.type==='blizzard'){
   if(hazard.phase==='warn'&&now>=hazard.activeAt){
    hazard.phase='active';
    pushEvent(state,{type:'hazard',hazard:'blizzard',stage:'active',name:HAZARDS.blizzard.name,
     until:hazard.endsAt,wind:hazard.wind,blurb:HAZARDS.blizzard.blurb});
   } else if(hazard.phase==='active'&&now>=hazard.endsAt){
    pushEvent(state,{type:'hazard',hazard:'blizzard',stage:'over',name:HAZARDS.blizzard.name});
    state.hazard=null;
   }
  } else if(hazard.type==='avalanche'&&now>=hazard.activeAt){
   crashAvalanche(state,hazard);
  }
  return;
 }
 for(const type of state.config.hazards){
  const due=state.hazardAt[type];
  if(due===undefined||now<due)continue;
  if(triggerHazard(state,type,{source:'schedule'})){
   state.hazardAt[type]=now+randRange(state.random,HAZARDS[type].everyMs);
  }
  break;
 }
}

function advanceObjects(state,dt){
 const now=state.time;
 for(const object of state.objects){
  if(object.dead)continue;
  if(object.kind==='bomb'){
   const p=clamp((now-object.dropAt)/object.fallMs,0,1);
   object.x=object.startX+(object.targetX-object.startX)*p;
   object.y=object.startY+(object.targetY-object.startY)*p;
   if(p>=1)detonateBomb(state,object,{intercepted:false});
  } else if(object.kind==='bolt'){
   if(now<object.launchAt){
    object.y=object.startY+Math.sin((now-object.dropAt)/120)*2;
   } else {
    const p=clamp((now-object.launchAt)/object.travelMs,0,1);
    object.x=object.startX+(object.targetX-object.startX)*p;
    object.y=object.startY+(object.targetY-object.startY)*p;
    if(p>=1){
     object.dead=true;
     pushEvent(state,{type:'impact',kind:'bolt',x:object.x,y:object.y,damage:object.damage});
     damageCover(state,object.damage,{source:'bolt'});
    }
   }
  } else if(object.kind==='crate'){
   // A parachute supply drifts down to its spot before the fuse starts.
   if(object.dropMs&&object.landAt>now){
    const t=clamp((now-(object.landAt-object.dropMs))/object.dropMs,0,1);
    object.y=object.dropFrom+(object.dropTo-object.dropFrom)*(t*t*(3-2*t));
    object.falling=true;
   } else if(object.falling){
    object.y=object.dropTo;object.falling=false;
   }
   if(object.expiresAt&&now>=object.expiresAt){
    object.dead=true;
    pushEvent(state,object.supply
     ?{type:'supplyLost',reason:'expired',supply:object.supply,x:object.x,y:object.y}
     :{type:'crateLost',x:object.x,y:object.y});
   }
  } else if(object.kind==='bonus'){
   object.x+=object.direction*object.speed*dt/1000;
   object.y=object.baseY+Math.sin(now/700+object.phase)*8;
   if(object.x<10||object.x>FIELD.width-10||now>=object.expiresAt){
    object.dead=true;
    pushEvent(state,{type:'bonusLost',x:object.x,y:object.y,name:object.name});
   }
  }
 }
 if(state.objects.some(object=>object.dead))state.objects=state.objects.filter(object=>!object.dead);
 if(state.enemies.some(enemy=>enemy.dead))state.enemies=state.enemies.filter(enemy=>!enemy.dead);
}

const walkerStop=enemy=>enemy.def.kind==='bomber'?STOP_Y-22:enemy.kind==='boss'?STOP_Y-18:STOP_Y;

export function advanceEnemy(state,enemy,dt){
 if(state.version>=5)return advanceEnemyV5(state,enemy,dt);
 if(state.version>=4)return advanceEnemyV4(state,enemy,dt);
 const now=state.time;
 if(enemy.frozenUntil>now){
  enemy.state='frozen';
  return;
 }
 if(enemy.state==='frozen')enemy.state='approach';
 const kind=enemy.def.kind;
 if(kind==='meteor'){
  advanceMeteor(state,enemy);
  return;
 }
 if(enemy.depth!=null)moveGround(state,enemy,dt);
 else if(kind==='saucer'||kind==='drone')moveFlyer(state,enemy,dt);
 else if(kind==='sniper')moveSniper(state,enemy,dt);
 else moveWalker(state,enemy,dt);
 if(enemy.kind==='boss')advanceBoss(state,enemy);
 else if(kind==='bomber')advanceBomber(state,enemy);
 else if(kind==='sniper')advanceSniper(state,enemy);
 else if(kind==='saucer')advanceSaucer(state,enemy);
 else if(kind==='drone')advanceDrone(state,enemy);
 else advanceWalkerAttack(state,enemy);
}

function advanceMeteor(state,enemy){
 const p=clamp((state.time-enemy.dropAt)/enemy.dropMs,0,1);
 enemy.x=laneX(enemy.lane);
 enemy.y=enemy.dropFrom+(enemy.dropTo-enemy.dropFrom)*p;
 if(p<1)return;
 enemy.dead=true;
 pushEvent(state,{type:'meteorImpact',x:enemy.x,y:enemy.y,damage:enemy.damage});
 damageCover(state,enemy.damage,{source:'meteor'});
}

function moveGround(state,enemy,dt){
 if(enemy.state==='windup'||enemy.state==='arming')return;
 const slow=state.hazard?.type==='blizzard'&&state.hazard.phase==='active'?HAZARDS.blizzard.slow:1;
 // Retain the original time to contact. In perspective, constant world
 // velocity covers more screen space near the camera.
 const distance=walkerStop(enemy)+enemy.def.radius;
 const travel=Math.min(enemy.standDepth??1,(enemy.travel||0)+enemy.speed*slow*dt/1000/distance);
 enemy.travel=travel;
 const depth=travel/(1+(1-travel)*.7);
 const sway=Math.sin((state.time+enemy.bobPhase*700)/540)*5;
 Object.assign(enemy,groundPoint(laneX(enemy.lane)+sway,depth,enemy.def.radius));
}

function moveWalker(state,enemy,dt){
 if(enemy.state==='windup'||enemy.state==='arming')return;
 const stop=walkerStop(enemy);
 if(enemy.y>=stop)return;
 const slow=state.hazard?.type==='blizzard'&&state.hazard.phase==='active'?HAZARDS.blizzard.slow:1;
 enemy.y=Math.min(stop,enemy.y+enemy.speed*slow*dt/1000);
 enemy.x=clamp(laneX(enemy.lane)+Math.sin((state.time+enemy.bobPhase*700)/540)*5,12,FIELD.width-12);
}

function moveSniper(state,enemy,dt){
 if(enemy.state==='windup')return;
 if(enemy.y<enemy.standY)enemy.y=Math.min(enemy.standY,enemy.y+enemy.speed*dt/1000);
 enemy.x=clamp(laneX(enemy.lane)+Math.sin((state.time+enemy.bobPhase*700)/700)*4,12,FIELD.width-12);
}

function moveFlyer(state,enemy,dt){
 const margin=30;
 enemy.x+=enemy.direction*enemy.speed*dt/1000;
 if(enemy.x>FIELD.width-margin){enemy.x=FIELD.width-margin;enemy.direction=-1;}
 if(enemy.x<margin){enemy.x=margin;enemy.direction=1;}
 const t=state.time/1000;
 const bob=Math.sin(t*1.7+enemy.bobPhase)*9;
 const weave=enemy.def.kind==='drone'?Math.sin(t*2.6+enemy.bobPhase)*7:0;
 enemy.y=clamp(enemy.altitude+bob+weave,48,state.version>=3?HORIZON-enemy.radius:STOP_Y-60);
}

function advanceWalkerAttack(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  const attack=enemy.pendingAttack;
  enemy.pendingAttack=null;
  enemy.state='approach';
  const damage=attack?.damage??enemy.damage;
  enemy.nextAttackAt=now+Math.max(900,(enemy.def.intervalMs||2400)*.85);
  pushEvent(state,{type:'strike',enemyId:enemy.id,x:enemy.x,y:enemy.y,damage,name:enemy.name});
  damageCover(state,damage,{source:enemy.type});
  return;
 }
 if(enemy.depth!=null?enemy.depth<1:enemy.y<STOP_Y-1)return;
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+520+state.random()*420;
 if(now<enemy.nextAttackAt)return;
 enemy.state='windup';
 enemy.strikeAt=now+(enemy.def.windupMs||900);
 enemy.pendingAttack={damage:enemy.damage};
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:enemy.def.kind,x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name,damage:enemy.damage});
}

function advanceBomber(state,enemy){
 const now=state.time;
 if(enemy.state==='arming'){
  if(now<enemy.armingUntil)return;
  enemy.dead=true;
  pushEvent(state,{type:'bomberBlast',x:enemy.x,y:enemy.y,damage:enemy.damage});
  damageCover(state,enemy.damage,{source:'bomber'});
  return;
 }
 if(enemy.y+enemy.radius*1.4>=STOP_Y-10){
  enemy.state='arming';
  enemy.armingUntil=now+(enemy.def.fuseMs||520);
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'bomber',x:enemy.x,y:enemy.y,
   until:enemy.armingUntil,name:enemy.name,damage:enemy.damage});
 }
}

function advanceSniper(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  enemy.state='aiming';
  enemy.pendingAttack=null;
  enemy.nextAttackAt=now+(enemy.def.intervalMs||4800);
  pushEvent(state,{type:'strike',enemyId:enemy.id,x:enemy.x,y:enemy.y,damage:enemy.damage,
   name:enemy.name,sniper:true});
  damageCover(state,enemy.damage,{source:'sniper'});
  return;
 }
 if(enemy.depth!=null?enemy.travel<enemy.standDepth:enemy.y<enemy.standY-1)return;
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+800+state.random()*600;
 if(now<enemy.nextAttackAt)return;
 enemy.state='windup';
 enemy.strikeAt=now+(enemy.def.windupMs||1700);
 enemy.pendingAttack={damage:enemy.damage};
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'sniper',x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name,damage:enemy.damage});
}

function advanceSaucer(state,enemy){
 const now=state.time;
 if(now<enemy.nextAttackAt)return;
 if(enemy.x<28||enemy.x>FIELD.width-28)return;
 spawnBomb(state,{x:enemy.x,y:enemy.y+enemy.radius*.55,targetX:laneX(enemy.lane)+(state.random()-.5)*30,
  fallMs:enemy.def.bombMs||3400,damage:enemy.damage});
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'saucer',x:enemy.x,y:enemy.y,
  until:now+260,name:enemy.name});
 enemy.nextAttackAt=now+(enemy.def.intervalMs||4300);
}

function advanceDrone(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  enemy.state='approach';
  enemy.nextAttackAt=now+(enemy.def.intervalMs||3900);
  return;
 }
 if(now<enemy.nextAttackAt)return;
 if(enemy.x<28||enemy.x>FIELD.width-28)return;
 const windup=enemy.def.windupMs||1000;
 const count=enemy.def.volley||2;
 for(let i=0;i<count;i++){
  spawnBolt(state,{x:enemy.x,y:enemy.y+enemy.radius*.6,
   targetX:laneX(Math.floor(state.random()*LANES.length)),windupMs:windup+i*150,travelMs:640,source:'drone'});
 }
 enemy.state='windup';
 enemy.strikeAt=now+windup;
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'drone',x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name});
}

// ---------------------------------------------------------------------------
// Rules v4 enemy behaviour. Every role still walks the same perspective ground
// field (groundPoint), but each one stops, sidesteps, flanks, shoots or rushes
// on its own terms instead of marching straight down a single lane.
function advanceEnemyV4(state,enemy,dt){
 const now=state.time;
 if(enemy.frozenUntil>now){enemy.state='frozen';return;}
 if(enemy.state==='frozen')enemy.state='approach';
 const kind=enemy.def.kind,role=enemy.role;
 if(kind==='meteor'){advanceMeteor(state,enemy);return;}
 if(enemy.kind==='boss'){
  if(enemy.depth!=null)moveGroundV4(state,enemy,dt);
  else moveFlyer(state,enemy,dt);
  advanceBoss(state,enemy);
  return;
 }
 if(role==='saucer'||role==='drone')moveFlyer(state,enemy,dt);
 else moveGroundV4(state,enemy,dt);
 if(role==='bomber')advanceBomberV4(state,enemy);
 else if(role==='sniper')advanceSniperV4(state,enemy);
 else if(role==='saucer')advanceSaucerV4(state,enemy);
 else if(role==='drone')advanceDrone(state,enemy);
 else if(role==='guard'||role==='brute')advanceHeavyV4(state,enemy);
 else advanceWalkerAttackV4(state,enemy);
}

function moveGroundV4(state,enemy,dt){
 if(enemy.state==='windup'||enemy.state==='arming'||enemy.state==='guard')return;
 const now=state.time;
 // Keep the spawn lane authoritative if something moves an enemy directly.
 if(enemy.lane!==clamp(Math.round(enemy.laneFloat),0,LANES.length-1)){
  enemy.laneFloat=enemy.lane;enemy.laneGoal=enemy.lane;
 }
 // Flankers pick a neighbouring lane and step across it while they advance.
 if(enemy.nextLaneAt&&now>=enemy.nextLaneAt){
  if(enemy.role==='flanker'&&(enemy.travel||0)<.8){
   const step=state.random()<.5?-1:1;
   const goal=clamp(Math.round(enemy.laneFloat)+step,0,LANES.length-1);
   enemy.laneGoal=Math.abs(goal-enemy.laneFloat)<.5?clamp(Math.round(enemy.laneFloat)-step,0,LANES.length-1):goal;
   enemy.nextLaneAt=now+1100+state.random()*1100;
  } else {
   enemy.laneGoal=enemy.lane;
   enemy.nextLaneAt=now+(enemy.role==='flanker'?700:1400)+state.random()*1600;
  }
 }
 const lateral=enemy.role==='flanker'?1.8:.5;
 const gap=enemy.laneGoal-enemy.laneFloat;
 if(gap)enemy.laneFloat+=Math.sign(gap)*Math.min(Math.abs(gap),lateral*dt/1000);
 enemy.lane=clamp(Math.round(enemy.laneFloat),0,LANES.length-1);
 const slow=state.hazard?.type==='blizzard'&&state.hazard.phase==='active'?HAZARDS.blizzard.slow:1;
 const distance=walkerStop(enemy)+enemy.def.radius;
 const rushing=enemy.rushingUntil&&now<enemy.rushingUntil;
 if(enemy.retreatUntil&&now<enemy.retreatUntil){
  const floor=Math.max(.1,(enemy.stopDepth??1)-.2);
  enemy.travel=Math.max(floor,(enemy.travel||0)-96*dt/1000/distance);
 } else {
  const limit=Math.max(.2,rushing?1:enemy.stopDepth??1);
  const pace=enemy.speed*enemy.speedJitter*(rushing?1.55:1)*slow;
  enemy.travel=Math.max(enemy.travel||0,Math.min(limit,(enemy.travel||0)+pace*dt/1000/distance));
 }
 const depth=enemy.travel/(1+(1-enemy.travel)*.7);
 const sway=Math.sin((now+enemy.bobPhase*700)/540)*(enemy.role==='flanker'?2.5:5);
 Object.assign(enemy,groundPoint(lanePosition(enemy.laneFloat)+sway,depth,enemy.def.radius));
}

// Starts a telegraphed strike and pulls one nearby ally into the same beat.
function windupV4(state,enemy,damage,windupMs,kind){
 const now=state.time;
 enemy.state='windup';
 enemy.strikeAt=now+windupMs;
 enemy.pendingAttack={damage};
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind,x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name,damage});
 for(const ally of state.enemies){
  if(ally===enemy||ally.dead||ally.kind!=='enemy')continue;
  if(ally.state==='windup'||ally.state==='frozen'||ally.state==='arming'||ally.state==='guard')continue;
  if(!['walker','flanker','guard','brute'].includes(ally.role))continue;
  if(Math.abs(ally.x-enemy.x)>96||Math.abs(ally.y-enemy.y)>74)continue;
  if((ally.travel??0)<(ally.stopDepth??1)-.05)continue;
  if(ally.nextAttackAt&&ally.nextAttackAt<enemy.strikeAt)continue;
  ally.nextAttackAt=enemy.strikeAt+60;
  pushEvent(state,{type:'coordinate',enemyId:ally.id,x:ally.x,y:ally.y});
  break;
 }
}

function resolveStrikeV4(state,enemy){
 const now=state.time,attack=enemy.pendingAttack;
 enemy.pendingAttack=null;
 enemy.state='approach';
 const damage=attack?.damage??enemy.damage;
 enemy.nextAttackAt=now+Math.max(900,(enemy.def.intervalMs||2400)*.85);
 pushEvent(state,{type:'strike',enemyId:enemy.id,x:enemy.x,y:enemy.y,damage,name:enemy.name});
 damageCover(state,damage,{source:enemy.type});
}

function advanceWalkerAttackV4(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  resolveStrikeV4(state,enemy);
  return;
 }
 if((enemy.travel??0)<(enemy.stopDepth??1)-.01)return;
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+420+state.random()*480;
 if(now<enemy.nextAttackAt)return;
 windupV4(state,enemy,enemy.damage,enemy.def.windupMs||900,'walker');
}

// Armoured guards brace behind the barricade line and brutes slam from range
// (and rush once wounded) instead of only attacking from the front.
function advanceHeavyV4(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  resolveStrikeV4(state,enemy);
  return;
 }
 if(enemy.state==='guard'){
  if(now<enemy.guardUntil)return;
  enemy.state='approach';
  enemy.guardUntil=0;
 }
 if((enemy.travel??0)<(enemy.stopDepth??1)-.01)return;
 if(enemy.role==='guard'&&!enemy.guarded){
  enemy.guarded=true;
  enemy.state='guard';
  enemy.guardUntil=now+900+state.random()*600;
  enemy.nextAttackAt=enemy.guardUntil+260+state.random()*260;
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'armoured',x:enemy.x,y:enemy.y,
   until:enemy.guardUntil,name:enemy.name,damage:0});
  return;
 }
 if(enemy.role==='brute'&&!enemy.charged&&enemy.hp<enemy.maxHp*.65){
  enemy.charged=true;
  enemy.rushingUntil=now+2800;
  enemy.nextAttackAt=Math.max(enemy.nextAttackAt||0,now+420);
  pushEvent(state,{type:'charge',enemyId:enemy.id,x:enemy.x,y:enemy.y});
 }
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+620+state.random()*520;
 if(now<enemy.nextAttackAt)return;
 windupV4(state,enemy,enemy.damage,enemy.def.windupMs||1100,enemy.role);
}

// ---------------------------------------------------------------------------
// Rules v5 ground combat. Every crawler keeps walking its own path but throws
// snowballs at the barricade from its own staked depth, on its own tempo, and
// every throw is a real projectile the player can see and shoot down. A shared
// gate spaces the throws out so they arrive staggered instead of as a wall.
function advanceEnemyV5(state,enemy,dt){
 const now=state.time;
 if(enemy.frozenUntil>now){enemy.state='frozen';return;}
 if(enemy.state==='frozen')enemy.state='approach';
 const kind=enemy.def.kind,role=enemy.role;
 if(kind==='meteor'){advanceMeteor(state,enemy);return;}
 if(enemy.kind==='boss'){
  if(enemy.depth!=null)moveGroundV4(state,enemy,dt);
  else moveFlyer(state,enemy,dt);
  advanceBoss(state,enemy);
  return;
 }
 if(role==='saucer'||role==='drone'){
  moveFlyer(state,enemy,dt);
  if(role==='saucer')advanceSaucerV4(state,enemy);else advanceDrone(state,enemy);
  return;
 }
 moveGroundV4(state,enemy,dt);
 if(role==='bomber')advanceBomberV4(state,enemy);
 else if(role==='sniper')advanceSniperV4(state,enemy);
 else advanceThrowV5(state,enemy);
}

function throwNextAt(state,spec){
 return state.time+spec.interval[0]+state.random()*(spec.interval[1]-spec.interval[0]);
}

// Braking guards and rushing brutes keep their own beats; their attack is a
// thrown boulder rather than a contact slam, so it can be seen and stopped.
function advanceThrowV5(state,enemy){
 const now=state.time;
 const spec=THROWERS[enemy.type]||THROWERS.spider;
 const reach=enemy.stopDepth??1;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  enemy.state='approach';
  const attack=enemy.pendingAttack||{};
  enemy.pendingAttack=null;
  enemy.nextAttackAt=throwNextAt(state,spec);
  if(attack.melee){
   damageCover(state,attack.damage||enemy.damage,{source:enemy.type,x:enemy.x,y:enemy.y});
   return;
  }
  // Like the classic raiders, crawlers get more accurate as they close in: a
  // throw from the woods often sails wide, one from the wall rarely does.
  const accuracy=clamp(.62+Math.max(0,(enemy.travel??0)-spec.from)*.55,.4,.94);
  const miss=state.random()>=accuracy;
  const drift=(state.random()-.5)*1.6;
  const lane=clamp(Math.round((enemy.laneFloat??enemy.lane)+drift),0,LANES.length-1);
  const wide=state.random()<.5?-16:FIELD.width+16;
  spawnBolt(state,{x:enemy.x,y:enemy.y+enemy.radius*.35,
   targetX:miss?wide:laneX(lane)+(state.random()-.5)*spec.spread,
   windupMs:0,travelMs:spec.travelMs,damage:miss?0:enemy.damage,source:enemy.type});
  pushEvent(state,{type:'throwFire',miss,enemyId:enemy.id,x:enemy.x,y:enemy.y,kind:enemy.type,name:enemy.name});
  state.nextThrowAt=now+THROW_GAP[0]+state.random()*(THROW_GAP[1]-THROW_GAP[0]);
  return;
 }
 if(enemy.state==='guard'){
  if(now<enemy.guardUntil)return;
  enemy.state='approach';enemy.guardUntil=0;
 }
 if((enemy.travel??0)<spec.from-.001)return;
 if(enemy.role==='brute'&&!enemy.charged&&enemy.hp<enemy.maxHp*.65){
  enemy.charged=true;enemy.rushingUntil=now+2800;enemy.nextAttackAt=Math.max(enemy.nextAttackAt||0,now+420);
  pushEvent(state,{type:'charge',enemyId:enemy.id,x:enemy.x,y:enemy.y});
 }
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+spec.wait+state.random()*spec.wait;
 if(now<enemy.nextAttackAt)return;
 // A crawler that has actually reached the wall stops throwing and claws at
 // the barricade instead, with a short telegraphed swing.
 if((enemy.travel??0)>=reach-.01){
  enemy.state='windup';
  enemy.strikeAt=now+spec.windup*.6;
  enemy.pendingAttack={damage:enemy.damage,melee:true};
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'claw',x:enemy.x,y:enemy.y,
   until:enemy.strikeAt,name:enemy.name,damage:enemy.damage});
  return;
 }
 if(enemy.role==='guard'&&!enemy.guarded){
  enemy.guarded=true;enemy.state='guard';enemy.guardUntil=now+900+state.random()*600;
  enemy.nextAttackAt=enemy.guardUntil+spec.interval[0]*.6;
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'armoured',x:enemy.x,y:enemy.y,
   until:enemy.guardUntil,name:enemy.name,damage:0});
  return;
 }
 if(state.nextThrowAt&&now<state.nextThrowAt)return;
 enemy.state='windup';
 enemy.strikeAt=now+spec.windup;
 enemy.pendingAttack={damage:enemy.damage};
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'throw',x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name,damage:enemy.damage});
}

function advanceBomberV4(state,enemy){
 const now=state.time;
 if(enemy.state==='arming'){
  if(now<enemy.armingUntil)return;
  enemy.dead=true;
  pushEvent(state,{type:'bomberBlast',x:enemy.x,y:enemy.y,damage:enemy.damage});
  damageCover(state,enemy.damage,{source:'bomber'});
  return;
 }
 if((enemy.travel??0)>=enemy.stopDepth-.01){
  enemy.state='arming';
  enemy.armingUntil=now+(enemy.def.fuseMs||520);
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'bomber',x:enemy.x,y:enemy.y,
   until:enemy.armingUntil,name:enemy.name,damage:enemy.damage});
 }
}

// Snipers stop at their own standoff depth, wait out a long telegraphed
// windup, fire a bolt the player can intercept, then step back.
function advanceSniperV4(state,enemy){
 const now=state.time;
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  enemy.state='approach';
  enemy.pendingAttack=null;
  enemy.nextAttackAt=now+(enemy.def.intervalMs||4800);
  const lane=Math.floor(state.random()*LANES.length);
  spawnBolt(state,{x:enemy.x,y:enemy.y+enemy.radius*.4,targetX:laneX(lane),windupMs:0,travelMs:720});
  enemy.retreatUntil=now+900;
  pushEvent(state,{type:'boltFire',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:enemy.name});
  return;
 }
 if((enemy.travel??0)<enemy.stopDepth-.01)return;
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+900+state.random()*700;
 if(now<enemy.nextAttackAt)return;
 enemy.state='windup';
 enemy.strikeAt=now+(enemy.def.windupMs||1500);
 enemy.pendingAttack={damage:enemy.damage};
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'sniper',x:enemy.x,y:enemy.y,
  until:enemy.strikeAt,name:enemy.name,damage:enemy.damage});
}

function advanceSaucerV4(state,enemy){
 const now=state.time;
 if(now<enemy.nextAttackAt)return;
 if(enemy.x<28||enemy.x>FIELD.width-28)return;
 const lane=Math.round((enemy.x-44)/68);
 spawnBomb(state,{x:enemy.x,y:enemy.y+enemy.radius*.55,targetX:laneX(lane)+(state.random()-.5)*30,
  fallMs:enemy.def.bombMs||3400,damage:enemy.damage});
 pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'saucer',x:enemy.x,y:enemy.y,
  until:now+260,name:enemy.name});
 enemy.nextAttackAt=now+(enemy.def.intervalMs||4300);
}

function advanceBoss(state,enemy){
 const now=state.time;
 const def=enemy.def;
 const phases=def.phases;
 while(enemy.phaseIndex<phases.length-1&&enemy.hp/enemy.maxHp<=phases[enemy.phaseIndex+1].at){
  enemy.phaseIndex+=1;
  const phase=phases[enemy.phaseIndex];
  const regen=state.version>=2&&enemy.type==='storm_hydra' ? .65 : 1;
  const armour=Math.round(phase.armour*enemy.armourScale*regen);
  enemy.armour=Math.max(enemy.armour,armour);
  enemy.maxArmour=Math.max(enemy.maxArmour,enemy.armour);
  enemy.speed=phase.speed;
  enemy.attackIndex=0;
  enemy.nextAttackAt=now+900;
  enemy.state='approach';
  enemy.pendingAttack=null;
  pushEvent(state,{type:'bossPhase',enemyId:enemy.id,x:enemy.x,y:enemy.y,name:def.name,phase:enemy.phaseIndex+1});
 }
 if(enemy.state==='windup'){
  if(now<enemy.strikeAt)return;
  const attack=enemy.pendingAttack;
  enemy.pendingAttack=null;
  enemy.state='approach';
  if(attack){
   const damage=attack.damage??1;
   pushEvent(state,{type:'strike',enemyId:enemy.id,x:enemy.x,y:enemy.y,damage,name:def.name,boss:true});
   damageCover(state,damage,{source:'boss'});
  }
  return;
 }
 if(!enemy.nextAttackAt)enemy.nextAttackAt=now+1500;
 if(now<enemy.nextAttackAt)return;
 const phase=phases[enemy.phaseIndex];
 const attack=phase.attacks[enemy.attackIndex%phase.attacks.length];
 enemy.attackIndex+=1;
 // Leave a recovery window between late-game attacks on touch screens. Rules
 // v4 fights keep the boss on a tighter beat so every phase asks for a decision.
 const tempo=state.version>=4?.84:1;
 enemy.nextAttackAt=now+Math.round(phase.intervalMs*tempo)+(state.version>=2&&state.level>=15?420:0);
 executeBossAttack(state,enemy,attack);
}

function executeBossAttack(state,enemy,attack){
 const now=state.time;
 if(attack.type==='summon'){
  const count=Math.max(1,attack.count||1);
  for(let i=0;i<count;i++)spawnEnemy(state,attack.enemy||'spider',Math.floor(state.random()*LANES.length));
  pushEvent(state,{type:'summon',enemyId:enemy.id,x:enemy.x,y:enemy.y,spawn:attack.enemy||'spider',count});
 } else if(attack.type==='strike'){
  enemy.state='windup';
  enemy.strikeAt=now+(attack.windupMs||1000);
  enemy.pendingAttack={damage:attack.damage??1};
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'boss',x:enemy.x,y:enemy.y,
   until:enemy.strikeAt,name:enemy.name,damage:attack.damage??1});
 } else if(attack.type==='bombs'){
  const count=Math.max(1,attack.count||1);
  for(let i=0;i<count;i++){
   spawnBomb(state,{x:enemy.x+(state.random()-.5)*90,y:enemy.y,targetX:laneX(Math.floor(state.random()*LANES.length)),
    fallMs:(attack.fallMs||2600)+i*220,damage:1});
  }
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'saucer',x:enemy.x,y:enemy.y,until:now+240,name:enemy.name});
 } else if(attack.type==='volley'){
  const count=Math.max(1,attack.count||1);
  const windup=attack.windupMs||900;
  for(let i=0;i<count;i++){
   spawnBolt(state,{x:enemy.x,y:enemy.y+enemy.radius*.5,targetX:laneX(Math.floor(state.random()*LANES.length)),
    windupMs:windup+i*150,travelMs:640,source:'boss'});
  }
  pushEvent(state,{type:'enemyWindup',enemyId:enemy.id,kind:'drone',x:enemy.x,y:enemy.y,
   until:now+windup,name:enemy.name});
 } else if(attack.type==='meteor'){
  const count=Math.max(1,attack.count||1);
  for(let i=0;i<count;i++){
   spawnEnemy(state,'meteor',Math.floor(state.random()*LANES.length),{delay:i*430});
  }
  pushEvent(state,{type:'summon',enemyId:enemy.id,x:enemy.x,y:enemy.y,spawn:'meteor',count});
 } else if(attack.type==='hazard'){
  triggerHazard(state,attack.hazard,{source:'boss'});
 }
}

// Limited-ammo weapons restock a little at the start of every wave so a run
// never stalls with an empty barrel and no way to earn rounds back. How much
// each weapon gets is data (WEAPONS[id].waveResupply).
function waveResupply(state){
 const def=state.weaponDef,ws=state.weaponState,amount=def.waveResupply||0;
 if(state.version>=2&&state.inventory.rifle&&def.id!=='rifle'){
  const rifle=state.inventory.rifle;
  rifle.reserve=Math.min(WEAPONS.rifle.reserve,rifle.reserve+WEAPONS.rifle.waveResupply);
 }
 if(state.version>=2&&state.inventory.cryo&&def.id!=='cryo'){
  state.inventory.cryo.charges=WEAPONS.cryo.charges;
 }
 if(amount<=0)return;
 if(def.kind==='rounds'){
  const before=ws.reserve;
  ws.reserve=Math.min(def.reserve,ws.reserve+amount);
  if(ws.reserve>before)pushEvent(state,{type:'resupply',kind:'rounds',amount:ws.reserve-before});
 } else if(def.kind==='freeze'){
  const before=ws.charges;
  ws.charges=Math.min(def.charges,ws.charges+amount);
  if(ws.charges>before)pushEvent(state,{type:'resupply',kind:'freeze',amount:ws.charges-before});
 } else if(ws.charges<1){
  ws.charges=1;
  pushEvent(state,{type:'resupply',kind:def.kind,amount:1});
 }
}

function startWave(state){
 const index=state.waveIndex+1;
 const wave=state.config.endless?buildWave(state.level,index,state.random,state.config):state.waves[index];
 if(!wave){finishRun(state,'victory');return;}
 if(state.config.endless&&index>0){
  state.config.speed=Math.min(2.4,state.config.speed+.035);
  state.config.spawnGapMs=Math.max(320,state.config.spawnGapMs-10);
 }
 state.waveIndex=index;
 state.wave=wave;
 waveResupply(state);
 state.waveActive=true;
 state.waveStartedAt=state.time;
 state.waveQueue=wave.enemies
  .map(entry=>({type:entry.type,lane:entry.lane,spawnAt:state.time+entry.at,boss:entry.type==='boss'}))
  .sort((a,b)=>a.spawnAt-b.spawnAt);
 state.nextWaveAt=Infinity;
 pushEvent(state,{type:'waveStart',wave:index+1,total:state.config.waveCount??null,boss:!!wave.boss,
  bossName:wave.bossDef?.name||null,size:wave.enemies.length});
}

// A friends objective keeps the level open after the last wave until enough
// moving friend bubbles have been hit.
function objectiveMet(state){
 const goal=state.objective;
 if(!goal||goal.kind!=='friends')return true;
 return (state.counters.bonus||0)>=goal.friends;
}

function advanceWaves(state){
 const now=state.time;
 const lastWave=!state.config.endless&&state.waveIndex+1>=(state.config.waveCount??0);
 if(state.waveActive){
  while(state.waveQueue.length&&state.waveQueue[0].spawnAt<=now){
   const entry=state.waveQueue.shift();
   if(entry.boss)spawnBoss(state,entry.lane);
   else spawnEnemy(state,entry.type,entry.lane);
  }
  const waiting=state.enemies.some(enemy=>!enemy.dead&&enemy.type!=='meteor');
  if(!state.waveQueue.length&&!waiting){
   state.waveActive=false;
   state.wavesCleared+=1;
   state.counters.waves=state.wavesCleared;
   if(state.config.tier>=3&&state.cover<BARRICADE_MAX){
    state.cover+=1;
    pushEvent(state,{type:'repair',amount:1});
   }
   const bonus=40+20*Math.min(10,state.waveIndex);
   state.score+=bonus;
   pushEvent(state,{type:'waveClear',wave:state.waveIndex+1,bonus});
   if(lastWave){
    if(objectiveMet(state)){
     finishRun(state,'victory');
     return;
    }
    // Hold the finale open while the remaining friend bubbles are still due.
    state.nextWaveAt=now+1500;
    pushEvent(state,{type:'finale',need:(state.objective?.friends||0)-(state.counters.bonus||0)});
    return;
   }
   state.nextWaveAt=now+(state.config.endless?3000:1500);
  }
  return;
 }
 if(lastWave){
  if(objectiveMet(state)){finishRun(state,'victory');return;}
  return;
 }
 if(now<state.nextWaveAt)return;
 startWave(state);
}

// Meteors are an occasional pressure tax: one at a time, spaced widely enough
// that a limited-ammo weapon can still answer it and the wave in front of it.
function advanceMeteors(state){
 const config=state.config;
 if(!config.meteors)return;
 if(state.time<state.nextMeteorAt)return;
 const active=state.enemies.filter(enemy=>enemy.kind==='enemy'&&enemy.type==='meteor'&&!enemy.dead).length;
 if(active<1)spawnEnemy(state,'meteor',Math.floor(state.random()*LANES.length),{delay:1400});
 const every=Math.max(6200,11500-config.meteors*1100);
 state.nextMeteorAt=state.time+every*(.8+state.random()*.5);
}

function advanceRewards(state){
 const now=state.time;
 if(state.version>=6){advanceSupplies(state);maintainFriends(state);return;}
 if(state.cratesLeft>0&&now>=state.nextCrateAt)spawnCrate(state);
 if(state.version>=5){maintainFriends(state);return;}
 if(state.version>=4){
  // Bubbles are part of the fight: one is always around, and a friends
  // objective keeps two in the air until the target count is reached.
  const goal=state.objective;
  const need=goal?.kind==='friends'&&(state.counters.bonus||0)<goal.friends;
  const limit=need?2:1;
  const live=state.objects.filter(object=>object.kind==='bonus'&&!object.dead).length;
  if(now>=state.nextBonusAt&&live<limit){
   spawnBonus(state);
   const every=Math.max(2600,state.config.bubbles||BONUS.v4.everyMs);
   state.nextBonusAt=now+every*(.85+state.random()*.3);
  }
  return;
 }
 if(state.bonusTargets.length&&now>=state.nextBonusAt){
  spawnBonus(state);
  state.nextBonusAt=now+BONUS.everyMs*(.85+state.random()*.4);
 }
}

function advanceWeapon(state,dt,def=state.weaponDef,ws=state.weaponState){
 const now=state.time;
 if(def.kind==='rounds'){
  if(ws.reloadUntil&&now>=ws.reloadUntil){
   const take=Math.min(def.magazine-ws.magazine,ws.reserve);
   ws.magazine+=take;
   ws.reserve-=take;
   ws.reloadUntil=0;
   pushEvent(state,{type:'reloaded',magazine:ws.magazine,reserve:ws.reserve});
  }
 } else if(def.kind==='rapid'){
  if(ws.overheatedUntil){
   if(now>=ws.overheatedUntil){
    ws.overheatedUntil=0;
    ws.heat=0;
    pushEvent(state,{type:'vented'});
   }
  } else if(ws.heat>0){
   ws.heat=Math.max(0,ws.heat-def.coolPerSecond*dt/1000);
  }
 }
 if(def.trickleMs){
  const dry=def.kind==='rounds'?(ws.magazine+ws.reserve<=0):ws.charges<=0;
  if(dry){
   if(!ws.nextTrickleAt)ws.nextTrickleAt=now+def.trickleMs;
   else if(now>=ws.nextTrickleAt){
    if(def.kind==='rounds')ws.reserve+=1;
    else ws.charges+=1;
    ws.nextTrickleAt=0;
    pushEvent(state,{type:'ammoDrop',kind:def.kind});
   }
  } else ws.nextTrickleAt=0;
 }
}

function advance(state,dt){
 state.time+=dt;
 advanceWeapon(state,dt);
 if(state.version>=2){
  for(const [id,ws] of Object.entries(state.inventory)){
   if(ws!==state.weaponState&&id!=='nuke')advanceWeapon(state,dt,WEAPONS[id],ws);
  }
 }
 advanceHazards(state);
 advanceRewards(state);
 advanceMeteors(state);
 advanceWaves(state);
 if(state.status!=='playing')return;
 for(const enemy of state.enemies){
  if(enemy.dead)continue;
  advanceEnemy(state,enemy,dt);
 }
 advanceProjectiles(state,dt);
 advanceObjects(state,dt);
 if(state.version>=5)advanceFriends(state);
 if(state.status==='playing'&&state.time>=RUN_LIMIT_MS)finishRun(state,canRetreat(state)?'victory':'defeat');
}

export function tick(state,dtMs){
 let remaining=clamp(Number(dtMs)||0,0,60000);
 while(remaining>0&&state.status==='playing'){
  const step=Math.min(remaining,40);
  advance(state,step);
  remaining-=step;
 }
 return state;
}

export function runSummary(state){
 const victory=state.status==='victory';
 const config=state.config;
 let stars=0;
 if(victory){
  if(config.endless){
   const waves=state.wavesCleared;
   stars=waves>=config.starWaves[2]?3:waves>=config.starWaves[1]?2:1;
  } else {
   const thresholds=config.starScores||[0,0];
   stars=state.score>=thresholds[1]?3:state.score>=thresholds[0]?2:1;
  }
 }
 const counters={...state.counters};
 counters.waves=state.wavesCleared;
 counters.won=victory?1:0;
 counters.score=state.score;
 counters.bestScore=state.score;
 counters.streak=state.bestStreak;
 counters.flawless=victory&&state.counters.damageTaken===0?1:0;
 counters.endlessWaves=config.endless?state.wavesCleared:0;
 return {
  id:state.runId, level:state.level, tier:config.tier, tierName:config.tierName, endless:config.endless,
  rules:state.version,
  objective:{kind:state.objective?.kind||'clear',friends:state.objective?.friends||0,
   hit:state.counters.bonus||0,done:objectiveMet(state)},
  weaponStats:state.weaponStats,maxCombo:state.maxCombo,weapon:state.weapon, victory, outcome:state.outcome, retreated:!!state.retreated, stars,
  score:state.score, waves:state.wavesCleared, waveCount:config.waveCount??null,
  durationMs:Math.round(state.time), heartsLeft:state.hearts, coverLeft:state.cover,
  shots:state.shots, hits:state.hits, enemiesDefeated:state.kills,
  accuracy:state.shots?clamp(state.hits/state.shots,0,1):0,
  longestStreak:state.bestStreak, counters, playedAt:state.playedAt,
  // Rules v8: who this verified run knocked out, counted per real player.
  // Version-gated so a v5-v7 replay keeps the exact summary it was recorded
  // with; the submit function reads this to tell the friend and tally rivalry.
  ...(state.version>=8?{knockouts:Object.entries(state.friendKnockouts||{})
   .sort(([left],[right])=>left<right?-1:left>right?1:0)
   .map(([userId,count])=>({userId,count}))}:{}),
  xp:runXp({score:state.score,waves:state.wavesCleared,stars,victory}),
 };
}

export {spawnEnemy,spawnBomb,spawnBolt,spawnCrate,spawnBonus};
