import assert from "node:assert/strict";
import test from "node:test";
import {correctedDraftLanguage,draftLocale,draftFormCodes,formDraftDefinition,formDraftLockedFields,validateFormDraftAnswers} from "./formDraftValidation";
import {createBhqDraftChanges} from "../../../../shared/bhqDraftCorrections.cjs";
import {mergeCorrectedDraftBackup} from "./formDraftBackup";
const hh="2-39-0001-01";

test("UF draft corrections use the saved variant and preserve identity and uploaded recovery data",()=>{
 const legacy={uf_ultrasound_facility:"Original",uf_pregnancy_id:"p"};
 assert.equal(validateFormDraftAnswers("UF",legacy,{...legacy,uf_ultrasound_facility:"Verified"},hh).uf_ultrasound_facility,"Verified");
 assert.throws(()=>validateFormDraftAnswers("UF",legacy,{...legacy,uf_pregnancy_id:"other"},hh),/read.only/);
 const upload={uf_upload_only:true,uf_ultrasound_reports:{reports:[]},uf_ultrasound_facility:"Preserved"};
 assert.ok(JSON.stringify(formDraftDefinition("UF",upload)).includes('uf_ultrasound_reports'));
 assert.equal(JSON.stringify(formDraftDefinition("UF",upload)).includes('uf_ultrasound_facility'),false);
 assert.throws(()=>validateFormDraftAnswers("UF",upload,{...upload,uf_ultrasound_facility:"Changed"},hh),/read.only|unsupported/);
 assert.throws(()=>validateFormDraftAnswers("UF",upload,{...upload,uf_ultrasound_reports:{reports:[{}]}},hh),/read.only/);
});
test("all catalogue drafts allow unfinished answers and supported language changes",()=>{
 assert.equal(draftFormCodes().length,12);
 for(const code of draftFormCodes()){
  const before={},next:Record<string,any>={};
  assert.equal(correctedDraftLanguage(code,before,next,{locale:"default"},"hi"),"hi");
  assert.doesNotThrow(()=>validateFormDraftAnswers(code,before,next,hh),code);
  const definition=formDraftDefinition(code);assert.ok(definition.pages.length>0);
  assert.ok(formDraftLockedFields(code).length>0,code);
 }
 assert.throws(()=>correctedDraftLanguage("WQ",{}, {wq_language_questionnaire:6},{},undefined),/supported/);
 assert.throws(()=>correctedDraftLanguage("WQ",{}, {wq_language_questionnaire:1},{},"ta"),/agree/);
});
test("generic draft corrections protect identity, metadata, uploads and repeated-row ownership",()=>{
 assert.throws(()=>validateFormDraftAnswers("WQ",{wq_enter_structure_id_woman:hh+"-01"},{wq_enter_structure_id_woman:hh+"-02"},hh),/identity/);
 assert.throws(()=>validateFormDraftAnswers("PSF",{psf_woman_id:hh+"-01"},{psf_woman_id:hh+"-02"},hh),/identity/);
 assert.throws(()=>validateFormDraftAnswers("PEF",{pef_anc_card_image:"old"},{pef_anc_card_image:"other"},hh),/attachment/);
 assert.throws(()=>validateFormDraftAnswers("NFF",{}, {unknown_key:"value"},hh),/unsupported/);
 assert.doesNotThrow(()=>validateFormDraftAnswers("WQ",{wq_result_interview:1},{wq_result_interview:2},hh));
});
function server(changes:any[]){return {form_code:"WQ",user_id:"worker",device_id:"old",draft_status:"active",updated_at:"2030-01-01T00:00:00.000Z",json_payload:{},completion_state:{locale:"default",bhq_admin_source_updated_at:"2020-01-01T00:00:00.000Z",bhq_admin_corrections:changes}};}
test("server rebasing handles overlapping array patches chronologically",()=>{
 const existing=server([
  {revision:"r1",changes:[{path:["choices"],before:[],after:[1,2]}]},
  {revision:"r2",changes:[{path:["choices",0],before:1,after:3}]},
  {revision:"r3",changes:[{path:["choices"],before:[3,2],after:[4]}]},
 ]);
 const result=mergeCorrectedDraftBackup({form_code:"WQ",user_id:"worker",device_id:"old",draft_status:"active",updated_at:"2020-01-02T00:00:00.000Z",json_payload:{choices:[],other:"new"},completion_state:{currentPageName:"later"}},existing);
 assert.deepEqual(result.json_payload.choices,[4]);assert.equal(result.json_payload.other,"new");assert.equal(result.completion_state.currentPageName,"later");assert.ok(result.updated_at>existing.updated_at);
});
test("legacy clocks and repeated same-field corrections preserve latest uploaded work",()=>{
 const existing=server([{revision:"r1",changes:[],locale:{before:"default",after:"hi"}}]);
 const input={form_code:"WQ",user_id:"worker",device_id:"old",draft_status:"active",updated_at:"2020-01-02T00:00:00.000Z",json_payload:{wq_language_questionnaire:7,note:"offline"},completion_state:{currentPageName:"later",locale:"default"}};
 const first=mergeCorrectedDraftBackup(input,existing);assert.equal(first.json_payload.wq_language_questionnaire,1);assert.equal(first.completion_state.locale,"hi");
 const next=mergeCorrectedDraftBackup({...input,updated_at:"2020-01-03T00:00:00.000Z",json_payload:{...input.json_payload,note:"newer"}},first);
 assert.equal(next.json_payload.note,"newer");assert.equal(next.completion_state.currentPageName,"later");
 assert.throws(()=>mergeCorrectedDraftBackup(input,{...existing,draft_status:"submitted"}),/cannot become active/);
});

test("repeated pregnancy patches keep stable subject rows and reject row reorder",()=>{
 const before={wq_pregnancy_history:[{pregnancy_02_reproduction_pregnancy_group_index:1,name:"First"},{pregnancy_02_reproduction_pregnancy_group_index:2,name:"Second"}]};
 const after=structuredClone(before);after.wq_pregnancy_history[0].name="Corrected";
 const existing=server([{revision:"r1",changes:createBhqDraftChanges(before,after)}]);existing.json_payload=after;
 const input={form_code:"WQ",user_id:"worker",draft_status:"active",updated_at:"2020-01-02T00:00:00.000Z",json_payload:before,completion_state:{}};
 assert.equal(mergeCorrectedDraftBackup(input,existing).json_payload.wq_pregnancy_history[0].name,"Corrected");
 assert.throws(()=>mergeCorrectedDraftBackup({...input,json_payload:{wq_pregnancy_history:[before.wq_pregnancy_history[1],before.wq_pregnancy_history[0]]}},existing),/repeated rows changed/);
});
test("multiple verified BHQ name corrections retain line-only identity safety",()=>{
 const first={hhq_household_members:[{member_line_number:"01",member_name:"Original"}]};
 const second={hhq_household_members:[{member_line_number:"01",member_name:"Corrected"}]};
 const third={hhq_household_members:[{member_line_number:"01",member_name:"Verified"}]};
 const existing={...server([{revision:"r1",changes:createBhqDraftChanges(first,second)},{revision:"r2",changes:createBhqDraftChanges(second,third)}]),form_code:"HHQ",json_payload:third};
 assert.equal(mergeCorrectedDraftBackup({form_code:"HHQ",user_id:"worker",draft_status:"active",updated_at:"2020-01-02T00:00:00.000Z",json_payload:first,completion_state:{}},existing).json_payload.hhq_household_members[0].member_name,"Verified");
});

test("draft locale membership does not accept inherited object properties",()=>{
 for(const locale of ["constructor","toString","__proto__"]){
  assert.equal(draftLocale("PEF",{},{locale}),"default");
  assert.throws(()=>correctedDraftLanguage("PEF",{},{},{},locale),/supported/);
 }
});
