import { randomBytes } from 'node:crypto';
import { LedgerError } from './ledger-contract.mjs';
const CAS=`local old=redis.call('GET',KEYS[1]); if (old or '')~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1`;
const RELEASE=`if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0`;
export function redisLedgerConfiguration(env={}) {
 const url=env.UPSTASH_REDIS_REST_URL||env.KV_REST_API_URL,token=env.UPSTASH_REDIS_REST_TOKEN||env.KV_REST_API_TOKEN,namespace=env.RESEARCH_QUOTA_NAMESPACE;
 let parsed;try{parsed=new URL(url)}catch{return null}
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash||typeof token!=='string'||!/^[\x21-\x7e]{20,4096}$/.test(token)||! /^[a-zA-Z0-9_-]{1,64}$/.test(namespace||''))return null;
 return {url:parsed.toString(),token,namespace};
}
export function createRedisLedgerStorage(env,fetchImpl=fetch) {
 const configuration=redisLedgerConfiguration(env);if(!configuration)return null;
 const {url,token,namespace}=configuration,prefix=`{ledger-v2:${namespace}}:`;
 async function command(args){try{const r=await fetchImpl(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(args)});if(!r.ok)throw Error();const data=await r.json();if(data.error)throw Error();return data.result;}catch{throw new LedgerError('STORAGE_UNAVAILABLE',503)}}
 return {
  async get(key){return await command(['GET',prefix+key]);},
  async set(key,value,ttl,nx=false){return await command(['SET',prefix+key,value,...(ttl?['EX',String(ttl)]:[]),...(nx?['NX']:[])]);},
  async remove(key){await command(['DEL',prefix+key]);},
  async compareSwap(key,old,value){return (await command(['EVAL',CAS,'1',prefix+key,old??'',value]))===1;},
  async lock(key,ttl=60){const id=randomBytes(24).toString('base64url');const ok=await this.set(key,id,ttl,true);return ok?id:null;},
  async unlock(key,id){await command(['EVAL',RELEASE,'1',prefix+key,id]);}
 };
}
// Explicit injection for tests and local development only. Production never falls back to memory.
export function createMemoryLedgerStorage(now=()=>Date.now()) {
 const data=new Map();
 const current=k=>{const v=data.get(k);if(v?.expires&&v.expires<=now()){data.delete(k);return null;}return v?.value??null;};
 const storage={
 async get(k){return current(k);},
 async set(k,v,ttl,nx=false){if(nx&&current(k)!==null)return null;data.set(k,{value:v,expires:ttl?now()+ttl*1000:null});return 'OK';},
 async remove(k){data.delete(k);},
 async compareSwap(k,old,v){if(current(k)!==old)return false;data.set(k,{value:v,expires:null});return true;},
 async lock(k,ttl=60){const id=randomBytes(24).toString('base64url');return await storage.set(k,id,ttl,true)?id:null;},
 async unlock(k,id){if(await storage.get(k)===id)await storage.remove(k);}
 };return storage;
}
