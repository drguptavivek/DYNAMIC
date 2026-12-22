import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { stubOfflineDatabase } from './helpers/stubOfflineDatabase.mjs';
const source=fs.readFileSync(new URL('../modules/tasks/taskRepository.js',import.meta.url),'utf8');
assert.doesNotMatch(source,/makeTestTaskAvailable|releasePlannedTestTasks|immediateTestTasks/);
const sqlite=new DatabaseSync(':memory:');
const db={getAllSync:(s,p=[])=>sqlite.prepare(s).all(...p.map(v=>v??null)),getFirstSync:(s,p=[])=>sqlite.prepare(s).get(...p.map(v=>v??null)),runSync:(s,p=[])=>sqlite.prepare(s).run(...p.map(v=>v??null))};
const require=stubOfflineDatabase(db,import.meta.url);require('../modules/tasks/taskSchema.js').initTaskDb();
const repo=require('../modules/tasks/taskRepository.js');
for(const [id,type,status] of [['untouched','UF','planned'],['draft','UF','planned'],['started','UF','in_progress'],['wrong-subject','UF','open'],['wrong-house','UF','open'],['terminal-draft','UF','open'],['other-form','UF','open'],['legacy-null','UF','open'],['closed','UF','closed_final_reason'],['accepted','UF','open'],['pff','PFF','planned']]) {
 db.runSync('INSERT INTO follow_up_tasks(id,task_key,household_id,subject_type,subject_id,task_type,status,lifecycle_status,source_form_response_id,target_date,window_start,window_end) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,'key-'+id,'house','pregnancy','pregnancy-1',type,status,status,'pef','2099-01-01','2099-01-01','2099-01-15']);
}
for(const [id,code,status,house,subject] of [['draft','UF','active','house','pregnancy-1'],['wrong-subject','UF','active','house','pregnancy-2'],['wrong-house','UF','active','foreign','pregnancy-1'],['terminal-draft','UF','submitted','house','pregnancy-1'],['other-form','PFF','active','house','pregnancy-1'],['legacy-null','UF','active',null,null]]) {
 db.runSync('INSERT INTO questionnaire_drafts(draft_id,draft_key,form_code,task_id,household_id,subject_type,subject_id,json_payload,completion_state,draft_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',['draft-'+id,'draft-key-'+id,code,id,house,subject?'pregnancy':null,subject,'{"saved":"preserved"}','{}',status,'now','now']);
}
db.runSync("INSERT INTO form_responses(id,form_code,form_version,household_id,task_id,answers_json,submitted_at,sync_status) VALUES('accepted-response','UF','legacy','house','accepted','{}','now','synced')");
for(const id of ['draft','started','legacy-null'])assert.equal(repo.getTask(id).status,'in_progress',id+' remains resumable through actual getTask');
for(const id of ['untouched','wrong-subject','wrong-house','terminal-draft','other-form'])assert.equal(repo.getTask(id).status,'cancelled',id+' must not preserve unrelated or terminal drafts');
assert.deepEqual(repo.listTasks({status:'in_progress',task_type:'UF'}).map(t=>t.id).sort(),['draft','legacy-null','started']);
assert.equal(repo.getTask('pff').status,'planned');assert.equal(repo.getTask('pff').target_date,'2099-01-01');
assert.equal(repo.getTask('closed').status,'closed_final_reason');assert.equal(repo.getTask('accepted').status,'open');
assert.equal(db.getFirstSync('SELECT count(*) n FROM questionnaire_drafts').n,6);
assert.equal(db.getFirstSync("SELECT json_payload FROM questionnaire_drafts WHERE draft_id='draft-draft'").json_payload,'{"saved":"preserved"}');
repo.saveTask({...repo.getTask('draft'),status:'planned',lifecycle_status:'planned'});
assert.equal(repo.getTask('draft').status,'in_progress','Sync cannot downgrade locally started legacy UF');
assert.deepEqual(repo.getGeneratedTaskKeys('pef'),['key-pff']);
sqlite.close();
console.log('Actual SQLite UF worklist/getTask preserves started and exact active drafts; unmatched/terminal drafts retire, original answers and future PFF dates remain.');