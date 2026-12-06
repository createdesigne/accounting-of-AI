importScripts('simpleTracker.js','simpleConversation.js');
const KEY='thoughtLedgerExtensionV2';
const DEFAULT_URL='https://accounting-of-ai.vercel.app/accounting-of-AI/';
const ALLOWED_ORIGINS=new Set(['https://accounting-of-ai.vercel.app','http://localhost:8787','http://127.0.0.1:8787']);
let chain=Promise.resolve(),lastCapture=0;
const serialize=fn=>{const result=chain.then(fn);chain=result.catch(()=>{});return result;};
const isChat=url=>{try{const u=new URL(url);return u.protocol==='https:'&&['chatgpt.com','chat.openai.com'].includes(u.hostname)&&!/^\/(auth|settings|share)(\/|$)/.test(u.pathname)}catch{return false}};
async function read(){const value=(await chrome.storage.local.get(KEY))[KEY];return value||{auto:true,token:null,appUrl:DEFAULT_URL,tracker:SimpleTracker.empty()};}
async function write(s){await chrome.storage.local.set({[KEY]:s});await chrome.action.setBadgeText({text:s.tracker.current&&!s.tracker.current.pausedAt?'●':s.tracker.queue.some(r=>r.status!=='booked')?'!':''});await chrome.action.setBadgeBackgroundColor({color:'#254edb'});}
async function rpc(s,op,input={}){const base=new URL(s.appUrl);if(!ALLOWED_ORIGINS.has(base.origin))throw Error('送信先を確認してください。');const r=await fetch(base.origin+'/api/ledger/rpc',{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),headers:{'Content-Type':'application/json',...(s.token?{Authorization:'Bearer '+s.token}:{})},body:JSON.stringify({op,input})});let value;try{value=await r.json()}catch{throw Error('サーバーに接続できません。')};if(!r.ok){if(value.error?.code==='UNAUTHORIZED'){s.token=null;s.auto=false;}throw Error(({NOT_CONFIGURED:'運営者によるサーバー設定待ちです。',UNAUTHORIZED:'連携が切れました。もう一度スマホとつないでください。',STORAGE_UNAVAILABLE:'保存先に接続できません。時間と会話はPCに保持しています。'})[value.error?.code]||'送信できませんでした。再試行してください。')}return value;}
const page=url=>{const u=new URL(url);return u.pathname;};
async function capture(s,tabId){
 const c=s.tracker.current;if(!c||c.tabId!==tabId)return;
 try{const [result]=await chrome.scripting.executeScript({target:{tabId},func:extractConversationFromPage});const data=result?.result;if(!data||!isChat(data.url))return;const messages=(data.messages||[]).filter(m=>['user','assistant'].includes(m.role)).map(m=>({role:m.role,text:String(m.text||'').slice(0,16000)})).filter(m=>m.text);SimpleTracker.advance(s.tracker,{type:'snapshot',now:Date.now(),tabId,page:page(data.url),title:String(data.conversationTitle||'ChatGPTの会話').slice(0,160),messages:(()=>{let left=80000;return messages.slice(-20).reverse().map(m=>{const text=left>0?m.text.slice(-left):'';left-=text.length;return {...m,text}}).filter(m=>m.text).reverse()})()});}catch{/* A failed capture retains the latest matching snapshot and measured time. */}
}
async function schedule(s){if(s.tracker.current?.pausedAt)await chrome.alarms.create('simple-finalize',{when:s.tracker.current.pausedAt+30000});}
async function upload(s){if(!s.token)return;for(const r of s.tracker.queue){if(r.serverId||r.status==='booked')continue;try{const result=await rpc(s,'capture',r);r.serverId=result.record.id;r.status=result.record.status;r.uploadStatus='uploaded';s.error='';await write(s);}catch(e){s.error=e.message;break}}}
async function announce(s,previous){if(s.tracker.queue.length<=previous)return;await write(s);await upload(s);const latest=s.tracker.queue.at(-1);if(!latest.announced){latest.announced=true;await write(s);await chrome.windows.create({url:chrome.runtime.getURL('simplePopup.html')+'?prompt=1',type:'popup',width:440,height:740,focused:false}).catch(()=>{});}}
async function pause(tabId,now=Date.now()){const s=await read();if(!s.tracker.current||tabId&&s.tracker.current.tabId!==tabId)return;SimpleTracker.advance(s.tracker,{type:'pause',now,tabId});await capture(s,s.tracker.current.tabId);await write(s);await schedule(s);}
async function activity(message,sender,receivedAt){
 const s=await read();if(!s.token||!s.auto||!sender.tab?.id||!isChat(sender.tab.url))return;
 const tab=await chrome.tabs.get(sender.tab.id).catch(()=>null),window=tab?await chrome.windows.get(tab.windowId).catch(()=>null):null;
 if(!tab?.active||!window?.focused||!message.visible||!message.recent){await pause(sender.tab.id,receivedAt);return;}
 const before=s.tracker.queue.length;
 SimpleTracker.advance(s.tracker,{type:'active',now:receivedAt,id:crypto.randomUUID(),tabId:tab.id,page:page(tab.url)});
 if(Date.now()-lastCapture>10000||!s.tracker.current?.messages.length){await capture(s,tab.id);lastCapture=Date.now();}
 await write(s);await announce(s,before);
}
function publicState(s){const c=s.tracker.current;return {paired:Boolean(s.token),auto:s.auto,appUrl:s.appUrl,error:s.error||'',pairUrl:s.pairSecret?new URL(s.appUrl).href+'#/pair/'+s.challenge:null,recording:Boolean(c&&!c.pausedAt),paused:Boolean(c?.pausedAt),seconds:Math.floor((c?.durationMs||0)/1000),queue:s.tracker.queue.map(({messages,...r})=>({...r,messageCount:messages.length}))};}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(sender.id!==chrome.runtime.id)return false;
 if(message?.type==='simple:activity'){const receivedAt=Date.now();serialize(()=>activity(message,sender,receivedAt)).catch(()=>{});return false;}
 if(!sender.url?.startsWith(chrome.runtime.getURL(''))||sender.tab&&isChat(sender.tab.url))return false;
 if(!message?.type?.startsWith('simple:'))return false;
 serialize(async()=>{
  const s=await read(),before=s.tracker.queue.length;let result;
  if(message.type==='simple:pair'){
   if(!s.pairSecret||Date.now()-(s.pairCreatedAt||0)>600000){const bytes=crypto.getRandomValues(new Uint8Array(32));s.pairSecret=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s.pairSecret));s.challenge=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');s.pairCreatedAt=Date.now();}
  }else if(message.type==='simple:pairPoll'&&s.pairSecret){const paired=await rpc(s,'pair-claim',{secret:s.pairSecret});if(paired.status==='paired'){s.token=paired.token;s.auto=true;delete s.pairSecret;delete s.challenge;s.error='';}}
  else if(message.type==='simple:auto'){s.auto=message.enabled===true;if(!s.auto)SimpleTracker.advance(s.tracker,{type:'finish',now:Date.now()});}
  else if(message.type==='simple:finish'){if(s.tracker.current)await capture(s,s.tracker.current.tabId);SimpleTracker.advance(s.tracker,{type:'finish',now:Date.now()});}
  else if(message.type==='simple:retry'){await upload(s);}
  else if(message.type==='simple:handoff'){const r=s.tracker.queue.find(r=>r.sourceId===message.sourceId);if(!r)throw Error('記録がありません。');if(!r.serverId)await upload(s);if(!r.serverId)throw Error(s.error||'まだ送信できていません。');const h=await rpc(s,'handoff',{id:r.serverId});result={...h,url:new URL(s.appUrl).href+'#/receive/'+h.ticket};}
  else if(message.type==='simple:config'){const url=new URL(message.url);if(!ALLOWED_ORIGINS.has(url.origin))throw Error('許可されていない送信先です。');if(s.token||s.tracker.queue.length)throw Error('記録のある端末の送信先は変更できません。');s.appUrl=url.origin+'/accounting-of-AI/';delete s.pairSecret;}
  else if(message.type==='simple:status'&&s.token){try{const data=await rpc(s,'device-list');for(const r of s.tracker.queue){const remote=data.records.find(x=>x.id===r.serverId);if(remote)r.status=remote.status;}s.tracker.queue=s.tracker.queue.filter(r=>r.status!=='booked'||Date.now()-Date.parse(r.endedAt)<86400000);}catch(e){s.error=e.message;}}
  await write(s);await announce(s,before);return {ok:true,state:publicState(s),result};
 }).then(respond).catch(e=>respond({ok:false,error:e.message}));return true;
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='simple-finalize')serialize(async()=>{const s=await read(),before=s.tracker.queue.length;SimpleTracker.advance(s.tracker,{type:'expire',now:Date.now()});await write(s);await announce(s,before)}).catch(()=>{});});
chrome.tabs.onActivated.addListener(info=>{const now=Date.now();serialize(async()=>{const s=await read();if(s.tracker.current?.tabId!==info.tabId)await pause(undefined,now)}).catch(()=>{});});
chrome.windows.onFocusChanged.addListener(id=>{const now=Date.now();serialize(async()=>{const s=await read();if(!s.tracker.current)return;const tab=await chrome.tabs.get(s.tracker.current.tabId).catch(()=>null);if(!tab||tab.windowId!==id)await pause(undefined,now)}).catch(()=>{});});
chrome.tabs.onRemoved.addListener(id=>{const now=Date.now();serialize(()=>pause(id,now)).catch(()=>{});});
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url&&!isChat(change.url)){const now=Date.now();serialize(()=>pause(id,now)).catch(()=>{});}});
chrome.runtime.onStartup.addListener(()=>serialize(async()=>{const s=await read();if(s.tracker.current){s.tracker.current.pausedAt=s.tracker.current.accountedAt;SimpleTracker.advance(s.tracker,{type:'expire',now:Date.now()});}await write(s);await upload(s);}).catch(()=>{}));
