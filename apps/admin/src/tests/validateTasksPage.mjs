import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
let slots=[],cursor=0,effects=[],dirty=true,tree;
const requests=[],masters=[];
let user={user_id:'central',role:'central_admin'};
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
globalThis.tasksHarness={
 useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;dirty=true;}];},
 useEffect(callback,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=callback();});}},
 useAuth:()=>({user}),
 api:{get:path=>new Promise((resolve,reject)=>masters.push({path,resolve,reject})),getPage:path=>new Promise((resolve,reject)=>requests.push({path,resolve,reject}))}
};
const result=await build({entryPoints:[fileURLToPath(new URL('../pages/TasksPage.tsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'task-fixtures',setup(b){
 b.onResolve({filter:/^(react|react\/jsx-runtime)$|\/lib\/(api|auth-context)$|\.module\.css$/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react'?'export const {useState,useEffect}=globalThis.tasksHarness;':a.path==='react/jsx-runtime'?'export const Fragment="fragment",jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;':a.path.endsWith('/api')?'export const api=globalThis.tasksHarness.api;':a.path.endsWith('/auth-context')?'export const useAuth=globalThis.tasksHarness.useAuth;':'export default new Proxy({}, {get:(_,key)=>key});'}));
}}]});
const compiled={exports:{}};new Function('module','exports',result.outputFiles[0].text)(compiled,compiled.exports);
function render(){for(let i=0;i<15&&dirty;i++){dirty=false;cursor=0;tree=compiled.exports.default();effects.splice(0).forEach(cb=>cb());}}
const nodes=n=>!n||typeof n!=='object'?[]:[n,...[n.props?.children].flat(Infinity).flatMap(nodes)];
const text=n=>n&&typeof n==='object'?[n.props?.children].flat(Infinity).map(text).join(''):String(n??'');
const field=label=>nodes(tree).find(n=>n.props?.['aria-label']===label);
const button=label=>nodes(tree).find(n=>n.type==='button'&&text(n)===label);
const options=label=>nodes(field(label)).filter(n=>n.type==='option');
const flush=async()=>{await new Promise(done=>setImmediate(done));render();};
const last=()=>requests.at(-1),params=()=>new URL(last().path,'https://test.invalid').searchParams;
async function resolve(data=[],total=data.length){last().resolve({data,meta:{total,page:Number(params().get('page')),per_page:50}});await flush();}
function change(label,value){field(label).props.onChange({target:{value,checked:value}});render();}
const siteRows=[{site_id:1,site_name:'Bareilly'},{site_id:2,site_name:'Ballabhgarh'},{site_id:3,site_name:'Belagavi'},{site_id:5,site_name:'New configured site'}];
const localityRows=[{site_id:1,locality_code:'01',locality_name:'Bareilly village'},{site_id:2,locality_code:'60',locality_name:'Naryala'},{site_id:3,locality_code:'60',locality_name:'Other sixty'}];
async function resolveMasters(){for(const req of masters.splice(0))req.resolve(req.path==='/masters/sites'?siteRows:localityRows);await flush();}
const row={task_id:'task-1',household_id:'2-60-0001-01',subject_id:'woman-1',task_type:'baseline_woman',form_code:'WQ',status:'planned',target_date:'2026-10-01'};
render();assert.equal(field('Study site').props.disabled,true);await resolveMasters();assert.ok(text(field('Study site')).includes('New configured site'));assert.ok(!text(field('Study site')).includes('Site 1'));
assert.ok(text(field('Village or locality')).includes('Naryala (Ballabhgarh)'));assert.equal(options('Village or locality').filter(n=>n.props.value?.endsWith(':60')).length,2);
assert.deepEqual(options('Form type').slice(1).map(n=>n.props.value),['HHQ','WQ','HRF','PEF','UF','PFF','POF','BAF','SBF','NFF','CDF','PSF']);assert.ok(text(field('Form type')).includes('BHQ'));assert.ok(text(field('Form type')).includes('BWQ'));
await resolve([row],101);assert.ok(text(tree).includes('BWQ'));button('Next').props.onClick();render();assert.equal(params().get('page'),'2');await resolve([row],101);
change('Study site','2');assert.equal(params().get('page'),'1');assert.equal(params().get('site_id'),'2');assert.ok(text(field('Village or locality')).includes('Naryala'));assert.ok(!text(field('Village or locality')).includes('Other sixty'));
change('Village or locality','2:60');assert.equal(params().get('locality_code'),'60');change('Form type','WQ');assert.equal(params().get('form_code'),'WQ');assert.equal(params().get('task_type'),null);
field('Status planned').props.onChange();render();field('Status in_progress').props.onChange();render();assert.equal(params().get('status'),'planned,in_progress');change('Overdue only',true);assert.equal(params().get('overdue'),'true');
assert.equal(params().get('site_id'),'2');assert.equal(params().get('locality_code'),'60');assert.equal(params().get('form_code'),'WQ');
await resolve([row],101);assert.ok(text(tree).includes('woman-1')||text(tree).includes('2-60-0001-01'),'planned overdue rows returned by API must remain visible');
change('Form type','PEF');const old=last();change('Form type','UF');await resolve([{...row,task_id:'latest',household_id:'LATEST'}]);old.resolve({data:[{...row,household_id:'STALE'}],meta:{total:1}});await flush();assert.ok(!text(tree).includes('STALE'));assert.ok(text(tree).includes('LATEST'));
change('Form type','PFF');const oldError=last();change('Form type','POF');await resolve([row]);oldError.reject(new Error('Stale error'));await flush();assert.ok(!text(tree).includes('Stale error'));
change('Study site','3');assert.equal(params().get('locality_code'),null);assert.equal(field('Village or locality').props.value,'');change('Study site','');change('Village or locality','3:60');assert.equal(params().get('site_id'),'3');assert.equal(params().get('locality_code'),'60');assert.equal(field('Study site').props.value,'3');
for(const status of ['planned','due','urgent','in_progress','overdue','completed','completed_on_time','completed_late','missed','cancelled','superseded','closed','closed_final_reason','disabled'])assert.ok(field(`Status ${status}`));
change('Study site','2');await resolve([row],101);
for(const [label,value] of [['Village or locality','2:60'],['Form type','PFF'],['Overdue only',false]]){
 button('Next').props.onClick();render();assert.equal(params().get('page'),'2');await resolve([row],101);change(label,value);assert.equal(params().get('page'),'1',`${label} resets pagination`);await resolve([row],101);
}
button('Next').props.onClick();render();await resolve([row],101);field('Status completed').props.onChange();render();assert.equal(params().get('page'),'1');await resolve([row],101);
change('Study site','');change('Village or locality','');change('Form type','');for(const status of ['planned','in_progress','completed']){field(`Status ${status}`).props.onChange();render();}
for(const key of ['site_id','locality_code','form_code','status','overdue'])assert.equal(params().get(key),null,`${key} clears`);await resolve();assert.ok(text(tree).includes('No tasks found'));
change('Form type','PEF');last().reject(new Error('List unavailable'));await flush();assert.ok(nodes(tree).some(n=>n.props.role==='alert'&&text(n).includes('List unavailable')));assert.ok(text(tree).includes('Count unavailable'));assert.ok(!text(tree).includes('No tasks found'));assert.equal(button('Next').props.disabled,true);
user={user_id:'manager',role:'site_data_manager',site_id:2};dirty=true;render();await resolveMasters();assert.deepEqual(options('Study site').map(n=>String(n.props.value)),['','2']);assert.equal(field('Study site').props.value,'2');assert.ok(!text(field('Village or locality')).includes('Other sixty'));await resolve([row]);
console.log('Tasks UI: configured sites/villages, form codes, stored statuses, server overdue rows, combined filters, pagination, clear, scope, errors and stale responses passed.');
