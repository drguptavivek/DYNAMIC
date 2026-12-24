import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { schema } from "../db";
import { pefContextSourceSql, pefUploadedImageIds, uploadedImageIds } from "./pffUltrasoundContext";
import { buildPefUltrasoundContext } from "./pffUltrasoundContext";
import { runWithDb } from "../lib/dbContext";
import type { db } from "../db";

test("PEF context keeps scope, exact pregnancy/person identity and accepted evidence independent of delta cursor",()=>{
  const query=new PgDialect().sqlToQuery(pefContextSourceSql([eq(schema.formResponses.household_id,"assigned-house")],20,40));
  assert.match(query.sql,/household_id.*= \$/);
  assert.ok(query.params.includes("assigned-house"));
  assert.match(query.sql,/p\.site_id=form_responses.site_id/);
  assert.match(query.sql,/p\.locality_code=form_responses.locality_code/);
  assert.match(query.sql,/coalesce\(form_responses.response_status,'primary'\)='primary'/);
  assert.match(query.sql,/subject_id in \(p.pregnancy_id,p.woman_id,p.household_member_id\)/);
  assert.doesNotMatch(query.sql,/created_at|synced_at|since/);
  assert.deepEqual(query.params.slice(-2),[20,40]);
});

test("projection uses retained real uploads and current pregnancy review, never retired images", async()=>{
  const report=(id:string)=>({reports:[{images:[{attachment_id:id}]}]});
  const source={form_response_id:"pef",form_code:"PEF",household_id:"h",context_woman_id:"w",context_pregnancy_id:"p",site_id:1,locality_code:"01",submitted_by_user_id:"worker",answers_json:{pef_pregnancy_id:"w-1",pef_enrollment_date:"2026-12-01",pef_husband_name:"Test Partner",pef_ultrasound_reports:report("kept")}};
  let reviews:any[]=[];
  const queries:string[]=[];
  const fake={
    select:()=>({from:(table:unknown)=>({where:async()=> table===schema.formAttachments ? [
      {attachment_id:"kept",relative_path:"secret",report_sequence:1,image_sequence:1,mime_type:"image/jpeg"},
      {attachment_id:"retired",relative_path:"secret2"},
    ] : []})}),
    execute:async(query:any)=>{const compiled=new PgDialect().sqlToQuery(query);assert.ok(compiled.params.includes("p"));
      if (compiled.sql.includes("join follow_up_tasks")) {
        const visit = { form_response_id:"followup",form_code:"PFF",household_id:"h",site_id:1,locality_code:"01",
          task_id:"t",protocol_visit_label:"PFF-M1",pregnancy_id:"p",woman_id:"w",answers_json:{pff_visit_date:"2026-12-13"} };
        return { rows:[visit, {...visit,form_response_id:"other",woman_id:"w2"}, {...visit,form_response_id:"past",pregnancy_id:"p2"}] };
      }
      queries.push(compiled.sql);return {rows:reviews};},
  };
  await runWithDb(fake as unknown as typeof db,async()=>{
    reviews=[{form_response_id:"pef",form_code:"PEF",reviewed_question_name:"pef_ultrasound_reports",reviewed_attachment_id:"retired",answers_json:source.answers_json}];
    let [context]=await buildPefUltrasoundContext([source]);
    assert.deepEqual(context.images.map(image=>image.attachment_id),["kept"]);
    assert.equal(context.pregnancy_id,"p");
    assert.equal(context.pef_pregnancy_id,"w-1");
    assert.equal(context.pef_enrollment_date,"2026-12-01");
    assert.equal(context.pef_husband_name,"Test Partner");
    assert.deepEqual(context.pff_visits,[{id:"followup",task_id:"t",protocol_visit_label:"PFF-M1",pff_visit_date:"2026-12-13"}]);
    assert.equal(context.dating_ultrasound_marked,false);
    assert.doesNotMatch(JSON.stringify(context),/secret|relative_path/);
    reviews=[{form_response_id:"pff",form_code:"PFF",reviewed_question_name:"pff_first_ultrasound_report_image",reviewed_attachment_id:"marked",answers_json:{pff_first_ultrasound_report_image:report("marked")}}];
    [context]=await buildPefUltrasoundContext([source]);
    assert.equal(context.dating_ultrasound_marked,true);
    assert.equal(context.dating_attachment_id,"marked");
    assert.match(queries[0],/a.woman_id=/);
    assert.match(queries[0],/f.subject_id=/);
    assert.match(queries[0],/a.uploaded_by_user_id=f.submitted_by_user_id/);
  });
});
test("only actual image attachment identities count, including legacy single images",()=>{
  assert.deepEqual([...pefUploadedImageIds({pef_first_ultrasound_report:1,pef_ultrasound_uploaded:true})],[]);
  assert.deepEqual([...pefUploadedImageIds({pef_ultrasound_reports:{reports:[{images:[{attachment_id:"a"},{attachment_id:"b"}]},{attachment_id:"c"}]}})],["a","b","c"]);
  assert.deepEqual([...uploadedImageIds({attachment_id:"legacy-pff"})],["legacy-pff"]);
  assert.deepEqual([...uploadedImageIds({reports:[]})],[]);
});

test("real selector binds human PEF ID to its enrollment event without mixing pregnancies",()=>{
  const { DatabaseSync }=createRequire(import.meta.url)("node:sqlite");
  const sqlite=new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE form_responses (form_response_id TEXT, subject_id TEXT, answers_json TEXT, household_id TEXT, site_id INTEGER, locality_code TEXT, form_code TEXT, response_status TEXT);
      CREATE TABLE pregnancies (pregnancy_id TEXT, woman_id TEXT, household_member_id TEXT, household_id TEXT, site_id INTEGER, locality_code TEXT, enrollment_date TEXT, pregnancy_status TEXT);
      CREATE TABLE domain_events (form_response_id TEXT, event_type TEXT, apply_status TEXT, subject_type TEXT, subject_id TEXT, household_id TEXT, site_id INTEGER, locality_code TEXT);
      INSERT INTO form_responses VALUES ('pef','woman','{"pef_pregnancy_id":"woman-1"}','house',1,'01','PEF','primary');
      INSERT INTO pregnancies VALUES ('pregnancy:woman:bwq','woman','woman','house',1,'01','2026-12-20','enrolled'),
        ('historical','woman','woman','house',1,'01','2025-01-01','closed');
      INSERT INTO domain_events VALUES ('pef','pregnancy_enrolled','applied','pregnancy','pregnancy:woman:bwq','house',1,'01');`);
    const query=new PgDialect().sqlToQuery(pefContextSourceSql([eq(schema.formResponses.household_id,"house")],20,0));
    const select=()=>sqlite.prepare(query.sql.replace(/\$\d+/g,"?")).all(...query.params);
    assert.deepEqual(select().map((row:any)=>row.context_pregnancy_id),["pregnancy:woman:bwq"]);
    sqlite.exec("UPDATE pregnancies SET pregnancy_id='woman-1' WHERE pregnancy_id='historical'");
    assert.deepEqual(select().map((row:any)=>row.context_pregnancy_id),["pregnancy:woman:bwq"],"applied enrollment binding wins over a colliding historical display ID");
    sqlite.exec("UPDATE pregnancies SET pregnancy_id='historical' WHERE pregnancy_id='woman-1'");
    sqlite.exec("UPDATE domain_events SET apply_status='held'"); assert.equal(select().length,0);
    sqlite.exec("UPDATE domain_events SET apply_status='applied',locality_code='02'"); assert.equal(select().length,0);
    sqlite.exec("UPDATE domain_events SET locality_code='01'; UPDATE form_responses SET response_status='invalid_rejected'"); assert.equal(select().length,0);
    sqlite.exec("DELETE FROM domain_events; UPDATE form_responses SET response_status='primary'; UPDATE pregnancies SET pregnancy_id='woman-1' WHERE pregnancy_id='historical'");
    assert.deepEqual(select().map((row:any)=>row.context_pregnancy_id),["woman-1"],"legacy exact-ID fallback remains available without an applied enrollment binding");
  } finally {sqlite.close();}
});
