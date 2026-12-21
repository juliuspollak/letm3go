import {describe,expect,it} from 'vitest';
import {atHome,formatAge,groupPeople,locationStatusText,memberActivities,memberLocationState,peoplePins,validPoint,stampPosition,freshnessNow,freshnessVisibility,lastKnownActivity} from './householdLocation.js';
import {mapPayload} from './appleMaps.js';

const server='2026-11-04T08:00:00.000Z';
const ago=seconds=>new Date(Date.parse(server)-seconds*1000).toISOString();
const home={id:'home',kind:'home',latitude:-33.8700,longitude:151.2100,radius:100};
const anna={user_id:'anna',display_name:'Anna',sharing_enabled:true,latitude:-33.87005,longitude:151.21003,accuracy_m:12,location_at:ago(90),server_now:server};
const photo='data:image/jpeg;base64,/9j/AAAA';

describe('member location state',()=>{
 it('distinguishes off, waiting, live, stale and unavailable instead of one boolean',()=>{
  expect(memberLocationState({...anna,sharing_enabled:false}).state).toBe('off');
  expect(memberLocationState({...anna,latitude:null,longitude:null,location_at:null})).toMatchObject({state:'waiting',position:null});
  expect(memberLocationState(anna)).toMatchObject({state:'live',ageSeconds:90,position:{latitude:-33.87005,longitude:151.21003,accuracy:12}});
  expect(memberLocationState({...anna,location_at:ago(3600)})).toMatchObject({state:'stale',ageSeconds:3600});
  expect(memberLocationState({...anna,latitude:null,longitude:null,location_at:ago(90000)}).state).toBe('unavailable');
 });
 it('measures age on the server clock, so a wrong phone clock cannot make an old position live',()=>{
  expect(memberLocationState({...anna,location_at:ago(3600)},Date.parse(server)-3600*1000).state).toBe('stale');
 });
 it('never treats (0,0) or out-of-range coordinates as a position',()=>{
  expect(validPoint(0,0)).toBe(false);
  expect(validPoint(91,10)).toBe(false);
  expect(memberLocationState({...anna,latitude:0,longitude:0}).position).toBeNull();
 });
 it('explains each state in words',()=>{
  expect(locationStatusText({state:'live',ageSeconds:20})).toBe('Sharing location · updated just now');
  expect(locationStatusText({state:'live',ageSeconds:240})).toBe('Sharing location · updated 4 min ago');
  expect(locationStatusText({state:'stale',ageSeconds:720})).toBe('Last updated 12 min ago');
  expect(locationStatusText({state:'waiting'})).toBe('Waiting for location');
  expect(locationStatusText({state:'off'})).toBe('Location sharing off');
  expect(formatAge(7200)).toBe('2 h ago');
 });
});

describe('Home presence',()=>{
 it('uses the saved Home geofence with hysteresis so the tag does not flicker at the boundary',()=>{
  const inside={latitude:-33.8700,longitude:151.2109,accuracy:10}; // ~83 m
  const edge={latitude:-33.8700,longitude:151.21118,accuracy:10}; // ~109 m
  const away={latitude:-33.8700,longitude:151.2130,accuracy:10}; // ~277 m
  expect(atHome(false,inside,home)).toBe(true);
  expect(atHome(false,edge,home)).toBe(false);
  expect(atHome(true,edge,home)).toBe(true);
  expect(atHome(true,away,home)).toBe(false);
  expect(atHome(false,inside,null)).toBe(false);
 });
});

describe('map pins for people',()=>{
 const self={latitude:-33.87001,longitude:151.21001,accuracy:8,name:'Julius',home:true};
 it('shows both of us at Home as one marker with both identities, not one avatar hiding the other',()=>{
  const live={...anna,...memberLocationState(anna),home:true};
  const pins=peoplePins({self,members:[live],photos:{anna:photo},selfId:'julius',selfAvatar:photo});
  expect(pins).toHaveLength(1);
  expect(pins[0]).toMatchObject({kind:'people',home:true,title:'You & Anna',point:[-33.87001,151.21001],radius:8});
  expect(pins[0].members.map(m=>[m.name,m.self,m.state,m.home,Boolean(m.avatar)])).toEqual([['You',true,'live',true,true],['Anna',false,'live',true,true]]);
  expect(pins[0].subtitle).toContain('Home');
  expect(pins[0].subtitle).toContain('Anna: At Home · updated 2 min ago');
 });
 it("shows my wife's marker when she shares and I am viewing, even with no self position",()=>{
  const pins=peoplePins({members:[{...anna,...memberLocationState(anna)}],photos:{anna:photo}});
  expect(pins).toEqual([expect.objectContaining({kind:'people',title:'Anna',members:[expect.objectContaining({name:'Anna',state:'live',avatar:photo})]})]);
  expect(mapPayload([],null,null,[],pins).pins).toEqual([expect.objectContaining({kind:'people'})]);
 });
 it('groups three or more people at one place and keeps separate places separate',()=>{
  const people=[{latitude:-33.87,longitude:151.21},{latitude:-33.87001,longitude:151.21001},{latitude:-33.87002,longitude:151.21},{latitude:-33.88,longitude:151.21}];
  expect(groupPeople(people).map(g=>g.members.length)).toEqual([3,1]);
 });
 it('falls back to an initial when a member has no avatar',()=>{
  const [pin]=peoplePins({members:[{...anna,...memberLocationState(anna)}],photos:{}});
  expect(pin.members[0]).toMatchObject({avatar:null,initial:'A'});
 });
 it('labels a stale position with its age and never tags it Home',()=>{
  const stale={...anna,location_at:ago(5400)};
  const [pin]=peoplePins({members:[{...stale,...memberLocationState(stale),home:true}]});
  expect(pin.home).toBe(false);
  expect(pin.members[0]).toMatchObject({state:'stale',home:false});
  expect(pin.subtitle).toContain('Last updated 1 h 30 min ago');
 });
 it('omits members who do not share, are waiting, or have no current position',()=>{
  const rows=[{...anna,sharing_enabled:false},{...anna,user_id:'w',latitude:null,longitude:null,location_at:null},{...anna,user_id:'u',latitude:null,longitude:null,location_at:ago(90000)}];
  expect(peoplePins({members:rows.map(r=>({...r,...memberLocationState(r)}))})).toEqual([]);
 });
 it('never draws a placeholder initial: a member without a name gets a silhouette, not "F"',()=>{
  const nameless={...anna,display_name:''};
  const [pin]=peoplePins({members:[{...nameless,...memberLocationState(nameless)}],photos:{}});
  expect(pin.title).toBe('Household member');
  expect(pin.members[0]).toMatchObject({name:'Household member',initial:'',avatar:null});
  const [friend]=peoplePins({members:[{...nameless,source:'friend',...memberLocationState(nameless)}]});
  expect(friend.members[0]).toMatchObject({name:'Friend',initial:''});
 });
 it('uses each person\'s own photo by id and never someone else\'s',()=>{
  const other='data:image/jpeg;base64,/9j/BBBB';
  const [pin]=peoplePins({members:[{...anna,...memberLocationState(anna)}],photos:{stranger:other,ANNA:photo}});
  expect(pin.members[0].avatar).toBe(photo);
  const [unknown]=peoplePins({members:[{...anna,...memberLocationState(anna)}],photos:{stranger:other}});
  expect(unknown.members[0]).toMatchObject({avatar:null,initial:'A'});
 });
 it('picks up a changed profile photo on the next render',()=>{
  const member={...anna,...memberLocationState(anna)};
  const updated='data:image/jpeg;base64,/9j/CCCC';
  expect(peoplePins({members:[member],photos:{anna:photo}})[0].members[0].avatar).toBe(photo);
  expect(peoplePins({members:[member],photos:{anna:updated}})[0].members[0].avatar).toBe(updated);
 });
 it('shows my own photo on my bubble, from my preferences first',()=>{
  const mine='data:image/jpeg;base64,/9j/DDDD';
  const [pin]=peoplePins({self:{...self,home:false},photos:{julius:photo},selfId:'julius',selfAvatar:mine});
  expect(pin.members[0]).toMatchObject({self:true,avatar:mine,name:'You'});
 });
 it('displays my own marker from my position alone',()=>{
  expect(peoplePins({self:{...self,home:false}})).toEqual([expect.objectContaining({title:'You',home:false,members:[expect.objectContaining({self:true})]})]);
 });
});

it('uses the status published by the phone, which works while it is locked',()=>{
 const row=(activity,age=0)=>({user_id:'a',activity,location_at:ago(age),server_now:server});
 expect(memberActivities([],[row('driving')])).toEqual({a:'Driving'});
 expect(memberActivities([{user_id:'a',activity_label:'Driving'}],[row('stationary')])).toEqual({});
 expect(memberActivities([{user_id:'a',activity_label:'Walking'}],[row(null)])).toEqual({});
 expect(memberActivities([{user_id:'a',activity_label:'Walking'}],[row(undefined)])).toEqual({a:'Walking'});
 expect(memberActivities([{user_id:'a',activity_label:'Walking'}],[row('driving',121)])).toEqual({});
 expect(memberActivities([{user_id:'a',activity_label:'At home'}],[])).toEqual({a:'At home'});
 expect(memberActivities([{user_id:'a',activity_label:'Driving'}],[])).toEqual({});
});
it('gives a live driver the driving marker, and a stale one nothing',()=>{
 const member=state=>({user_id:'a',state,position:{latitude:-33.8,longitude:151.2},name:'Sam'});
 const activity=state=>JSON.stringify(peoplePins({members:[member(state)],activities:memberActivities([],[{user_id:'a',activity:'driving',location_at:ago(5),server_now:server}])}));
 expect(activity('live')).toContain('"activity":"driving"');
 expect(activity('stale')).not.toContain('"activity":"driving"');
});

// Exercise the native map payload, including grouped people and offline expiry.
describe('shared speed in people bubbles',()=>{
 const receivedAtMs=Date.parse(server);
 const pin=(speed_kmh,age=5,extra={})=>{
  const row={...anna,speed_kmh,location_at:ago(age),receivedAtMs,...extra};
  return peoplePins({members:[{...row,...memberLocationState(row)}],activities:{anna:'Driving'},nowMs:receivedAtMs})[0];
 };
 it('shows rounded km/h in the bubble, callout and accessible member label',()=>{
  const bubble=pin(67.8);
  expect(bubble.label).toBe('Driving · 68 km/h');
  expect(bubble.subtitle).toContain('68 km/h · speed updated 5 s ago');
  expect(bubble.members[0].label).toContain('68 km/h');
  expect(mapPayload([],null,null,[],[bubble]).pins[0].label).toBe(bubble.label);
  expect(pin(0).label).toBe('Driving · 0 km/h');
 });
 it('omits unknown, invalid and old speeds without hiding the person',()=>{
  for(const speed of [null,undefined,-1,NaN,Infinity,251,'68'])expect(pin(speed).label).toBeUndefined();
  expect(pin(68,31).label).toBeUndefined();
  expect(pin(68,3600).label).not.toContain('km/h');
 });
 it('expires speed as local time advances even if no new server response arrives',()=>{
  const row={...anna,speed_kmh:68,location_at:ago(5),receivedAtMs};
  const members=[{...row,...memberLocationState(row)}];
  expect(peoplePins({members,nowMs:receivedAtMs+25000})[0].label).toBe('68 km/h');
  expect(peoplePins({members,nowMs:receivedAtMs+26000})[0].label).toBeUndefined();
 });
 it('keeps speeds attached to the right people when their avatars are grouped',()=>{
  const rows=[{...anna,speed_kmh:68,location_at:ago(5)}, {...anna,user_id:'bob',display_name:'Bob',speed_kmh:42,location_at:ago(5)}];
  const [bubble]=peoplePins({members:rows.map(row=>({...row,...memberLocationState(row)}))});
  expect(bubble.label).toBeUndefined();
  expect(bubble.subtitle).toContain('Anna: Sharing location · updated just now · 68 km/h');
  expect(bubble.subtitle).toContain('Bob: Sharing location · updated just now · 42 km/h');
 });
});

it('ages an unchanged server response past Driving and Live during a failed refresh or wall-clock change',()=>{
 const wall=Date.parse(server);
 const row=stampPosition({...anna,location_at:ago(60),activity:'driving'},wall,1000);
 expect(memberActivities([],[row],wall,1000)).toEqual({anna:'Driving'});
 expect(memberActivities([],[row],wall-3600000,62000)).toEqual({});
 expect(memberLocationState(row,wall+86400000,601000)).toMatchObject({state:'stale',ageSeconds:660,position:expect.any(Object)});
 expect(lastKnownActivity(row)).toBe('Driving');
 expect(row.location_at).toBe(ago(60));
});
it('counts locked-screen elapsed time when the monotonic clock paused',()=>{
 const wall=Date.parse(server),start=performance.now();
 const row=stampPosition({...anna,location_at:ago(60)},wall,freshnessNow());
 freshnessVisibility(true,wall,start);
 freshnessVisibility(false,wall+600000,start+1000);
 expect(memberLocationState(row,wall+600000,freshnessNow()+1000).state).toBe('stale');
});

it('expires a workout independently from an absent or outdated GPS fix',()=>{
 const row=stampPosition({user_id:'a',sharing_enabled:true,workout_age:15,location_at:null},1000000,5000);
 expect(memberLocationState(row,1000000,5000)).toMatchObject({state:'waiting',position:null});
 expect(memberActivities([],[row],1000000,109999)).toEqual({a:'Workout'});
 expect(memberActivities([],[row],1000000,110000)).toEqual({});
 expect(memberActivities([],[{...row,sharing_enabled:false}],1000000,6000)).toEqual({});
});

it('corrects implausible walking only with fresh speed and preserves explicit activities',()=>{
 const status=(speed_kmh,activity='walking',age=5)=>memberActivities([],[{user_id:'a',activity,speed_kmh,location_at:ago(age),server_now:server}]).a;
 expect(status(21)).toBeUndefined();
 expect(status(21,'cycling')).toBe('Cycling');
 expect(status(21,'workout')).toBe('Workout');
 const row={...anna,location_at:ago(5),speed_kmh:21};
 const [pin]=peoplePins({members:[{...row,...memberLocationState(row)}],activities:{anna:'Walking'}});
 expect(pin.label).toBe('21 km/h');
 expect(pin.members[0].activity).toBe('unknown');
 expect(status(21,'walking',31)).toBe('Walking');
 expect(status(21,'running')).toBe('Running');
 expect(status(21,null)).toBeUndefined();
 expect(status(5)).toBe('Walking');
 expect(status(80)).toBeUndefined();
});

it('does not reintroduce a contradictory walking label as last activity',()=>{
 expect(lastKnownActivity({activity:'walking',speed_kmh:25,ageSeconds:5})).toBeNull();
 expect(lastKnownActivity({activity:'walking',speed_kmh:25,ageSeconds:45})).toBe('Walking');
});
