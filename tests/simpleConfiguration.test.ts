import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createLedgerService,participantEntries} from '../server/ledger.mjs';
import {createMemoryLedgerStorage,createRedisLedgerStorage,redisLedgerConfiguration} from '../server/ledger-storage.mjs';
import {demoModeEnabled} from '../src/simple/demo.ts';

const code='configuration-test-code-0123456789';
const digest=createHash('sha256').update(code).digest('hex');

test('fictional demo data is impossible in a production build',()=>{
 assert.equal(demoModeEnabled('?demo=1',false),false);
 assert.equal(demoModeEnabled('?demo=1',true),true);
 assert.equal(demoModeEnabled('',true),false);
});

test('health separates Redis configuration from participant-code configuration',async()=>{
 const validCodes={RESEARCH_PARTICIPANT_CODES_SHA256:JSON.stringify({participant:digest})};
 const ready=createLedgerService({storage:createMemoryLedgerStorage(),env:validCodes,access:{available:true}});
 assert.deepEqual(await ready.run('health'),{available:true,storageAvailable:true,participantCodesAvailable:true,aiAvailable:true});

 const missingRedis=createLedgerService({storage:null,env:validCodes,access:{available:true}});
 assert.deepEqual(await missingRedis.run('health'),{available:false,storageAvailable:false,participantCodesAvailable:true,aiAvailable:false});

 const malformedCodes=createLedgerService({storage:createMemoryLedgerStorage(),env:{RESEARCH_PARTICIPANT_CODES_SHA256:'{"participant":"not-a-sha256"}'},access:{available:true}});
 assert.deepEqual(await malformedCodes.run('health'),{available:false,storageAvailable:true,participantCodesAvailable:false,aiAvailable:false});
 await assert.rejects(malformedCodes.run('login',{code,consent:true}),/NOT_CONFIGURED/);
 await assert.rejects(ready.run('login',{code:'wrong-configuration-code-012345',consent:true}),/INVALID_ACCESS_CODE/);
});

test('participant and Redis configuration validators fail closed without exposing values',()=>{
 assert.deepEqual(participantEntries({RESEARCH_PARTICIPANT_CODES_SHA256:JSON.stringify({participant:digest})}),[['participant',digest]]);
 for(const value of [undefined,'{}','[]',JSON.stringify([digest]),'{"bad id":"'+digest+'"}','{"participant":"ABC"}',JSON.stringify({one:digest,two:digest})])assert.equal(participantEntries({RESEARCH_PARTICIPANT_CODES_SHA256:value}),null);

 const valid={UPSTASH_REDIS_REST_URL:'https://redis.example',UPSTASH_REDIS_REST_TOKEN:'redis-token-not-real-123456',RESEARCH_QUOTA_NAMESPACE:'production'};
 assert.deepEqual(redisLedgerConfiguration(valid),{url:'https://redis.example/',token:valid.UPSTASH_REDIS_REST_TOKEN,namespace:'production'});
 assert.ok(createRedisLedgerStorage(valid,async()=>{throw new Error('unused')}) as object);
 for(const invalid of [
  {...valid,UPSTASH_REDIS_REST_URL:'http://redis.example'},
  {...valid,UPSTASH_REDIS_REST_URL:'not a url'},
  {...valid,UPSTASH_REDIS_REST_TOKEN:'short'},
  {...valid,RESEARCH_QUOTA_NAMESPACE:'bad namespace'},
 ]){
  assert.equal(redisLedgerConfiguration(invalid),null);
  assert.equal(createRedisLedgerStorage(invalid),null);
 }
});
