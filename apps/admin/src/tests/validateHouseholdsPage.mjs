import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
let slots=[],cursor=0,effects=[],dirty=true,tree;
const requests=[],masters=[],posts=[];
let user={user_id:'central',role:'central_admin'};
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
globalThis.householdsHarness={
 useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;dirty=true;}];},
 useEffect(callback,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=callback();});}},
 useAuth:()=>({user}),
 api:{get:path=>new Promise((resolve,reject)=>masters.push({path,resolve,reject})),getPage:path=>new Promise((resolve,reject)=>requests.push({path,resolve,reject})),post:(path,body)=>new Promise((resolve,reject)=>posts.push({path,body,resolve,reject}))}
};
const result=await build({entryPoints:[fileURLToPath(new URL('../pages/HouseholdsPage.tsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'household-fixtures',setup(b){
 b.onResolve({filter:/^(react|react\/jsx-runtime)$|\/lib\/(api|auth-context)$|\.module\.css$/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react'?'export const {useState,useEffect}=globalThis.householdsHarness;':a.path==='react/jsx-runtime'?'export const Fragment="fragment",jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;':a.path.endsWith('/api')?'export const api=globalThis.householdsHarness.api;':a.path.endsWith('/auth-context')?'export const useAuth=globalThis.householdsHarness.useAuth;':'export default new Proxy({}, {get:(_,key)=>key});'}));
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
function change(label,value){field(label).props.onChange({target:{value}});render();}
const siteRows=[{site_id:1,site_name:'Bareilly'},{site_id:2,site_name:'Ballabhgarh'},{site_id:3,site_name:'Belagavi'},{site_id:5,site_name:'New configured site'}];
const localityRows=[{site_id:1,locality_code:'01',locality_name:'Bareilly village'},{site_id:2,locality_code:'60',locality_name:'Naryala'},{site_id:3,locality_code:'60',locality_name:'Other sixty'}];
async function resolveMasters(){for(const req of masters.splice(0))req.resolve(req.path==='/masters/sites'?siteRows:localityRows);await flush();}
const row={household_id:'2-60-0001-01',household_head_name:'Example Head'};
render();assert.equal(field('Study site').props.disabled,true);await resolveMasters();assert.ok(text(field('Study site')).includes('New configured site'));assert.ok(!text(field('Study site')).includes('Site 1'));
assert.ok(text(field('Village or locality')).includes('Naryala (Ballabhgarh)'));assert.equal(options('Village or locality').filter(n=>n.props.value?.endsWith(':60')).length,2);
await resolve([row],101);button('Next').props.onClick();render();assert.equal(params().get('page'),'2');await resolve([row],101);
change('Study site','2');assert.equal(params().get('page'),'1');assert.equal(params().get('site_id'),'2');assert.ok(text(field('Village or locality')).includes('Naryala'));assert.ok(!text(field('Village or locality')).includes('Other sixty'));
change('Village or locality','2:60');assert.equal(params().get('locality_code'),'60');change('Household status','excluded');assert.equal(params().get('cohort_status'),'excluded');
change('Search households','  Test Head  ');assert.equal(params().get('search'),'Test Head');assert.equal(params().get('site_id'),'2');assert.equal(params().get('locality_code'),'60');assert.equal(params().get('cohort_status'),'excluded');
const old=last();change('Search households','Latest');await resolve([{...row,household_head_name:'Latest accepted'}]);old.resolve({data:[{...row,household_head_name:'STALE'}],meta:{total:1}});await flush();assert.ok(!text(tree).includes('STALE'));assert.ok(text(tree).includes('Latest accepted'));
change('Search households','will fail late');const staleError=last();change('Search households','new');await resolve([row]);staleError.reject(new Error('Stale error'));await flush();assert.ok(!text(tree).includes('Stale error'));
change('Study site','3');assert.equal(params().get('locality_code'),null);assert.equal(field('Village or locality').props.value,'');
change('Study site','');change('Village or locality','3:60');assert.equal(params().get('site_id'),'3');assert.equal(params().get('locality_code'),'60');assert.equal(field('Study site').props.value,'3');
for(const status of ['listed','enrolled','active','empty_at_baseline','refused','not_found','excluded','closed']){change('Household status',status);assert.equal(params().get('cohort_status'),status);}
change('Household status','');change('Search households','   ');assert.equal(params().get('cohort_status'),null);assert.equal(params().get('search'),null);await resolve();assert.ok(text(tree).includes('No households found'));
change('Study site','2');await resolve([row],101);
for(const [label,value] of [['Search households','pagination test'],['Village or locality','2:60'],['Household status','refused']]){
 button('Next').props.onClick();render();assert.equal(params().get('page'),'2');await resolve([row],101);
 change(label,value);assert.equal(params().get('page'),'1',`${label} resets pagination`);await resolve([row],101);
}
change('Search households','');change('Household status','');change('Village or locality','');change('Study site','');
for(const key of ['search','cohort_status','locality_code','site_id'])assert.equal(params().get(key),null,`${key} clears`);
assert.equal(params().get('page'),'1');await resolve();
user={user_id:'manager',role:'site_data_manager',site_id:2};dirty=true;render();await resolveMasters();assert.deepEqual(options('Study site').map(n=>String(n.props.value)),['','2']);assert.equal(field('Study site').props.value,'2');assert.ok(!text(field('Village or locality')).includes('Other sixty'));
last().reject(new Error('List unavailable'));await flush();assert.ok(nodes(tree).some(n=>n.props.role==='alert'&&text(n).includes('List unavailable')));
const excludedRow={...row,cohort_status:'excluded'},activeRow={...row,household_id:'2-60-0002-01',cohort_status:'active'};
async function useRole(role){user={user_id:`fixture-${role}`,role,site_id:2};dirty=true;render();await resolveMasters();await resolve([excludedRow,activeRow]);}
for(const role of ['central_admin','site_data_manager','site_research_scientist']){
 await useRole(role);
 assert.equal(nodes(tree).filter(n=>n.type==='button'&&text(n)==='Reopen BHQ').length,1,`${role} sees reopening only on excluded rows`);
}
for(const role of ['field_worker','field_supervisor','site_investigator','central_data_manager']){
 await useRole(role);assert.equal(button('Reopen BHQ'),undefined,`${role} has no reopening control`);
}
await useRole('central_admin');
const reason=()=>nodes(tree).find(n=>n.props?.id==='household-reopen-reason');
const dialog=()=>nodes(tree).find(n=>n.props?.role==='dialog');
const confirmation=()=>nodes(tree).find(n=>n.type==='input'&&n.props.type==='checkbox');
const changeReason=value=>{reason().props.onChange({target:{value}});render();};
const click=label=>{const control=button(label);assert.ok(control,`${label} exists`);assert.ok(!control.props.disabled,`${label} enabled`);control.props.onClick();render();};
const preview={preview_token:'a'.repeat(64),warnings:[],can_reopen:true,message:'One new BHQ will be created; original evidence remains.',assigned_workers:1};
click('Reopen BHQ');assert.ok(dialog());assert.equal(button('Preview reopening').props.disabled,true);
changeReason('  ');assert.equal(button('Preview reopening').props.disabled,true);assert.equal(posts.length,0);
changeReason('Verified accidental exclusion');click('Preview reopening');
assert.equal(posts.at(-1).path,`/households/${row.household_id}/reopen-preview`);assert.deepEqual(posts.at(-1).body,{reason:'Verified accidental exclusion'});
assert.equal(button('Preview reopening').props.disabled,true,'disable repeated preview while request pending');
posts.at(-1).resolve(preview);await flush();assert.ok(text(dialog()).includes(preview.message));assert.equal(button('Confirm reopen BHQ').props.disabled,true);
confirmation().props.onChange({target:{checked:true}});render();assert.equal(button('Confirm reopen BHQ').props.disabled,false);
changeReason('Changed verified reason');assert.equal(button('Confirm reopen BHQ'),undefined,'reason change invalidates previous review and confirmation');
click('Preview reopening');posts.at(-1).resolve({...preview,preview_token:'b'.repeat(64)});await flush();assert.equal(confirmation().props.checked,false);
confirmation().props.onChange({target:{checked:true}});render();click('Confirm reopen BHQ');
assert.equal(posts.at(-1).path,`/households/${row.household_id}/reopen-apply`);assert.deepEqual(posts.at(-1).body,{reason:'Changed verified reason',preview_token:'b'.repeat(64),confirmed:true});
assert.equal(button('Confirm reopen BHQ').props.disabled,true);assert.equal(button('Cancel').props.disabled,true);
posts.at(-1).resolve({message:'Reopened'});await flush();assert.equal(dialog(),undefined);await resolve([{...excludedRow,cohort_status:'listed'}]);assert.equal(button('Reopen BHQ'),undefined);
change('Search households','blocked review');await resolve([excludedRow]);
click('Reopen BHQ');changeReason('Review conflicting history');click('Preview reopening');posts.at(-1).resolve({...preview,can_reopen:false,warnings:['Accepted downstream work requires review.']});await flush();
assert.ok(text(dialog()).includes('Accepted downstream work requires review.'));assert.equal(button('Confirm reopen BHQ'),undefined);assert.equal(confirmation(),undefined);
const applies=posts.filter(post=>post.path.endsWith('/reopen-apply')).length;click('Cancel');assert.equal(posts.filter(post=>post.path.endsWith('/reopen-apply')).length,applies);
click('Reopen BHQ');changeReason('Backend check');click('Preview reopening');posts.at(-1).reject(new Error('Household is outside your assigned villages'));await flush();
assert.ok(nodes(dialog()).some(n=>n.props?.role==='alert'&&text(n).includes('outside your assigned villages')));assert.equal(button('Confirm reopen BHQ'),undefined);
click('Preview reopening');posts.at(-1).resolve(preview);await flush();confirmation().props.onChange({target:{checked:true}});render();click('Confirm reopen BHQ');posts.at(-1).reject(new Error('Household changed; preview again'));await flush();
assert.ok(dialog());assert.ok(nodes(dialog()).some(n=>n.props?.role==='alert'&&text(n).includes('Household changed')));click('Cancel');
console.log('Household filters and reopening: authorized excluded-row controls, required reason, stale review invalidation, verified confirmation, busy guards, blocked preview, backend errors and refreshed success passed.');
