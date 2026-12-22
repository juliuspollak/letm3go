// The WebView and web app both use transactional IndexedDB. Only new logs
// are written. Acknowledgements and the new profile commit in one transaction.
import {browserRecords} from './browserRecords.js';
import {loadProfile,normalizeProfile,saveProfile,storageKey} from './frostSiegeStore.js';

const database='letm3go-frost-records';
const writers=new Map();
const unsaved=new Map();
function serialize(owner,operation){
 const task=(writers.get(owner)||Promise.resolve()).then(operation,operation);
 writers.set(owner,task);
 const clear=()=>{if(writers.get(owner)===task)writers.delete(owner);};
 task.then(clear,clear);
 return task;
}

export function frostStorage(owner,records=browserRecords(owner||'guest',database)){
 const durable=new Set();
 const legacy=storageKey(owner);
 const emergency=legacy+':recovery';
 const read=()=>serialize(owner,async()=>{
  if(unsaved.has(owner))return unsaved.get(owner);
  if(!globalThis.indexedDB)return loadProfile(owner);
  const rows=await records.read();
  let profile=loadProfile(owner);
  if(rows.profile){
   const {ids,...meta}=rows.profile;
   const entries=ids.map(id=>JSON.parse(rows['run:'+id]));
   if(entries.some(row=>!row))throw new Error('Incomplete siege save');
   profile=normalizeProfile({...meta,outbox:entries});
   ids.forEach(id=>durable.add(id));
  }
  let fallback;
  try{fallback=localStorage.getItem(emergency);}catch{/* IndexedDB is independent. */}
  if(fallback){
   const {ids,extra,...meta}=JSON.parse(fallback);
   const logs=new Map([...profile.outbox,...extra].map(entry=>[entry.id,entry]));
   profile=normalizeProfile({...meta,outbox:ids.map(id=>logs.get(id))});
  }
  const held=new Set(profile.heldIds||[]);
  for(const entry of profile.outbox)if(held.has(entry.id))entry.held=true;
  return profile;
 });
 // Preallocate more than the largest compact log before allowing ranked play.
 // Replacing this slot with the completed run is one atomic operation.
 const reserve=()=>serialize(owner,async()=>{
  if(!globalThis.indexedDB)throw new Error('Offline storage unavailable');
  await records.commit([{key:'reserve',value:new Uint8Array(2000000)}]);
 });
 const write=(profile,finished=false)=>serialize(owner,async()=>{
  if(!globalThis.indexedDB)return saveProfile(profile,owner);
  const {outbox,...meta}=profile;
  meta.heldIds=outbox.filter(e=>e.held).map(e=>e.id);
  const ids=outbox.map(e=>e.id);
  const extra=outbox.filter(e=>!durable.has(e.id));
  const operations=extra.map(entry=>({key:'run:'+entry.id,value:JSON.stringify(entry)}));
  for(const id of durable)if(!ids.includes(id))operations.push({key:'run:'+id,remove:true});
  if(finished)operations.push({key:'reserve',remove:true});
  operations.push({key:'profile',value:{...meta,ids}});
  try{await records.commit(operations);}
  catch{
   try{localStorage.setItem(emergency,JSON.stringify({...meta,ids,extra}));unsaved.delete(owner);return true;}
   catch{unsaved.set(owner,profile);return false;}
  }
  unsaved.delete(owner);
  durable.clear();ids.forEach(id=>durable.add(id));
  try{localStorage.removeItem(emergency);localStorage.removeItem(legacy);}catch{/* IndexedDB committed. */}
  return true;
 });
 return {read,write,reserve};
}

export function removeFrostStorage(owner){
 return serialize(owner,async()=>{
  unsaved.delete(owner);
  if(globalThis.indexedDB){
   const records=browserRecords(owner,database);
   const rows=await records.read();
   await records.commit(Object.keys(rows).map(key=>({key,remove:true})));
  }
  for(const key of [storageKey(owner),storageKey(owner)+':recovery','letm3go:frost-device:'+owner])localStorage.removeItem(key);
 });
}
