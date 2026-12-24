// Frost Siege catalogue. Weapons, enemies, bosses, hazards, rewards, tiers,
// missions and achievements are described as data so the combat engine, the UI
// and the Supabase functions read from one source of truth.
export const RUN_LIMIT_MS=1800000;
export const FIELD={width:360,height:520};
export const LANES=[44,112,180,248,316];
export const MAX_HEARTS=3;
export const BARRICADE_MAX=6;
// snowPath launches from (width/2, height-108); enemies stop above the sling.
export const SLING_ORIGIN={x:FIELD.width/2,y:FIELD.height-108};
export const STOP_Y=366;
// The valley floor in winter-background starts 45% down the 2:3 image.
// Covering 360x520 crops 10 units at each end. Perspective is measured
// at ground contact, from the far snow line to the front of the barricade.
export const HORIZON=FIELD.width*1.5*.45-(FIELD.width*1.5-FIELD.height)/2;
export const FRONT=STOP_Y+10;
export function groundPoint(x,depth,radius){
 const scale=.48+.52*clamp(depth,0,1);
 const foot=HORIZON+(FRONT-HORIZON)*depth;
 return {x:FIELD.width/2+(x-FIELD.width/2)*scale,y:foot-radius*scale,
  radius:radius*scale,foot,depth};
}
export const laneX=lane=>LANES[Math.abs(Math.floor(lane))%LANES.length];
export function clamp(value,min,max){return Math.max(min,Math.min(max,value));}

export const WEAPONS={
 slingshot:{
  id:'slingshot',name:'Classic Slingshot',short:'Sling',icon:'❄',tint:'#9fe8ff',kind:'charge',
  charge:true,unlimited:true,cooldownMs:140,damageType:'impact',
  damage:{snow:1,ice:2,perfect:3},splash:{snow:0,ice:38,perfect:58},unlockRank:1,
  blurb:'Unlimited snowballs. Hold to charge ice or gold shots with a wider blast.',
  stats:{power:3,speed:2,control:4},
 },
 rifle:{
  id:'rifle',name:'Frost Rifle',short:'Rifle',icon:'➶',tint:'#8fe9ff',kind:'rounds',
  charge:false,unlimited:false,magazine:8,reserve:24,reloadMs:1200,cooldownMs:150,
  damage:2,damageType:'pierce',radiusBoost:1.25,trickleMs:4000,waveResupply:14,unlockRank:2,
  blurb:'Fast, accurate rounds that pierce armour. Reload after eight shots; limited rounds per level.',
  stats:{power:3,speed:5,control:5},
 },
 avalanche:{
  id:'avalanche',name:'Avalanche Cannon',short:'Cannon',icon:'✹',tint:'#ffd98a',kind:'rapid',
  charge:false,unlimited:true,cooldownMs:120,damage:1,damageType:'impact',splash:24,
  heatPerShot:9,coolPerSecond:17,overheatMs:2200,unlockRank:3,
  blurb:'Rapid-fire rounds. Heat builds with every shot and forces a vent when it hits maximum.',
  stats:{power:2,speed:5,control:2},
 },
 // Rules v6: the selectable arsenal is three weapons. Ice Breaker, Cryo
 // Launcher and Frost Nuke are retired from the loadout; their definitions stay
 // so earned weapon stats, achievements and ticketed v1-v5 replays still
 // resolve. Shattering armour and area-freezing now arrive as the Overcharge
 // and Deep Freeze supplies, and the nuke is a crate on the battlefield.
 breaker:{
  id:'breaker',name:'Ice Breaker',short:'Breaker',icon:'✦',tint:'#b8f4ff',kind:'fan',legacy:true,
  charge:false,unlimited:true,cooldownMs:900,damage:2,damageType:'shatter',
  shards:3,spread:12,armourBonus:1.5,unlockRank:3,
  blurb:'Fires three ice shards in a fan. Shatters armour but needs a moment to re-cock.',
  stats:{power:3,speed:2,control:3},
 },
 cryo:{
  id:'cryo',name:'Cryo Launcher',short:'Cryo',icon:'✵',tint:'#a9f7ff',kind:'freeze',legacy:true,
  charge:false,unlimited:false,charges:14,cooldownMs:1280,damage:3,damageType:'frost',
  freezeMs:1600,freezeRadius:98,radiusBoost:1.15,trickleMs:2600,waveResupply:14,unlockRank:5,
  blurb:'Freezes every enemy in the blast, then hits them while they are brittle. Fourteen charges, restocked every wave.',
  stats:{power:3,speed:2,control:4},
 },
 nuke:{
  id:'nuke',name:'Frost Nuke',short:'Nuke',icon:'☄',tint:'#ffe27a',kind:'nuke',legacy:true,
  charge:false,unlimited:false,charges:1,cooldownMs:600,damage:30,bossDamage:14,damageType:'shatter',
  freezeMs:3200,trickleMs:0,waveResupply:0,unlockRank:6,
  blurb:'One battlefield-wide detonation that hits every enemy and destroys supplies. One per run, costs two cover, and bosses shrug off most of it.',
  stats:{power:5,speed:1,control:1},
 },
};
// The selectable loadout, in unlock order.
export const WEAPON_IDS=Object.keys(WEAPONS).filter(id=>!WEAPONS[id].legacy);
// Retired weapons: still resolvable for historical stats and older replays.
export const LEGACY_WEAPON_IDS=Object.keys(WEAPONS).filter(id=>WEAPONS[id].legacy);
export const ALL_WEAPON_IDS=Object.keys(WEAPONS);
export function weaponById(id){return WEAPONS[id]||WEAPONS.slingshot;}


export const ENEMIES={
 spider:{id:'spider',name:'Ice spider',hp:2,speed:17,radius:17,score:25,damage:1,kind:'walker',
  intervalMs:2600,windupMs:900},
 stalker:{id:'stalker',name:'Frost stalker',hp:3,speed:27,radius:16,score:45,damage:1,kind:'walker',
  intervalMs:2000,windupMs:800},
 armoured:{id:'armoured',name:'Armoured spider',hp:3,armour:6,speed:12,radius:19,score:55,damage:1,kind:'walker',
  intervalMs:3000,windupMs:1000},
 bomber:{id:'bomber',name:'Bomber spider',hp:2,speed:26,radius:17,score:40,damage:2,kind:'bomber',blastRange:56,fuseMs:520},
 brute:{id:'brute',name:'Glacier brute',hp:8,armour:8,speed:8,radius:24,score:140,damage:2,kind:'walker',
  intervalMs:2400,windupMs:1100},
 sniper:{id:'sniper',name:'Frost sniper',hp:2,speed:0,radius:16,score:60,damage:1,kind:'sniper',
  intervalMs:4800,windupMs:1700,standY:[126,214]},
 saucer:{id:'saucer',name:'Flying saucer',hp:3,speed:34,radius:22,score:90,damage:1,kind:'saucer',
  intervalMs:5200,bombMs:3400,altitude:[64,128]},
 drone:{id:'drone',name:'Frost drone',hp:2,speed:56,radius:16,score:65,damage:1,kind:'drone',
  intervalMs:4700,windupMs:1000,volley:2,altitude:[96,164]},
 meteor:{id:'meteor',name:'Ice meteor',hp:2,speed:0,radius:24,score:45,damage:2,kind:'meteor',fallMs:3000},
};
const TYPE_CAPS={sniper:1,saucer:2,drone:2,brute:1,meteor:2};

// Bosses cycle every 20 levels. Each phase replaces speed, armour and the
// attack list, so patterns escalate as health drops without code branches.
export const BOSSES={
 frost_queen:{
  id:'frost_queen',name:'Frost Queen',title:'Queen of the Frozen Woods',
  hp:26,armour:8,speed:7,radius:36,score:500,kind:'walker',blurb:'Summons broods and hurls ice bombs.',
  phases:[
   {at:1,armour:8,speed:7,intervalMs:3200,attacks:[{type:'summon',enemy:'spider',count:2},{type:'strike',damage:1,windupMs:1200}]},
   {at:.66,armour:6,speed:10,intervalMs:2500,attacks:[{type:'summon',enemy:'stalker',count:2},{type:'bombs',count:2,fallMs:2800}]},
   {at:.33,armour:6,speed:13,intervalMs:1900,attacks:[{type:'summon',enemy:'bomber',count:2},{type:'strike',damage:2,windupMs:900},{type:'bombs',count:1,fallMs:2200}]},
  ],
 },
 glacier_titan:{
  id:'glacier_titan',name:'Glacier Titan',title:'Colossus of the Whiteout',
  hp:30,armour:12,speed:5,radius:42,score:600,kind:'walker',blurb:'Lobs meteors, triggers avalanches and shrugs off impact shots.',
  phases:[
   {at:1,armour:12,speed:5,intervalMs:3600,attacks:[{type:'strike',damage:2,windupMs:1400},{type:'summon',enemy:'armoured',count:1}]},
   {at:.6,armour:9,speed:7,intervalMs:2900,attacks:[{type:'meteor',count:1},{type:'strike',damage:2,windupMs:1200},{type:'summon',enemy:'armoured',count:1}]},
   {at:.3,armour:7,speed:9,intervalMs:2500,attacks:[{type:'meteor',count:2},{type:'hazard',hazard:'avalanche'},{type:'strike',damage:2,windupMs:1000}]},
  ],
 },
 sky_fortress:{
  id:'sky_fortress',name:'Sky Fortress',title:'Mothership of the Frozen Sky',
  hp:30,armour:10,speed:20,radius:38,score:650,kind:'saucer',flying:true,altitude:88,
  blurb:'Bomb barrages, drone escorts and blinding blizzards.',
  phases:[
   {at:1,armour:10,speed:20,intervalMs:3400,attacks:[{type:'bombs',count:2,fallMs:3000},{type:'volley',count:2,windupMs:1100}]},
   {at:.6,armour:8,speed:26,intervalMs:2700,attacks:[{type:'bombs',count:3,fallMs:2600},{type:'summon',enemy:'drone',count:2}]},
   {at:.3,armour:8,speed:32,intervalMs:2100,attacks:[{type:'hazard',hazard:'blizzard'},{type:'bombs',count:2,fallMs:2200},{type:'volley',count:2,windupMs:900}]},
  ],
 },
 storm_hydra:{
  id:'storm_hydra',name:'Storm Hydra',title:'Heart of the Everstorm',
  hp:38,armour:14,speed:6,radius:44,score:800,kind:'walker',blurb:'Every hazard at once, with a regenerating hide.',
  phases:[
   {at:1,armour:14,speed:6,intervalMs:3000,attacks:[{type:'summon',enemy:'stalker',count:2},{type:'meteor',count:1}]},
   {at:.7,armour:11,speed:8,intervalMs:2500,attacks:[{type:'summon',enemy:'brute',count:1},{type:'bombs',count:2,fallMs:2600},{type:'hazard',hazard:'blizzard'}]},
   {at:.45,armour:9,speed:10,intervalMs:2100,attacks:[{type:'hazard',hazard:'avalanche'},{type:'meteor',count:2},{type:'volley',count:2,windupMs:900}]},
   {at:.2,armour:7,speed:13,intervalMs:1900,attacks:[{type:'summon',enemy:'bomber',count:1},{type:'bombs',count:2,fallMs:2000},{type:'strike',damage:2,windupMs:800}]},
  ],
 },
};
export const BOSS_ORDER=['frost_queen','glacier_titan','sky_fortress','storm_hydra'];
export function bossForLevel(level){
 const n=Math.floor(Number(level)||0);
 if(n<5||n%5)return null;
 return BOSS_ORDER[(Math.floor(n/5)-1)%BOSS_ORDER.length];
}


export const HAZARDS={
 blizzard:{id:'blizzard',name:'Blizzard',warnMs:2600,durationMs:9000,drift:1,slow:.86,firstMs:14000,everyMs:[15000,22000],
  blurb:'Crosswind bends shots — aim upwind'},
 avalanche:{id:'avalanche',name:'Avalanche',warnMs:4200,plugHp:3,damage:2,firstMs:17000,everyMs:[17000,25000],
  blurb:'Shoot the ice plug to stop it'},
};
export const CRATE={radius:19,ttlMs:13000,firstMs:9000,everyMs:[12000,17000],
 rewards:[['ammo',3],['repair',3],['freeze',2],['points',2],['trap',2]]};
export const CRATE_REWARDS={
 ammo:{label:'Ammo refill',color:'#8fe9ff',score:60},
 repair:{label:'Barricade repair',color:'#7dffb2',score:60},
 freeze:{label:'Deep freeze',color:'#a9f7ff',score:80},
 points:{label:'Bonus points',color:'#ffe27a',score:150},
 trap:{label:'Booby trap!',color:'#ff8a6a',score:0},
};
// Overcharge is the Ice Breaker's armour-shattering punch as a temporary
// upgrade: every projectile hits harder, wider and strips plate faster. The
// window is measured in shots a player can actually land: the slingshot fires
// on a drag and release, so at a deliberate pace it lands 8 shots in 9 seconds
// against the rifle's 14. Rules v7 widened the window from nine seconds
// (legacyMs) to fifteen, which brings the unlimited weapon level with the
// others and lifts a measured slingshot run from 3 to 7 wins in 10 on level 10,
// while a three-weapon run barely moves (level 20: 6 to 7 wins in 8). Runs
// recorded under rules v6 keep the nine-second window they were played with.
export const OVERCHARGE={durationMs:15000,legacyMs:9000,damage:1.75,armourBonus:1.5,splash:1.35};
// Rules v6: the mystery crate becomes a battlefield supply drop. Every supply is
// a shoot-to-activate container on the snow with its own emblem, colour and
// effect; the Frost Nuke is one of them instead of a selectable weapon.
export const SUPPLIES={
 shield:{id:'shield',label:'Shield Repair',short:'Repair',color:'#7dffb2',glyph:'shield',score:80,radius:21,weight:3,
  blurb:'Rebuilds up to two barricade blocks'},
 heal:{id:'heal',label:'Recovery',short:'Recovery',color:'#ff9bb0',glyph:'heart',score:80,radius:20,weight:3,
  blurb:'Restores one heart'},
 overcharge:{id:'overcharge',label:'Overcharge',short:'Overcharge',color:'#ffd76a',glyph:'bolt',score:100,radius:21,weight:3,
  blurb:`${OVERCHARGE.durationMs/1000} seconds of heavier, armour-shattering shots`},
 freeze:{id:'freeze',label:'Deep Freeze',short:'Freeze',color:'#a9f7ff',glyph:'snow',score:90,radius:21,weight:2,
  blurb:'Freezes every enemy on the field'},
 weapons:{id:'weapons',label:'Weapon Supplies',short:'Ammo',color:'#8fe9ff',glyph:'ammo',score:80,radius:21,weight:3,
  blurb:'Refills rounds and vents cannon heat'},
 nuke:{id:'nuke',label:'Frost Nuke',short:'Nuke',color:'#ff8a5c',glyph:'nuke',score:0,radius:26,weight:1,
  blurb:'Shot to detonate: hits everything, costs two cover'},
};
export const SUPPLY_IDS=Object.keys(SUPPLIES);
// Supply drops replace crates from rules v6. `everyMs` is the base gap on tier
// one; higher tiers shorten it. Pressure (lost cover, lost hearts, a crowded
// field) shortens it further and can trigger an emergency drop that does not
// spend the level's own supply budget.
export const SUPPLY={
 radius:20,ttlMs:15000,firstMs:7000,everyMs:[12000,17000],
 maxOnField:3,dropChance:.14,bossDrop:1,chuteChance:.3,chuteMs:2400,
 emergencyAt:.52,bossEase:.1,emergencyGapMs:9000,
 nukeGapMs:42000,nukeBlast:110,coverDamage:2,
 freezeMs:2600,ventHeat:60,ventMs:1200,
};
export const BONUS={firstMs:22000,everyMs:26000,score:150,radius:19,speed:22,
 // Rules v4: friend bubbles are a regular part of the fight, not a rare extra.
 v4:{firstMs:4200,everyMs:12000,radius:21,speed:42,ttlMs:9500}};

// Rules v5: friend bubbles are combatants, as they were in the classic
// Snowball Fight. Every available friend avatar flies its own loop with an
// individual ice shield, throws snowballs back at the camp and is knocked out
// and revived rather than scored once and forgotten.
export const FRIEND={
 minCount:4,maxCount:8,firstMs:1500,gapMs:650,everyMs:6000,
 // Two shield hits and two body hits from the side, or two lobs from above.
 radius:18,shield:2,life:2,
 periodMs:[6800,11600],drift:[30,64],bob:[10,24],
 // Like the classic charge ring: one friend winds up at a time for six
 // seconds, then throws. Interrupting the bubble cancels its throw.
 throwEvery:[13000,19000],chargeMs:6000,throwTravelMs:640,respawnMs:9000,
 score:{shield:20,break:45,body:40,down:150},
};

// Rules v8: every real player owns exactly one bubble, so the flight is
// completed with small fictional snow creatures instead of copies of the same
// friend. They are smaller, fly faster, carry a single ice shield and pay a
// bonus; they never stand in for a family member, show a photo or notify
// anybody. Species cycle in spawn order so an offline flight still looks varied.
export const CREATURE={
 radius:13,shield:1,life:1,
 periodMs:[3200,5600],drift:[46,86],bob:[16,30],
 score:{shield:15,break:30,body:45,down:220},
};
export const CREATURES=[
 {id:'hare',name:'Snow Hare'},
 {id:'owl',name:'Snow Owl'},
 {id:'fox',name:'Snow Fox'},
 {id:'puff',name:'Snow Puff'},
];

// Rules v5: crawlers throw snowballs at the barricade from their own staked
// depth instead of waiting at the wall. `from` is the depth (0 far, 1 at the
// barricade) where a type may first throw, `interval` its own tempo in ms.
export const THROWERS={
 spider:{from:.42,interval:[4200,6200],windup:640,travelMs:680,spread:26,wait:520},
 stalker:{from:.3,interval:[3600,5200],windup:540,travelMs:600,spread:34,wait:380},
 armoured:{from:.88,interval:[4600,6200],windup:900,travelMs:720,spread:20,wait:620},
 brute:{from:.86,interval:[4200,5800],windup:1000,travelMs:740,spread:16,wait:660},
};
// One volley at a time, like the classic: after a throw leaves, no other
// crawler may start a windup for this long, so the camp can always answer the
// ball that is in the air.
export const THROW_GAP=[2300,3400];

// Rules v4 roles. Each role reads its own movement and attack pattern in the
// engine, so a wave's composition decides how the fight plays out.
export const ROLES={spider:'walker',stalker:'flanker',armoured:'guard',bomber:'bomber',
 brute:'brute',sniper:'sniper',saucer:'saucer',drone:'drone',meteor:'meteor'};
// Depth on the snow where each role stops and fights (1 is the barricade).
export const STOP_DEPTH={guard:.94,bomber:.88,brute:.86};

export const RANKS=[
 {rank:1,name:'Snow Scout',xp:0},
 {rank:2,name:'Frost Cadet',xp:220},
 {rank:3,name:'Ice Ranger',xp:620},
 {rank:4,name:'Storm Guard',xp:1250},
 {rank:5,name:'Glacier Captain',xp:2150},
 {rank:6,name:'Frost Master',xp:3400},
 {rank:7,name:'Winter Legend',xp:5200},
 {rank:8,name:'Frost Sovereign',xp:7800},
];
export function rankForXp(xp){
 const total=Math.max(0,Math.round(Number(xp)||0));
 let current=RANKS[0];
 for(const entry of RANKS)if(total>=entry.xp)current=entry;
 const next=RANKS.find(entry=>entry.xp>total)||null;
 const span=next?next.xp-current.xp:1;
 return {rank:current.rank,name:current.name,xp:total,floor:current.xp,next:next?next.xp:null,
  nextRank:next?next.rank:null,progress:next?clamp((total-current.xp)/span,0,1):1};
}
export function unlockedWeaponIds(rank){return WEAPON_IDS.filter(id=>WEAPONS[id].unlockRank<=rank);}

// Shared by the client and the Supabase submit function.
export function runXp({score=0,waves=0,stars=0,victory=false,firstClear=false}){
 const base=Math.round(Math.max(0,score)*.12)+Math.max(0,Math.floor(waves))*8+Math.max(0,Math.min(3,Math.floor(stars)))*25;
 return base+(victory?(firstClear?50:20):0);
}


export const TIERS=[
 {tier:1,name:'Frozen Woods',from:1,to:5,speed:1,hp:1,waves:3,pool:[['spider',6]],sizes:[2,3,3],hazards:[],crates:1,meteors:0},
 {tier:2,name:'Armoured Wilds',from:6,to:10,speed:1.14,hp:1,waves:4,
  pool:[['spider',4],['armoured',3],['bomber',2]],sizes:[4,5,6,6],hazards:[],crates:2,meteors:0},
 {tier:3,name:'Frozen Sky',from:11,to:15,speed:1.22,hp:1.05,waves:4,
  pool:[['spider',2],['armoured',2],['bomber',2],['sniper',2],['saucer',2],['drone',2]],
  sizes:[5,6,7,7],hazards:['blizzard'],crates:2,meteors:2},
 {tier:4,name:'Whiteout',from:16,to:20,speed:1.32,hp:1.15,waves:5,
  pool:[['spider',2],['stalker',2],['armoured',2],['bomber',2],['sniper',2],['saucer',2],['drone',2],['brute',1]],
  sizes:[6,7,8,8,9],hazards:['blizzard','avalanche'],crates:3,meteors:3},
 {tier:5,name:'Endless Storm',from:21,to:999,speed:1.38,hp:1.2,waves:null,
  pool:[['spider',2],['stalker',2],['armoured',2],['bomber',2],['sniper',2],['saucer',2],['drone',2],['brute',1]],
  sizes:[7,8,9,9,10],hazards:['blizzard','avalanche'],crates:3,meteors:4},
];
export const ENDLESS_FROM=21;
export const ENDLESS_MIN_WAVES=4;
export function tierForLevel(level){
 const n=clamp(Math.floor(Number(level)||1),1,999);
 return TIERS.find(t=>n>=t.from&&n<=t.to)||TIERS.at(-1);
}
const legacyLevelConfig=level=>{
 const n=clamp(Math.floor(Number(level)||1),1,999);
 const tier=tierForLevel(n);
 const endless=n>=ENDLESS_FROM;
 const position=Math.max(0,n-tier.from);
 const cycle=endless?Math.floor((n-ENDLESS_FROM)/4):0;
 const bossId=bossForLevel(n);
 const bossDefinition=bossId?BOSSES[bossId]:null;
 const scale=1+Math.floor((n-1)/20)*.35;
 const boss=bossDefinition?{...bossDefinition,
  hp:Math.round(bossDefinition.hp*scale*(endless?1.15:1)),
  armour:Math.round(bossDefinition.armour*Math.min(2,scale)),
  score:Math.round(bossDefinition.score*Math.min(3,scale))}:null;
 const speed=Math.round(tier.speed*(1+Math.min(8,position)*.03)*(1+cycle*.14)*100)/100;
 const hpScale=Math.round(tier.hp*(1+Math.min(8,position)*.05)*(1+cycle*.15)*100)/100;
 const sizes=tier.sizes.map(size=>size+Math.min(2,Math.floor(position/2)));
 const regular=endless?null:Math.max(2,tier.waves-(boss?1:0));
 const waveCount=endless?null:regular+(boss?1:0);
 const average=tier.pool.reduce((sum,[type,cap])=>sum+ENEMIES[type].score*cap,0)/tier.pool.reduce((sum,[,cap])=>sum+cap,0);
 const avgSize=sizes.reduce((a,b)=>a+b,0)/sizes.length;
 const base=Math.round((waveCount??ENDLESS_MIN_WAVES)*avgSize*average)+(boss?boss.score:0);
 return {level:n,tier:tier.tier,tierName:tier.name,endless,bossId,boss,rules:3,
  hearts:MAX_HEARTS,cover:BARRICADE_MAX,speed,hpScale,pool:n>=3&&n<=5?[...tier.pool,['stalker',1]]:tier.pool,sizes,
  waveCount,minWaves:endless?ENDLESS_MIN_WAVES:null,
  starScores:endless?null:[Math.round(base*.6),Math.round(base*.95)],
  starWaves:endless?[ENDLESS_MIN_WAVES,ENDLESS_MIN_WAVES+3,ENDLESS_MIN_WAVES+6]:null,
  hazards:[...tier.hazards],crates:tier.crates,meteors:tier.meteors,
  objective:{kind:boss?'boss':'clear',friends:0},bubbles:0,plans:null,
  spawnGapMs:Math.max(460,760-tier.tier*40-position*10)};
};

// ---------------------------------------------------------------------------
// Rules version 4: an authored campaign, enemy roles and friend objectives.
// Version 5 restores the classic Snowball Fight slingshot arc, the flying
// friend bubbles and crawlers that throw from range. Version 6 turns the
// mystery crate into battlefield supplies (including the Frost Nuke), trims
// the loadout to three weapons and adds pressure-aware supply drops. Version 7
// makes supplies answer to the player's own shot (a blast or an avalanche only
// wrecks one), reads the weapon in hand when a supply is chosen, lets an
// emergency drop reach a camp that is down to its last heart or block, puts
// flying friend bubbles inside the Frost Nuke, carries Overcharge into splash
// damage and friend bubbles, and widens the Overcharge window to fifteen
// seconds. Version 8 gives every real friend a single bubble identity (by user
// id) and fills the rest of the flight with the smaller, faster, higher-scoring
// snow creatures, and it records each friend knockout for the sender's
// notification and the family rivalry statistics. That changes what spawns
// where, so it is its own rules version. Earlier versions keep their original
// rules so ticketed replays recorded by installed builds still verify to the
// same result.
export const RULES_VERSION=8;

// Formation lanes. Every wave names its formation, so the same units arrive
// differently from one level to the next.
const FORMATIONS={
 line:[0,1,2,3,4],
 stagger:[2,0,4,1,3],
 pincer:[0,4,1,3,2],
 cascade:[1,3,0,4,2],
 flank:[0,4,0,4,1,3,2],
 rush:[2,1,3,2,0,4,1,3],
};
const PACE={line:1,stagger:.92,pincer:.86,cascade:.8,flank:.82,rush:.6};

// The campaign is authored wave by wave: every level changes its formation,
// enemy mix, pace or objective. Bosses end levels 5, 10, 15 and 20. A
// `friends` objective asks for moving friend bubbles on top of the waves and
// spawns them much more often.
const V4_LEVELS=[
 {objective:{kind:'clear'},crates:1,meteors:0,hazards:[],
  waves:[{form:'line',gap:520,units:[['spider',5]]},
   {form:'stagger',gap:430,units:[['spider',6]]},
   {form:'pincer',gap:390,units:[['spider',7]]}]},
 {objective:{kind:'clear'},crates:1,meteors:0,hazards:[],
  waves:[{form:'rush',gap:430,units:[['spider',6],['stalker',2]]},
   {form:'cascade',gap:400,units:[['spider',6],['stalker',3]]},
   {form:'flank',gap:380,units:[['spider',7],['stalker',3]]}]},
 {objective:{kind:'friends',friends:2},crates:1,meteors:0,hazards:[],bubbles:4000,
  waves:[{form:'pincer',gap:430,units:[['spider',6]]},
   {form:'stagger',gap:380,units:[['spider',5],['stalker',4]]}]},
 {objective:{kind:'clear'},crates:2,meteors:1,hazards:[],
  waves:[{form:'flank',gap:400,units:[['spider',5],['stalker',4]]},
   {form:'rush',gap:360,units:[['spider',5],['stalker',5]]},
   {form:'cascade',gap:380,units:[['spider',6],['stalker',4]]}]},
 {objective:{kind:'boss'},crates:1,meteors:0,hazards:[],
  waves:[{form:'line',gap:430,units:[['spider',6],['stalker',3]]},
   {form:'pincer',gap:380,units:[['stalker',6],['spider',2]]},
   {form:'cascade',gap:600,units:[['boss',1],['spider',4],['stalker',3]]}]},
 {objective:{kind:'clear'},crates:2,meteors:0,hazards:[],
  waves:[{form:'line',gap:420,units:[['armoured',4],['spider',4]]},
   {form:'rush',gap:350,units:[['spider',6],['bomber',3]]},
   {form:'pincer',gap:380,units:[['armoured',4],['bomber',4]]}]},
 {objective:{kind:'clear'},crates:2,meteors:1,hazards:[],
  waves:[{form:'flank',gap:390,units:[['spider',6],['bomber',4]]},
   {form:'cascade',gap:370,units:[['armoured',4],['stalker',3],['spider',3]]},
   {form:'line',gap:400,units:[['armoured',4],['bomber',4],['stalker',3]]}]},
 {objective:{kind:'friends',friends:3},crates:2,meteors:1,hazards:[],bubbles:3800,
  waves:[{form:'stagger',gap:390,units:[['spider',6],['bomber',4]]},
   {form:'pincer',gap:370,units:[['armoured',4],['stalker',3]]},
   {form:'line',gap:400,units:[['armoured',4],['bomber',4]]}]},
 {objective:{kind:'clear'},crates:2,meteors:2,hazards:[],
  waves:[{form:'line',gap:420,units:[['sniper',3],['armoured',4]]},
   {form:'flank',gap:360,units:[['bomber',4],['stalker',4]]},
   {form:'pincer',gap:400,units:[['sniper',3],['spider',4]]},
   {form:'rush',gap:330,units:[['armoured',3],['stalker',5]]}]},
 {objective:{kind:'boss'},crates:2,meteors:2,hazards:[],
  waves:[{form:'line',gap:400,units:[['armoured',4],['spider',4]]},
   {form:'pincer',gap:400,units:[['bomber',4],['sniper',3]]},
   {form:'cascade',gap:650,units:[['boss',1],['armoured',4],['stalker',2]]}]},
 {objective:{kind:'clear'},crates:2,meteors:2,hazards:['blizzard'],
  waves:[{form:'line',gap:420,units:[['sniper',3],['spider',5]]},
   {form:'cascade',gap:450,units:[['saucer',3],['spider',5]]},
   {form:'pincer',gap:400,units:[['drone',3],['bomber',4]]}]},
 {objective:{kind:'friends',friends:3},crates:2,meteors:2,hazards:['blizzard'],bubbles:3800,
  waves:[{form:'stagger',gap:420,units:[['saucer',3],['stalker',5]]},
   {form:'flank',gap:390,units:[['drone',3],['bomber',5]]},
   {form:'line',gap:410,units:[['sniper',3],['armoured',4]]}]},
 {objective:{kind:'clear'},crates:2,meteors:2,hazards:['blizzard'],
  waves:[{form:'rush',gap:390,units:[['saucer',3],['drone',3],['bomber',4]]},
   {form:'pincer',gap:390,units:[['sniper',3],['armoured',4],['spider',3]]},
   {form:'cascade',gap:390,units:[['saucer',4],['stalker',4]]},
   {form:'line',gap:410,units:[['drone',4],['bomber',4]]}]},
 {objective:{kind:'clear'},crates:3,meteors:3,hazards:['blizzard'],
  waves:[{form:'pincer',gap:400,units:[['sniper',3],['saucer',3],['drone',3]]},
   {form:'rush',gap:350,units:[['bomber',5],['stalker',4]]},
   {form:'line',gap:400,units:[['armoured',5],['drone',3]]},
   {form:'cascade',gap:410,units:[['saucer',4],['sniper',3],['spider',3]]}]},
 {objective:{kind:'boss'},crates:2,meteors:2,hazards:['blizzard'],
  waves:[{form:'line',gap:420,units:[['saucer',3],['drone',3]]},
   {form:'pincer',gap:390,units:[['sniper',3],['bomber',5]]},
   {form:'cascade',gap:620,units:[['boss',1],['drone',4]]}]},
 {objective:{kind:'clear'},crates:3,meteors:3,hazards:['blizzard','avalanche'],
  waves:[{form:'line',gap:420,units:[['brute',3],['spider',5]]},
   {form:'flank',gap:370,units:[['bomber',5],['stalker',4]]},
   {form:'pincer',gap:400,units:[['sniper',3],['saucer',3]]},
   {form:'cascade',gap:390,units:[['drone',3],['armoured',4]]}]},
 {objective:{kind:'clear'},crates:3,meteors:3,hazards:['blizzard','avalanche'],
  waves:[{form:'rush',gap:380,units:[['brute',3],['spider',5]]},
   {form:'line',gap:400,units:[['armoured',5],['sniper',3]]},
   {form:'pincer',gap:390,units:[['saucer',4],['drone',3]]},
   {form:'cascade',gap:350,units:[['bomber',5],['stalker',4]]}]},
 {objective:{kind:'friends',friends:4},crates:3,meteors:3,hazards:['blizzard','avalanche'],bubbles:3600,
  waves:[{form:'line',gap:420,units:[['brute',3],['sniper',3]]},
   {form:'pincer',gap:390,units:[['saucer',3],['stalker',5]]},
   {form:'cascade',gap:370,units:[['drone',3],['bomber',5]]}]},
 {objective:{kind:'clear'},crates:3,meteors:3,hazards:['blizzard','avalanche'],
  waves:[{form:'line',gap:400,units:[['brute',3],['armoured',4],['sniper',3]]},
   {form:'rush',gap:340,units:[['bomber',5],['stalker',4]]},
   {form:'pincer',gap:390,units:[['saucer',4],['drone',4]]},
   {form:'cascade',gap:380,units:[['brute',3],['armoured',4]]}]},
 {objective:{kind:'boss'},crates:3,meteors:3,hazards:['blizzard','avalanche'],
  waves:[{form:'line',gap:420,units:[['brute',4],['sniper',3]]},
   {form:'pincer',gap:390,units:[['saucer',4],['drone',4]]},
   {form:'cascade',gap:650,units:[['boss',1],['armoured',4],['brute',2]]}]},
];

function weightedType(pool,picked,random){
 const counts={};
 for(const type of picked)counts[type]=(counts[type]||0)+1;
 const options=pool.filter(([type,cap])=>(counts[type]||0)<Math.min(cap,TYPE_CAPS[type]??99));
 if(!options.length)return 'spider';
 const total=options.reduce((sum,[,cap])=>sum+cap,0);
 let roll=random()*total;
 for(const [type,cap] of options){roll-=cap;if(roll<=0)return type;}
 return options.at(-1)[0];
}
function pickLanes(count,random){
 const lanes=[0,1,2,3,4];
 for(let i=lanes.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[lanes[i],lanes[j]]=[lanes[j],lanes[i]];}
 return Array.from({length:count},(_,i)=>lanes[i%lanes.length]);
}
function schedule(list,config,random,offset=0){
 const squadMax=config.tier>=4?3:config.tier>=2?2:1;
 const enemies=[];let at=offset;
 for(let i=0;i<list.length;){
  const size=1+Math.floor(random()*squadMax);
  const squad=list.slice(i,i+size);i+=size;
  const lanes=pickLanes(squad.length,random);
  squad.forEach((type,j)=>enemies.push({type,at:Math.round(at+j*140),lane:lanes[j]}));
  at+=config.spawnGapMs+Math.round(random()*240);
 }
 return enemies;
}
// Waves are generated from the tier pool with seeded randomness, so a run can
// be replayed and tested deterministically without per-level scripts.
export function buildWave(level,index,random=Math.random,config=levelConfig(level)){
 if(config.rules>=4)return buildWaveV4(level,index,random,config);
 const size=config.sizes[Math.min(index,config.sizes.length-1)]+(config.endless?Math.min(8,Math.floor(index/3)):0);
 const bossWave=config.endless?index>0&&(index+1)%5===0
  :config.waveCount!==null&&index===config.waveCount-1&&!!config.boss;
 if(bossWave){
  let bossDef=config.boss;
  if(!bossDef||config.endless){
   const id=BOSS_ORDER[Math.floor(index/5)%BOSS_ORDER.length];
   const boost=1+Math.floor(index/5)*.22;
   bossDef={...BOSSES[id],hp:Math.round(BOSSES[id].hp*boost),armour:Math.round(BOSSES[id].armour*boost),
    score:Math.round(BOSSES[id].score*boost)};
  }
  const escorts=[];
  for(let i=0;i<Math.min(3,1+Math.floor(index/3));i++)escorts.push(weightedType(config.pool,escorts,random));
  return {index,boss:true,bossDef,enemies:[{type:'boss',at:400,lane:2},...schedule(escorts,config,random,1500)]};
 }
 const picked=[];
 for(let i=0;i<size;i++)picked.push(weightedType(config.pool,picked,random));
 return {index,boss:false,bossDef:null,enemies:schedule(picked,config,random)};
}
export function levelPlan(level,random=Math.random,version=RULES_VERSION){
 const config=levelConfig(level,version);
 const waves=[];
 if(!config.endless)for(let i=0;i<config.waveCount;i++)waves.push(buildWave(level,i,random,config));
 return {config,waves};
}

// A wave spec becomes timed lane entries. Formations decide where each unit
// enters; the seeded jitter keeps repeated runs of a level identical while
// still staggering individual arrivals.
function expandWave(spec,config,random){
 const lanes=FORMATIONS[spec.form]||FORMATIONS.stagger;
 const pace=PACE[spec.form]??1;
 const list=[];
 for(const [type,count] of spec.units)for(let i=0;i<count;i++)list.push(type);
 const shift=spec.form==='stagger'?Math.floor(random()*lanes.length):0;
 const entries=[];
 let at=0;
 list.forEach((type,i)=>{
  const lane=lanes[(i+shift)%lanes.length];
  const jitter=spec.form==='rush'?0:Math.round((random()-.5)*120);
  entries.push({type,at:Math.max(0,Math.round(at+jitter)),lane});
  at+=spec.gap*pace;
 });
 return entries;
}

function buildWaveV4(level,index,random,config){
 if(config.endless)return buildEndlessWaveV4(level,index,random,config);
 const spec=config.plans?.[index];
 if(!spec)return {index,boss:false,bossDef:null,enemies:[]};
 let boss=false;
 const units=[];
 for(const [type,count] of spec.units){
  if(type==='boss'){boss=true;continue;}
  units.push([type,count]);
 }
 const enemies=expandWave({...spec,units},config,random);
 if(!boss)return {index,boss:false,bossDef:null,enemies};
 // The boss enters first and its escort follows.
 return {index,boss:true,bossDef:config.boss,
  enemies:[{type:'boss',at:520,lane:2},...enemies.map(entry=>({...entry,at:entry.at+1500}))]};
}

function buildEndlessWaveV4(level,index,random,config){
 const size=config.sizes[Math.min(index,config.sizes.length-1)]+Math.min(8,Math.floor(index/3));
 const bossWave=index>0&&(index+1)%5===0;
 if(bossWave){
  const id=BOSS_ORDER[Math.floor(index/5)%BOSS_ORDER.length];
  const boost=1+Math.floor(index/5)*.22;
  const bossDef={...BOSSES[id],hp:Math.round(BOSSES[id].hp*boost),armour:Math.round(BOSSES[id].armour*boost),
   score:Math.round(BOSSES[id].score*boost)};
  const escorts=[];
  for(let i=0;i<Math.min(3,1+Math.floor(index/4));i++)escorts.push(weightedType(config.pool,escorts,random));
  return {index,boss:true,bossDef,enemies:[{type:'boss',at:400,lane:2},...schedule(escorts,config,random,1500)]};
 }
 const picked=[];
 for(let i=0;i<size;i++)picked.push(weightedType(config.pool,picked,random));
 return {index,boss:false,bossDef:null,enemies:schedule(picked,config,random)};
}

function endlessConfigV4(n,version=4){
 const tier=tierForLevel(n);
 const cycle=Math.floor((n-ENDLESS_FROM)/4);
 const bossId=bossForLevel(n);
 const scale=1+Math.floor((n-1)/20)*.35;
 const definition=bossId?BOSSES[bossId]:null;
 const boss=definition?{...definition,
  hp:Math.round(definition.hp*scale*1.15),
  armour:Math.round(definition.armour*Math.min(2,scale)),
  score:Math.round(definition.score*Math.min(3,scale))}:null;
 return {level:n,tier:5,tierName:tier.name,endless:true,bossId,boss,rules:version,
  hearts:MAX_HEARTS,cover:BARRICADE_MAX,
  speed:Math.round((1.3+cycle*.09)*100)/100,hpScale:1+cycle*.06,
  pool:tier.pool,sizes:tier.sizes,waveCount:null,minWaves:ENDLESS_MIN_WAVES,
  starScores:null,starWaves:[ENDLESS_MIN_WAVES,ENDLESS_MIN_WAVES+3,ENDLESS_MIN_WAVES+6],
  hazards:[...tier.hazards],crates:tier.crates+(version>=6?1:0),meteors:tier.meteors,
  objective:{kind:'clear',friends:0},bubbles:version>=5?FRIEND.everyMs:11000,
  spawnGapMs:Math.max(340,520-cycle*24),plans:null};
}

function levelConfigV4(level,version=4){
 const n=clamp(Math.floor(Number(level)||1),1,999);
 if(n>=ENDLESS_FROM)return endlessConfigV4(n,version);
 const tier=tierForLevel(n);
 const row=V4_LEVELS[n-1];
 const bossId=bossForLevel(n);
 const bossDefinition=bossId?BOSSES[bossId]:null;
 const scale=1+Math.floor((n-1)/20)*.35;
 const boss=bossDefinition?{...bossDefinition,
  hp:Math.round(bossDefinition.hp*scale*1.3),
  armour:Math.round(bossDefinition.armour*Math.min(2,scale)),
  score:Math.round(bossDefinition.score*Math.min(3,scale))}:null;
 const plans=row.waves.map(spec=>({...spec,units:spec.units.map(([type,count])=>[type,count])}));
 const waveScore=spec=>spec.units.reduce((sum,[type,count])=>sum+(type==='boss'?(boss?.score||0):(ENEMIES[type]?.score||0)*count),0);
 const waveBonuses=plans.reduce((sum,_,index)=>sum+40+20*Math.min(10,index),0);
 const base=Math.round(plans.reduce((sum,spec)=>sum+waveScore(spec),0)+waveBonuses);
 return {level:n,tier:tier.tier,tierName:tier.name,endless:false,bossId,boss,rules:version,
  hearts:MAX_HEARTS,cover:BARRICADE_MAX,
  speed:Math.round((.98+.022*n)*100)/100,hpScale:1,pool:tier.pool,sizes:tier.sizes,
  waveCount:plans.length,minWaves:null,
  starScores:[Math.round(base*.55),Math.round(base*.9)],starWaves:null,
  hazards:[...row.hazards],crates:row.crates+(version>=6?(row.objective.kind==='boss'?2:1):0),meteors:row.meteors,
  objective:{kind:row.objective.kind==='boss'?'boss':row.objective.kind,friends:row.objective.friends||0},
  bubbles:row.bubbles||(version>=5?FRIEND.everyMs:0),
  spawnGapMs:Math.max(360,600-(n-1)*10),plans};
}

export function levelConfig(level,version=RULES_VERSION){
 const rules=Number(version)||RULES_VERSION;
 if(rules>=5)return levelConfigV4(level,rules);
 return rules>=4?levelConfigV4(level,4):legacyLevelConfig(level);
}

export function hashString(text){
 let hash=2166136261;
 for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}
 return hash>>>0;
}
export function seededRandom(seed=1){
 let state=(typeof seed==='string'?hashString(seed):Math.floor(Math.abs(Number(seed)||1)))>>>0||1;
 return ()=>{
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return state/4294967296;
 };
}
export function seededPick(list,seed,count){
 const items=[...list],random=seededRandom(seed);
 for(let i=items.length-1;i>0;i--){
  const j=Math.floor(random()*(i+1));
  [items[i],items[j]]=[items[j],items[i]];
 }
 return items.slice(0,count);
}
function validDate(date){
 const value=date instanceof Date?date:new Date(date);
 return Number.isFinite(value.getTime())?value:new Date();
}
export function dayKey(date=new Date()){
 return validDate(date).toISOString().slice(0,10);
}
// ISO-8601 week key, matching Postgres `to_char(now(), 'IYYY-"W"IW')`.
export function weekKey(date=new Date()){
 const d=validDate(date);
 const target=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()));
 target.setUTCDate(target.getUTCDate()+4-(target.getUTCDay()||7));
 const start=new Date(Date.UTC(target.getUTCFullYear(),0,1));
 const week=Math.ceil(((target-start)/86400000+1)/7);
 return `${target.getUTCFullYear()}-W${String(week).padStart(2,'0')}`;
}

// Period missions rotate deterministically from the date, so every device and
// the Supabase claim function agree on what today's three missions are.
export const DAILY_MISSIONS=[
 {id:'spiders25',title:'Destroy 25 ice spiders',metric:'spiders',target:25,xp:60},
 {id:'intercept5',title:'Intercept 5 incoming bombs',metric:'bombsIntercepted',target:5,xp:70},
 {id:'flawless1',title:'Complete a level without losing cover',metric:'flawless',target:1,xp:80},
 {id:'slingboss',title:'Defeat a boss with the Classic Slingshot',metric:'slingshotBoss',target:1,xp:100},
 {id:'waves12',title:'Survive 12 waves',metric:'waves',target:12,xp:70},
 {id:'crates4',title:'Open 4 mystery crates',metric:'crates',target:4,xp:60},
 {id:'meteors5',title:'Shatter 5 falling meteors',metric:'meteors',target:5,xp:70},
 {id:'score2500',title:'Score 2,500 in a single level',metric:'bestScore',target:2500,xp:80},
 {id:'freeze10',title:'Freeze 10 enemies with Deep Freeze',metric:'frozen',target:10,xp:70},
 {id:'streak12',title:'Reach a 12 kill streak',metric:'streak',target:12,xp:70},
 {id:'endless6',title:'Survive 6 waves in Endless Storm',metric:'endlessWaves',target:6,xp:90},
 {id:'ufos4',title:'Destroy 4 flying saucers',metric:'ufos',target:4,xp:70},
];
export const WEEKLY_CHALLENGES=[
 {id:'weeklyEnemies150',title:'Defeat 150 enemies this week',metric:'enemies',target:150,xp:250},
 {id:'weeklyBosses3',title:'Defeat 3 bosses this week',metric:'bosses',target:3,xp:300},
 {id:'weeklyWins8',title:'Complete 8 levels this week',metric:'won',target:8,xp:280},
 {id:'weeklyScore12000',title:'Score 12,000 points this week',metric:'score',target:12000,xp:280},
 {id:'weeklyUfos8',title:'Destroy 8 flying saucers this week',metric:'ufos',target:8,xp:260},
 {id:'weeklyFlawless3',title:'Clear 3 levels without losing cover',metric:'flawless',target:3,xp:300},
 {id:'weeklyIntercept12',title:'Intercept 12 bombs this week',metric:'bombsIntercepted',target:12,xp:280},
 {id:'weeklyWaves40',title:'Survive 40 waves this week',metric:'waves',target:40,xp:280},
];
// Summed counters accumulate across runs; max counters keep the best single run.
export const COUNTER_MODES={
 enemies:'sum',spiders:'sum',stalkers:'sum',armoured:'sum',bombers:'sum',brutes:'sum',snipers:'sum',
 ufos:'sum',drones:'sum',meteors:'sum',bosses:'sum',bombsIntercepted:'sum',crates:'sum',
 waves:'sum',frozen:'sum',shattered:'sum',flawless:'sum',slingshotBoss:'sum',won:'sum',
 score:'sum',nukes:'sum',bonus:'sum',traps:'sum',damageTaken:'sum',
 runs:'sum',shots:'sum',hits:'sum',playMs:'sum',endlessWins:'sum',
 bestScore:'max',streak:'max',endlessWaves:'max',survivalMs:'max',
};
export const COUNTER_KEYS=Object.keys(COUNTER_MODES);
export function periodSpec(kind,date=new Date()){
 if(kind==='weekly')return {kind,period:weekKey(date),templates:WEEKLY_CHALLENGES,count:3};
 return {kind:'daily',period:dayKey(date),templates:DAILY_MISSIONS,count:3};
}
export function missionsFor(kind,date=new Date()){
 const {period,templates,count}=periodSpec(kind,date);
 return seededPick(templates,`${kind}:${period}`,count).map(template=>({...template,kind,period,key:`${period}:${template.id}`}));
}
export function missionById(id){return [...DAILY_MISSIONS,...WEEKLY_CHALLENGES].find(entry=>entry.id===id)||null;}

export const ACHIEVEMENTS=[
 {id:'first_snow',title:'First Snow',desc:'Complete level 1',goal:1,value:p=>Math.min(1,p.highestLevel)},
 {id:'sharpshooter',title:'Sharpshooter',desc:'Land 80% of 100+ shots',goal:1,value:p=>p.shots>=100&&p.accuracy>=.8?1:0},
 {id:'storm_survivor',title:'Storm Survivor',desc:'Complete level 10',goal:10,value:p=>Math.min(10,p.highestLevel)},
 {id:'boss_breaker',title:'Boss Breaker',desc:'Defeat 5 bosses',goal:5,value:p=>Math.min(5,p.bosses)},
 {id:'ufo_hunter',title:'UFO Hunter',desc:'Destroy 10 flying saucers',goal:10,value:p=>Math.min(10,p.ufos)},
 {id:'chain_reaction',title:'Chain Reaction',desc:'Intercept 25 bombs',goal:25,value:p=>Math.min(25,p.bombsIntercepted)},
 {id:'untouched',title:'Untouched',desc:'Clear 5 levels without losing cover',goal:5,value:p=>Math.min(5,p.flawless)},
 {id:'combo',title:'Avalanche Combo',desc:'Reach a 25 kill streak',goal:25,value:p=>Math.min(25,p.streak)},
 {id:'arsenal',title:'Fully Loaded',desc:'Unlock all three weapons',goal:3,value:p=>p.weaponsUnlocked},
 {id:'frost_master',title:'Frost Master',desc:'Complete level 20',goal:20,value:p=>Math.min(20,p.highestLevel)},
 {id:'beyond_storm',title:'Beyond the Storm',desc:'Complete an Endless Storm level',goal:1,value:p=>Math.min(1,p.endlessWins)},
 {id:'long_haul',title:'Long Haul',desc:'Survive 5 minutes in one level',goal:300000,value:p=>Math.min(300000,p.survivalMs)},
];
