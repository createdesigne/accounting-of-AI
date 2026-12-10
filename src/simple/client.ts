import {demoModeEnabled} from './demo';
const KEY='thought-ledger-session-v2';
// Fictional records are available only from the Vite development server. A
// production build ignores ?demo=1 so Vercel can never present sample data.
export const DEMO=demoModeEnabled(typeof location==='undefined'?'':location.search,import.meta.env.DEV);
export const token=()=>{try{return localStorage.getItem(KEY)||''}catch{return ''}};
export function setToken(value:string){if(value)localStorage.setItem(KEY,value);else localStorage.removeItem(KEY);}
const errors:Record<string,string>={NOT_CONFIGURED:'本番環境の初期設定が完了していません。参加コード設定とRedis接続を運営者が確認してください。',INVALID_ACCESS_CODE:'参加コードが一致しません。入力内容を確認し、続く場合は運営者にVercelへ登録済みのコードか確認してください。',UNAUTHORIZED:'ログインし直してください。',WRONG_ACCOUNT:'このQRは別の参加者の記録です。連携した参加コードでログインしてください。',EXPIRED_QR:'QRの有効期限が切れました。PCでQRを再表示してください。',CONFLICT:'別の画面で更新されました。一覧から最新の記録を開き直してください。',ANALYZING:'配分案を作成しています。少し待ってから再試行してください。',AI_NOT_CONFIGURED:'AI分析の設定待ちです。手動で科目と割合を指定できます。',RESEARCH_LIMIT_REACHED:'AI分析の利用上限に達しました。手動で記帳できます。',NO_CONVERSATION:'会話を取得できませんでした。時間を残し、手動で記帳できます。',STORAGE_UNAVAILABLE:'Redisの保存先に接続できません。時間をおいて再試行してください。',SERVICE_ERROR:'処理できませんでした。手動で記帳するか、再試行してください。',INVALID_ALLOCATION:'科目を重複させず、正の整数で合計100%にしてください。',DELETED:'この記録は削除済みです。'};
export class ApiError extends Error{constructor(public code:string){super(errors[code]||'処理できませんでした。入力を確認し、再試行してください。')}}
export async function api<T=any>(op:string,input:object={}):Promise<T>{
 if(import.meta.env.DEV&&DEMO){
  const {demo}=await import('./demoClient');
  return await demo(op,input) as T;
 }
 const r=await fetch('/api/ledger/rpc',{method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(28000),headers:{'Content-Type':'application/json',...(token()?{Authorization:`Bearer ${token()}`}:{})},body:JSON.stringify({op,input})});
 let value;try{value=await r.json()}catch{throw new Error('サーバーに接続できませんでした。')}
 if(!r.ok){if(value.error?.code==='UNAUTHORIZED')setToken('');throw new ApiError(value.error?.code||'SERVICE_ERROR')};return value;
}
