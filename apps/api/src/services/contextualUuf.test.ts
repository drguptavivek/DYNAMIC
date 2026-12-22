import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../db";
import { runWithDb } from "../lib/dbContext";
import { PgDialect } from "drizzle-orm/pg-core";
import { pregnancyHasUltrasoundImages, buildPregnantWomen, assertUploadedUufReferences,assertLegacyUfContext,assertLegacyUfUploadReferences,hasUnresolvedTaskReference } from "./contextualUuf";
import { createRequire } from "node:module";
test("registry image availability uses retained accepted evidence and excludes own retry response",async()=>{
 const row={household_id:"h",site_id:1,locality_code:"01",context_woman_id:"w",context_pregnancy_id:"p",context_enrollment_date:"2026-12-19",form_response_id:"pef",submitted_by_user_id:"worker",answers_json:{pef_woman_name:"Woman"}};
 let rows:any[]=[];
 const fake={select:()=>({from:()=>({where:async()=>[]})}),execute:async(q:any)=>{ const sql=new PgDialect().sqlToQuery(q); assert.match(sql.sql,/a.woman_id=/); assert.match(sql.sql,/f.subject_id=/); return {rows}; }};
 await runWithDb(fake as unknown as typeof db,async()=>{
  assert.equal(await pregnancyHasUltrasoundImages(row),false);
  rows=[{form_response_id:"uf",image_question:"uf_ultrasound_reports",image_attachment_id:"image",answers_json:{uf_ultrasound_reports:{reports:[{images:[{attachment_id:"image"}]}]}}}];
  assert.equal(await pregnancyHasUltrasoundImages(row),true);
  assert.equal(await pregnancyHasUltrasoundImages(row,"uf"),false);
  const [registry]=await buildPregnantWomen([row]); assert.equal(registry.has_ultrasound_images,true);assert.equal(registry.enrolled_by_user_id,"worker");
  rows=[{form_response_id:"retired",image_question:"uf_ultrasound_reports",image_attachment_id:"image",answers_json:{}}]; assert.equal(await pregnancyHasUltrasoundImages(row),false);
 });
});

test("contextual UUF requires actual uploaded image ownership and upload-only evidence",()=>{
 const identity={responseId:"r",householdId:"h",womanId:"w",userId:"worker"};
 const image={attachment_id:"i",form_response_id:"r",household_id:"h",woman_id:"w",uploaded_by_user_id:"worker",form_code:"UF",question_name:"uf_ultrasound_reports"};
 const answers={uf_upload_only:true,uf_ultrasound_reports:{reports:[{images:[{attachment_id:"i"}]}]}};
 assert.doesNotThrow(()=>assertUploadedUufReferences(answers,[image],identity));
 assert.throws(()=>assertUploadedUufReferences({...answers,uf_upload_only:false},[image],identity),/upload-only/);
 assert.throws(()=>assertUploadedUufReferences({uf_upload_only:true},[image],identity),/at least one/);
 assert.throws(()=>assertUploadedUufReferences(answers,[],identity),/not been uploaded/);
 for (const field of ["form_response_id","household_id","woman_id","uploaded_by_user_id","form_code","question_name"]) assert.throws(()=>assertUploadedUufReferences(answers,[{...image,[field]:"foreign"}],identity),/not been uploaded/);
 assert.doesNotThrow(()=>assertLegacyUfUploadReferences("verified-historical-key",answers,[image],identity));
 assert.throws(()=>assertLegacyUfUploadReferences(undefined,answers,[image],identity),/stable historical/);
 assert.throws(()=>assertLegacyUfUploadReferences("verified-historical-key",answers,[],identity),/not been uploaded/);
 assert.throws(()=>assertLegacyUfUploadReferences("verified-historical-key",answers,[{...image,woman_id:"another"}],identity),/not been uploaded/);
 assert.equal(hasUnresolvedTaskReference("local-id","verified-historical-key",null,true),false,"verified orphan continuation must not be classified invalid_rejected");
 assert.equal(hasUnresolvedTaskReference("local-id","foreign-key",null,false),true);
 assert.equal(hasUnresolvedTaskReference(null,null,null,false),false);
 assert.equal(hasUnresolvedTaskReference("known-id","known-key",{},false),false);
});

test("orphan legacy UF is admitted only through the exact owned accepted enrollment and historical key",async()=>{
 let rows:any[]=[{context_pregnancy_id:"p",context_enrollment_date:"2026-12-01",context_woman_id:"w",household_id:"h"}];
 const fake={select:()=>({from:()=>({innerJoin(){return this;},where:async()=>[{household_id:"h",site_id:1,locality_code:"01"}]})}),execute:async(q:any)=>{const query=new PgDialect().sqlToQuery(q);assert.ok(query.params.includes("worker"));assert.ok(query.params.includes("p"));assert.ok(query.params.includes("h"));assert.match(query.sql,/response_status/);return{rows};}};
 const actor={sub:"worker",role:"central_admin",site_id:1} as any,key="h|pregnancy|p|UF|UF-pregnancy-enrolled|2026-12-01|v1";
 await runWithDb(fake as unknown as typeof db,async()=>{
  assert.equal((await assertLegacyUfContext(actor,"p","h",key)).context_woman_id,"w");
  for(const wrong of [key.replace("|p|","|other|"),key.replace("2026-12-01","2026-11-01"),key.replace("UF-pregnancy-enrolled","PFF-M1")])await assert.rejects(assertLegacyUfContext(actor,"p","h",wrong),/key mismatch/);
  rows=[];await assert.rejects(assertLegacyUfContext(actor,"p","h",key),/accepted PEF/);
 });
});

test("canonical enrollment context recognizes its display-ID PEF photos without borrowing historical reports",async()=>{
 const { DatabaseSync }=createRequire(import.meta.url)("node:sqlite");
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(`create table form_responses(form_response_id text,form_code text,subject_id text,household_id text,site_id integer,locality_code text,response_status text,submitted_by_user_id text,answers_json text);
 create table form_attachments(form_response_id text,form_code text,question_name text,attachment_id text,woman_id text,household_id text,uploaded_by_user_id text);
 insert into form_responses values('current-pef','PEF','woman','h',1,'01','primary','worker','{"pef_pregnancy_id":"woman-1","pef_ultrasound_reports":{"reports":[{"images":[{"attachment_id":"current-image"}]}]}}'),
 ('historical-pef','PEF','woman','h',1,'01','primary','worker','{"pef_pregnancy_id":"pregnancy:woman:wq","pef_ultrasound_reports":{"reports":[{"images":[{"attachment_id":"historical-image"}]}]}}');
 insert into form_attachments values('current-pef','PEF','pef_ultrasound_reports','current-image','woman','h','worker'),('historical-pef','PEF','pef_ultrasound_reports','historical-image','woman','h','worker');`);
 const row={form_response_id:"current-pef",household_id:"h",site_id:1,locality_code:"01",context_woman_id:"woman",context_pregnancy_id:"pregnancy:woman:wq"};
 const fake={select:()=>({from:()=>({where:async()=>[]})}),execute:async(q:any)=>{const query=new PgDialect().sqlToQuery(q);return {rows:sqlite.prepare(query.sql.replace(/\$\d+/g,"?")).all(...query.params as any[])};}};
 try {await runWithDb(fake as unknown as typeof db,async()=>{
  assert.equal(await pregnancyHasUltrasoundImages(row),true);
  assert.equal(await pregnancyHasUltrasoundImages(row,"current-pef"),false,"retry exclusion does not borrow colliding historical PEF evidence");
  sqlite.exec("delete from form_attachments where form_response_id='current-pef'");
  assert.equal(await pregnancyHasUltrasoundImages(row),false,"a genuine no-image enrollment still allows contextual UUF");
 });}finally{sqlite.close();}
});
