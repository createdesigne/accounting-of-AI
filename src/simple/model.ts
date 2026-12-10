export const ACCOUNTS=['思考探究費','情報収集費','相談活動費','学習活動費','成果物利用費','その他AI利用費','成果物資産','仕掛成果物','未分類'] as const;
export type Allocation={account:string;percent:number};
export type Message={role:'user'|'assistant';text:string};
export type RecordV2={schemaVersion:2;id:string;sourceId:string;title:string;tool:string;startedAt:string;endedAt:string;activeSeconds:number;timeSource:'measured'|'manual';messages:Message[];captureScope:string;status:'pending'|'booked';allocations:Allocation[];comment:string;version:number;deletedAt:string|null;proposal:null|{allocations:Allocation[];reasons:{account:string;reason:string;quote:string;messageIndex:number}[];model:string;createdAt:string}};
export type Ledger={schemaVersion:2;revision:number;records:RecordV2[];reflections:Record<string,{text:string;version:number}>;participantId?:string};
export function validAllocations(rows:Allocation[]){return rows.length>0&&rows.length<=ACCOUNTS.length&&new Set(rows.map(a=>a.account)).size===rows.length&&rows.every(a=>(ACCOUNTS as readonly string[]).includes(a.account)&&Number.isInteger(a.percent)&&a.percent>0&&a.percent<=100)&&rows.reduce((n,a)=>n+a.percent,0)===100;}
/** Largest remainders conserve every measured second, including short sessions. */
export function allocateSeconds(seconds:number,rows:Allocation[]){
 if(!Number.isInteger(seconds)||seconds<0||!validAllocations(rows))throw Error('Invalid allocation');
 const parts=rows.map((a,index)=>({...a,index,seconds:Math.floor(seconds*a.percent/100),remainder:seconds*a.percent%100}));
 let left=seconds-parts.reduce((n,a)=>n+a.seconds,0);
 for(const a of [...parts].sort((a,b)=>b.remainder-a.remainder||a.index-b.index)){if(left-->0)a.seconds++;}
 return parts.map(({account,percent,seconds})=>({account,percent,seconds}));
}
export function formatTime(seconds:number){const min=Math.floor(seconds/60),sec=seconds%60;return `${min}分${sec?`${sec}秒`:''}`;}
export function monthKey(value:string){const d=new Date(value);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;}
export function weekKey(value:string|Date){const d=new Date(value);d.setHours(0,0,0,0);d.setDate(d.getDate()-(d.getDay()+6)%7);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function aggregate(records:RecordV2[]){const sums=new Map<string,number>();for(const r of records.filter(r=>r.status==='booked'&&!r.deletedAt))for(const a of allocateSeconds(r.activeSeconds,r.allocations))sums.set(a.account,(sums.get(a.account)||0)+a.seconds);return [...sums].map(([account,seconds])=>({account,seconds}));}
export function bookedRecords(ledger:Ledger){return ledger.records.filter(record=>!record.deletedAt&&record.status==='booked');}
export function pendingRecords(ledger:Ledger){return ledger.records.filter(record=>!record.deletedAt&&record.status==='pending');}
export function recordsInMonth(records:RecordV2[],month:string){return records.filter(record=>monthKey(record.endedAt)===month).sort((a,b)=>Date.parse(b.endedAt)-Date.parse(a.endedAt)||a.id.localeCompare(b.id));}
export function recordsInWeek(records:RecordV2[],week:string){return records.filter(record=>weekKey(record.endedAt)===week);}
export function totalRecordSeconds(records:RecordV2[]){return records.reduce((sum,record)=>sum+record.activeSeconds,0);}
export function monthlySeconds(records:RecordV2[],months:string[]){return months.map(month=>totalRecordSeconds(recordsInMonth(records,month)));}
export function weekdaySeconds(records:RecordV2[]){return Array.from({length:7},(_,index)=>records.filter(record=>(new Date(record.endedAt).getDay()+6)%7===index).reduce((sum,record)=>sum+record.activeSeconds,0));}
export function migrateLegacyRecord(record:any,conversation:any=null):Omit<RecordV2,'id'|'version'|'proposal'|'deletedAt'|'schemaVersion'|'status'>{
 if(!record||typeof record.id!=='string'||!Number.isInteger(record.activeSeconds)||record.activeSeconds<1)throw Error('旧記録の時間を確認できません');
 const endedAt=record.endedAt||record.recordedAt;
 const startedAt=record.startedAt||new Date(Date.parse(endedAt)-record.activeSeconds*1000).toISOString();
 const account=record.accountingDisposition==='asset'?'成果物資産':record.accountingDisposition==='work-in-progress'?'仕掛成果物':(ACCOUNTS as readonly string[]).includes(record.accountingAccount)?record.accountingAccount:'未分類';
 const tools:Record<string,string>={chatgpt:'ChatGPT',claude:'Claude',gemini:'Gemini',other:'その他'};
 return {sourceId:`legacy:${record.id}`,title:conversation?.title||record.manualNotes?.interactionSummary?.slice(0,160)||'以前の利用記録',tool:tools[record.aiService]||'その他',startedAt,endedAt,activeSeconds:record.activeSeconds,timeSource:record.timeSource==='measured'?'measured':'manual',captureScope:record.privacy==='full'?'partial':'time-only',messages:record.privacy==='full'?(conversation?.messages||[]).filter((m:any)=>['user','assistant'].includes(m.role)).slice(-200):[],allocations:[{account,percent:100}],comment:record.selfReflection||''};
}

export function sharePercentages(values:{seconds:number}[]){
 const total=values.reduce((n,a)=>n+a.seconds,0);if(!total)return values.map(()=>0);
 const rows=values.map((a,index)=>({index,percent:Math.floor(a.seconds*100/total),remainder:a.seconds*100%total}));
 let left=100-rows.reduce((n,a)=>n+a.percent,0);
 for(const row of [...rows].sort((a,b)=>b.remainder-a.remainder||a.index-b.index))if(left-->0)row.percent++;
 return rows.map(a=>a.percent);
}
