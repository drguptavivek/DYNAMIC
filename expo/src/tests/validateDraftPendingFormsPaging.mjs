import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(
  path.join(here, "../modules/questionnaires/DraftPendingFormsScreen.js"),
  "utf8",
);

assert.match(source, /import\s*\{[^}]*FlatList/s);
assert.match(source, /import\s*\{\s*useListPaging\s*\}/);
assert.match(source, /useListPaging\(drafts, devicePerformance.worklistPageSize\)/);
assert.match(source, /data=\{cards\}/);
assert.match(source, /keyExtractor=\{\(draft\) => draft\.id\}/);
assert.match(source, /pagedDrafts.map\(row => normalizeDraft\(row, households, members\)\)/);
assert.doesNotMatch(source, /getHousehold(Member)?Sync\(|listTaskWorklistCandidates\(/);
assert.doesNotMatch(source, /filterDraftsForTaskCandidates\([^;]+\.map\(normalizeDraft\)/);
assert.match(source, /onEndReached=\{showMore\}/);
assert.match(source, /`Show more \(\$\{shown\} of \$\{total\}\)`/);

// The complete filtered set remains the source of truth for the count; only
// the paged view is passed to FlatList for incremental mounting.
assert.match(source, /drafts\.length === 1 \? "Showing 1 draft"/);
assert.match(source, /`Showing \$\{drafts\.length\} drafts`/);

// Drafts remain resumable from the Worklist only, after task-candidate
// matching; pagination must not move that correctness filter into rendering.
assert.match(
  source,
  /await listDraftTaskCandidates\(siteDrafts\)[\s\S]+filterDraftsForTaskCandidates\(siteDrafts, candidates\)/,
);

console.log("Validated draft pending forms incremental paging wiring.");

const db = new DatabaseSync(":memory:");
let transferred = 0;
const adapter = {
  runSync: (sql, args = []) => db.prepare(sql).run(...args),
  getFirstSync: (sql, args = []) => db.prepare(sql).get(...args),
  getAllSync: (sql, args = []) => db.prepare(sql).all(...args),
  async getAllAsync(sql, args) {
    const rows = db.prepare(sql).all(...args);
    transferred += rows.length;
    return rows;
  },
};
const require = stubOfflineDatabase(adapter, import.meta.url);
require("../modules/tasks/taskSchema.js").initTaskDb();
const { listDraftTaskCandidates, listTaskWorklistCandidates } = require("../modules/worklist/taskWorklistRepository.js");
const { filterDraftsForTaskCandidates } = require("../modules/questionnaires/draftPendingForms.js");
db.exec("CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT)");
const household = "2-31-0001-01";
const other = "2-31-0002-01";
const insert = db.prepare(`INSERT INTO follow_up_tasks
  (id,task_key,household_id,subject_type,subject_id,task_type,status,target_date)
  VALUES (?,?,?,'woman',?,?,?,'2099-01-01')`);
for (let i = 0; i < 5000; i++) insert.run("t" + i, "key" + i, other, "person" + i, "WQ", "open");
insert.run("a", "keyA", household, "personA", "WQ", "open");
insert.run("b", "keyB", household, "personB", "WQ", "completed");
insert.run("c", "keyC", household, "pregnancyC", "PFF", "planned");
const drafts = [
  { form_code: "WQ", task_id: "keyA", subject_id: "personA" },
  { form_code: "WQ", task_id: "a", subject_id: "personB" },
  { form_code: "PFF", task_id: "c", subject_id: "pregnancyC" },
];
assert.deepEqual(await listDraftTaskCandidates([]), []);
const before = performance.now();
const all = listTaskWorklistCandidates();
const expected = filterDraftsForTaskCandidates(drafts, all);
const start = performance.now();
const candidates = await listDraftTaskCandidates(drafts);
const result = filterDraftsForTaskCandidates(drafts, candidates);
const elapsed = performance.now() - start;
assert.deepEqual(result, expected);
assert.deepEqual(result, [drafts[0], drafts[2]]);
assert.equal(transferred, 3);
assert.ok(!("pff_pef_snapshot_json" in candidates[0]));
const meta = db.prepare("INSERT OR REPLACE INTO sync_meta (key,value) VALUES (?,?)");
meta.run("auth_user", JSON.stringify({ role: "field_worker", site_id: 2, user_id: "worker" }));
meta.run("assigned_household_scope", JSON.stringify({ userId: "worker", householdIds: [other] }));
assert.deepEqual(await listDraftTaskCandidates(drafts), []);
db.close();
console.log(`5,003 tasks, 3 rows transferred. Host comparison: ${(start-before).toFixed(1)} ms to ${elapsed.toFixed(1)} ms.`);
