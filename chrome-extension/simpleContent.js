(()=>{
 if(globalThis.__simpleLedgerWatcher)return;globalThis.__simpleLedgerWatcher=true;
 let lastActivity=Date.now();
 const send=()=>{try{chrome.runtime.sendMessage({type:'simple:activity',visible:document.visibilityState==='visible'&&document.hasFocus(),recent:Date.now()-lastActivity<300000}).catch(()=>{})}catch{clearInterval(timer)}};
 for(const name of ['pointerdown','keydown','wheel','touchstart'])window.addEventListener(name,()=>{lastActivity=Date.now();send()},{capture:true,passive:true});
 window.addEventListener('focus',send);window.addEventListener('blur',send);document.addEventListener('visibilitychange',send);
 const timer=setInterval(send,5000);send();
})();
