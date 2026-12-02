import assert from "node:assert/strict";
import test from "node:test";
import {mergeBhqDraftBackup} from "./bhqDraftCorrection";
import {getBhqCorrectionDefinition,validateBhqDraftCorrectionAnswers} from "./bhqFormCorrection";
import {createBhqDraftChanges} from "../../../../shared/bhqDraftCorrections.cjs";
import {schema} from "../db";

const household="2-39-0001-01";
const before={hhq_household_id:household,hhq_language_questionnaire:7,hhq_household_head_name:"Recorded",hhq_household_members:[{member_line_number:"01",member_individual_id:household+"-01",member_name:"Woman",member_sex:1}]};
function saved(){return {draft_id:"draft",context_key:"context",form_code:"HHQ",form_version:"9 MAY 2026",task_id:null,subject_type:"household",subject_id:household,household_id:household,site_id:2,locality_code:"39",user_id:"worker",device_id:"device",json_payload:before,completion_state:{locale:"default",currentPageName:"page_02_household_schedule"},draft_status:"active",submitted_form_response_id:null,client_created_at:new Date("2026-12-01T10:00:00Z"),client_updated_at:new Date("2026-12-01T11:00:00Z"),server_updated_at:new Date("2026-12-01T11:01:00Z")} as typeof schema.questionnaireDrafts.$inferSelect;}
test("draft validation permits unfinished answers and language correction while preserving identities",()=>{
 const next=structuredClone(before);next.hhq_language_questionnaire=1;next.hhq_household_members[0].member_sex=2;
 assert.equal(validateBhqDraftCorrectionAnswers(before,next,household).hhq_language_questionnaire,1);
 assert.deepEqual(validateBhqDraftCorrectionAnswers({}, {hhq_household_head_name:"Head"},household),{hhq_household_head_name:"Head"});
 assert.throws(()=>validateBhqDraftCorrectionAnswers(before,{...next,hhq_household_id:"2-39-9001-01"},household),/identity/);
 assert.throws(()=>validateBhqDraftCorrectionAnswers(before,{...next,hhq_language_questionnaire:6},household),/supported/);
 assert.throws(()=>validateBhqDraftCorrectionAnswers(before,{...next,hhq_household_members:[]},household),/Adding or removing/);
 const all=(getBhqCorrectionDefinition() as any).pages.flatMap((page:any)=>page.elements);
 assert.equal(all.find((question:any)=>question.name==="hhq_language_questionnaire")?.visible,true);
});
test("BHQ backup preserves newer unrelated work and applies authoritative admin revisions",()=>{
 const existing=saved(),corrected={...before,hhq_language_questionnaire:1};
 existing.json_payload=corrected;existing.completion_state={...(existing.completion_state as object),bhq_admin_corrections:[{revision:"r1",changes:createBhqDraftChanges(before,corrected)}]};
 const local={...before,hhq_household_address:"New offline address"};
 const merged=mergeBhqDraftBackup({form_code:"HHQ",user_id:"worker",draft_status:"active",updated_at:"2026-12-01T12:00:00Z",json_payload:local,completion_state:{locale:"default",currentPageName:"page_03_household_characteristics",bhq_admin_corrections:[{revision:"forged",changes:[]}]}},existing);
 assert.equal(merged.json_payload.hhq_language_questionnaire,1);assert.equal(merged.json_payload.hhq_household_address,"New offline address");
 assert.equal(merged.completion_state.currentPageName,"page_03_household_characteristics");assert.equal(merged.completion_state.locale,"hi");assert.equal(merged.completion_state.bhq_admin_revision,"r1");
 assert.equal((existing.completion_state as any).bhq_admin_revision,undefined);assert.equal((existing.json_payload as any).hhq_household_address,undefined);
 const conflict=mergeBhqDraftBackup({form_code:"HHQ",user_id:"worker",draft_status:"active",updated_at:"2026-12-01T12:00:00Z",json_payload:{...local,hhq_language_questionnaire:4},completion_state:{}},existing);
 assert.equal(conflict.json_payload.hhq_language_questionnaire,1);assert.equal(conflict.completion_state.bhq_admin_conflicts[0].local_value,4);
});
test("new draft uploads cannot forge admin history or revive terminal drafts",()=>{
 const incoming={form_code:"HHQ",user_id:"worker",draft_status:"active",updated_at:"2026-12-01T12:00:00Z",json_payload:before,completion_state:{bhq_admin_corrections:[{revision:"forged"}],bhq_admin_revision:"forged"}};
 assert.equal(mergeBhqDraftBackup(incoming).completion_state.bhq_admin_corrections,undefined);
 assert.equal(mergeBhqDraftBackup(incoming).completion_state.bhq_admin_revision,undefined);
 assert.throws(()=>mergeBhqDraftBackup(incoming,{...saved(),draft_status:"submitted"}),/cannot become active/);
 assert.throws(()=>mergeBhqDraftBackup({...incoming,user_id:"another"},saved()),/identity/);
});
