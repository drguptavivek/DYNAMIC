import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { stubOfflineDatabase } from './helpers/stubOfflineDatabase.mjs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const app = JSON.parse(read('../../app.json')).expo;
assert.equal(app.name, 'DYNAMIC Field App');
assert.equal(app.android.package, 'com.drguptavivek.dynamicfieldapp');
assert.doesNotMatch(app.version, /test/i);
assert.ok(app.android.versionCode > 44);
assert.match(read('../modules/sync/apiConfig.js'), /https:\/\/dynamicstudyindia\.com\/api\/v1/);
assert.doesNotMatch(read('../modules/sync/apiConfig.js'), /testdynamic/);
assert.doesNotMatch(read('../modules/tasks/taskRepository.js'), /immediateTestTasks|releasePlannedTestTasks|makeTestTaskAvailable/);
assert.equal(fs.existsSync(new URL('../testing/immediateTestTasks.js', import.meta.url)), false);
assert.doesNotMatch(read('../shell/FieldAppShell.js'), /TESTDYNAMIC/);

const sqlite = new DatabaseSync(':memory:');
const params = values => values.map(value => value === undefined ? null : value);
const db = { getFirstSync: (s,p=[])=>sqlite.prepare(s).get(...params(p)),
  getAllSync: (s,p=[])=>sqlite.prepare(s).all(...params(p)),
  runSync: (s,p=[])=>sqlite.prepare(s).run(...params(p)) };
const require = stubOfflineDatabase(db, import.meta.url);
require('../modules/tasks/taskSchema.js').initTaskDb();
const repo = require('../modules/tasks/taskRepository.js');
for (const [id,status,availability] of [['future','planned','available'],['disabled','planned','disabled'],['cancelled','cancelled','available'],['completed','completed','available']]) {
  repo.saveTask({ id,task_key:`key-${id}`,household_id:'house',subject_type:'pregnancy',subject_id:'pregnancy',woman_id:'woman',task_type:'PFF',
    status,lifecycle_status:status,form_availability:availability,target_date:'2099-01-01',window_start:'2099-01-01',window_end:'2099-01-15' });
  const row = repo.getTask(id);
  assert.equal(row.status,status);
  assert.equal(row.lifecycle_status,status);
  assert.equal(row.window_start,'2099-01-01');
  assert.equal(row.target_date,'2099-01-01');
  assert.equal(row.form_availability,availability);
}
sqlite.close();
console.log('Production package/API and branding verified; future and protected tasks retain protocol dates and lifecycle state.');
