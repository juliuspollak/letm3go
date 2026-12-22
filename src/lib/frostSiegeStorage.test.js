import 'fake-indexeddb/auto';
import {expect,it} from 'vitest';
import {frostStorage,removeFrostStorage} from './frostSiegeStorage.js';
import {emptyProfile} from './frostSiegeProfile.js';
import {saveProfile,storageKey} from './frostSiegeStore.js';

it('migrates logs atomically, remembers held IDs and deletes only the chosen account',async()=>{
 const profile={...emptyProfile(),xp:300,outbox:[{id:'legacy',payload:{id:'legacy'}}]};
 saveProfile(profile,'one');
 const store=frostStorage('one');
 const old=await store.read();
 expect(old.xp).toBe(300);
 await store.reserve();
 expect(await store.write(old,true)).toBe(true);
 expect(localStorage.getItem(storageKey('one'))).toBeNull();
 old.outbox[0].held=true;
 await store.write(old);
 expect((await frostStorage('one').read()).outbox[0].held).toBe(true);
 await frostStorage('two').write(profile);
 await removeFrostStorage('one');
 expect((await frostStorage('one').read()).outbox).toEqual([]);
 expect((await frostStorage('two').read()).xp).toBe(300);
});

it('retains the completed suffix when IndexedDB refuses a transaction',async()=>{
 const store=frostStorage('full',{read:async()=>({}),commit:async()=>{throw new Error('QuotaExceededError');}});
 await expect(store.reserve()).rejects.toThrow(/Quota/);
 const profile={...emptyProfile(),outbox:[{id:'saved',payload:{id:'saved',inputs:[[4,25,43]]}}]};
 expect(await store.write(profile,true)).toBe(true);
 const recovered=await frostStorage('full').read();
 expect(recovered.outbox[0].payload).toEqual(profile.outbox[0].payload);
});
