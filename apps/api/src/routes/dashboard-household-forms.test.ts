import assert from "node:assert/strict";
import test from "node:test";
import { db,schema } from "../db";
import router from "./dashboard-household-forms";
test("saved form endpoint rejects invalid actors and filters before database reads",async()=>{
  const original=db.execute;const originalSelect=db.select;let reads=0;let formRows:any[]=[];let corrections:any[]=[];
  (db as any).select=(columns:any)=>({from:(table:any)=>({where:async()=>{
    if(table===schema.adminCorrectionEvents)return corrections;
    if(table!==schema.formAttachments)return [];
    assert.deepEqual(Object.keys(columns).sort(),["attachment_id","question_name","display_name","report_sequence","image_sequence","ultrasound_date","mime_type"].sort());
    return [{attachment_id:"image",question_name:"anc",display_name:"ANC card",report_sequence:1,image_sequence:1,ultrasound_date:null,mime_type:"image/png"}];
  }})});
  (db as any).execute=async()=>{reads++;return {rows:formRows};};
  const handler=(router as any).stack.find((layer:any)=>layer.route).route.stack.at(-1).handle;
  async function get(role:string,query:any){let status=0,body:any;await handler({user:{sub:"actor",role,site_id:2},query},{status(value:number){status=value;return this;},json(value:any){body=value;},setHeader(){}});return {status,body};}
  try{
    assert.equal((await get("field_worker",{household_id:"hh",user_id:"worker"})).status,403);
    assert.equal((await get("central_admin",{household_id:"hh"})).status,400);
    assert.equal((await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"range",date_from:"2026-11-03",date_to:"2026-11-01"})).status,400);
    assert.equal(reads,0);
    const result=await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"all"});
    assert.equal(result.status,200);assert.deepEqual(result.body.data,{household_id:"hh",forms:[]});assert.equal(reads,1);
    formRows=[{form_response_id:"saved",form_code:"HHQ",form_version:"historic",site_id:2,submitted_by_user_id:"worker",
      submitted_at:"2026-11-13",prefill_snapshot_json:JSON.stringify({hhq_site_id:2,hhq_household_members:[{member_name:"Saved Member",member_sex:2}]}),
      answers_json:JSON.stringify({hhq_language_questionnaire:7,hhq_competent_respondent_available:1,hhq_consent_study_provide_pis_explain_study_adult_member:1,hhq_result_interview:1})}];
    const filled=await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"all"});
    assert.equal(filled.status,200);assert.equal(filled.body.data.forms[0].form_version,"historic");
    assert.ok(filled.body.data.forms[0].definition_version);assert.match(filled.body.data.forms[0].definition_note,/currently published/);
    assert.match(JSON.stringify(filled.body.data.forms[0].preview),/Saved Member/);
    assert.equal(filled.body.data.forms[0].attachments[0].display_name,"ANC card");
    assert.equal(filled.body.data.forms[0].attachments[0].relative_path,undefined);
    assert.equal(filled.body.data.forms[0].answers_json,undefined,"Only labeled app review output is exposed");
    const rawEvidence=JSON.stringify(formRows);
    corrections=[{correction_event_id:"correction",subject_type:"form_response",subject_id:"saved",reason_code:"bhq_form_correction",
      source_reference:"form_responses:saved",field_name:"hhq_household_members",new_value:JSON.stringify([{member_name:"Corrected Member",member_sex:2}]),corrected_at:new Date()}];
    const corrected=await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"all"});
    assert.equal(corrected.status,200);assert.match(JSON.stringify(corrected.body.data.forms[0].preview),/Corrected Member/);
    assert.doesNotMatch(JSON.stringify(corrected.body.data.forms[0].preview),/Saved Member/);
    assert.equal(JSON.stringify(formRows),rawEvidence,"Saved-form review never overwrites finalized evidence");

    formRows=[{form_response_id:"bwq",form_code:"WQ",form_version:"historic",site_id:2,submitted_by_user_id:"worker",
      submitted_at:"2026-11-13",answers_json:{wq_name_woman:"Original woman",wq_pregnant:2}}];
    corrections=[{correction_event_id:"clinical-correction",subject_type:"form_response",subject_id:"bwq",reason_code:"clinical_form_correction",
      source_reference:"form_responses:bwq",field_name:"wq_name_woman",new_value:JSON.stringify("Corrected woman"),corrected_at:new Date()}];
    const clinical=await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"all"});
    assert.equal(clinical.status,200);assert.match(JSON.stringify(clinical.body.data.forms[0].preview),/Corrected woman/);
    assert.doesNotMatch(JSON.stringify(clinical.body.data.forms[0].preview),/Original woman/);
    assert.equal(formRows[0].answers_json.wq_name_woman,"Original woman");

    corrections=[];
    formRows=[
      {form_response_id:"clinical-uf",form_code:"UF",site_id:2,submitted_by_user_id:"worker",answers_json:{uf_woman_name:"Historic woman",uf_measurement_crown_rump_length_mm:12.34}},
      {form_response_id:"upload-uf",form_code:"UF",site_id:2,submitted_by_user_id:"worker",answers_json:{uf_upload_only:true,uf_ultrasound_reports:{report_count:1,reports:[{ultrasound_date:"2026-12-23",images:[{attachment_id:"new-image"}]}]}}},
    ];
    const mixed=await get("site_data_manager",{household_id:"hh",user_id:"worker",period:"all"});
    assert.equal(mixed.status,200);assert.equal(mixed.body.data.forms.length,2);
    assert.match(JSON.stringify(mixed.body.data.forms[0].preview),/12.34/);
    assert.doesNotMatch(JSON.stringify(mixed.body.data.forms[1].preview),/Crown-rump/);
  }finally{(db as any).execute=original;(db as any).select=originalSelect;}
});
