import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {drizzle} from 'drizzle-orm/node-postgres';
import {eq,is,SQL} from 'drizzle-orm';
import {getTableConfig,PgDialect,PgTable} from 'drizzle-orm/pg-core';
import {schema} from '../db';
import {runWithDb} from '../lib/dbContext';
import {getBhqFormCorrectionContext,previewBhqFormCorrection,applyBhqFormCorrection} from './bhqFormCorrection';
import {getMemberCorrectionContext,previewMemberWorkflowCorrection,getMemberCorrectionDraftReview} from './memberWorkflowCorrection';
import {correctMemberSex} from './memberSexCorrection';
const url=process.env.BHQ_CORRECTION_TEST_DATABASE_URL;
test('full BHQ corrections preserve evidence and allocations with scoped atomic workflow updates',{skip:!url},async()=>{
 const target=new URL(url!);assert.ok(['localhost','127.0.0.1'].includes(target.hostname));
 const admin=new Pool({connectionString:url,max:1}),name='bhq_'+randomUUID().replaceAll('-','');
 await admin.query(`create schema "${name}"`);
 const pool=new Pool({connectionString:url,max:4,options:`-c search_path=${name}`}),database=drizzle(pool,{schema}),dialect=new PgDialect();
 const call=<T>(fn:()=>Promise<T>)=>runWithDb(database,fn);
 try {
  for(const table of Object.values(schema).filter(t=>is(t,PgTable))){
   const config=getTableConfig(table as PgTable);
   const columns=config.columns.map(c=>{let s=`"${c.name}" ${c.getSQLType()}${c.primary?' primary key':''}`;const d=c.default;
    if(typeof d==='string')s+=` default '${d.replaceAll("'","''")}'`;else if(typeof d==='number'||typeof d==='boolean')s+=` default ${d}`;
    else if(is(d,SQL)){const q=dialect.sqlToQuery(d);if(!q.params.length)s+=` default ${q.sql}`;}
    if(c.isUnique&&!c.primary)s+=' unique';return s;});
   await pool.query(`create table "${config.name}" (${columns.join(',')})`);
  }
  await pool.query('create unique index test_task_key on follow_up_tasks(task_key)');
  const hh='2-39-9001-01',one=hh+'-01',two=hh+'-02',source='saved-bhq';
  await database.insert(schema.users).values([{user_id:'manager',username:'manager',role:'site_data_manager',site_id:2,password_hash:'fixture'},{user_id:'central',username:'central',role:'central_admin',password_hash:'fixture'},{user_id:'worker',username:'worker',role:'field_worker',site_id:2,password_hash:'fixture'},{user_id:'foreign',username:'foreign',role:'site_data_manager',site_id:3,password_hash:'fixture'}]);
  await database.insert(schema.userAreaAssignments).values({assignment_id:'area',user_id:'manager',site_id:2,locality_code:'39',role:'site_data_manager'});
  await database.insert(schema.households).values({household_id:hh,site_id:2,locality_code:'39',structure_map_id:'9001',household_number:'01',household_head_name:'Head',address:'Original',baseline_completed_date:'2026-11-01',baseline_enrollment_status:'enrolled',cohort_status:'active'});
  for(const [id,n,title] of [[one,1,'Head'],[two,2,'Second']] as const)await database.insert(schema.householdMembers).values({household_member_id:id,household_id:hh,site_id:2,locality_code:'39',member_number:n,name:title,sex:1,reported_age_years:28,marital_status:1,relationship_to_head:n,date_of_birth:'1998-01-01',date_of_birth_precision:'inferred_from_age',reported_age_as_of_date:'2026-11-01',member_status:'active',usual_resident:true});
  await database.insert(schema.fieldWorkerHouseholdAssignments).values({assignment_id:'allocation',household_id:hh,user_id:'worker',assigned_by_user_id:'manager',assigned_at:new Date(),updated_at:new Date()});
  const raw={hhq_site_id:2,hhq_locality_code:'39',hhq_structure_map_id:'9001',hhq_household_number:'01',hhq_household_id:hh,hhq_household_head_name:'Head',hhq_household_address:'Original',hhq_interview_date:'2026-11-01',hhq_competent_respondent_available:1,hhq_consent_study_provide_pis_explain_study_adult_member:1,hhq_result_interview:1,hhq_household_members:[{member_line_number:'01',member_individual_id:one,member_name:'Head',member_sex:1,member_age_years:28,member_marital_status:1,member_relationship_to_head:1},{member_line_number:'02',member_individual_id:two,member_name:'Second',member_sex:1,member_age_years:28,member_marital_status:1,member_relationship_to_head:2}]};
  await database.insert(schema.formResponses).values({form_response_id:source,response_id:source,household_id:hh,site_id:2,locality_code:'39',form_code:'HHQ',form_version:'9 MAY 2026',response_status:'primary',answers_json:raw,created_offline_at:new Date('2026-11-01T08:00:00Z')});
  const context=()=>call(()=>getBhqFormCorrectionContext(one,'manager'));
  const preview=(answers:Record<string,any>,draft_withdrawals:{draft_id:string;review_token:string}[]=[])=>call(()=>previewBhqFormCorrection(one,'manager',{form_response_id:source,answers,reason:'Verified correction',draft_withdrawals}));
  const apply=(answers:Record<string,any>,preview_token:string,draft_withdrawals:{draft_id:string;review_token:string}[]=[])=>call(()=>applyBhqFormCorrection(one,'manager',{form_response_id:source,answers,reason:'Verified correction',preview_token,draft_withdrawals}));
  const genericContext=(actor='manager')=>call(()=>getMemberCorrectionContext(one,actor));
  const legacyCorrection=()=>call(()=>correctMemberSex(one,'manager',{field:'sex',old_value:1,new_value:2,reason:'Verified correction'}));
  await database.update(schema.users).set({site_id:2}).where(eq(schema.users.user_id,'foreign'));await assert.rejects(genericContext('foreign'),/outside/);
  for(const grant of [{role:'field_worker',active_to:null,active_from:null},{role:'site_data_manager',active_to:'2000-01-01',active_from:null},{role:'site_data_manager',active_to:null,active_from:'2099-01-01'}]){
   await database.update(schema.userAreaAssignments).set(grant).where(eq(schema.userAreaAssignments.assignment_id,'area'));
   await assert.rejects(genericContext(),/outside/);await assert.rejects(legacyCorrection(),/outside/);
  }
  await database.update(schema.userAreaAssignments).set({role:'site_data_manager',active_to:null,active_from:null}).where(eq(schema.userAreaAssignments.assignment_id,'area'));
  await database.update(schema.users).set({staff_id:'boss-staff'}).where(eq(schema.users.user_id,'central'));
  await database.insert(schema.dataAccessProfiles).values({profile_id:'boss-profile',staff_id:'boss-staff',can_access_pii:false,can_access_raw_crfs:false});
  assert.equal((await genericContext('central')).member_id,one);assert.equal((await call(()=>previewMemberWorkflowCorrection(one,'central',{changes:{sex:2},reason:'Verified correction'}))).can_apply,true);
  await assert.rejects(call(()=>getBhqFormCorrectionContext(one,'foreign')),/outside/);
  await assert.rejects(call(()=>getBhqFormCorrectionContext(one,'worker')),/cannot correct/);
  const allocation=await database.select().from(schema.fieldWorkerHouseholdAssignments);
  const ordinary=structuredClone((await context()).answers);ordinary.hhq_household_address='Corrected';
  const p=await preview(ordinary);assert.equal(p.can_apply,true);assert.equal(p.tasks_to_create.length,0);assert.equal((await context()).answers.hhq_household_address,'Original');await apply(ordinary,p.preview_token);
  assert.equal((await context()).answers.hhq_household_address,'Corrected');assert.equal((await database.select().from(schema.households))[0].address,'Corrected');
  assert.deepEqual((await database.select().from(schema.formResponses))[0].answers_json,raw);await assert.rejects(apply(ordinary,p.preview_token),/changed/);
  const lifecycle=structuredClone((await context()).answers);lifecycle.hhq_interview_date='2026-11-02';const lp=await preview(lifecycle);assert.equal(lp.can_apply,true,JSON.stringify(lp));assert.ok(lp.tasks_to_create.some(t=>t.form_code==='HRF'));await apply(lifecycle,lp.preview_token);assert.equal((await database.select().from(schema.households))[0].baseline_completed_date,'2026-11-02');
  const women=structuredClone((await context()).answers);women.hhq_household_members.forEach((r:Record<string,any>)=>r.member_sex=2);const wp=await preview(women);assert.equal(wp.can_apply,true);assert.equal(wp.tasks_to_create.length,2);await apply(women,wp.preview_token);
  assert.equal((await database.select().from(schema.followUpTasks)).filter(t=>t.form_code==='WQ').length,2);assert.ok((await database.select().from(schema.householdMembers)).every(m=>m.sex===2));
  const reverted=structuredClone((await context()).answers);reverted.hhq_household_members.forEach((r:Record<string,any>)=>r.member_sex=1);const rp=await preview(reverted);assert.equal(rp.can_apply,true);
  await pool.query(`create function reject_second() returns trigger language plpgsql as $$ begin if NEW.entity_id='${two}' then raise exception 'synthetic second member failure'; end if; return NEW; end $$`);await pool.query('create trigger reject_second before insert on admin_corrections for each row execute function reject_second()');
  try{await assert.rejects(apply(reverted,rp.preview_token),e=>String((e as {cause?:Error}).cause?.message).includes('synthetic second member failure'));}finally{await pool.query('drop trigger reject_second on admin_corrections');await pool.query('drop function reject_second()');}
  assert.ok((await database.select().from(schema.householdMembers)).every(m=>m.sex===2));assert.ok((await database.select().from(schema.followUpTasks)).every(t=>t.status==='planned'));
  assert.equal((await database.select().from(schema.adminCorrectionEvents)).filter(e=>e.reason_code==='bhq_form_correction').length,3);
  const phone=structuredClone((await context()).answers);phone.hhq_contact_mobile_numbers=[{mobile_number:'9876543210',mobile_holder_name:'Head'}];const pp=await preview(phone);assert.equal(pp.can_apply,true);await apply(phone,pp.preview_token);assert.equal((await database.select().from(schema.households))[0].contact_mobile,'9876543210');
  const clear=structuredClone((await context()).answers);clear.hhq_contact_mobile_numbers=[];const cp=await preview(clear);assert.equal(cp.can_apply,true);await apply(clear,cp.preview_token);assert.equal((await database.select().from(schema.households))[0].contact_mobile,'');assert.equal((await context()).answers.hhq_contact_mobile,'');
  const affectedTasks=(await database.select().from(schema.followUpTasks)).filter(task=>task.status==='planned');
  const wqTask=affectedTasks.find(task=>task.form_code==='WQ'&&task.subject_id===one)!;
  const hrfTask=affectedTasks.find(task=>task.form_code==='HRF')!;
  assert.ok(wqTask&&hrfTask);
  for(const [id,task] of [['member-draft',wqTask],['household-draft',hrfTask]] as const)await database.insert(schema.questionnaireDrafts).values({draft_id:id,context_key:id,form_code:task.form_code!,task_id:task.task_id,subject_type:task.subject_type,subject_id:task.subject_id,household_id:hh,site_id:2,locality_code:'39',user_id:'worker',device_id:'device',json_payload:{recorded:id},completion_state:{section:1},draft_status:'active',client_created_at:new Date(),client_updated_at:new Date(),server_updated_at:new Date()});
  const combined=structuredClone((await context()).answers);combined.hhq_interview_date='2026-11-03';combined.hhq_household_members[0].member_sex=1;
  const blocked=await preview(combined);assert.equal(blocked.can_apply,false);assert.equal(blocked.drafts_to_withdraw.length,2);
  const reviews=[];for(const id of ['member-draft','household-draft']){const review=await call(()=>getMemberCorrectionDraftReview(one,id,'manager'));reviews.push({draft_id:id,review_token:review.review_token});}
  const confirmed=await preview(combined,reviews);assert.equal(confirmed.can_apply,true,JSON.stringify(confirmed));await apply(combined,confirmed.preview_token,reviews);
  const archived=await database.select().from(schema.questionnaireDrafts);assert.equal(archived.length,2);assert.ok(archived.every(draft=>draft.draft_status==='superseded'));assert.ok(archived.every(draft=>(draft.completion_state as any).admin_workflow_withdrawal));
  assert.equal((await database.select().from(schema.adminCorrectionEvents)).filter(event=>event.reason_code==='correction_draft_withdrawal').length,2);
  const stale=structuredClone((await context()).answers);stale.hhq_household_address='Again';const sp=await preview(stale);await database.update(schema.householdMembers).set({name:'Concurrent'}).where(eq(schema.householdMembers.household_member_id,two));await assert.rejects(apply(stale,sp.preview_token),/changed/);
  assert.deepEqual(await database.select().from(schema.fieldWorkerHouseholdAssignments),allocation);assert.deepEqual((await database.select().from(schema.formResponses))[0].answers_json,raw);
  await database.update(schema.userAreaAssignments).set({active_to:'2020-01-01'}).where(eq(schema.userAreaAssignments.assignment_id,'area'));await assert.rejects(context(),/outside/);assert.equal((await call(()=>getBhqFormCorrectionContext(one,'central'))).form_response_id,source);
 }finally{await pool.end();await admin.query(`drop schema "${name}" cascade`);await admin.end();}
});
