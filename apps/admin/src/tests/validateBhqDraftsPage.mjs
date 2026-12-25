import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

let slots=[],cursor=0,effects=[],dirty=true,tree;
let user={user_id:'manager',role:'site_data_manager',site_id:2};
const requests=[];
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
globalThis.bhqDraftPageHarness={
 useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;dirty=true;}];},
 useEffect(callback,deps){const i=cursor++;if(!slots[i]||!same(slots[i].deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=callback();});}},
 useAuth:()=>({user}),api:{get:path=>new Promise((resolve,reject)=>requests.push({path,resolve,reject}))}
};
globalThis.bhqDraftPageHarness.api.getPage=globalThis.bhqDraftPageHarness.api.get;
async function loadPage(page) {
const bundle=await build({entryPoints:[`apps/admin/src/pages/${page}.tsx`],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'bhq-draft-fixtures',setup(b){
 b.onResolve({filter:/^(react|react\/jsx-runtime|react-router-dom)$|\/lib\/(api|auth-context)$|BhqFormCorrection$|\.css$/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react'?'export const {useState,useEffect}=globalThis.bhqDraftPageHarness;':a.path==='react/jsx-runtime'?'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;export const Fragment="fragment";':a.path==='react-router-dom'?'export const Navigate="navigate";':a.path.endsWith('/api')?'export const api=globalThis.bhqDraftPageHarness.api;':a.path.endsWith('/auth-context')?'export const useAuth=globalThis.bhqDraftPageHarness.useAuth;':a.path.endsWith('BhqFormCorrection')?'export default "draft-editor";':'export default new Proxy({}, {get:(_,key)=>key});'}));
}}]});
const compiled={exports:{}};new Function('module','exports',bundle.outputFiles[0].text)(compiled,compiled.exports);
return compiled;
}
let compiled=await loadPage('BhqDraftsPage');
function resolve(n){if(Array.isArray(n))return n.map(resolve);if(!n||typeof n!=='object')return n;if(typeof n.type==='function')return resolve(n.type(n.props));return{...n,props:{...n.props,children:resolve(n.props?.children)}};}
function render(){for(let i=0;i<20&&dirty;i++){dirty=false;cursor=0;tree=resolve(compiled.exports.default());effects.splice(0).forEach(cb=>cb());}}
const nodes=n=>Array.isArray(n)?n.flatMap(nodes):!n||typeof n!=='object'?[]:[n,...nodes(n.props?.children)];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):String(n??'');
const field=label=>{const n=nodes(tree).find(n=>n.props?.['aria-label']===label);assert.ok(n,`Missing ${label}`);return n;};
const button=label=>{const n=nodes(tree).find(n=>n.type==='button'&&text(n)===label);assert.ok(n,`Missing ${label}`);return n;};
const last=()=>requests.at(-1),query=()=>new URL(last().path,'https://test.invalid').searchParams;
async function flush(){await new Promise(done=>setImmediate(done));render();}
function reset(role){slots.forEach(s=>s?.cleanup?.());slots=[];effects=[];dirty=true;user={...user,role};}
function change(label,value){field(label).props.onChange({target:{value}});render();}
const row={draft_id:'draft-1',form_code:'WQ',subject_id:'2-39-0001-01-02',participant_name:'Woman One',household_id:'2-39-0001-01',household_head_name:'Head',user_id:'worker',username:'worker',display_name:'Worker',site_id:2,site_name:'Ballabhgarh',locality_code:'39',locality_name:'Fatehpur',updated_at:'2026-12-02T08:00:00Z'};
const result=(rows=[row],total=rows.length)=>({rows,total,page:Number(query().get('page')),page_size:50,sites:[{site_id:2,site_name:'Ballabhgarh'},{site_id:3,site_name:'Belagavi'}],villages:[{site_id:2,locality_code:'39',locality_name:'Fatehpur'},{site_id:3,locality_code:'03',locality_name:'Other village'}],forms:[{form_code:'HHQ',title:'Household'},{form_code:'WQ',title:'Woman'},{form_code:'PEF',title:'Enrollment'}],users:[{user_id:'worker',username:'worker',display_name:'Worker',area_assignments:[{site_id:2,locality_code:'39'}]},{user_id:'other',username:'other',display_name:'Other worker',area_assignments:[{site_id:3,locality_code:'03'}]}]});
async function answer(rows,total){last().resolve(result(rows,total));await flush();}
try {
 for(const role of ['field_worker','field_supervisor','central_data_manager']){reset(role);const before=requests.length;render();assert.equal(tree.type,'navigate');assert.equal(requests.length,before);}
 for(const role of ['central_admin','site_data_manager','site_research_scientist']){reset(role);render();assert.ok(last().path.startsWith('/form-drafts?'));await answer();assert.match(text(tree),/Head/);assert.match(text(tree),/BWQ/);assert.match(text(tree),/Woman One/);}
 assert.match(text(tree),/Device-only drafts appear after the worker syncs/);assert.match(text(tree),/do not submit a form or generate tasks/);
 change('Draft site','2');assert.equal(query().get('site_id'),'2');assert.equal(nodes(field('Draft village')).some(n=>n.type==='option'&&n.props.value==='03'),false);await answer();
 assert.equal(nodes(field('Draft field worker')).some(n=>n.type==='option'&&n.props.value==='other'),false);change('Draft form','WQ');assert.equal(query().get('form_code'),'WQ');await answer();
 change('Draft village','39');assert.equal(query().get('locality_code'),'39');await answer();change('Draft field worker','worker');assert.equal(query().get('user_id'),'worker');await answer();
 change('Search form drafts',' old ');const stale=last();change('Search form drafts','Head');assert.equal(query().get('search'),'Head');await answer([row],51);stale.resolve(result([{...row,household_head_name:'STALE'}]));await flush();assert.ok(!text(tree).includes('STALE'));
 button('Next').props.onClick();render();assert.equal(query().get('page'),'2');await answer([row],51);
 change('Draft site','3');assert.equal(query().get('page'),'1');assert.equal(query().has('locality_code'),false);assert.equal(query().has('user_id'),false);await answer([]);assert.match(text(tree),/No active server-backed form drafts match/);
 button('Clear filters').props.onClick();render();assert.equal(query().has('site_id'),false);await answer();field(`Edit BWQ draft ${row.subject_id} by worker`).props.onClick();render();const editor=nodes(tree).find(n=>n.type==='draft-editor');assert.equal(editor.props.draftId,row.draft_id);assert.equal(editor.props.householdId,row.household_id);assert.equal(editor.props.formCode,'WQ');
 editor.props.onSaved('Saved; sync to continue');render();assert.equal(nodes(tree).some(n=>n.type==='draft-editor'),false);assert.match(text(tree),/Saved; sync/);await answer();
 button('Refresh').props.onClick();render();last().reject(new Error('Scope denied'));await flush();assert.match(text(tree),/Scope denied/);assert.match(text(tree),/Count unavailable/);assert.equal(button('Next').props.disabled,true);button('Retry').props.onClick();render();await answer();assert.ok(!text(tree).includes('Scope denied'));
 assert.match(readFileSync('apps/admin/src/App.tsx','utf8'),/path="\/form-drafts" element={<BhqDraftsPage/);assert.match(readFileSync('apps/admin/src/components/Layout.tsx','utf8'),/canManageFormLanguage \? \[\{ path: "\/form-drafts"/);
 assert.match(readFileSync('apps/admin/src/App.tsx','utf8'),/path="\/bhq-drafts" element={<Navigate to="\/form-drafts" replace/);
 console.log('All form drafts UI: three-role access, server filters, site cascade, pagination, stale replies, empty/error states and editor save/refresh passed.');
 compiled=await loadPage('FilledFormsPage');
 reset('field_worker'); const count=requests.length; render();
 assert.equal(tree.type,'navigate'); assert.equal(requests.length,count);
 const codes=['HHQ','WQ','HRF','PEF','PFF','UF','PSF','POF','BAF','SBF','NFF','CDF'];
 const rows=codes.map(form_code=>({form_code,form_response_id:form_code+'-1',household_id:row.household_id,
   household_member_id:row.subject_id,member_name:'Woman One',submitted_at:row.updated_at,
   enrollment_date:form_code==='PEF'?'2026-11-04':null}));
 const respond=async data=>{last().resolve({data,meta:{total:data.length,page:1,per_page:20}}); await flush();};
 for (const role of ['central_admin','site_data_manager','site_research_scientist']) {
   const before=requests.length;
   reset(role); render(); assert.equal(requests.length,before);
   assert.equal(button('Refresh').props.disabled,true);
   button('Search').props.onClick();render();assert.equal(requests.length,before+1);
   assert.ok(last().path.startsWith('/corrections/filled-forms?')); await respond(rows);
   assert.match(text(tree),/2026-11-04/);
 }
 for (const submission of rows) {
   const code=submission.form_code;
   button('Edit '+({HHQ:'BHQ',WQ:'BWQ'}[code]||code)).props.onClick(); render();
   const edit=nodes(tree).find(n=>n.type==='draft-editor').props;
   assert.equal(edit.member.household_member_id,row.subject_id);
   assert.equal(edit.responseId,code==='HHQ'?undefined:submission.form_response_id);
   assert.equal(edit.expectedBhqResponseId,code==='HHQ'?submission.form_response_id:undefined);
   edit.onClose(); render();
 }
 const beforeSearch=requests.length;
 change('Filled form type','PEF'); change('Search filled forms','2-31-'); change('Search filled forms',' 2-31-0022A-01-02 ');
 assert.equal(requests.length,beforeSearch);assert.doesNotMatch(text(tree),/Edit PEF/);
 button('Search').props.onClick();render();
 assert.equal(query().get('search'),'2-31-0022A-01-02');assert.equal(query().get('form_code'),'PEF');
 const previousRequest=last();
 assert.equal(button('Search').props.disabled,true);
 change('Search filled forms',' Woman One ');
 assert.equal(button('Search').props.disabled,false);assert.equal(last(),previousRequest);
 button('Search').props.onClick();render();
 assert.equal(query().get('form_code'),'PEF'); assert.equal(query().get('search'),'Woman One');
 last().resolve({data:rows,meta:{total:21,page:1,per_page:20}});await flush();
 previousRequest.resolve({data:[],meta:{total:0}});await flush();
 assert.match(text(tree),/21 submitted forms/);
 button('Next').props.onClick();render();assert.equal(query().get('page'),'2');
 assert.equal(query().get('search'),'Woman One');assert.equal(query().get('form_code'),'PEF');
 await respond(rows);assert.equal(query().get('page'),'1');
 for (const count of [0,1,2]) {
   if(count) {button('Refresh').props.onClick();render();}
   const pef=rows.find(r=>r.form_code==='PEF');
   const pffs=Array.from({length:count},(_,i)=>({form_response_id:'visit-'+(i+1),visit_number:i+1,submitted_at:pef.submitted_at}));
   await respond([{...pef,pffs}]);
   assert.equal(nodes(tree).filter(n=>n.type==='button'&&text(n).startsWith('Edit PFF')).length,count);
   for(const visit of pffs){
     button('Edit PFF '+visit.visit_number).props.onClick();render();
     const edit=nodes(tree).find(n=>n.type==='draft-editor').props;
     assert.equal(edit.responseId,visit.form_response_id);assert.equal(edit.formCode,'PFF');
     edit.onClose();render();
   }
 }
 button('Refresh').props.onClick();render();
 await respond([{...rows[3],household_member_id:null}]); assert.match(text(tree),/Member link requires review/);
 assert.doesNotMatch(text(tree),/Edit PEF/);
 const beforeClear=requests.length;
 button('Clear filters').props.onClick();render();
 assert.equal(requests.length,beforeClear);assert.equal(field('Search filled forms').props.value,'');
 assert.equal(field('Filled form type').props.value,'');assert.doesNotMatch(text(tree),/Member link requires review/);
 console.log('Filled forms UI: scope, all 12 editor links, enrollment date, filters and missing links passed.');
} finally {slots.forEach(s=>s?.cleanup?.());delete globalThis.bhqDraftPageHarness;}
