import assert from 'node:assert/strict';
import { build } from 'esbuild';
const member={household_member_id:'2-60-0001-01-02',household_id:'2-60-0001-01',name:'Woman'};
const original={woman_id:member.household_member_id,language:1,status:1,history:[{record_id:'pregnancy-1',detail:'original'}],lmp:{mode:'date',day:'01',month:'11',year:'2026'},days:'07',upload:{attachment_id:'image-1'},unknown:'source'};
let context,tree,slots=[],cursor=0,effects=[],dirty=true,posts=[],gets=[],saved=[],closed=0,allow=true;
const preview={preview_token:'verified-preview',can_apply:true,changes:[{field:'status',label:'Status',old_value:1,new_value:2}],tasks_to_create:[],tasks_to_withdraw:[],warnings:[]};
const forms=[{form_response_id:'wq-1',form_code:'WQ',form_version:'1',submitted_at:'2026-11-03T12:00:00Z'},{form_response_id:'pff-1',form_code:'PFF',form_version:'2',submitted_at:'2026-11-04T12:00:00Z'},{form_response_id:'pff-2',form_code:'PFF',form_version:'2',submitted_at:'2026-11-05T12:00:00Z'}];
globalThis.window={confirm:()=>allow,addEventListener(){},removeEventListener(){}};
globalThis.document={activeElement:null,body:{style:{}},getElementById:()=>({focus(){},contains:()=>true,querySelectorAll:()=>[]})};
globalThis.clinicalHarness={
 useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;dirty=true;}];},
 useEffect(callback,deps){const i=cursor++;if(!slots[i]||deps.some((value,index)=>!Object.is(value,slots[i].deps[index]))){slots[i]?.cleanup?.();slots[i]={deps};effects.push(()=>slots[i].cleanup=callback());}},
 api:{get:async path=>{gets.push(path);return structuredClone(path.endsWith('/filled-forms')?forms:path.endsWith('/correction-context')&&!path.includes('/forms/')&&!path.startsWith('/form-drafts/')?{fields:[],current:{}}:context);},post:async(path,body)=>{posts.push({path,body});return path.endsWith('/correction-preview')?structuredClone(preview):{message:'Saved verified correction.'};},download:async()=>new Blob(['image'])}
};
async function component(path,stubEditor=false){const result=await build({entryPoints:[path],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',plugins:[{name:'mocks',setup(b){b.onResolve({filter:/^(react|react\/jsx-runtime)$|\/lib\/api$|\.css$/},a=>({path:a.path,namespace:'mock'}));if(stubEditor)b.onResolve({filter:/BhqFormCorrection$/},a=>({path:a.path,namespace:'editor'}));b.onLoad({filter:/.*/,namespace:'editor'},()=>({contents:'export default "editor";'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react'?'export const {useState,useEffect}=globalThis.clinicalHarness;':a.path==='react/jsx-runtime'?'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;export const Fragment="fragment";':a.path.endsWith('/api')?'export const api=globalThis.clinicalHarness.api;':'export default new Proxy({}, {get:(_,key)=>String(key)});'}));}}]});const module={exports:{}};new Function('module','exports',result.outputFiles[0].text)(module,module.exports);return module.exports.default;}
function reset(){slots.forEach(value=>value?.cleanup?.());slots=[];effects=[];cursor=0;dirty=true;posts=[];gets=[];saved=[];}
function resolve(node){if(Array.isArray(node))return node.map(resolve);if(!node||typeof node!=='object')return node;if(typeof node.type==='function')return resolve(node.type(node.props));return{...node,props:{...node.props,children:resolve(node.props?.children)}};}
function nodes(node=tree){return Array.isArray(node)?node.flatMap(item=>nodes(item??null)):!node||typeof node!=='object'?[]:[node,...nodes(node.props?.children ?? null)];}
function text(node=tree){return Array.isArray(node)?node.map(item=>text(item??null)).join(''):node&&typeof node==='object'?text(node.props?.children ?? null):String(node??'');}
function field(label){const node=nodes().find(n=>n.props?.['aria-label']===label);assert.ok(node,`Missing ${label}`);return node;}
function button(label){const node=nodes().find(n=>n.type==='button'&&text(n)===label);assert.ok(node,`Missing ${label}`);return node;}
let Page,props;
async function settle(){for(let i=0;i<40;i++){if(dirty){dirty=false;cursor=0;tree=resolve(Page(props));const run=effects;effects=[];run.forEach(fn=>fn());}await new Promise(done=>setImmediate(done));if(!dirty&&!effects.length)return;}assert.fail('Render failed to settle');}
async function change(label,value){field(label).props.onChange({target:{value}});await settle();}
const definition={pages:[{name:'all',title:'Recorded questionnaire',elements:[{type:'text',name:'woman_id',title:'Individual ID'},{type:'radiogroup',name:'status',title:'Status',choices:[{value:1,text:'Yes'},{value:2,text:'No'}]},{type:'paneldynamic',name:'history',title:'Pregnancy history',templateElements:[{type:'text',name:'record_id',title:'Pregnancy identity'},{type:'text',name:'detail',title:'Recorded detail'}]},{type:'radiogroup',name:'lmp',title:'LMP',renderAs:'lmp_timing',choices:[{value:993,text:'Hysterectomy'}]},{type:'radiogroup',name:'days',title:'Alcohol days',preserveString:true,renderAs:'days_with_special_codes',choices:[{value:'95',text:'Every day'}]},{type:'text',name:'upload',title:'Uploaded report',readOnly:true}]}]};

Page=await component('apps/admin/src/components/BhqFormCorrection.tsx');
preview.changes=[{field:'completion_state.locale',label:'Questionnaire language',old_value:'default',new_value:'hi'}];
for (const formCode of ['HHQ','WQ','HRF','PEF','UF','PFF','POF','BAF','SBF','NFF','CDF','PSF']) {
  reset();
  const label=formCode==='HHQ'?'BHQ':formCode==='WQ'?'BWQ':formCode;
  const languageField=formCode==='HHQ'?'hhq_language_questionnaire':formCode==='WQ'?'wq_language_questionnaire':null;
  const draftDefinition=structuredClone(definition);
  if (languageField) draftDefinition.pages[0].elements.unshift({type:'radiogroup',name:languageField,title:'Recorded language',choices:[{value:7,text:'English'},{value:1,text:'Hindi'},{value:3,text:'Marathi'},{value:6,text:'Urdu'}]});
  draftDefinition.pages[0].elements.push({type:'text',name:'not_yet_answered',title:'Unfinished required answer',isRequired:true});
  const answers={...structuredClone(original),...(languageField?{[languageField]:7}:{})};
  context={draft_id:`${formCode}-draft`,form_code:formCode,household_id:member.household_id,form_version:'1',locale:'default',language_options:[{code:'default',label:'English'},{code:'hi',label:'Hindi'},{code:'mr',label:'Marathi'}],answers,definition:draftDefinition,locked_fields:['woman_id','record_id','upload']};
  props={draftId:context.draft_id,householdId:member.household_id,formCode,onClose:()=>closed++,onSaved:value=>saved.push(value),onBusyChange(){}};
  await settle();
  assert.equal(gets[0],`/form-drafts/${formCode}-draft/correction-context`);
  assert.match(text(),new RegExp(`Edit ${label} draft`));
  assert.equal(field('Individual ID').props.disabled,true);
  assert.equal(field('Pregnancy identity').props.disabled,true);
  assert.equal(field('Unfinished required answer').props.value,'');
  assert.ok(!nodes().some(n=>n.type==='button'&&/Add contact|Remove contact/.test(text(n))), 'Generic repeated answers retain their rows');
  assert.equal(button(`Preview ${label} changes and tasks`).props.disabled,true);
  await change('Draft questionnaire language','hi');
  assert.equal(field('Draft questionnaire language').props.value,'hi');
  if (languageField) assert.equal(field('Recorded language').props.value,'1');
  await change(`${label} correction reason`,'Correct an accidentally selected language');
  await nodes().find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await settle();
  const request=posts.at(-1);
  assert.equal(request.path,`/form-drafts/${formCode}-draft/correction-preview`);
  assert.equal(request.body.locale,'hi');assert.equal(request.body.draft_id,context.draft_id);assert.equal(request.body.form_response_id,undefined);
  assert.deepEqual(request.body.answers.history,original.history);
  assert.deepEqual(request.body.answers.upload,original.upload);
  assert.equal(request.body.answers.unknown,'source');
  if (languageField) assert.equal(request.body.answers[languageField],1);
  else assert.equal(Object.keys(request.body.answers).some(key=>key.endsWith('_language_questionnaire')),false,'Language-only forms do not invent an analysis field');
  assert.match(text(),/No tasks are generated by a draft correction/);assert.match(text(field(`${label} correction impact preview`)),/English.*Hindi/);
  assert.equal(button(`Confirm ${label} corrections`).props.disabled,true);
  await change('Draft questionnaire language','mr');
  assert.ok(!nodes().some(n=>n.type==='button'&&text(n)===`Confirm ${label} corrections`),'Locale change invalidates preview');
  if (languageField) {await change('Recorded language','1');assert.equal(field('Draft questionnaire language').props.value,'hi');}
  await change('Status','2');
  await nodes().find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await settle();
  field(`Verify ${label} corrections`).props.onChange({target:{checked:true}});await settle();
  allow=false;await button(`Confirm ${label} corrections`).props.onClick();await settle();assert.equal(saved.length,0,'Cancelling never changes the draft');
  allow=true;await button(`Confirm ${label} corrections`).props.onClick();await settle();
  assert.equal(posts.at(-1).path,`/form-drafts/${formCode}-draft/corrections`);assert.equal(posts.at(-1).body.preview_token,'verified-preview');assert.equal(saved.length,1);
  assert.equal(posts.at(-1).body.answers.status,2);
  assert.equal(posts.at(-1).body.locale,languageField?'hi':'mr');
}
reset();context={...context,form_code:'WQ'};props={draftId:context.draft_id,householdId:member.household_id,formCode:'PEF',onClose(){},onSaved(){},onBusyChange(){}};await settle();
assert.match(text(),/does not match this household and form/);assert.ok(!nodes().some(n=>n.type==='form'));
reset();console.log('All 12 form draft editors: locale and language-answer correction, full saved controls, locked identity/repeat/uploads, incomplete answers, preview/verification/confirmation and exact draft/form identity passed.');
delete globalThis.clinicalHarness;delete globalThis.window;delete globalThis.document;
