import { type Ledger,type RecordV2 } from './model';
const KEY='thought-ledger-session-v2';
export const DEMO=new URLSearchParams(location.search).get('demo')==='1';
export const token=()=>{try{return localStorage.getItem(KEY)||''}catch{return ''}};
export function setToken(value:string){if(value)localStorage.setItem(KEY,value);else localStorage.removeItem(KEY);}
const errors:Record<string,string>={NOT_CONFIGURED:'サーバーの初期設定待ちです。参加コードとデータ保存先を運営者が設定すると利用できます。',INVALID_ACCESS_CODE:'参加コードが正しくありません。',UNAUTHORIZED:'ログインし直してください。',WRONG_ACCOUNT:'このQRは別の参加者の記録です。連携した参加コードでログインしてください。',EXPIRED_QR:'QRの有効期限が切れました。PCでQRを再表示してください。',CONFLICT:'別の画面で更新されました。一覧から最新の記録を開き直してください。',ANALYZING:'配分案を作成しています。少し待ってから再試行してください。',AI_NOT_CONFIGURED:'AI分析の設定待ちです。手動で科目と割合を指定できます。',RESEARCH_LIMIT_REACHED:'AI分析の利用上限に達しました。手動で記帳できます。',NO_CONVERSATION:'会話を取得できませんでした。時間を残し、手動で記帳できます。',STORAGE_UNAVAILABLE:'保存先に接続できません。時間をおいて再試行してください。',SERVICE_ERROR:'処理できませんでした。手動で記帳するか、再試行してください。',INVALID_ALLOCATION:'科目を重複させず、正の整数で合計100%にしてください。',DELETED:'この記録は削除済みです。'};
export class ApiError extends Error{constructor(public code:string){super(errors[code]||'処理できませんでした。入力を確認し、再試行してください。')}}
export async function api<T=any>(op:string,input:object={}):Promise<T>{
 if(DEMO)return await demo(op,input) as T;
 const r=await fetch('/api/ledger/rpc',{method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(28000),headers:{'Content-Type':'application/json',...(token()?{Authorization:`Bearer ${token()}`}:{})},body:JSON.stringify({op,input})});
 let value;try{value=await r.json()}catch{throw new Error('サーバーに接続できませんでした。')}
 if(!r.ok){if(value.error?.code==='UNAUTHORIZED')setToken('');throw new ApiError(value.error?.code||'SERVICE_ERROR')};return value;
}
function initialDemo():Ledger{
 const end=new Date(),start=new Date(end.getTime()-1200000);
 const make=(id:string,title:string,min:number,account:string,status:'pending'|'booked'):RecordV2=>({schemaVersion:2,id,sourceId:id,title,tool:'ChatGPT',startedAt:new Date(end.getTime()-min*60000).toISOString(),endedAt:end.toISOString(),activeSeconds:min*60,timeSource:'measured',messages:[{role:'user',text:'問いの候補を比較して、研究の方向性を整理したい。'},{role:'assistant',text:'目的と対象から比較してみましょう。'}],captureScope:'partial',status,allocations:[{account,percent:100}],comment:'',version:1,deletedAt:null,proposal:null});
 return {schemaVersion:2,revision:0,records:[make('sample-main','研究テーマについての壁打ち',20,'思考探究費','pending'),make('sample-other','発表の構成を相談',35,'相談活動費','booked')],reflections:{}};
}
async function demo(op:string,input:any){
 if(op==='health')return {available:true,aiAvailable:true};
 let state:Ledger;try{state=JSON.parse(localStorage.getItem('thought-ledger-demo-v2')||'null')||initialDemo()}catch{state=initialDemo()}
 const save=()=>localStorage.setItem('thought-ledger-demo-v2',JSON.stringify(state));
 if(op==='list')return {...state,participantId:'デモ'};
 if(op==='login')return {token:'demo',participantId:'デモ'};
 if(op==='logout')return {ok:true};
 if(op==='reflect'){state.reflections[input.week]={text:input.text,version:input.version+1};save();return {ok:true};}
 const r=state.records.find(r=>r.id===input.id)||state.records[0];
 if(op==='analyze'){r.proposal={allocations:[{account:'思考探究費',percent:60},{account:'情報収集費',percent:40}],reasons:[{account:'思考探究費',reason:'問いの候補を比べています。',quote:'問いの候補を比較して',messageIndex:0}],model:'デモ（AI未接続）',createdAt:new Date().toISOString()};r.allocations=r.proposal.allocations;r.version++;save();return {record:r};}
 if(op==='book'){r.status='booked';r.allocations=input.allocations;r.comment=input.comment;r.version++;save();return {record:r};}
 if(op==='delete'){r.deletedAt=new Date().toISOString();save();return {record:r};}
 if(op==='receive')return {record:r};
 throw new Error('デモではこの操作を実行できません。');
}
