import assert from "node:assert/strict";
import test from "node:test";
import { getBhqCorrectionDefinition, parseBhqFormCorrection, validateBhqCorrectionAnswers } from "./bhqFormCorrection";

const household = "2-39-0001-01";
const source = () => ({ hhq_site_id:2,hhq_locality_code:"39",hhq_structure_map_id:"0001",hhq_household_number:"01",hhq_household_id:household,
  hhq_household_head_name:"Head",hhq_household_address:"Recorded address",hhq_competent_respondent_available:1,hhq_consent_study_provide_pis_explain_study_adult_member:1,
  hhq_household_members:[{member_line_number:"01",member_individual_id:household+"-01",member_name:"Head",member_relationship_to_head:1,member_sex:1,member_age_years:28,member_marital_status:1,member_registry_uid:"registry-source",member_woman_questionnaire_eligible:2}],
  hhq_total_household_members:1,hhq_total_eligible_women:0,hhq_gps_latitude:28.2,hhq_gps_longitude:77.1 });
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
function validate(patch: Record<string,any> | ((answers:any)=>void)) {
  const before=source(),next=clone(before);if(typeof patch==="function")patch(next);else Object.assign(next,patch);
  return validateBhqCorrectionAnswers(getBhqCorrectionDefinition(),before,next,household);
}
test("BHQ correction accepts only bounded form-scoped inputs and leaves the original unchanged",()=>{
  assert.equal(parseBhqFormCorrection({form_response_id:"source",answers:source(),reason:" verified "}).reason,"verified");
  for(const value of [{form_response_id:"source",answers:source(),reason:" "},{form_response_id:"source",answers:source(),reason:"verified",unknown:true},{form_response_id:"source",answers:[],reason:"verified"}])assert.throws(()=>parseBhqFormCorrection(value));
  const before=source(),next=clone(before);next.hhq_household_address="Verified address";
  assert.equal(validateBhqCorrectionAnswers(getBhqCorrectionDefinition(),before,next,household).hhq_household_address,"Verified address");
  assert.equal(before.hhq_household_address,"Recorded address");
});
test("existing roster identities, registry source and unknown saved metadata cannot be replaced",()=>{
  assert.throws(()=>validate({hhq_site_id:4}),/identity/);
  assert.throws(()=>validate((data)=>{data.hhq_household_members[0].member_registry_uid="other";}),/identity/);
  assert.throws(()=>validate((data)=>{data.hhq_household_members.push({...data.hhq_household_members[0]});}),/Adding or removing/);
  assert.throws(()=>validate((data)=>{data.hhq_household_members[0].member_individual_id="2-99-0001-01-01";}),/roster order/);
  assert.throws(()=>validate({arbitrary_saved_metadata:"replacement"}),/read-only/);
});
test("changed BHQ questions validate scalar/multiple choices, exclusive None, dates, phone and GPS",()=>{
  assert.throws(()=>validate({hhq_residence_area_type:[1]}),/choose one/);
  assert.throws(()=>validate({hhq_residence_area_type:{value:1}}),/choose one/);
  assert.throws(()=>validate({hhq_residence_area_type:99}),/listed option/);
  assert.throws(()=>validate({hhq_observation_only:["A","C"]}),/None/);
  assert.deepEqual(validate({hhq_observation_only:["A","B"]}).hhq_observation_only,["A","B"]);
  assert.throws(()=>validate({hhq_interview_date:"2026-02-30"}),/valid date/);
  assert.throws(()=>validate({hhq_contact_mobile_numbers:[{mobile_number:"123"}]}),/digits|format/);
  assert.throws(()=>validate({hhq_gps_latitude:100}),/valid|GPS/);
  assert.equal(validate({hhq_gps_latitude:28.3,hhq_gps_longitude:77.2}).hhq_gps_longitude,77.2);
});
test("member age and actual education years remain editable and derived eligibility is recalculated",()=>{
  assert.throws(()=>validate(data=>{data.hhq_household_members[0].member_age_years=121;}),/number|range/);
  const next=validate(data=>{data.hhq_household_members[0].member_sex=2;data.hhq_household_members[0].member_highest_grade_completed=5;data.hhq_total_eligible_women=999;});
  assert.equal(next.hhq_household_members[0].member_highest_grade_completed,5);
  assert.equal(next.hhq_household_members[0].member_woman_questionnaire_eligible,1);
  assert.equal(next.hhq_total_eligible_women,1);
  assert.throws(()=>validate(data=>{data.hhq_household_members[0].member_highest_grade_completed=31;}),/listed/);
});
test("an unchanged legacy incomplete BHQ can be corrected without forcing unrelated missing answers",()=>{
  assert.equal(validate({hhq_household_address:"Corrected"}).hhq_household_address,"Corrected");
  assert.throws(()=>validate({hhq_religion_head_household:96}),/required/);
});
