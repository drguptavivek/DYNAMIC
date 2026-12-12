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

import { previewHouseholdReopen, applyHouseholdReopen } from "./householdReopen";
import { promoteHhq } from "./hhqFormPromotion";
import { rebuildHhqHouseholdProjection } from "./projectionReplay";
const url=process.env.CLINICAL_CORRECTION_TEST_DATABASE_URL;
test("excluded household reopening survives replay, preserves evidence and accepts only its new BHQ opportunity",{skip:!url},async()=>{
  assert.ok(["localhost","127.0.0.1"].includes(new URL(url!).hostname));
  const owner=new Pool({connectionString:url,max:1}),name=`reopen_${randomUUID().replaceAll("-","")}`;
  await owner.query(`create schema "${name}"`);
  const pool=new Pool({connectionString:url,max:4,options:`-c search_path=${name}`}),database=drizzle(pool,{schema}),dialect=new PgDialect();
  const call=<T>(fn:()=>Promise<T>)=>runWithDb(database,fn);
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
    const hh="2-39-9000-01";
    await database.insert(schema.users).values([{user_id:"central",username:"central",role:"central_admin",password_hash:"fixture"},{user_id:"worker",username:"worker",role:"field_worker",site_id:2,password_hash:"fixture"}]);
    await database.insert(schema.households).values({household_id:hh,site_id:2,locality_code:"39",structure_map_id:"9000",household_number:"01",cohort_status:"excluded",baseline_enrollment_status:"not_enrolled",closed_reason:"empty_house"});
    await database.insert(schema.fieldWorkerHouseholdAssignments).values({assignment_id:"allocation",household_id:hh,user_id:"worker",assigned_by_user_id:"central",assigned_at:new Date(),updated_at:new Date()});
    await database.insert(schema.formResponses).values({form_response_id:"old",response_id:"old",form_code:"HHQ",form_version:"fixture",household_id:hh,site_id:2,locality_code:"39",subject_type:"household",subject_id:hh,response_status:"household_excluded",answers_json:{hhq_competent_respondent_available:7,hhq_interview_date:"2026-12-01"},created_offline_at:new Date("2026-12-01T08:00Z"),submitted_by_user_id:"worker"});
    await database.insert(schema.domainEvents).values({event_id:"old-event",event_type:"household_baseline_confirmed",household_id:hh,site_id:2,locality_code:"39",subject_type:"household",subject_id:hh,form_response_id:"old",apply_status:"applied",event_datetime:new Date("2026-12-01T08:00Z")});
    const original=(await database.select().from(schema.formResponses))[0];
    const input={reason:"Verified accidental exclusion"};
    const preview=await call(()=>previewHouseholdReopen(hh,"central",input));assert.equal(preview.can_reopen,true,JSON.stringify(preview.warnings));
    await pool.query(`create function fail_reopen_audit() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$`);
    await pool.query(`create trigger fail_audit before insert on admin_correction_events for each row execute function fail_reopen_audit()`);
    await assert.rejects(call(()=>applyHouseholdReopen(hh,"central",{...input,confirmed:true,preview_token:preview.preview_token})),(error:any)=>/audit unavailable/.test(String(error.cause?.message)));
    assert.equal((await database.select().from(schema.households))[0].cohort_status,"excluded");assert.equal((await database.select().from(schema.followUpTasks)).length,0);assert.deepEqual((await database.select().from(schema.formResponses))[0],original);
    await pool.query(`drop trigger fail_audit on admin_correction_events`);
    const result=await call(()=>applyHouseholdReopen(hh,"central",{...input,confirmed:true,preview_token:preview.preview_token}));
    await call(()=>rebuildHhqHouseholdProjection(hh));
    assert.equal((await database.select().from(schema.households))[0].baseline_enrollment_status,"pending");
    const old=(await database.select().from(schema.formResponses))[0];assert.equal(old.response_status,"superseded_revisit");assert.deepEqual(old.answers_json,original.answers_json);assert.deepEqual(old.created_offline_at,original.created_offline_at);
    const answers={hhq_household_id:hh,hhq_interview_date:"2026-12-13",hhq_competent_respondent_available:1,hhq_consent_study_provide_pis_explain_study_adult_member:1,hhq_result_interview:1,hhq_household_members:[]};
    await database.insert(schema.formResponses).values({form_response_id:"new",response_id:"new",form_code:"HHQ",form_version:"fixture",household_id:hh,site_id:2,locality_code:"39",subject_type:"household",subject_id:hh,task_id:result.task_id,answers_json:answers,created_offline_at:new Date("2026-12-13T08:00Z"),submitted_by_user_id:"worker"});
    const response=(await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id,"new")))[0];
    await assert.rejects(call(()=>promoteHhq({...response,task_id:null},answers)),/authorized new BHQ task/);
    await call(()=>promoteHhq(response,answers));
    assert.equal((await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id,"new")))[0].response_status,"primary");
    assert.equal((await database.select().from(schema.households))[0].baseline_enrollment_status,"enrolled");
    assert.equal((await database.select().from(schema.fieldWorkerHouseholdAssignments)).length,1);
  }finally{await pool.end();await owner.query(`drop schema "${name}" cascade`);await owner.end();}
});
