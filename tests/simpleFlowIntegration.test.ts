import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createLedgerService} from '../server/ledger.mjs';
import {createRedisLedgerStorage} from '../server/ledger-storage.mjs';
import {aggregate,bookedRecords,monthKey,monthlySeconds,pendingRecords,recordsInMonth,recordsInWeek,totalRecordSeconds,weekdaySeconds,weekKey} from '../src/simple/model.ts';

const participantCode='integration-participant-code-0123456789';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');

test('the packaged production extension is v0.6.0 and uses the automatic thought-ledger flow',()=>{
 const manifest=JSON.parse(readFileSync(new URL('../chrome-extension/manifest.json',import.meta.url),'utf8'));
 assert.equal(manifest.version,'0.6.0');
 assert.equal(manifest.background.service_worker,'simpleBackground.js');
 assert.equal(manifest.action.default_popup,'simplePopup.html');
 assert.ok(manifest.content_scripts.some((entry:any)=>entry.matches.includes('https://chatgpt.com/*')&&entry.js.includes('simpleContent.js')));
});

function redisHarness(){
 const data=new Map<string,string>();
 const fetchImpl=async(_url:string,options:any)=>{
  const args=JSON.parse(options.body),command=args[0];let result:any=null;
  if(command==='GET')result=data.get(args[1])??null;
  else if(command==='SET'){
   const nx=args.includes('NX');
   if(nx&&data.has(args[1]))result=null;else{data.set(args[1],args[2]);result='OK';}
  }else if(command==='DEL'){result=data.delete(args[1])?1:0;}
  else if(command==='EVAL'&&String(args[1]).includes("local old=redis.call('GET'")){
   const current=data.get(args[3])??'';
   if(current!==args[4])result=0;else{data.set(args[3],args[5]);result=1;}
  }else if(command==='EVAL'){
   if(data.get(args[3])===args[4]){data.delete(args[3]);result=1;}else result=0;
  }else throw new Error(`Unexpected Redis command: ${command}`);
  return {ok:true,json:async()=>({result})};
 };
 return {data,fetchImpl};
}

function setup({providerFails=false}={}){
 const redis=redisHarness();
 const env={
  RESEARCH_PARTICIPANT_CODES_SHA256:JSON.stringify({integration:hash(participantCode)}),
  UPSTASH_REDIS_REST_URL:'https://redis-integration.example',
  UPSTASH_REDIS_REST_TOKEN:'integration-redis-token-not-real',
  RESEARCH_QUOTA_NAMESPACE:'integration',
 };
 const storage=createRedisLedgerStorage(env,redis.fetchImpl as typeof fetch);
 const service=createLedgerService({
  storage,env,now:()=>new Date('2026-12-09T03:30:00.000Z'),
  access:{available:true,authorizeParticipant:async()=>({model:'gemini-integration'})},
  providerFactory:()=>({suggestAllocations:async()=>{
   if(providerFails)throw new Error('provider unavailable');
   return {allocations:[{account:'思考探究費',percent:60},{account:'情報収集費',percent:40}],reasons:[{account:'思考探究費',reason:'比較と検討',messageIndex:0,quote:'比較して',},{account:'情報収集費',reason:'情報確認',messageIndex:0,quote:'調べたい'}]};
  }}),
 });
 return {service,redis};
}

async function pair(service:any,webToken:string){
 const secret=randomBytes(32).toString('base64url'),challenge=hash(secret);
 await service.run('pair-approve',{challenge},webToken);
 const result=await service.run('pair-claim',{secret});
 assert.equal(result.status,'paired');
 return result.token;
}

const captureInput={
 sourceId:'extension-session-2026-12-09',title:'研究方針を比較する',tool:'ChatGPT',
 startedAt:'2026-12-09T03:10:00.000Z',endedAt:'2026-12-09T03:30:00.000Z',activeSeconds:1200,timeSource:'measured',
 messages:[{role:'user',text:'候補を比較して、関連情報を調べたい。'},{role:'assistant',text:'比較軸を整理しましょう。'}],
};

test('PC capture → QR → Gemini proposal → person booking → Redis reload → four-tab aggregation',async()=>{
 const {service,redis}=setup();
 const firstLogin=await service.run('login',{code:participantCode,consent:true});
 const extensionToken=await pair(service,firstLogin.token);
 const captured=await service.run('capture',captureInput,extensionToken);
 assert.equal(captured.record.status,'pending');

 const handoff=await service.run('handoff',{id:captured.record.id},extensionToken);
 const received=await service.run('receive',{ticket:handoff.ticket},firstLogin.token);
 assert.equal(received.record.activeSeconds,1200);
 const proposed=await service.run('analyze',{id:received.record.id},firstLogin.token);
 assert.deepEqual(proposed.record.proposal.allocations,[{account:'思考探究費',percent:60},{account:'情報収集費',percent:40}]);

 const confirmedAllocations=[{account:'学習活動費',percent:55},{account:'相談活動費',percent:45}];
 await service.run('book',{id:received.record.id,version:proposed.record.version,allocations:confirmedAllocations,comment:'提案を自分の使い道に合わせて修正'},firstLogin.token);
 await service.run('logout',{},firstLogin.token);

 const secondLogin=await service.run('login',{code:participantCode,consent:true});
 const ledger=await service.run('list',{},secondLogin.token);
 const booked=bookedRecords(ledger),pending=pendingRecords(ledger);
 assert.equal(booked.length,1);
 assert.equal(pending.length,0);
 assert.equal(booked[0].comment,'提案を自分の使い道に合わせて修正');
 assert.deepEqual(booked[0].allocations,confirmedAllocations);
 assert.notDeepEqual(booked[0].allocations,booked[0].proposal.allocations);

 const month=monthKey(booked[0].endedAt),week=weekKey(booked[0].endedAt);
 const homeRecords=recordsInMonth(booked,month),weeklyRecords=recordsInWeek(booked,week);
 assert.equal(totalRecordSeconds(booked),1200);
 assert.equal(totalRecordSeconds(homeRecords),1200);
 assert.equal(totalRecordSeconds(weeklyRecords),1200);
 assert.deepEqual(aggregate(homeRecords),[{account:'学習活動費',seconds:660},{account:'相談活動費',seconds:540}]);
 assert.deepEqual(aggregate(weeklyRecords),[{account:'学習活動費',seconds:660},{account:'相談活動費',seconds:540}]);
 assert.deepEqual(monthlySeconds(booked,[month]),[1200]);
 assert.equal(weekdaySeconds(booked).reduce((sum,value)=>sum+value,0),1200);
 assert.ok([...redis.data.keys()].some(key=>key.endsWith(':data:integration')),'booked ledger was persisted through the Redis adapter');
});

test('Gemini failure still permits a person-selected manual allocation to be saved',async()=>{
 const {service}=setup({providerFails:true});
 const login=await service.run('login',{code:participantCode,consent:true});
 const extensionToken=await pair(service,login.token);
 const {record}=await service.run('capture',{...captureInput,sourceId:'gemini-failure-session'},extensionToken);
 await assert.rejects(service.run('analyze',{id:record.id},login.token),/provider unavailable/);
 const saved=await service.run('book',{id:record.id,version:record.version,allocations:[{account:'未分類',percent:100}],comment:'AI失敗のため本人が選択'},login.token);
 assert.equal(saved.record.status,'booked');
 assert.deepEqual(saved.record.allocations,[{account:'未分類',percent:100}]);
});
