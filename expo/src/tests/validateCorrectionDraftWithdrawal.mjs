import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as repository from "../modules/questionnaires/questionnaireDraftRepository.js";

const formCodes = ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
for (const native of [false,true]) for (const formCode of formCodes) {
  let database,store;
  if (!native) {
    store=new Map();
    globalThis.window={localStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)}};
  } else {
    delete globalThis.window;
    database=new DatabaseSync(":memory:");
    const columns=["draft_id","draft_key","form_code","form_version","task_id","subject_type","subject_id","device_id","user_id","json_payload","completion_state","draft_status","submitted_form_response_id","created_at","updated_at","household_id","site_id","locality_code","woman_id","structure_map_id","household_number","answer_count","respondent_label"];
    database.exec(`CREATE TABLE questionnaire_drafts (${columns.map(name=>`${name} TEXT${name==="draft_id"?" PRIMARY KEY":""}`).join(",")})`);
    database.exec("CREATE TABLE follow_up_tasks (id,task_key,household_id,subject_id,woman_id,pregnancy_id,task_type,status,lifecycle_status,closed_reason)");
    repository.__setNativeDatabaseForTests({runSync:(sql,params=[])=>database.prepare(sql).run(...params),getFirstSync:(sql,params=[])=>database.prepare(sql).get(...params),getAllSync:(sql,params=[])=>database.prepare(sql).all(...params)});
  }
  const context={draftId:"draft",formCode,formVersion:"v1",taskId:`${formCode}-task`,subjectType:["HHQ","HRF"].includes(formCode)?"household":"woman",subjectId:"2-11-0046-01-08",householdId:"2-11-0046-01",userId:"worker",deviceId:"phone"};
  const saved=await repository.saveQuestionnaireDraft({...context,payload:{pef_current_address:"Unsynced local work",pef_woman_hh_member_id:context.subjectId},completionState:{currentPageName:"page_03"}});
  const tombstone={...saved,json_payload:{pef_current_address:"Earlier backup"},draft_status:"superseded",updated_at:"2020-01-01T00:00:00.000Z",completion_state:{admin_workflow_withdrawal:{correction_event_id:"withdrawal-1",withdrawn_at:"2026-12-03T08:00:00.000Z"}}};
  const row=()=>native?(()=>{const value=database.prepare("SELECT * FROM questionnaire_drafts WHERE draft_id = ?").get("draft");return {...value,json_payload:JSON.parse(value.json_payload),completion_state:JSON.parse(value.completion_state)};})():JSON.parse(store.get("dynamic_questionnaire_drafts_v1")).find(value=>value.draft_id==="draft");
  // Wrong user/person/task linkage and unmarked terminal rows cannot archive a draft.
  for (const invalid of [{...tombstone,user_id:"another"},{...tombstone,task_id:"different-task"},{...tombstone,subject_id:"2-11-0046-01-09"},{...tombstone,household_id:"2-11-9999-01"},{...tombstone,form_code:formCode==="PFF"?"PEF":"PFF"},{...tombstone,completion_state:{}}]) {
    await repository.mergeServerQuestionnaireDrafts([invalid],{userId:"worker",deviceId:"phone"});
    assert.equal(row().draft_status,"active");
  }
  await repository.mergeServerQuestionnaireDrafts([tombstone],{deviceId:"phone"});
  assert.equal(row().draft_status,"active","withdrawal requires current authenticated user");
  const alias=await repository.saveQuestionnaireDraft({...context,draftId:"legacy-alias",deviceId:"phone-2",strictDraftKey:true,payload:{pef_current_address:"Alias offline work",pef_woman_hh_member_id:context.subjectId},completionState:{currentPageName:"page_04"}});
  assert.equal(alias.draft_id,"legacy-alias");
  await repository.mergeServerQuestionnaireDrafts([tombstone],{userId:"worker",deviceId:"phone"});
  const aliasRow=native?database.prepare("SELECT * FROM questionnaire_drafts WHERE draft_id = ?").get(alias.draft_id):JSON.parse(store.get("dynamic_questionnaire_drafts_v1")).find(value=>value.draft_id===alias.draft_id);
  assert.equal(aliasRow.draft_status,"superseded","all matching legacy local aliases are archived");
  assert.equal((native?JSON.parse(aliasRow.json_payload):aliasRow.json_payload).pef_current_address,"Alias offline work");
  assert.equal((native?JSON.parse(aliasRow.completion_state):aliasRow.completion_state).currentPageName,"page_04");
  assert.equal(row().draft_status,"superseded");
  assert.equal(row().json_payload.pef_current_address,"Unsynced local work","never discard newer local answers");
  assert.equal(row().completion_state.currentPageName,"page_03");
  assert.equal(row().completion_state.admin_workflow_withdrawal.correction_event_id,"withdrawal-1");
  assert.equal(await repository.getQuestionnaireDraftById("draft"),null);
  assert.deepEqual(await repository.listActiveQuestionnaireDrafts(),[]);
  assert.deepEqual(await repository.listQuestionnaireDraftsForSync("worker"),[],"server-confirmed withdrawal does not reupload");
  await repository.mergeServerQuestionnaireDrafts([{...saved,updated_at:"2099-01-01T00:00:00.000Z"}],{userId:"worker"});
  assert.equal(row().draft_status,"superseded","old active backup cannot revive reviewed draft");
  await repository.mergeServerQuestionnaireDrafts([{...saved,draft_id:"old-duplicate-id",updated_at:"2099-01-01T00:00:00.000Z"}],{userId:"worker"});
  assert.deepEqual(await repository.listActiveQuestionnaireDrafts(),[],"same withdrawn task cannot revive under a duplicate draft ID");
  await assert.rejects(repository.saveQuestionnaireDraft({...context,payload:{pef_current_address:"Stale open form autosave"}}),/withdrawn/);
  // A terminal copy arriving on a fresh installation stays archived, rather than becoming a resumable form.
  await repository.mergeServerQuestionnaireDrafts([{...tombstone,draft_id:"unseen",task_id:"unseen-task"}],{userId:"worker",deviceId:"phone"});
  assert.deepEqual(await repository.listQuestionnaireDraftsForSync("worker"),[]);
  // Submitted evidence is never turned into a withdrawal archive.
  const submitted=await repository.saveQuestionnaireDraft({...context,draftId:"submitted",taskId:"other-task",subjectId:"2-11-0046-01-09",payload:{pef_current_address:"Completed"}});
  await repository.markQuestionnaireDraftSubmitted({draftId:submitted.draft_id,submittedFormResponseId:"response"});
  await repository.mergeServerQuestionnaireDrafts([{...submitted,draft_status:"superseded",completion_state:tombstone.completion_state}],{userId:"worker"});
  assert.equal((await repository.listQuestionnaireDraftsForSync("worker")).find(value=>value.draft_id==="submitted").draft_status,"submitted");
  database?.close();
}
repository.__setNativeDatabaseForTests(null);
console.log("All 12 draft forms: web/native scoped withdrawal archive, preserved local work, no resurrection or reupload, stale-autosave rejection and completed evidence passed.");
