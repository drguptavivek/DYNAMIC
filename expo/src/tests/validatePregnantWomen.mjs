import assert from 'node:assert/strict';
import {selectPregnantWomen,contextualUufEntry} from '../lib/pregnantWomen.js';
const row={pregnancy_id:'p',woman_id:'w',household_id:'1-01-A-01',site_id:1,locality_code:'01',enrollment_date:'2026-12-19',has_ultrasound_images:false};
const opts={rows:[row],userId:'owner',siteId:1,householdIds:[row.household_id]};
assert.equal(selectPregnantWomen(opts).length,1);
assert.equal(selectPregnantWomen({...opts,householdIds:[]}).length,0);
assert.equal(selectPregnantWomen({...opts,siteId:2}).length,0);
assert.equal(selectPregnantWomen({...opts,pregnancies:[{pregnancy_id:'p',pregnancy_status:'closed'}]}).length,0);
for(const form_code of ['PEF','PFF','UF']) {
 const field={PEF:'pef_ultrasound_reports',PFF:'pff_additional_ultrasound_reports',UF:'uf_ultrasound_reports'}[form_code];
 const response={form_code,sync_status:'pending',subject_id:'p',answers_json:{[field]:{reports:[{images:[{attachment_id:'image'}]}]}}};
 assert.equal(selectPregnantWomen({...opts,responses:[response]})[0].has_ultrasound_images,true);
 assert.equal(selectPregnantWomen({...opts,responses:[{...response,subject_id:'other'}]})[0].has_ultrasound_images,false);
}
const entry=contextualUufEntry(row);assert.equal(entry.id,undefined);assert.equal(entry.task_id,undefined);assert.equal(entry.subject_id,'p');assert.equal(entry.contextual_action,'uuf_upload');
console.log('Pregnant women scope, image suppression, closed pregnancies and taskless entry passed');

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stubOfflineDatabase } from './helpers/stubOfflineDatabase.mjs';
const sql = new DatabaseSync(':memory:');
const db = { getFirstSync:(s,p=[])=>sql.prepare(s).get(...p.map(v=>v??null))||null,
 getAllSync:(s,p=[])=>sql.prepare(s).all(...p.map(v=>v??null)), runSync:(s,p=[])=>sql.prepare(s).run(...p.map(v=>v??null)) };
const require = stubOfflineDatabase(db,import.meta.url);
require('../modules/tasks/taskSchema.js').initTaskDb();
const householdSchema = fs.readFileSync(new URL('../modules/households/householdRepository.js',import.meta.url),'utf8');
for (const table of ['households','household_members']) sql.exec(householdSchema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\);`))[0]);
const Module = require('module');
function stub(file,exports) { const filename=require.resolve(file), m=new Module(filename); m.filename=filename; m.loaded=true; m.exports=exports; require.cache[filename]=m; }
const deviceValues=new Map();
stub('../lib/deviceKeyValueStore.js',{getDeviceValue:async k=>deviceValues.get(k)??null,setDeviceValue:async(k,v)=>deviceValues.set(k,v)});
stub('../modules/auth/authStore.js',{getUser:()=>({user_id:'owner'})});
function nativeModule(file) {
 const filename=require.resolve(file), m=new Module(filename); m.filename=filename; m.paths=Module._nodeModulePaths(path.dirname(filename)); require.cache[filename]=m;
 m._compile(require('esbuild').transformSync(fs.readFileSync(filename,'utf8'),{format:'cjs',supported:{'dynamic-import':false}}).code,filename);
 return m.exports;
}
nativeModule('../modules/questionnaires/postSubmitEditUsage.js');
nativeModule('../modules/attachments/attachmentRepository.js');
const postSubmit=nativeModule('../modules/questionnaires/formPostSubmitRepository.js');
const { saveQuestionnaireSubmission }=nativeModule('../modules/questionnaires/questionnaireSubmissionRepository.js');
const drafts=nativeModule('../modules/questionnaires/questionnaireDraftRepository.js');
const payload={uf_pregnancy_id:'p',uf_upload_only:true,uf_ultrasound_reports:{report_count:1,reports:[{report_id:'r',ultrasound_date:'2026-12-19',images:[{attachment_id:'usg',local_uri:'file:///documents/pef-ultrasound-reports/usg.jpg',mime_type:'image/jpeg'}]}]}};
const draftContext={formCode:'UF',formVersion:'11 MAY 2026',subjectType:'pregnancy',subjectId:'p',householdId:row.household_id,userId:'owner',deviceId:'device'};
const draft=await drafts.saveQuestionnaireDraft({...draftContext,payload});
assert.equal((await drafts.getActiveQuestionnaireDraft(draftContext)).draft_id,draft.draft_id);
assert.equal(db.getAllSync('SELECT * FROM follow_up_tasks').length,0,'Saving a contextual draft creates no task');
const result=await saveQuestionnaireSubmission({formCode:'UF',formVersion:'11 MAY 2026',deviceId:'device',userId:'owner',taskContext:entry,payload:{...payload,uf_pregnancy_id:'legacy-unlisted-text'}});
const responses=db.getAllSync('SELECT * FROM form_responses');
assert.equal(JSON.parse(responses[0].answers_json).uf_pregnancy_id,'p','Resumed legacy UF hidden text cannot replace trusted pregnancy context');
assert.equal(responses.length,1);assert.equal(responses[0].task_id,null);assert.equal(responses[0].subject_id,'p');
assert.equal(db.getAllSync('SELECT * FROM follow_up_tasks').length,0);assert.equal(db.getAllSync('SELECT * FROM form_attachments').length,1);
assert.equal(selectPregnantWomen({...opts,responses})[0].has_ultrasound_images,true);
const response=require('../modules/tasks/taskRepository.js').getFormResponseById(result.id);
const { getFormEditWindowEligibility }=require('../modules/questionnaires/bhqEditWindow.js');
const eligibility=await getFormEditWindowEligibility(response,{userId:'owner'});
assert.equal(eligibility.eligible,true,'Taskless UUF keeps the normal edit window: '+JSON.stringify(eligibility));
const edited=structuredClone(response.answers_json);edited.uf_ultrasound_reports.reports[0].ultrasound_date='2026-12-18';
const preview=await postSubmit.previewFormPostSubmitCorrection({responseId:result.id,payload:edited,userId:'owner'});
assert.equal(preview.canApply,true);
await postSubmit.saveFormPostSubmitCorrection({responseId:result.id,payload:edited,userId:'owner',previewToken:preview.previewToken});
assert.equal(db.getAllSync('SELECT * FROM follow_up_tasks').length,0,'Editing contextual UUF creates no task');
assert.equal((await getFormEditWindowEligibility(require('../modules/tasks/taskRepository.js').getFormResponseById(result.id),{userId:'owner'})).eligible,false,'The one successful edit is consumed');
console.log('Actual taskless UUF draft/final submission queues images without tasks, hides the button and retains the one-save edit window');

const pefContext={id:'pef-source-task',task_type:'PEF',household_id:row.household_id,site_id:1,locality_code:'01',woman_id:'w2',subject_id:'w2',subject_type:'woman',pregnancy_id:'p2'};
db.runSync("INSERT INTO follow_up_tasks(id,task_type,household_id,subject_type,subject_id,woman_id,status) VALUES(?,?,?,?,?,?,'open')",[pefContext.id,'PEF',row.household_id,'woman','w2','w2']);
await saveQuestionnaireSubmission({formCode:'PEF',formVersion:'test',taskId:pefContext.id,taskContext:pefContext,deviceId:'device',userId:'owner',payload:{pef_pregnancy_id:'p2',pef_woman_name:'New enrollee',pef_enrollment_date:'2026-12-19',pef_on_spot_upt_result:1,pef_any_time_during_pregnancy_ultrasound:2}});
const offlineWomen=selectPregnantWomen({...opts,rows:[],responses:db.getAllSync('SELECT * FROM form_responses'),pregnancies:db.getAllSync('SELECT * FROM pregnancies')});
assert.equal(offlineWomen.length,1,'A real offline PEF enrollment appears before Sync');
assert.equal(offlineWomen[0].pregnancy_id,'p2');assert.equal(offlineWomen[0].has_ultrasound_images,false);
assert.ok(db.getAllSync("SELECT * FROM follow_up_tasks WHERE task_type='PFF'").length>0,'The PFF schedule remains');
assert.equal(db.getAllSync("SELECT * FROM follow_up_tasks WHERE task_type='UF'").length,0,'PEF creates no UUF task');
console.log('Actual offline PEF enrollment appears in Pregnant Women, keeps PFF tasks and generates no UF task');
