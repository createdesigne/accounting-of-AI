import {type Ledger,type RecordV2} from './model';

function initialDemo():Ledger{
 const end=new Date();
 const make=(id:string,title:string,min:number,account:string,status:'pending'|'booked'):RecordV2=>({schemaVersion:2,id,sourceId:id,title,tool:'ChatGPT',startedAt:new Date(end.getTime()-min*60000).toISOString(),endedAt:end.toISOString(),activeSeconds:min*60,timeSource:'measured',messages:[{role:'user',text:'問いの候補を比較して、研究の方向性を整理したい。'},{role:'assistant',text:'目的と対象から比較してみましょう。'}],captureScope:'partial',status,allocations:[{account,percent:100}],comment:'',version:1,deletedAt:null,proposal:null});
 return {schemaVersion:2,revision:0,records:[make('sample-main','研究テーマについての壁打ち',20,'思考探究費','pending'),make('sample-other','発表の構成を相談',35,'相談活動費','booked')],reflections:{}};
}

export async function demo(op:string,input:any){
 if(op==='health')return {available:true,storageAvailable:true,participantCodesAvailable:true,aiAvailable:true};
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
