import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const member = { household_member_id: "2-39-0001-01-02", household_id: "2-39-0001-01", name: "Example Member" };
const question = (name, title, extra = {}) => ({ type: "text", name, title, ...extra });
const definition = { pages: [{ name: "identification", title: "Identification", elements: [
  question("hhq_site_id", "Site", { type: "radiogroup", choices: [{ value: 2, text: "Ballabhgarh" }] }),
  question("hhq_household_head_name", "Head name"), question("hhq_household_address", "Address"),
  question("hhq_interview_date", "Interview date", { inputType: "date" }),
  question("hhq_language_questionnaire", "Questionnaire language", { type: "radiogroup", choices: [{ value: 7, text: "English" }, { value: 1, text: "Hindi" }, { value: 6, text: "Urdu" }] }),
  { type: "paneldynamic", name: "hhq_contact_mobile_numbers", title: "Phone numbers", templateElements: [question("mobile_number", "Phone number", { inputType: "tel" })] },
  question("hhq_gps_latitude", "Latitude", { inputType: "number" }), question("hhq_gps_longitude", "Longitude", { inputType: "number" }),
] }, { name: "members", title: "Household members", elements: [{ type: "paneldynamic", name: "hhq_household_members", title: "Roster", templateElements: [
  question("member_individual_id", "Individual ID"), question("member_name", "Name"),
  question("member_age_years", "Age", { inputType: "number" }),
  question("member_sex", "Sex", { type: "radiogroup", choices: [{ value: 1, text: "Male" }, { value: 2, text: "Female" }] }),
  question("member_marital_status", "Marital status", { type: "radiogroup", choices: [{ value: 1, text: "Married" }, { value: 7, text: "Never married" }] }),
  { type: "multipletext", name: "member_residence_duration", title: "Residence duration", items: [question("years", "Years", { inputType: "number" }), question("months", "Months", { inputType: "number" })], specialChoices: [{name:'member_living_since_birth',value:95,text:'Living since birth'}] },
  question("member_highest_grade_completed", "Education", { inputType: "number", renderAs: "years_with_special_codes", allowYearsOverrideSpecialCodes: true, choices: [{ value: 0, text: "Less than one year completed" }, { value: 98, text: "Don't know" }] }),
]}] }, { name: "characteristics", title: "Household characteristics", elements: [
  question("hhq_observation_only", "Cleansing agents", { type: "checkbox", choices: [{ value: "A", text: "Soap" }, { value: "B", text: "Ash" }, { value: "C", text: "None" }] }),
  question("hhq_religion", "Religion", { type: "radiogroup", choices: [{ value: 1, text: "Religion One" }, { value: 99, text: "Other" }] }),
  question("hhq_religion_other", "Specify religion", { visibleIf: "{hhq_religion} = 99" }),
  question("hhq_missing_other", "Unanswered conditional", { visibleIf: "{hhq_religion} = 99" }),
  question("hhq_total_household_members", "Total members", { readOnly: true }),
] }] };
const original = {
  hhq_site_id: "2", hhq_household_head_name: "Head One", hhq_household_address: "Recorded address", hhq_interview_date: "2026-11-01",
  hhq_contact_mobile_numbers: [{ mobile_number: "9876543210" }], hhq_gps_latitude: 28.1, hhq_gps_longitude: 77.2,
  hhq_household_members: [{ member_individual_id: member.household_member_id, member_name: "Recorded Woman", member_age_years: 17, member_sex: "2", member_marital_status: 1, member_residence_duration: { years: 3, months: 2 }, member_highest_grade_completed: 5 }],
  hhq_observation_only: ["A", "B"], hhq_religion: 1, hhq_religion_other: "Historical answer", hhq_total_household_members: 1,
  saved_unknown_metadata: { retained: true },
};
const context = { form_response_id: "source-bhq", household_id: member.household_id, form_version: "9 MAY 2026", definition, answers: original, locked_fields: ["hhq_site_id", "member_individual_id", "hhq_total_household_members"] };
const impact = { preview_token: "preview-signature", can_apply: true, changes: [{ field: "hhq_household_members.0.member_age_years", label: "Age", old_value: 17, new_value: 19 }, { field: "hhq_household_members.0.member_sex", label: "Sex", old_value: 1, new_value: 2 }], tasks_to_create: [{ form_code: "WQ", target_date: "2026-12-02" }], tasks_to_withdraw: [], warnings: [] };
let loadError = "", previewError = "", saveError = "", allow = true, response = impact;
let posts = [], prompts = [], closed = 0, saved = [], busyStates = [];
const affectedDraft={draft_id:"downstream-pef",form_code:"PEF",task_id:"pef-task",user_id:"worker",updated_at:"2026-12-03T06:00Z"};
const review={...affectedDraft,household_id:member.household_id,form_version:"fixture",review_token:"b".repeat(64),preview:[{name:"details",title:"Saved PEF details",questions:[{name:"pef_name",title:"Woman",value:"Anjali"}]}]};
globalThis.window = { confirm: value => { prompts.push(value); return allow; }, addEventListener() {}, removeEventListener() {} };
globalThis.document = { activeElement: null, body: { style: { overflow: "" } }, getElementById: () => ({ focus() {}, contains: () => true, querySelectorAll: () => [] }) };
let slots = [], cursor = 0, effects = [], dirty = true, tree;
const same = (a,b) => a && b && a.length === b.length && a.every((value,index) => Object.is(value,b[index]));
globalThis.bhqCorrectionHarness = {
  useState(initial) { const index=cursor++;if(!(index in slots))slots[index]=typeof initial==='function'?initial():initial;return [slots[index],value=>{slots[index]=typeof value==='function'?value(slots[index]):value;dirty=true;}]; },
  useEffect(callback,deps) { const index=cursor++;if(!slots[index]||!same(slots[index].deps,deps)){slots[index]?.cleanup?.();slots[index]={deps};effects.push(()=>{slots[index].cleanup=callback();});} },
  api: { get: async path => { if(path.includes("/drafts/"))return structuredClone(review);if(loadError)throw new Error(loadError);return structuredClone(context); }, post: async(path,body) => {posts.push({path,body});if(/\/(?:bhq-)?correction-preview$/.test(path)){if(previewError)throw new Error(previewError);return structuredClone(response.drafts_to_withdraw?.length&&body.draft_withdrawals?.length?{...response,can_apply:true,warnings:[]}:response);}if(saveError)throw new Error(saveError);return {message:'BHQ correction saved.'};} },
};
const bundled=await build({entryPoints:['apps/admin/src/components/BhqFormCorrection.tsx'],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',plugins:[{name:'bhq-correction-mocks',setup(b){
  b.onResolve({filter:/^(react|react\/jsx-runtime)$|\/lib\/api$|\.css$/},args=>({path:args.path,namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='react'?'export const {useState,useEffect}=globalThis.bhqCorrectionHarness;':args.path==='react/jsx-runtime'?'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;export const Fragment="fragment";':args.path.endsWith('/api')?'export const api=globalThis.bhqCorrectionHarness.api;':'export default new Proxy({}, {get:(_,key)=>String(key)});'}));
}}]});
const module={exports:{}};new Function('module','exports',bundled.outputFiles[0].text)(module,module.exports);
const Page=module.exports.default;
const props={member,onClose:()=>closed++,onSaved:value=>saved.push(value),onBusyChange:value=>busyStates.push(value)};
function resolve(node){if(Array.isArray(node))return node.map(resolve);if(!node||typeof node!=='object')return node;if(typeof node.type==='function')return resolve(node.type(node.props));return{...node,props:{...node.props,children:resolve(node.props?.children)}};}
async function settle(){for(let pass=0;pass<40;pass++){if(dirty){dirty=false;cursor=0;tree=resolve(Page(props));const pending=effects;effects=[];pending.forEach(callback=>callback());}await new Promise(done=>setImmediate(done));if(!dirty&&!effects.length)return;}assert.fail('BHQ correction render did not settle');}
function nodes(node=tree){if(Array.isArray(node))return node.flatMap(item=>nodes(item??null));if(!node||typeof node!=='object')return[];return[node,...nodes(node.props?.children ?? null)];}
function text(node=tree){if(Array.isArray(node))return node.map(item=>text(item??null)).join('');return node&&typeof node==='object'?text(node.props?.children ?? null):String(node??'');}
const field=label=>{const node=nodes().find(node=>node.props?.['aria-label']===label);assert.ok(node,`Missing ${label}`);return node;};
const button=label=>{const node=nodes().find(node=>node.type==='button'&&text(node)===label);assert.ok(node,`Missing button ${label}`);return node;};
const change=async(label,value)=>{field(label).props.onChange({target:{value}});await settle();};
const check=async(label,checked)=>{field(label).props.onChange({target:{checked}});await settle();};
const preview=async()=>{await nodes().find(node=>node.type==='form').props.onSubmit({preventDefault(){}});await settle();};
try {
  loadError='Outside your assigned villages';await settle();assert.ok(text().includes(loadError));assert.equal(posts.length,0);assert.ok(!nodes().some(node=>node.type==='form'));
  loadError='';props.expectedBhqResponseId='older-bhq';button('Reload filled BHQ').props.onClick();await settle();
  assert.match(text(),/different current BHQ/);assert.ok(!nodes().some(node=>node.type==='form'));delete props.expectedBhqResponseId;
  loadError='';button('Reload filled BHQ').props.onClick();await settle();assert.equal(field('Head name').props.value,'Head One');assert.equal(field('Sex').props.value,'2','numeric-string saved choices display the matching code');assert.equal(field('Individual ID').props.disabled,true);assert.equal(field('Site').props.disabled,true);assert.equal(field('Specify religion').props.disabled,true,'old hidden answer stays visible and read-only');assert.ok(!nodes().some(node=>node.props?.['aria-label']==='Unanswered conditional'));assert.ok(text().includes('saved_unknown_metadata'));assert.equal(button('Preview BHQ changes and tasks').props.disabled,true);
  assert.ok(!nodes().some(node=>node.type==='button'&&/remove member|add member/i.test(text(node))),'roster IDs/count/order cannot change');
  assert.equal(field('Education').props.value,5);await change('Education','12');assert.equal(field('Education').props.value,12);assert.equal(field('Education: special answer').props.value,'');await change('Education: special answer','98');assert.equal(field('Education').props.value,'');assert.equal(field('Education: special answer').props.value,'98');
  await check('Residence duration: Living since birth',true);assert.equal(field('Years').props.value,'');assert.equal(field('Months').props.value,'');await change('Years','5');assert.equal(field('Residence duration: Living since birth').props.checked,false);
  await change('Head name','Verified head');await change('Age','19');await change('Months','4');await change('Phone number','9876501234');await change('Latitude','28.12');await change('BHQ correction reason',' Verified source with field supervisor. ');
  await check('Cleansing agents: None',true);assert.equal(field('Cleansing agents: Soap').props.checked,false);assert.equal(field('Cleansing agents: Ash').props.checked,false);await check('Cleansing agents: Soap',true);assert.equal(field('Cleansing agents: None').props.checked,false);
  await change('Religion','99');assert.equal(field('Specify religion').props.disabled,false);await change('Specify religion','Verified other');
  allow=false;button('Close').props.onClick();await settle();assert.equal(closed,0,'cancel discard preserves all changes');assert.ok(prompts.at(-1).includes('Discard'));
  previewError='Preview unavailable';await preview();assert.ok(text().includes(previewError));assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'));
  previewError='';await preview();assert.equal(posts.at(-1).path,`/members/${member.household_member_id}/bhq-correction-preview`);assert.equal(posts.at(-1).body.answers.hhq_household_members[0].member_age_years,19);assert.equal(posts.at(-1).body.answers.hhq_household_members[0].member_residence_duration.months,4);assert.equal(posts.at(-1).body.answers.hhq_household_members[0].member_highest_grade_completed,98);assert.equal(posts.at(-1).body.answers.hhq_site_id,'2');assert.deepEqual(posts.at(-1).body.answers.saved_unknown_metadata,original.saved_unknown_metadata);assert.deepEqual(original.hhq_household_members[0].member_age_years,17,'editing never mutates context/original payload');assert.ok(text().includes('Create BWQ'));assert.equal(button('Confirm BHQ corrections').props.disabled,true);
  assert.ok(text(field('BHQ correction impact preview')).includes('Male → Female'),'choice corrections show option labels instead of codes');await check('Verify BHQ corrections',true);const before=posts.length;await button('Confirm BHQ corrections').props.onClick();await settle();assert.equal(posts.length,before,'cancel final prompt never writes');allow=true;
  saveError='The preview is stale';await button('Confirm BHQ corrections').props.onClick();await settle();assert.ok(text().includes(saveError));assert.equal(saved.length,0);assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'));
  saveError='';response={...impact,can_apply:false,warnings:['Clinical review is required.']};await preview();assert.ok(text().includes('Clinical review is required.'));assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'));
  response=impact;await preview();await change('Address','Verified address');assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'),'answer changes invalidate preview');await preview();await change('BHQ correction reason','Updated verification');assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'),'reason changes invalidate preview');
  await preview();await check('Verify BHQ corrections',true);await button('Confirm BHQ corrections').props.onClick();await settle();assert.equal(saved.length,1);assert.ok(saved[0].includes('sync the app'));assert.equal(posts.at(-1).path,`/members/${member.household_member_id}/bhq-corrections`);assert.equal(posts.at(-1).body.preview_token,'preview-signature');assert.equal(busyStates.at(-1),false);
  response={...impact,can_apply:false,warnings:['Review saved PEF draft'],drafts_to_withdraw:[affectedDraft]};
  await change('BHQ correction reason','Review downstream draft before changing eligibility');await preview();
  assert.ok(text().includes('Review saved drafts before withdrawing tasks'));
  await button('Review draft').props.onClick();await settle();assert.ok(text().includes('Saved PEF details')&&text().includes('Anjali'));
  await check('Confirm withdrawal of PEF draft downstream-pef',true);assert.ok(!nodes().some(node=>node.type==='button'&&text(node)==='Confirm BHQ corrections'));
  await preview();assert.deepEqual(posts.at(-1).body.draft_withdrawals,[{draft_id:affectedDraft.draft_id,review_token:review.review_token}]);
  await check('Verify BHQ corrections',true);await button('Confirm BHQ corrections').props.onClick();await settle();
  assert.deepEqual(posts.at(-1).body.draft_withdrawals,[{draft_id:affectedDraft.draft_id,review_token:review.review_token}]);assert.match(prompts.at(-1),/reviewed saved draft/);
  assert.ok(readFileSync('apps/admin/src/components/MemberCorrectionPanel.tsx','utf8').includes('Edit filled BHQ'));
  slots.forEach(slot=>slot?.cleanup?.());slots=[];cursor=0;effects=[];dirty=true;
  delete props.member;props.draftId='draft-one';props.householdId=member.household_id;context.draft_id='draft-one';context.conflicts=[{path:['hhq_household_address'],local_value:'Worker value',corrected_value:'Reviewed value'}];
  posts=[];response={...impact,tasks_to_create:[],tasks_to_withdraw:[]};await settle();
  assert.match(text(),/Edit BHQ draft/);assert.match(text(),/saved section/);assert.match(text(),/Worker value/);assert.ok(!text().includes('Changes to this field require separate workflow review'));
  const urdu=nodes(field('Questionnaire language')).find(node=>node.type==='option'&&node.props.value==='6');assert.equal(urdu.props.disabled,true);
  await change('Questionnaire language','1');await change('BHQ correction reason','Wrong language selected by mistake');await preview();
  assert.equal(posts.at(-1).path,'/form-drafts/draft-one/correction-preview');assert.equal(posts.at(-1).body.draft_id,'draft-one');assert.equal(posts.at(-1).body.form_response_id,undefined);assert.equal(posts.at(-1).body.answers.hhq_language_questionnaire,1);assert.equal(posts.at(-1).body.locale,'hi');assert.match(text(),/No tasks are generated by a draft correction/);
  await check('Verify BHQ corrections',true);await button('Confirm BHQ corrections').props.onClick();await settle();assert.equal(posts.at(-1).path,'/form-drafts/draft-one/corrections');assert.match(prompts.at(-1),/saved section/);
  console.log('BHQ correction UI: submitted flow unchanged; draft source, language, conflict history, no-task messaging and confirmed save passed.');
} finally {slots.forEach(slot=>slot?.cleanup?.());delete globalThis.bhqCorrectionHarness;delete globalThis.window;delete globalThis.document;}
