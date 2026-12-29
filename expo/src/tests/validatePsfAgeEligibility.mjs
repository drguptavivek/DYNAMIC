import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { isPregnancySurveillanceAgeEligible, isPsfAgeEligibleInState } from '../../../shared/pregnancySurveillanceRules.cjs';
import { isLocalPsfAgeEligible, withdrawAgeIneligiblePsfTasks } from '../modules/tasks/psfAgeEligibility.js';

import { promoteEvidence } from '../../../packages/event-core/src/events/wqCompleted.ts';
for (const [age, expected] of [[17,false],[18,true],[44,true],[45,false],[49,false],[null,true]]) assert.equal(isPregnancySurveillanceAgeEligible(age), expected);
const input = {event_id:'e',site_id:1,locality_code:'01',household_id:'h',woman_id:'w',completed_date:'2026-12-19',recorded_at:'2026-12-19T00:00:00Z',wq_pregnant:false};
assert.ok(promoteEvidence({...input,age_years:44}).task_descriptors.some(t=>t.task_type==='PSF'));
assert.equal(promoteEvidence({...input,age_years:45}).task_descriptors.length,0);
const pregnant = promoteEvidence({...input,age_years:45,wq_pregnant:true}).task_descriptors;
assert.ok(pregnant.some(t=>t.task_type==='PEF')); assert.ok(!pregnant.some(t=>t.task_type==='PSF'));
const sql = new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE household_members(individual_id TEXT,age_years INTEGER); CREATE TABLE form_responses(id TEXT,task_id TEXT,task_key TEXT,subject_id TEXT,form_code TEXT,answers_json TEXT,submitted_at TEXT,server_response_status TEXT); CREATE TABLE follow_up_tasks(id TEXT, woman_id TEXT, subject_id TEXT, task_type TEXT,status TEXT,lifecycle_status TEXT,closed_reason TEXT,updated_at TEXT); INSERT INTO household_members VALUES('w',45),('other',44); INSERT INTO form_responses VALUES('r',NULL,NULL,'w','WQ','{"wq_age_last_birthday":44}','2026-12-19',NULL); INSERT INTO follow_up_tasks VALUES('psf','w','w','PSF','planned','planned',NULL,NULL),('completed','w','w','PSF','completed','completed',NULL,NULL),('pef','w','w','PEF','planned','planned',NULL,NULL),('other','other','other','PSF','planned','planned',NULL,NULL);`);
sql.exec("ALTER TABLE follow_up_tasks ADD COLUMN task_key TEXT");
const db={getAllSync:(s,p=[])=>sql.prepare(s).all(...p),getFirstSync:(s,p=[])=>sql.prepare(s).get(...p),runSync:(s,p=[])=>sql.prepare(s).run(...p)};
assert.equal(isLocalPsfAgeEligible(db,'w'),false); assert.equal(isLocalPsfAgeEligible(db,'other'),true);
withdrawAgeIneligiblePsfTasks(db);
assert.equal(db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id='psf'").status,'cancelled');
assert.equal(db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id='completed'").status,'completed');
assert.equal(db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id='other'").status,'planned');
assert.equal(db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id='pef'").status,'planned');
assert.equal(isPsfAgeEligibleInState({household_members:[{individual_id:'w',age_years:45}]},'w',{wq_age_last_birthday:44}),false);
console.log('PSF age boundaries, event generation, per-woman cache withdrawal and normal planned-task protection passed');
import fs from 'node:fs';
import vm from 'node:vm';
const submissionSource = fs.readFileSync(new URL('../modules/questionnaires/questionnaireSubmissionRepository.js', import.meta.url),'utf8');
const webStorage = {getItem(key) {return key==='dynamic_household_members_v4' ? JSON.stringify([{individual_id:'w', household_id:'h', age_years:45}]) : '{}';}};
const readWeb = vm.runInNewContext(`const WEB_SQLITE_STORAGE_KEY='db', MEMBER_STORAGE_KEY='dynamic_household_members_v4'; function readStorageArray(storage,key){const value=JSON.parse(storage.getItem(key)||'[]');return Array.isArray(value)?value:[];} ${submissionSource.slice(submissionSource.indexOf('function readWebSqliteState('),submissionSource.indexOf('\nfunction createSubmissionId('))}; readWebSqliteState`);
assert.equal(isPsfAgeEligibleInState(readWeb(webStorage),'w',{wq_age_last_birthday:44}),false);
const rejected = {household_members:[{individual_id:'w',age_years:44}],form_responses:[{subject_id:'w',form_code:'WQ',submitted_at:'2026-12-20',server_response_status:'rejected',answers_json:{wq_age_last_birthday:45}},{subject_id:'w',form_code:'WQ',submitted_at:'2026-12-19',server_response_status:'accepted',answers_json:{wq_age_last_birthday:44}}]};
assert.equal(isPsfAgeEligibleInState(rejected,'w'),true);
sql.exec("INSERT INTO follow_up_tasks VALUES('accepted','w','w','PSF','open','open',NULL,NULL,NULL); INSERT INTO form_responses VALUES('final','accepted',NULL,'w','PSF','{}','2026-12-19','accepted');");
withdrawAgeIneligiblePsfTasks(db);
assert.equal(db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id='accepted'").status,'open');
console.log('Web separate-roster age, rejected BWQ filtering and accepted-history preservation passed');

// Many scheduled visits must not cause a separate SQLite round trip per visit.
sql.exec(`
  CREATE INDEX response_subject_form_date ON form_responses(subject_id, form_code, submitted_at);
  CREATE INDEX member_id ON household_members(individual_id);
  INSERT INTO form_responses VALUES
    ('bad',NULL,NULL,'other','WQ','{"wq_age_last_birthday":55}','2026-12-22','rejected'),
    ('blank',NULL,NULL,'other','WQ','{"wq_age_last_birthday":""}','2026-12-21','accepted'),
    ('old',NULL,NULL,'other','WQ','{"wq_age_last_birthday":46}','2026-12-20','accepted');
  WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<5000)
    INSERT INTO follow_up_tasks(id,woman_id,subject_id,task_type,status)
    SELECT 't'||n, 'person'||(n%500), 'person'||(n%500), 'PSF', 'planned' FROM seq;
`);
withdrawAgeIneligiblePsfTasks(db);
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='other'").status, 'cancelled');
sql.exec("UPDATE follow_up_tasks SET status='completed' WHERE id='accepted'");
let reads = 0;
withdrawAgeIneligiblePsfTasks({
  getFirstSync(...args) { reads++; return db.getFirstSync(...args); },
  getAllSync(...args) { reads++; return db.getAllSync(...args); },
  runSync() { assert.fail("Eligible tasks must not be modified"); },
});
assert.equal(reads, 2, 'One schema check and one age query for 5000 visits');
assert.equal(db.getFirstSync("SELECT COUNT(*) AS n FROM follow_up_tasks WHERE task_type='PSF' AND status='planned'").n, 5000);
console.log('PSF bulk eligibility, blank and rejected BWQ handling passed');
