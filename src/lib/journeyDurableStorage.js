import {browserRecords} from './browserRecords.js';
// A transactional, per-record store separate from account preferences. Native
// values are encrypted in the account directory; web values use IndexedDB.
import {Capacitor,registerPlugin} from '@capacitor/core';
const native=registerPlugin('SecureSession');
export function journeyDurableStorage(owner){
 if(Capacitor.isNativePlatform())return {
  async read(){const result=await native.readJourneyRecords({ownerID:owner});return result.records;},
  async commit(operations){await native.commitJourneyRecords({ownerID:owner,operations});}
 };
 return browserRecords(owner,'letm3go-journey-records');
}

export async function removeJourneyRecords(owner){
 const storage=journeyDurableStorage(owner),rows=await storage.read();
 await storage.commit(Object.keys(rows).map(key=>({key,remove:true})));
}
