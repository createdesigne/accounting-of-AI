export function demoModeEnabled(search:string,development:boolean){
 return development&&new URLSearchParams(search).get('demo')==='1';
}
