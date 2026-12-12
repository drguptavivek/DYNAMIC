import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import { schema } from "../db";
import { runWithDb } from "../lib/dbContext";
import { listMemberFilledForms, getClinicalFormCorrectionContext, previewClinicalFormCorrection, applyClinicalFormCorrection, readClinicalCorrectionImage } from "./clinicalFormCorrection";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";
import { getMemberCorrectionContext, getMemberCorrectionDraftReview, previewMemberWorkflowCorrection } from "./memberWorkflowCorrection";
import { generatePregnancyEnrollmentTaskDescriptors } from "@dynamic/event-core";
import { writeTasksFromDescriptors } from "./taskWriter";
import { rebuildPregnancyProjection } from "./projectionReplay";

const url = process.env.CLINICAL_CORRECTION_TEST_DATABASE_URL;
test("all submitted questionnaire editors preserve scope and evidence in real transactions", { skip: !url }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(url!).hostname));
  const owner = new Pool({ connectionString: url, max: 1 }), name = `all_forms_${randomUUID().replaceAll("-", "")}`;
  await owner.query(`create schema "${name}"`);
  const pool = new Pool({ connectionString: url, max: 4, options: `-c search_path=${name}` }), database = drizzle(pool, { schema }), dialect = new PgDialect();
  const call = <T>(fn: () => Promise<T>) => runWithDb(database, fn);
  try {
    for (const table of Object.values(schema).filter(value => is(value, PgTable))) {
      const config = getTableConfig(table as PgTable);
      const columns = config.columns.map(column => {
        let value = `"${column.name}" ${column.getSQLType()}${column.primary ? " primary key" : ""}`;
        if (typeof column.default === "string") value += ` default '${column.default.replaceAll("'", "''")}'`;
        else if (typeof column.default === "number" || typeof column.default === "boolean") value += ` default ${column.default}`;
        else if (is(column.default, SQL)) { const query = dialect.sqlToQuery(column.default); if (!query.params.length) value += ` default ${query.sql}`; }
        if (column.isUnique && !column.primary) value += " unique";
        return value;
      });
      await pool.query(`create table "${config.name}" (${columns.join(",")})`);
    }
    await pool.query("create unique index fixture_task_key on follow_up_tasks(task_key)");
    const hh = "2-39-9000-01", member = `${hh}-01`, other = `${hh}-02`, pregnancy = "p-one", child = "p-one-C1";
    await database.insert(schema.users).values([
      {user_id:"central",username:"central",role:"central_admin",password_hash:"fixture"},
      {user_id:"manager",username:"manager",role:"site_data_manager",site_id:2,password_hash:"fixture"},
      {user_id:"scientist",username:"scientist",role:"site_research_scientist",site_id:2,password_hash:"fixture"},
      {user_id:"worker",username:"worker",role:"field_worker",site_id:2,password_hash:"fixture"},
    ]);
    await database.insert(schema.userAreaAssignments).values([
      {assignment_id:"m",user_id:"manager",site_id:2,locality_code:"39",role:"site_data_manager"},
      {assignment_id:"s",user_id:"scientist",site_id:2,locality_code:"39",role:"site_research_scientist"},
    ]);
    await database.insert(schema.households).values({household_id:hh,site_id:2,locality_code:"39",structure_map_id:"9000",household_number:"01",cohort_status:"active",baseline_enrollment_status:"enrolled"});
    for(const [id,number] of [[member,1],[other,2]] as const) await database.insert(schema.householdMembers).values({household_member_id:id,household_id:hh,site_id:2,locality_code:"39",member_number:number,name:"Original",sex:2,reported_age_years:25,marital_status:1,member_status:"active",usual_resident:true});
    await database.insert(schema.eligibleWomen).values({woman_id:member,household_member_id:member,household_id:hh,site_id:2,locality_code:"39",wq_status:"completed"});
    await database.insert(schema.pregnancies).values({pregnancy_id:pregnancy,woman_id:member,household_member_id:member,household_id:hh,site_id:2,locality_code:"39",pregnancy_sequence:1,pregnancy_status:"enrolled"});
    await database.insert(schema.children).values({child_id:child,birth_id:"birth",pregnancy_id:pregnancy,woman_id:member,household_id:hh,site_id:2,birth_rank:1,birth_date:"2026-12-01",birth_status:"live_birth",current_vital_status:"alive"});
    const cases: [string,string,string,Record<string,any>,string][] = [
      ["HRF","household",hh,{hrf_interview_date:"2026-12-01",hrf_new_woman_joined:1,hrf_new_women_count:1,hrf_new_women:[{hrf_new_woman_line_number:"01",hrf_new_woman_name:"Original",hrf_new_woman_age_years:25,hrf_new_woman_current_marital_status:1} ]},"hrf_new_women"],
      ["UF","pregnancy",pregnancy,{uf_pregnancy_id:pregnancy,uf_ultrasound_facility:"Original"},"uf_ultrasound_facility"],
      ["PSF","woman",member,{psf_pregnant_now:2,psf_interview_date:"2026-12-01",psf_new_address:"Original"},"psf_new_address"],
      ["POF","pregnancy",pregnancy,{pof_pregnancy_id:pregnancy,pof_give_address_free_answer:"Original"},"pof_give_address_free_answer"],
      ["BAF","child",child,{baf_signs_other_specify:"Original"},"baf_signs_other_specify"],
      ["SBF","child",child,{sbf_abnormalities_other_specify:"Original"},"sbf_abnormalities_other_specify"],
      ["NFF","child",child,{nff_child_id:child,nff_name_address_health_facility_free_answer:"Original"},"nff_name_address_health_facility_free_answer"],
      ["CDF","child",child,{cdf_underlying_cause_death_indicated_certificate_free_answer_write:"Original"},"cdf_underlying_cause_death_indicated_certificate_free_answer_write"],
    ];
    for(const [code,type,subject,answers] of cases) await database.insert(schema.formResponses).values({form_response_id:code,response_id:code,form_code:code,form_version:"fixture",household_id:hh,site_id:2,locality_code:"39",subject_type:type,subject_id:subject,answers_json:answers,created_offline_at:new Date(code === "PSF" ? "2026-12-03T08:00Z" : "2026-12-01T08:00Z"),submitted_by_user_id:"worker"});
    const originals=await database.select().from(schema.formResponses);
    assert.equal((await call(()=>listMemberFilledForms(member,"scientist"))).length,8);
    for(const [code,, , ,field] of cases) {
      const ctx=await call(()=>getClinicalFormCorrectionContext(member,code,"manager"));
      const next=structuredClone(ctx.answers) as Record<string,any>;
      if(code==="HRF") next.hrf_new_women[0].hrf_new_woman_name="Verified name"; else next[field]="Verified correction";
      const input={form_response_id:code,answers:next,reason:"Verified original entry mistake"};
      const preview=await call(()=>previewClinicalFormCorrection(member,code,"scientist",input));
      assert.equal(preview.can_apply,true,`${code}: ${JSON.stringify(preview.warnings)}`);
      await call(()=>applyClinicalFormCorrection(member,code,"scientist",{...input,preview_token:preview.preview_token}));
      const saved=await call(()=>getClinicalFormCorrectionContext(member,code,"central"));
      assert.deepEqual(saved.answers,next,code);
      await assert.rejects(call(()=>applyClinicalFormCorrection(member,code,"scientist",{...input,preview_token:preview.preview_token})),/changed/);
      await assert.rejects(call(()=>getClinicalFormCorrectionContext(member,code,"worker")),/cannot correct/);
      if(code!=="HRF") await assert.rejects(call(()=>getClinicalFormCorrectionContext(other,code,"manager")),/belongs to this member/);
    }
    assert.deepEqual(await database.select().from(schema.formResponses),originals,"Original answers and timestamps unchanged");
    const hrfMember=(await database.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id,member)))[0];
    assert.equal(hrfMember.name,"Verified name");
    assert.equal((await database.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id,other)))[0].name,"Original");
    // Exercise nontrivial typed writes through the actual preview/save transaction.
    const uf = await call(()=>getClinicalFormCorrectionContext(member,"UF","central"));
    const ufInput={form_response_id:"UF",answers:{...uf.answers,uf_edd_by_ultrasound:"2027-05-01"},reason:"Verified ultrasound EDD"};
    const ufPlan=await call(()=>previewClinicalFormCorrection(member,"UF","central",ufInput));
    assert.equal(ufPlan.can_apply,true,JSON.stringify(ufPlan.warnings));
    await call(()=>applyClinicalFormCorrection(member,"UF","central",{...ufInput,preview_token:ufPlan.preview_token}));
    assert.equal((await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.pregnancy_id,pregnancy)))[0].edd_date,"2027-05-01");
    await call(()=>rebuildPregnancyProjection(pregnancy));
    assert.equal((await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.pregnancy_id,pregnancy)))[0].edd_date,"2027-05-01");
    await database.insert(schema.followUpTasks).values({task_id:"stopped-pff",task_key:`${hh}|pregnancy|${pregnancy}|PFF|M1|2026-12-20|v1`,household_id:hh,site_id:2,locality_code:"39",subject_type:"pregnancy",subject_id:pregnancy,woman_id:member,pregnancy_id:pregnancy,task_type:"PFF",form_code:"PFF",generation_source:"fixture",target_date:"2026-12-20",status:"in_progress"});
    const psf=await call(()=>getClinicalFormCorrectionContext(member,"PSF","manager"));
    const psfInput={form_response_id:"PSF",answers:{...psf.answers,psf_current_marital_status:3},reason:"Verified surveillance stop answer"};
    const psfPlan=await call(()=>previewClinicalFormCorrection(member,"PSF","manager",psfInput));
    assert.equal(psfPlan.can_apply,true,JSON.stringify(psfPlan.warnings));
    assert.ok(psfPlan.tasks_to_withdraw.some(row=>row.task_id==="stopped-pff"));
    await call(()=>applyClinicalFormCorrection(member,"PSF","manager",{...psfInput,preview_token:psfPlan.preview_token}));
    assert.equal((await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id,"stopped-pff")))[0].status,"superseded");
    assert.equal((await database.select().from(schema.eligibleWomen).where(eq(schema.eligibleWomen.woman_id,member)))[0].tracking_status,"not_tracked");
    assert.equal((await database.select().from(schema.pregnancySurveillanceRecords).where(eq(schema.pregnancySurveillanceRecords.form_response_id,"PSF")))[0].tracking_disposition,"stopped");
    await database.update(schema.userAreaAssignments).set({active_to:"2020-01-01"}).where(eq(schema.userAreaAssignments.user_id,"scientist"));
    await assert.rejects(call(()=>getClinicalFormCorrectionContext(member,"UF","scientist")),/outside/);
    assert.equal((await call(()=>getClinicalFormCorrectionContext(member,"UF","central"))).form_code,"UF");
  } finally {await pool.end();await owner.query(`drop schema "${name}" cascade`);await owner.end();}
});
