(function(root){
 'use strict';
 const GRACE=30000,MAX_GAP=15000;
 const empty=()=>({version:1,current:null,queue:[]});
 function finalize(state,now){const c=state.current;if(!c)return;const seconds=Math.floor(c.durationMs/1000);if(seconds>0)state.queue.push({sourceId:c.id,title:c.title||'ChatGPTの会話',tool:'ChatGPT',startedAt:new Date(c.startedAt).toISOString(),endedAt:new Date(c.accountedAt).toISOString(),activeSeconds:seconds,messages:c.messages||[],timeSource:'measured',uploadStatus:'waiting'});state.current=null;}
 function account(c,now){if(!c.pausedAt){const elapsed=Math.max(0,now-c.accountedAt);if(elapsed<=MAX_GAP)c.durationMs+=elapsed;c.accountedAt=now;}}
 function advance(state,event){const {now}=event;if(!Number.isFinite(now))return state;let c=state.current;
  if(event.type==='active'){
   if(c?.pausedAt&&now-c.pausedAt>=GRACE){finalize(state,now);c=null;}
   if(c&&(c.tabId!==event.tabId||c.page!==event.page)){
    // A new ChatGPT conversation gets its URL after the first turn. Preserve that exact session.
    if(c.tabId===event.tabId&&c.page==='/'&&/^\/c\//.test(event.page)){c.page=event.page;}
    else{account(c,now);finalize(state,now);c=null;}
   }
   if(!c){state.current={id:event.id,tabId:event.tabId,page:event.page,startedAt:now,accountedAt:now,durationMs:0,pausedAt:null,title:'ChatGPTの会話',messages:[]};}
   else{account(c,now);c.pausedAt=null;c.accountedAt=now;}
  }else if(event.type==='pause'){
   if(c&&(!event.tabId||c.tabId===event.tabId)&&!c.pausedAt){account(c,now);c.pausedAt=now;}
  }else if(event.type==='expire'){
   if(c?.pausedAt&&now-c.pausedAt>=GRACE)finalize(state,now);
  }else if(event.type==='finish'){
   if(c){account(c,now);finalize(state,now);}
  }else if(event.type==='snapshot'){
   if(c&&c.tabId===event.tabId&&c.page===event.page){c.title=event.title||c.title;c.messages=event.messages||[];}
  }
  return state;
 }
 root.SimpleTracker={empty,advance,GRACE};
})(globalThis);
