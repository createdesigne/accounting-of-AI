import { createHash,randomBytes,timingSafeEqual } from 'node:crypto';
import { LedgerError,fail,text,identifier,capture,allocations,suggestion } from './ledger-contract.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const TOKEN=/^[A-Za-z0-9_-]{43}$/;
export const emptyLedger=()=>({schemaVersion:2,revision:0,records:[],reflections:{}});
export function participantEntries(env={}){
 let parsed;try{parsed=JSON.parse(env.RESEARCH_PARTICIPANT_CODES_SHA256);}catch{return null}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return null;
 const entries=Object.entries(parsed);
 if(!entries.length||entries.length>100||entries.some(([id,digest])=>!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))||new Set(entries.map(([,digest])=>digest)).size!==entries.length)return null;
 return entries;
}
export function identify(env,code){
 if(typeof code!=='string'||! /^[\x21-\x7e]{20,128}$/.test(code))fail('INVALID_ACCESS_CODE',401);
 const entries=participantEntries(env);if(!entries)fail('NOT_CONFIGURED',503);
 const candidate=Buffer.from(hash(code),'hex');
 for(const [id,digest] of entries){if(timingSafeEqual(candidate,Buffer.from(digest,'hex')))return id;}
 fail('INVALID_ACCESS_CODE',401);
}
export function createLedgerService({storage,env={},access,providerFactory,now=()=>new Date()}={}) {
 const storageAvailable=Boolean(storage),participantCodesAvailable=Boolean(participantEntries(env));
 const available=storageAvailable&&participantCodesAvailable;
 const read=async key=>{const raw=await storage.get(key);return raw?JSON.parse(raw):null;};
 async function ledger(owner){return await read('data:'+owner)||emptyLedger();}
 async function mutate(owner,change){
  for(let i=0;i<6;i++){
   const old=await storage.get('data:'+owner);const state=old?JSON.parse(old):emptyLedger();
   if(state.schemaVersion!==2)fail('SCHEMA_MISMATCH',503);
   const result=change(state);state.revision++;
   const value=JSON.stringify(state);if(Buffer.byteLength(value)>8*1024*1024)fail('LEDGER_FULL',413);
   if(await storage.compareSwap('data:'+owner,old,value))return result;
  }fail('CONFLICT',409);
 }
 async function session(token){if(!TOKEN.test(token||''))fail('UNAUTHORIZED',401);const result=await read('session:'+hash(token));if(!result)fail('UNAUTHORIZED',401);return result;}
 async function issue(owner,role,deviceId=null){const token=random();await storage.set('session:'+hash(token),JSON.stringify({owner,role,deviceId}),90*86400);return token;}
 const requireWeb=s=>{if(s.role!=='web')fail('FORBIDDEN',403)};
 const recordOf=(state,id)=>{const r=state.records.find(r=>r.id===id&&!r.deletedAt);if(!r)fail('NOT_FOUND',404);return r;};
 async function receipt(s,id){const r=recordOf(await ledger(s.owner),id);if(s.role==='extension'&&r.deviceId!==s.deviceId)fail('FORBIDDEN',403);const ticket=random();await storage.set('ticket:'+hash(ticket),JSON.stringify({owner:s.owner,id}),900);return {ticket,record:{id:r.id,title:r.title,activeSeconds:r.activeSeconds,status:r.status},expiresAt:new Date(now().getTime()+900000).toISOString()};}
 return {available,async run(op,input={},token){
  if(op==='health')return {available,storageAvailable,participantCodesAvailable,aiAvailable:available&&Boolean(access?.available)};
  if(!available)fail('NOT_CONFIGURED',503);
  if(op==='login'){if(input.consent!==true)fail('CONSENT_REQUIRED');const owner=identify(env,input.code);return {token:await issue(owner,'web'),participantId:owner};}
  if(op==='pair-claim'){
   if(!TOKEN.test(input.secret||''))fail('INVALID_INPUT');
   const p=await read('pair:'+hash(input.secret));if(!p)return {status:'waiting'};
   return {status:'paired',token:p.token,participantId:p.owner};
  }
  const s=await session(token);
  if(op==='logout'){await storage.remove('session:'+hash(token));return {ok:true};}
  if(op==='pair-approve'){
   requireWeb(s);if(!/^[a-f0-9]{64}$/.test(input.challenge||''))fail('INVALID_INPUT');
   const key='pair:'+input.challenge;const prior=await read(key);if(prior){if(prior.owner!==s.owner)fail('ALREADY_PAIRED',409);return {ok:true};}
   const deviceId=random(),deviceToken=await issue(s.owner,'extension',deviceId);
   const ok=await storage.set(key,JSON.stringify({owner:s.owner,token:deviceToken}),600,true);
   if(!ok){await storage.remove('session:'+hash(deviceToken));fail('CONFLICT',409)}
   return {ok:true};
  }
  if(op==='list'){requireWeb(s);return {participantId:s.owner,...await ledger(s.owner)};}
  if(op==='device-list'){
   if(s.role!=='extension')fail('FORBIDDEN',403);
   const state=await ledger(s.owner);return {records:state.records.filter(r=>r.deviceId===s.deviceId&&!r.deletedAt).map(({id,title,activeSeconds,status,endedAt})=>({id,title,activeSeconds,status,endedAt}))};
  }
  if(op==='capture'||op==='import'){
   if(op==='capture'&&s.role!=='extension')fail('FORBIDDEN',403);if(op==='import')requireWeb(s);
   const parsed=capture(input,now());if(op==='capture'&&parsed.tool!=='ChatGPT')fail('UNSUPPORTED_TOOL');
   const fingerprint=hash(JSON.stringify(parsed));const id=hash(s.owner+'\0'+(s.deviceId||'legacy')+'\0'+parsed.sourceId).slice(0,32);
   const r=await mutate(s.owner,state=>{
    const prior=state.records.find(r=>r.id===id);if(prior){if(prior.fingerprint!==fingerprint)fail('DUPLICATE_CONFLICT',409);if(prior.deletedAt)fail('DELETED',410);return prior;}
    if(state.records.length>=2000)fail('LEDGER_FULL',413);
    const r={id,schemaVersion:2,...parsed,fingerprint,deviceId:s.deviceId,version:1,createdAt:now().toISOString(),status:op==='import'?'booked':'pending',allocations:op==='import'?allocations(input.allocations):[{account:'未分類',percent:100}],comment:op==='import'?text(input.comment||'',4000):'',proposal:null,deletedAt:null};state.records.push(r);return r;
   });return {record:r};
  }
  if(op==='handoff')return receipt(s,identifier(input.id));
  if(op==='receive'){
   requireWeb(s);if(!TOKEN.test(input.ticket||''))fail('EXPIRED_QR',410);const target=await read('ticket:'+hash(input.ticket));if(!target)fail('EXPIRED_QR',410);if(target.owner!==s.owner)fail('WRONG_ACCOUNT',403);return {record:recordOf(await ledger(s.owner),target.id)};
  }
  if(op==='book'||op==='delete'){
   requireWeb(s);const id=identifier(input.id);const result=await mutate(s.owner,state=>{
    const r=recordOf(state,id);if(r.version!==input.version)fail('CONFLICT',409);
    if(op==='book'){r.allocations=allocations(input.allocations);r.comment=text(input.comment??'',4000);r.status='booked';r.bookedAt=now().toISOString();}
    else {r.deletedAt=now().toISOString();r.messages=[];r.comment='';r.proposal=null;}
    r.version++;return r;
   });return {record:result};
  }
  if(op==='reflect'){
   requireWeb(s);if(!/^\d{4}-\d{2}-\d{2}$/.test(input.week))fail('INVALID_INPUT');
   await mutate(s.owner,state=>{if((state.reflections[input.week]?.version||0)!==input.version)fail('CONFLICT',409);state.reflections[input.week]={text:text(input.text,4000),version:input.version+1};});return {ok:true};
  }
  if(op==='analyze'){
   requireWeb(s);const id=identifier(input.id),lockKey='analysis:'+s.owner+':'+id;
   const lock=await storage.lock(lockKey,60);if(!lock)fail('ANALYZING',409);
   try{
    const r=recordOf(await ledger(s.owner),id);if(r.proposal||r.status==='booked')return {record:r};
    if(!r.messages.length)fail('NO_CONVERSATION',422);
    if(!access?.available||!providerFactory)fail('AI_NOT_CONFIGURED',503);
    const credential=await access.authorizeParticipant({participantId:s.owner,requestId:'allocation-v2:'+id+':'+random(),requestFingerprint:hash(JSON.stringify(r.messages))});
    const provider=providerFactory(credential);const result=await provider.suggestAllocations({messages:r.messages},{signal:AbortSignal.timeout(20000)});
    const proposal={...suggestion(result,r.messages),model:credential.model,createdAt:now().toISOString()};
    const record=await mutate(s.owner,state=>{const current=recordOf(state,id);if(current.proposal)return current;current.proposal=proposal;if(current.status==='pending')current.allocations=proposal.allocations;current.version++;return current;});
    return {record};
   }finally{await storage.unlock(lockKey,lock);}
  }
  fail('NOT_FOUND',404);
 }};
}
export function createLedgerHandler({service,allowedOrigins=[]}) {
 return async(req,res)=>{
  const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
  const origin=req.headers.origin;
  // Extension requests have chrome-extension origins; they still require scoped bearer credentials.
  if(origin&&!allowedOrigins.includes(origin)&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin))return reply(403,{error:{code:'FORBIDDEN'}});
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');}
  if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type, Authorization'});return res.end();}
  if(req.method!=='POST')return reply(405,{error:{code:'METHOD_NOT_ALLOWED'}});
  if(req.headers['content-type']?.split(';')[0]!=='application/json')return reply(400,{error:{code:'INVALID_INPUT'}});
  try{
   let body;if('body' in req){body=typeof req.body==='string'?req.body:JSON.stringify(req.body);}
   else{let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>400000)fail('TOO_LARGE',413);chunks.push(c);}body=Buffer.concat(chunks).toString('utf8');}
   if(typeof body!=='string'||Buffer.byteLength(body)>400000)fail('TOO_LARGE',413);
   let value;try{value=JSON.parse(body)}catch{fail('INVALID_INPUT')}
   if(!value||typeof value.op!=='string'||typeof value.input!=='object'||Array.isArray(value.input)||value.input===null)fail('INVALID_INPUT');
   const bearer=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
   return reply(200,await service.run(value.op,value.input,bearer));
  }catch(e){const code=e instanceof LedgerError?e.code:['RESEARCH_LIMIT_REACHED','RESEARCH_SERVICE_UNAVAILABLE'].includes(e?.code)?e.code:'SERVICE_ERROR';return reply(e instanceof LedgerError?e.status:code==='RESEARCH_LIMIT_REACHED'?429:503,{error:{code}});}
 };
}
