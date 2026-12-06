const databaseName='english-learning-hub-student';
const storeName='session';
let pending=Promise.resolve();

function inOrder(operation){
  const result=pending.then(operation);
  pending=result.catch(()=>{});
  return result;
}

async function access(mode,operation){
  const database=await new Promise((resolve,reject)=>{
    const open=indexedDB.open(databaseName,1);
    open.onupgradeneeded=()=>open.result.createObjectStore(storeName);
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const transaction=database.transaction(storeName,mode);
      const request=operation(transaction.objectStore(storeName));
      transaction.oncomplete=()=>resolve(request.result);
      transaction.onabort=()=>reject(transaction.error);
    });
  }finally{database.close()}
}

export function saveStudentSession(token,slot='remembered'){
  return inOrder(async()=>{
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(token));
    await access('readwrite',store=>store.put({key,iv,ciphertext},slot));
  });
}

export function readStudentSession(slot='remembered'){
  return inOrder(async()=>{
    const saved=await access('readonly',store=>store.get(slot));
    if(!saved)return null;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv},saved.key,saved.ciphertext);
    return new TextDecoder().decode(plain);
  });
}

export function clearStudentSession(slot='remembered'){
  return inOrder(()=>access('readwrite',store=>store.delete(slot)));
}
