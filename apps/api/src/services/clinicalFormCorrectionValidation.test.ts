import assert from "node:assert/strict";
import test from "node:test";
import { clinicalCorrectionLockedFields, getClinicalCorrectionDefinition, planClinicalProjectionCorrection, submittedClinicalCorrectionCodes, validateClinicalCorrectionAnswers } from "./clinicalFormCorrectionValidation";
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
const validate=(code:string,before:Record<string,any>,patch:Record<string,any>)=>validateClinicalCorrectionAnswers(code,getClinicalCorrectionDefinition(code),before,{...clone(before),...patch});

test("historical clinical UF retains its editor while upload-only UUF cannot restore retired clinical questions",()=>{
  const before={uf_ultrasound_facility:"Original clinic",uf_pregnancy_id:"p"};
  const legacy=getClinicalCorrectionDefinition("UF",before);
  assert.equal(validateClinicalCorrectionAnswers("UF",legacy,before,{...before,uf_ultrasound_facility:"Verified clinic"}).uf_ultrasound_facility,"Verified clinic");
  const upload={uf_upload_only:true,uf_ultrasound_reports:{reports:[]},uf_ultrasound_facility:"Historical value"};
  const definition=getClinicalCorrectionDefinition("UF",upload);
  assert.ok(JSON.stringify(definition).includes('uf_ultrasound_reports'));
  assert.equal(JSON.stringify(definition).includes('uf_ultrasound_facility'),false);
  assert.throws(()=>validateClinicalCorrectionAnswers("UF",definition,upload,{...upload,uf_ultrasound_facility:"Changed"}),/read.only|unsupported/);
  assert.throws(()=>validateClinicalCorrectionAnswers("UF",legacy,before,{...before,uf_pregnancy_id:"other"}),/read.only/);
});
test("all eleven non-BHQ definitions allow normal answer corrections without mutating original evidence",()=>{
  const cases = [["WQ","wq_husband_partner_mobile_holder_name"],["PEF","pef_current_address"],["PFF","pff_current_address"],
    ["HRF","hrf_household_head_name"],["UF","uf_ultrasound_facility"],["PSF","psf_new_address"],["POF","pof_husband_name"],
    ["BAF","baf_yes_describe_free_answer"],["SBF","sbf_abnormalities_other_specify"],["NFF","nff_specify_free_answer_end_telephonic_interview_person_visits"],["CDF","cdf_underlying_cause_death_indicated_certificate_free_answer_write"]];
  assert.deepEqual(new Set(cases.map(([code])=>code)),new Set(submittedClinicalCorrectionCodes));
  for(const [code,key] of cases) {
    const before={[key]:"Recorded"}; assert.equal(validate(code,before,{[key]:"Verified"})[key],"Verified"); assert.equal(before[key],"Recorded");
  }
  assert.throws(()=>getClinicalCorrectionDefinition("unknown"),/supported submitted/);
});

test("new questionnaire identities and HRF roster membership remain protected",()=>{
  for(const [code,key] of [["HRF","hrf_household_id"],["UF","uf_pregnancy_id"],["PSF","psf_woman_id"],["POF","pof_pregnancy_id"],["BAF","baf_birth_rank"],["SBF","sbf_birth_id"],["NFF","nff_birth_id"],["CDF","cdf_birth_id"]]) {
    assert.ok(clinicalCorrectionLockedFields(code).includes(key),key);
    assert.throws(()=>validate(code,{[key]:"original"},{[key]:"other"}),/read-only/);
  }
  const definition=getClinicalCorrectionDefinition("HRF");
  const walk=(q:any):any[]=>[q,...[...(q.pages||[]),...(q.elements||[])].flatMap(walk)];
  const roster=walk(definition).find(q=>q.type==="paneldynamic");assert.ok(roster);
  const before={[roster.name]:[{hrf_new_woman_line_number:"02",hrf_new_woman_name:"Recorded"}]};
  const corrected=validate("HRF",before,{[roster.name]:[{...before[roster.name][0],hrf_new_woman_name:"Verified"}]});
  assert.equal(corrected[roster.name][0].hrf_new_woman_name,"Verified");
  assert.throws(()=>validate("HRF",before,{[roster.name]:[]}),/existing repeated rows/);
  assert.throws(()=>validate("HRF",before,{[roster.name]:[{...before[roster.name][0],hrf_new_woman_line_number:"03"}]}),/read-only/);
});

test("UF measurement precision, choice codes, nested numeric answers and calendar dates are validated",()=>{
  for(const key of ["uf_measurement_crown_rump_length_mm","uf_measurement_bi_parietal_diameter_mm","uf_measurement_nuchal_translucency_mm"]){
    assert.equal(validate("UF",{},{[key]:"16.25"})[key],"16.25");
    assert.throws(()=>validate("UF",{},{[key]:"16.251"}),/format/);
  }
  assert.throws(()=>validate("UF",{},{uf_organ_status_abdomen:4}),/listed option/);
  assert.throws(()=>validate("UF",{},{uf_ultrasound_date:"2026-02-30"}),/valid date/);
  assert.throws(()=>validate("UF",{},{uf_gestational_age_indicated_ultrasound_report:{weeks:"wrong",days:2}}),/number/);
  assert.deepEqual(validate("UF",{},{uf_gestational_age_indicated_ultrasound_report:{weeks:12,days:2}}).uf_gestational_age_indicated_ultrasound_report,{weeks:12,days:2});
});

test("HRF corrections derive recorded eligibility using the same canonical rule as the form",()=>{
  const row={hrf_new_woman_line_number:"02",hrf_new_woman_age_years:"17",hrf_new_woman_current_marital_status:1,hrf_new_woman_pregnancy_tracking_eligible:2};
  const before={hrf_new_women:[row]};
  let corrected=validate("HRF",before,{hrf_new_women:[{...row,hrf_new_woman_age_years:"20"}]});
  assert.equal(corrected.hrf_new_women[0].hrf_new_woman_pregnancy_tracking_eligible,1);
  corrected=validate("HRF",before,{hrf_new_women:[{...row,hrf_new_woman_age_years:"45"}]});
  assert.equal(corrected.hrf_new_women[0].hrf_new_woman_pregnancy_tracking_eligible,2);
  assert.throws(()=>validate("HRF",before,{hrf_new_women:[{...row,hrf_new_woman_pregnancy_tracking_eligible:1}]}),/read-only/);
  assert.equal(row.hrf_new_woman_pregnancy_tracking_eligible,2);
});

test("PSF conflicts are blocked and tracking fields are derived only after verified driver changes",()=>{
  const before={psf_pregnant_now:2,psf_last_menstrual_period:994,psf_tracking_disposition:"stopped",psf_stop_reason:"menopause"};
  assert.throws(()=>validate("PSF",before,{psf_pregnant_now:1}),/Conflict/);
  const corrected=validate("PSF",before,{psf_last_menstrual_period:{mode:"relative",unit:"months",value:2}});
  assert.equal(corrected.psf_tracking_disposition,"active");assert.equal(corrected.psf_stop_reason,null);assert.equal(corrected.psf_pregnancy_detected,2);
  assert.throws(()=>validate("PSF",before,{psf_tracking_disposition:"active"}),/read-only/);
  assert.throws(()=>validate("PSF",before,{psf_last_menstrual_period:{mode:"date",year:2026,month:2,day:30}}),/valid date/);
});
test("identity, source demographics, calculated answers and attachments cannot be replaced or fabricated",()=>{
  for(const [code,key] of [["WQ","wq_enter_structure_id_woman"],["WQ","wq_age_last_birthday"],["PEF","pef_pregnancy_id"],["PFF","pff_pregnancy_id"],["PFF","pff_anc_card_image"],["PEF","pef_ultrasound_reports"]]) {
    assert.ok(clinicalCorrectionLockedFields(code).includes(key)); assert.throws(()=>validate(code,{[key]:"Original"},{[key]:"Changed"}),/read-only/);
  }
  assert.throws(()=>validate("WQ",{server_metadata:"safe"},{server_metadata:"changed"}),/read-only/);
  assert.throws(()=>validate("WQ",{},{wq_pregnancy_row_id:"injected"}),/read-only/);
  assert.throws(()=>validate("WQ",{},{wq_woman_mobile_holder_name:"Injected top-level child"}),/read-only/);
});
test("prepared BWQ contact rows edit using the same nested path as the portal renderer",()=>{
  const before={wq_woman_mobile_numbers:[{wq_woman_mobile:"9876543210",wq_woman_mobile_holder_name:"Original"}]};
  const next=validate("WQ",before,{wq_woman_mobile_numbers:[{wq_woman_mobile:"9876543210",wq_woman_mobile_holder_name:"Verified"}]});
  assert.equal(next.wq_woman_mobile_numbers[0].wq_woman_mobile_holder_name,"Verified");
  assert.equal(before.wq_woman_mobile_numbers[0].wq_woman_mobile_holder_name,"Original");
});
test("choices, numeric bounds and actual calendar dates are checked",()=>{
  assert.throws(()=>validate("PEF",{},{pef_current_diabetes:99}),/listed option/);
  assert.throws(()=>validate("PEF",{},{pef_weight_kg:"infinity"}),/number|invalid text/);
  assert.throws(()=>validate("PFF",{},{pff_visit_date:"2026-02-30"}),/valid date/);
  assert.equal(validate("PFF",{},{pff_visit_date:"2026-02-28"}).pff_visit_date,"2026-02-28");
});
test("newly visible required fields respect page and nested row conditions",()=>{
  const definition={pages:[{name:"start",elements:[{name:"show",type:"radiogroup",choices:[1,2]}]},{name:"p",visibleIf:"{show} = 1",elements:[{name:"value",type:"text",isRequired:true}]}]};
  assert.throws(()=>validateClinicalCorrectionAnswers("WQ",definition,{show:2},{show:1}),/enter an answer/);
  assert.equal(validateClinicalCorrectionAnswers("WQ",definition,{show:2},{show:1,value:"Verified"}).value,"Verified");
  const nested={pages:[{name:"p",elements:[{name:"show",type:"radiogroup",choices:[1,2]},{name:"rows",type:"paneldynamic",templateElements:[{name:"choice",type:"radiogroup",choices:[1,2]},{name:"detail",type:"text",isRequired:true,visibleIf:"{panel.choice} = 1"}]}]}]};
  assert.throws(()=>validateClinicalCorrectionAnswers("WQ",nested,{show:1,rows:[{choice:2}]},{show:1,rows:[{choice:1}]}),/enter an answer/);
  assert.throws(()=>validateClinicalCorrectionAnswers("WQ",nested,{rows:[{choice:2}]},{rows:[]}),/existing repeated rows/);
});
test("custom LMP intervals/dates cannot bypass validation as arbitrary objects",()=>{
  const key="wq_02_reproduction_when_did_your_last_menstrual_period_start";
  assert.throws(()=>validate("WQ",{},{[key]:{mode:"date",year:"2026",month:"02",day:"30"}}),/valid date/);
  assert.throws(()=>validate("WQ",{},{[key]:{mode:"relative",unit:"months",value:-3}}),/relative interval/);
  assert.equal(validate("WQ",{},{[key]:{mode:"relative",unit:"months",value:3}})[key].value,3);
});
test("prepared BWQ alcohol day and drink entries accept numeric values and retain special options within protocol bounds",()=>{
  for(const [name,max,special] of [
    ["wq_03_other_health_issues_during_the_last_one_month_on_how_many_days",30,"95"],
    ["wq_04_husband_s_backgroun_during_the_last_one_month_on_how_many_days",30,"95"],
    ["wq_03_other_health_issues_we_count_one_drink_of_alcohol_as_one_can_o",5,"0"],
    ["wq_04_husband_s_backgroun_we_count_one_drink_of_alcohol_as_one_can_o",5,"00"],
  ] as const) {
    assert.equal(Number(validate("WQ",{},{[name]:max})[name]),max);
    assert.equal(Number(validate("WQ",{},{[name]:5})[name]),5);
    assert.equal(Number(validate("WQ",{},{[name]:special})[name]),Number(special));
    assert.throws(()=>validate("WQ",{},{[name]:max+1}),/0 to|format/);
    for(const value of [{value:5},[5],"1.5","-1",true]) assert.throws(()=>validate("WQ",{},{[name]:value}),/whole number/);
  }
  const name="wq_01_respondent_s_backgr_what_is_the_highest_grade_you_completed";
  assert.equal(validate("WQ",{},{[name]:5})[name],5);
  assert.equal(validate("WQ",{},{[name]:98})[name],98);
  assert.throws(()=>validate("WQ",{},{[name]:31}),/0 to 30/);
  const definition={pages:[{name:"test",elements:[{name:"years",type:"radiogroup",renderAs:"years_with_special_codes",allowYearsOverrideSpecialCodes:true,choices:[{value:98}]}]}]};
  assert.equal(validateClinicalCorrectionAnswers("WQ",definition,{}, {years:5}).years,5);
});
test("pregnant BWQ corrections preserve the minimum 28-day LMP rule for dates and relative values",()=>{
  const name="wq_02_reproduction_when_did_your_last_menstrual_period_start", before={wq_pregnant:1,wq_interview_date:"2026-12-03"};
  assert.throws(()=>validate("WQ",before,{[name]:{mode:"relative",unit:"days",value:27}}),/at least 28 days/);
  assert.equal(validate("WQ",before,{[name]:{mode:"relative",unit:"days",value:28}})[name].value,28);
  assert.equal(validate("WQ",before,{[name]:{mode:"relative",unit:"weeks",value:4}})[name].value,4);
  assert.throws(()=>validate("WQ",before,{[name]:{mode:"date",year:"2026",month:"11",day:"06"}}),/at least 28 days/);
  assert.equal(validate("WQ",before,{[name]:{mode:"date",year:"2026",month:"11",day:"05"}})[name].day,"05");
  assert.throws(()=>validate("WQ",{...before,[name]:{mode:"date",year:"2026",month:"11",day:"05"}},{wq_interview_date:"2026-12-02"}),/at least 28 days/);
});
test("lifecycle and scheduling changes explicitly require review, ordinary edits do not replay tasks",()=>{
  assert.deepEqual(planClinicalProjectionCorrection("WQ",{wq_pregnant:2},{wq_pregnant:1}).reviewWarnings,[]);
  for(const [code,key] of [["PEF","pef_on_spot_upt_result"],["PEF","pef_enrollment_date"],["PEF","pef_lmp_start"],["PFF","pff_pregnancy_status"],["PFF","pff_vital_migration_status_woman"]]) assert.equal(planClinicalProjectionCorrection(code,{[key]:1},{[key]:2}).reviewWarnings.length,1);
  assert.deepEqual(planClinicalProjectionCorrection("PEF",{pef_current_diabetes:2},{pef_current_diabetes:1}),{projectionPatch:{},reviewWarnings:[]});
  assert.deepEqual(planClinicalProjectionCorrection("PEF",{pef_enrollment_date:"2026-05-12"},{pef_enrollment_date:"2026-11-28"},undefined,["pef_enrollment_date"]).reviewWarnings,[]);
});
