export function browserRecords(owner,database){
 let opening;
 const open=()=>opening??=new Promise((resolve,reject)=>{
  if(!globalThis.indexedDB){reject(new Error('Durable storage is unavailable. Nothing was saved.'));return;}
  const request=indexedDB.open(database,1);
  request.onupgradeneeded=()=>request.result.createObjectStore('records',{keyPath:['owner','key']});
  request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Close the other app tab to open storage.'));
  request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>db.close();resolve(db);};
 }).catch(error=>{opening=null;throw error;});
 return {
  async read(){const db=await open();return new Promise((resolve,reject)=>{
   const tx=db.transaction('records','readonly'),rows={};
   const request=tx.objectStore('records').openCursor(IDBKeyRange.bound([owner,''],[owner,'\uffff']));
   request.onsuccess=()=>{const cursor=request.result;if(cursor){rows[cursor.value.key]=cursor.value.value;cursor.continue();}};
   tx.oncomplete=()=>resolve(rows);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });},
  async commit(operations){const db=await open();return new Promise((resolve,reject)=>{
   const tx=db.transaction('records','readwrite',{durability:'strict'}),store=tx.objectStore('records');
   try{for(const {key,value,remove} of operations)if(remove)store.delete([owner,key]);else store.put({owner,key,value});}
   catch(error){tx.abort();reject(error);}
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||new Error('Storage transaction failed.'));tx.onerror=()=>reject(tx.error);
  });}
 };
}
