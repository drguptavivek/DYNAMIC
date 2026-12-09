import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {eq,is,SQL} from "drizzle-orm";
import {getTableConfig,PgDialect,PgTable} from "drizzle-orm/pg-core";
import {db,schema} from "../db";
import {runWithDb} from "../lib/dbContext";
import {listBhqDraftCorrections,getBhqDraftCorrectionContext,previewBhqDraftCorrection,applyBhqDraftCorrection} from "./bhqDraftCorrection";
import syncRouter from "../routes/sync";

const url=process.env.BHQ_DRAFT_CORRECTION_TEST_DATABASE_URL;
test("BHQ draft correction, actual sync backup/pull and scope preserve field progress without generating work",{skip:!url},async()=>{
 const target=new URL(url!);assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
 const admin=new Pool({connectionString:url,max:1}),name="bhqd_"+randomUUID().replaceAll("-","");await admin.query(`create schema "${name}"`);
 const pool=new Pool({connectionString:url,max:4,options:`-c search_path=${name}`}),database=drizzle(pool,{schema}),dialect=new PgDialect();
 const call=<T>(fn:()=>Promise<T>)=>runWithDb(database,fn);
 const restored=new Map<string,any>();
 async function sync(method:"get"|"post",body:any){
   const route=(syncRouter as any).stack.find((entry:any)=>entry.route?.path==="/drafts" && entry.route.methods[method]).route;
   let status=200,response:any;const res:any={status:(value:number)=>{status=value;return res;},json:(value:any)=>{response=value;return res;}};
   const req:any={user:{sub:"worker",role:"field_worker",site_id:2},body,query:{device_id:"phone"}};
   await route.stack[route.stack.length-1].handle(req,res);return {status,response};
 }
 try{
  for(const table of Object.values(schema).filter(t=>is(t,PgTable))){const config=getTableConfig(table as PgTable);const columns=config.columns.map(c=>{let s=`"${c.name}" ${c.getSQLType()}${c.primary?" primary key":""}`;const d=c.default;if(typeof d==="string")s+=` default '${d.replaceAll("'","''")}'`;else if(typeof d==="number"||typeof d==="boolean")s+=` default ${d}`;else if(is(d,SQL)){const q=dialect.sqlToQuery(d);if(!q.params.length)s+=` default ${q.sql}`;}if(c.isUnique&&!c.primary)s+=" unique";return s;});await pool.query(`create table "${config.name}" (${columns.join(",")})`);}
  await pool.query("create unique index test_draft_context on questionnaire_drafts(context_key)");
  const hh="2-39-9001-01",created=new Date("2026-12-01T10:00:00Z"),updated=new Date("2026-12-01T11:00:00Z");
  await database.insert(schema.users).values([{user_id:"manager",username:"manager",role:"site_data_manager",site_id:2,password_hash:"fixture"},{user_id:"scientist",username:"scientist",role:"site_research_scientist",site_id:2,password_hash:"fixture"},{user_id:"central",username:"central",role:"central_admin",password_hash:"fixture"},{user_id:"worker",username:"worker",role:"field_worker",site_id:2,password_hash:"fixture"},{user_id:"foreign",username:"foreign",role:"site_data_manager",site_id:3,password_hash:"fixture"}]);
  await database.insert(schema.userAreaAssignments).values([{assignment_id:"area",user_id:"manager",site_id:2,locality_code:"39",role:"site_data_manager"},{assignment_id:"sarea",user_id:"scientist",site_id:2,locality_code:"39",role:"site_research_scientist"},{assignment_id:"warea",user_id:"worker",site_id:2,locality_code:"39",role:"field_worker"}]);
  await database.insert(schema.devices).values({device_id:"phone",user_id:"worker",authorized:true});
  await database.insert(schema.studySites).values([{site_id:2,site_code:"BLB",site_name:"Ballabhgarh"},{site_id:3,site_code:"Other",site_name:"Other"}]);
  await database.insert(schema.studyLocalities).values([{site_id:2,locality_code:"39",locality_name:"Village39"},{site_id:3,locality_code:"03",locality_name:"Other"}]);
  await database.insert(schema.households).values({household_id:hh,site_id:2,locality_code:"39",structure_map_id:"9001",household_number:"01",household_head_name:"Head",address:"Imported"});
  await database.insert(schema.fieldWorkerHouseholdAssignments).values({assignment_id:"allocation",household_id:hh,user_id:"worker",assigned_by_user_id:"manager",assigned_at:created,updated_at:created});
  const raw={hhq_household_id:hh,hhq_site_id:2,hhq_locality_code:"39",hhq_household_head_name:"Head",hhq_language_questionnaire:7,hhq_household_members:[{member_individual_id:hh+"-01",member_line_number:"01",member_name:"Woman",member_sex:1}]};
  const base={draft_id:"draft",context_key:`worker|HHQ|9 MAY 2026|none|household|${hh}`,form_code:"HHQ",form_version:"9 MAY 2026",subject_type:"household",subject_id:hh,household_id:hh,site_id:2,locality_code:"39",user_id:"worker",device_id:"phone",json_payload:raw,completion_state:{currentPageName:"page_02_household_schedule",locale:"default"},draft_status:"active",client_created_at:created,client_updated_at:updated,server_updated_at:updated};
  await database.insert(schema.questionnaireDrafts).values([base,{...base,draft_id:"other",context_key:"other-context",site_id:3,locality_code:"03",household_id:"3-03-9001-01"}]);
  const allocations=await database.select().from(schema.fieldWorkerHouseholdAssignments),households=await database.select().from(schema.households);
  const list=await call(()=>listBhqDraftCorrections("manager"));assert.equal(list.total,1);assert.equal(list.sites.length,1);assert.equal(list.rows[0].draft_id,"draft");assert.equal((await call(()=>listBhqDraftCorrections("central"))).total,2);
  await assert.rejects(call(()=>getBhqDraftCorrectionContext("draft","foreign")),/outside/);await assert.rejects(call(()=>getBhqDraftCorrectionContext("draft","worker")),/cannot correct/);
  assert.equal((await call(()=>getBhqDraftCorrectionContext("draft","scientist"))).household_id,hh);
  const next=structuredClone(raw);next.hhq_language_questionnaire=1;next.hhq_household_members[0].member_sex=2;
  const input={draft_id:"draft",answers:next,reason:"Verified accidental inputs"};const preview=await call(()=>previewBhqDraftCorrection("draft","manager",input));assert.equal(preview.can_apply,true);assert.deepEqual(preview.tasks_to_create,[]);assert.ok(preview.changes.some(change=>change.label.startsWith("Member 1:")));assert.ok(preview.changes.every(change=>!change.label.startsWith("hhq_")));
  assert.deepEqual((await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"draft")))[0].json_payload,raw);
  await call(()=>applyBhqDraftCorrection("draft","manager",{...input,preview_token:preview.preview_token}));
  const [corrected]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"draft"));
  assert.ok(corrected.client_updated_at>updated);assert.equal((corrected.completion_state as any).currentPageName,"page_02_household_schedule");assert.equal((corrected.completion_state as any).locale,"hi");
  assert.equal((await database.select().from(schema.adminCorrectionEvents))[0].reason_code,"bhq_draft_correction");assert.equal((await database.select().from(schema.formResponses)).length,0);assert.equal((await database.select().from(schema.householdMembers)).length,0);assert.equal((await database.select().from(schema.followUpTasks)).length,0);
  await assert.rejects(call(()=>applyBhqDraftCorrection("draft","manager",{...input,preview_token:preview.preview_token})),/changed/);
  for(const key of ["select","insert","update","transaction","execute"]){restored.set(key,(db as any)[key]);(db as any)[key]=(database as any)[key].bind(database);}
  const pushed=await sync("post",{device_id:"phone",drafts:[{...base,created_at:created.toISOString(),updated_at:"2026-12-01T12:00:00Z",json_payload:{...raw,hhq_household_address:"Offline address"},completion_state:{currentPageName:"page_03_household_characteristics",locale:"default",bhq_admin_corrections:[{revision:"forged",changes:[]}]}}]});
  assert.equal(pushed.status,200);assert.deepEqual(pushed.response.data.errors,[]);assert.equal(pushed.response.data.synced,1);
  const [merged]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"draft"));assert.equal((merged.json_payload as any).hhq_language_questionnaire,1);assert.equal((merged.json_payload as any).hhq_household_members[0].member_sex,2);assert.equal((merged.json_payload as any).hhq_household_address,"Offline address");assert.equal((merged.completion_state as any).currentPageName,"page_03_household_characteristics");assert.equal((merged.completion_state as any).locale,"hi");assert.notEqual((merged.completion_state as any).bhq_admin_revision,"forged");
  const pulled=await sync("get",{});assert.equal(pulled.status,200);assert.equal(pulled.response.data.drafts.length,1);assert.equal(pulled.response.data.drafts[0].completion_state.locale,"hi");
  const oldOther={...base,draft_id:"non-bhq",form_code:"PEF",form_version:"v1",subject_type:"woman",subject_id:hh+"-01",created_at:created.toISOString(),updated_at:"2026-12-01T13:00:00Z",json_payload:{household_id:hh,unrelated:"unchanged"},completion_state:{currentPageName:"existing"}};
  const otherPush=await sync("post",{device_id:"phone",drafts:[oldOther]});assert.deepEqual(otherPush.response.data.errors,[]);const [nonBhq]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"non-bhq"));assert.deepEqual(nonBhq.json_payload,oldOther.json_payload);assert.deepEqual(nonBhq.completion_state,oldOther.completion_state);
  // Every questionnaire draft supports locale correction without completion or task generation.
  const allCodes=["WQ","HRF","PEF","UF","PFF","POF","BAF","SBF","NFF","CDF","PSF"];
  for(const [index,code] of allCodes.entries()){
   const id=`all-${code}`,subject=code==="HRF"?hh:`${hh}-${String(index+2).padStart(2,"0")}`;
   const payload=code==="WQ"?{wq_language_questionnaire:7}:{};
   await database.insert(schema.questionnaireDrafts).values({...base,draft_id:id,context_key:`worker|${code}|${base.form_version}|none|${code==="HRF"?"household":"woman"}|${subject}`,form_code:code,subject_type:code==="HRF"?"household":"woman",subject_id:subject,json_payload:payload,completion_state:{locale:"default",currentPageName:"saved-page"}});
   const context=await call(()=>getBhqDraftCorrectionContext(id,"manager"));assert.equal(context.form_code,code);assert.equal(context.locale,"default");assert.equal(context.language_options.length,6);
   const body={draft_id:id,answers:payload,locale:"hi",reason:"Verified wrong language"};
   const plan=await call(()=>previewBhqDraftCorrection(id,"manager",body));assert.equal(plan.can_apply,true);assert.deepEqual(plan.tasks_to_create,[]);
   await call(()=>applyBhqDraftCorrection(id,"manager",{...body,preview_token:plan.preview_token}));
   const [saved]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,id));
   assert.equal((saved.completion_state as any).locale,"hi");assert.equal((saved.completion_state as any).currentPageName,"saved-page");assert.ok(saved.client_updated_at>updated);
   const push=await sync("post",{device_id:"phone",drafts:[{...saved,created_at:created.toISOString(),updated_at:"2026-12-01T15:00:00Z",json_payload:{...payload,untouched_offline:"new answer"},completion_state:{locale:"default",currentPageName:"later-page"}}]});
   assert.deepEqual(push.response.data.errors,[],code);
   const [rebased]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,id));assert.equal((rebased.completion_state as any).locale,"hi",code);assert.equal((rebased.completion_state as any).currentPageName,"later-page",code);assert.equal((rebased.json_payload as any).untouched_offline,"new answer",code);
   assert.ok(rebased.client_updated_at.toISOString()>"2026-12-01T15:00:00Z",code);
   if(code==="WQ")assert.equal((rebased.json_payload as any).wq_language_questionnaire,1);
  }
  assert.equal((await database.select().from(schema.followUpTasks)).length,0);
  const [pefDraft]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"all-PEF"));
  const pefInput={draft_id:"all-PEF",answers:pefDraft.json_payload,locale:"ta",reason:"Verified another language"};
  const stalePlan=await call(()=>previewBhqDraftCorrection("all-PEF","manager",pefInput));
  await database.update(schema.questionnaireDrafts).set({json_payload:{...(pefDraft.json_payload as object),pef_enrollment_date:"2026-12-09"}}).where(eq(schema.questionnaireDrafts.draft_id,"all-PEF"));
  await assert.rejects(call(()=>applyBhqDraftCorrection("all-PEF","manager",{...pefInput,preview_token:stalePlan.preview_token})),/changed/);
  const [beforeFailure]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"all-PEF"));
  const failureInput={...pefInput,answers:beforeFailure.json_payload},failurePlan=await call(()=>previewBhqDraftCorrection("all-PEF","manager",failureInput));
  const auditCount=(await database.select().from(schema.adminCorrections)).length;
  await pool.query(`create function reject_draft_audit() returns trigger language plpgsql as $$ begin raise exception 'test audit failure'; end $$`);
  await pool.query(`create trigger reject_draft_audit before insert on admin_correction_events for each row execute function reject_draft_audit()`);
  await assert.rejects(call(()=>applyBhqDraftCorrection("all-PEF","manager",{...failureInput,preview_token:failurePlan.preview_token})),(error:any)=>String(error.cause?.message||error.message).includes("test audit failure"));
  assert.deepEqual((await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"all-PEF")))[0],beforeFailure);
  assert.equal((await database.select().from(schema.adminCorrections)).length,auditCount);
  await pool.query(`drop trigger reject_draft_audit on admin_correction_events`);
  const [wqDraft]=await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,"all-WQ"));
  await database.insert(schema.questionnaireDrafts).values({...wqDraft,draft_id:"other-woman",context_key:"other-woman-context",subject_id:hh+"-99"});
  await database.insert(schema.formResponses).values({form_response_id:"wq-final",response_id:"wq-final",household_id:hh,site_id:2,locality_code:"39",form_code:"WQ",form_version:base.form_version,response_status:"primary",subject_type:wqDraft.subject_type,subject_id:wqDraft.subject_id,answers_json:wqDraft.json_payload});
  await assert.rejects(call(()=>getBhqDraftCorrectionContext("all-WQ","manager")),/already ended/);
  assert.equal((await call(()=>getBhqDraftCorrectionContext("other-woman","manager"))).subject_id,hh+"-99");
  for(const [key,method] of restored){(db as any)[key]=method;}restored.clear();
  await database.insert(schema.formResponses).values({form_response_id:"final",response_id:"final",household_id:hh,site_id:2,locality_code:"39",form_code:"HHQ",form_version:"9 MAY 2026",response_status:"primary",answers_json:raw});await assert.rejects(call(()=>getBhqDraftCorrectionContext("draft","manager")),/already ended/);
  await database.update(schema.userAreaAssignments).set({active_to:"2020-01-01"}).where(eq(schema.userAreaAssignments.assignment_id,"area"));assert.equal((await call(()=>listBhqDraftCorrections("manager"))).total,0);
  assert.deepEqual(await database.select().from(schema.households),households);assert.deepEqual(await database.select().from(schema.fieldWorkerHouseholdAssignments),allocations);
 }finally{for(const [key,method] of restored){(db as any)[key]=method;}await pool.end();await admin.query(`drop schema "${name}" cascade`);await admin.end();}
});
