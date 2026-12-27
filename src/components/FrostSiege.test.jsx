import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({resetProgress:vi.fn(),readSave:vi.fn(),writeSave:vi.fn(),fetchProfile:vi.fn(),
 submitRun:vi.fn(),leaderboard:vi.fn()}));
vi.mock('../lib/frostSiegeApi.js',()=>({createFrostApi:()=>({device:'phone-1',restoreDevice(){},
 readSave:()=>mocks.readSave(),writeSave:(...args)=>mocks.writeSave(...args),
 fetchProfile:(...args)=>mocks.fetchProfile(...args),submitRun:(...args)=>mocks.submitRun(...args),
 leaderboard:()=>mocks.leaderboard(),resetProgress:()=>mocks.resetProgress()})}));
import FrostSiege from './FrostSiege.jsx';
import {emptyProfile} from '../lib/frostSiegeProfile.js';
import {loadProfile,saveProfile} from '../lib/frostSiegeStore.js';

const OWNER='owner-reset';
const RESET_AT='2026-12-24T09:00:00.000Z';
const counters={...emptyProfile().counters,runs:4,won:3,bestScore:900};
const savedProfile=()=>({...emptyProfile(),xp:2400,highestLevel:9,weapon:'rifle',revision:6,
 levels:{'1':{cleared:true,stars:3,bestScore:900}},counters,settings:{sound:false,haptics:true},
 recent:[{id:'old-run',level:1,score:900}],tickets:[{id:'ticket-old',seed:11}],targets:['friend-1']});
const savedCloud=()=>({profile:{revision:6,xp:2400,highestLevel:9,weapon:'rifle',
 levels:{'1':{cleared:true,stars:3,bestScore:900}},counters,achievements:{},arsenal:{},combo:0},
 periods:{},tickets:[{id:'ticket-old',seed:11}],targets:['friend-1'],device:'phone-1'});
const resetCloud=()=>({profile:{revision:7,xp:0,highestLevel:0,weapon:'slingshot',levels:{},counters:{},
 achievements:{},arsenal:{},combo:0},periods:{},resetAt:RESET_AT,tickets:[],targets:['friend-1']});

let cloud;
beforeEach(()=>{
 // jsdom both implements showModal and hides the contents of a closed dialog.
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
 localStorage.clear();
 saveProfile(savedProfile(),OWNER);
 cloud=savedCloud();
 mocks.readSave.mockResolvedValue(null);
 mocks.writeSave.mockResolvedValue(undefined);
 mocks.fetchProfile.mockImplementation(async()=>cloud);
 mocks.leaderboard.mockResolvedValue([]);
 mocks.resetProgress.mockImplementation(async()=>{cloud=resetCloud();return cloud;});
});
afterEach(()=>{cleanup();localStorage.clear();});

async function openSettings(){
 render(<FrostSiege owner={OWNER} people={[]}/>);
 const play=await screen.findByRole('button',{name:'Continue'});
 await waitFor(()=>expect(play).toBeEnabled());
 return play;
}

it('requires an explicit confirmation and clears the campaign after the server accepts the reset',async()=>{
 const play=await openSettings();
 expect(screen.getByText('2,400 XP')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Reset progress…'}));
 const panel=screen.getByRole('alertdialog',{name:'Reset Frost Siege progress'});
 expect(panel).toHaveTextContent('permanently deleted');
 expect(panel).toHaveTextContent('Level 1 with the slingshot');
 expect(mocks.resetProgress).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 expect(play).toHaveTextContent('Continue');
 fireEvent.click(screen.getByRole('button',{name:'Reset progress…'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete progress'}));
 await waitFor(()=>expect(mocks.resetProgress).toHaveBeenCalledOnce());
 await waitFor(()=>expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
 const fresh=await screen.findByRole('button',{name:'Play'});
 expect(fresh).toBeEnabled();
 expect(screen.getByText('0 XP')).toBeInTheDocument();
 // Sound and haptics are preferences, not progress.
 expect(screen.getByRole('button',{name:'Sound · Off'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Haptics · On'})).toBeInTheDocument();
 const stored=loadProfile(OWNER);
 expect(stored).toMatchObject({xp:0,highestLevel:0,weapon:'slingshot',resetAt:RESET_AT,
  settings:{sound:false,haptics:true}});
 expect(stored.counters.runs).toBe(0);
 expect(stored.levels).toEqual({});
 expect(stored.recent).toEqual([]);
 expect(stored.outbox).toEqual([]);
 expect(stored.pending).toEqual([]);
 expect(stored.tickets).toEqual([]);
});

it('keeps the campaign and reports the failure when the reset cannot reach the account',async()=>{
 const play=await openSettings();
 mocks.resetProgress.mockRejectedValue(Object.assign(new Error('offline'),{offline:true}));
 fireEvent.click(screen.getByRole('button',{name:'Reset progress…'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete progress'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Connect to the internet to reset your account progress.');
 expect(screen.getByText('2,400 XP')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Continue'})).toBe(play);
 expect(loadProfile(OWNER)).toMatchObject({xp:2400,highestLevel:9,weapon:'rifle'});
 expect(screen.getByRole('alertdialog',{name:'Reset Frost Siege progress'})).toBeInTheDocument();
});

it('shows compact family rivalry stats from verified knockouts',async()=>{
 cloud={...savedCloud(),rivals:[{userId:'ann',name:'Ann',wins:0,losses:2},{userId:'bob',name:'Bob',wins:3,losses:1},
  {userId:'ghost',name:'Ghost',wins:0,losses:0}]};
 await openSettings();
 fireEvent.click(screen.getByRole('tab',{name:'Stats'}));
 expect(screen.getByText('Players defeated').closest('div')).toHaveTextContent('1');
 expect(screen.getByText('Biggest rival').closest('div')).toHaveTextContent('Bob');
 expect(screen.getByText('Knockouts traded').closest('div')).toHaveTextContent('6');
 const rows=[...document.querySelectorAll('.frost-rival-row')];
 expect(rows.map(row=>row.querySelector('b').textContent)).toEqual(['Bob','Ann']);
 expect(rows[0]).toHaveTextContent('You 3 · Them 1');
 expect(rows[1]).toHaveTextContent('You 0 · Them 2');
 expect(screen.queryByText('Ghost')).toBeNull();
});

it('does not clear anything when the account reset is refused',async()=>{
 await openSettings();
 mocks.resetProgress.mockRejectedValue(new Error('Sign in to sync Frost Siege progress.'));
 fireEvent.click(screen.getByRole('button',{name:'Reset progress…'}));
 fireEvent.click(screen.getByRole('button',{name:'Delete progress'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to sync Frost Siege progress.');
 const stored=loadProfile(OWNER);
 expect(stored).toMatchObject({xp:2400,highestLevel:9,weapon:'rifle'});
 expect(stored.resetAt).toBeNull();
 expect(stored.tickets).toHaveLength(1);
});

it('shows family scores even when the campaign sync fails',async()=>{
 mocks.fetchProfile.mockRejectedValue(new Error('Sync unavailable'));
 mocks.leaderboard.mockResolvedValue([{user_id:'ann',display_name:'Ann',xp:150,best_score:90}]);
 await openSettings();
 fireEvent.click(screen.getByRole('tab',{name:'Leaderboard'}));
 expect((await screen.findByText('Ann')).closest('.frost-board-row')).toHaveTextContent('150 XP');
});
