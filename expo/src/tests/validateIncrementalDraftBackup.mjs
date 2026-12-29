import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as drafts from "../modules/questionnaires/questionnaireDraftRepository.js";

const db = new DatabaseSync(":memory:");
db.exec(`
  CREATE TABLE questionnaire_drafts (draft_id TEXT PRIMARY KEY, user_id TEXT, draft_status TEXT,
    submitted_form_response_id TEXT, updated_at TEXT, form_code TEXT, form_version TEXT,
    subject_type TEXT, subject_id TEXT, task_id TEXT, household_id TEXT, json_payload TEXT, completion_state TEXT);
  CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE follow_up_tasks (id TEXT PRIMARY KEY, task_key TEXT);
  CREATE TABLE form_responses (id TEXT PRIMARY KEY, user_id TEXT, form_code TEXT, form_version TEXT,
    household_id TEXT, subject_id TEXT, subject_type TEXT, task_id TEXT, answers_json TEXT, sync_status TEXT, server_response_status TEXT);
`);
drafts.__setNativeDatabaseForTests({
  runSync: (sql, args) => db.prepare(sql).run(...args),
  getAllAsync: async (sql, args) => db.prepare(sql).all(...args),
});
const pending = () => drafts.listQuestionnaireDraftsForSync("worker", "tablet");
const acknowledge = (rows, result) => drafts.recordDraftBackups(rows, result, "worker", "tablet");
function save(id, answer) {
  db.prepare(`INSERT OR REPLACE INTO questionnaire_drafts VALUES
    (?, 'worker', 'active', NULL, 'same timestamp', 'WQ', '1', 'woman', 'woman1', ?, 'house', ?, '{}')`)
    .run(id, id, JSON.stringify({ answer }));
}
save("a", 1);
save("b", 2);
const first = await pending();
await acknowledge(first, { synced: 1, errors: [] });
assert.equal((await pending()).length, 2, "ambiguous legacy response must retry");
await acknowledge(first, { synced: 1, errors: [{ id: "b", error: "retry" }] });
assert.deepEqual((await pending()).map(row => row.draft_id), ["b"]);
const retry = await pending();
save("b", 3);
await acknowledge(retry, { acknowledged_draft_ids: ["b"], synced: 0, errors: [] });
assert.equal((await pending())[0].json_payload.answer, 3, "concurrent autosave survives acknowledgment");
await acknowledge(await pending(), { acknowledged_draft_ids: ["b"], synced: 0, errors: [] });
assert.equal((await pending()).length, 0);
assert.equal((await drafts.listQuestionnaireDraftsForSync("worker", "second")).length, 2);
db.exec("INSERT INTO follow_up_tasks VALUES ('a', 'resolved')");
const [stale] = await pending();
assert.equal(stale.draft_id, "a");
const cleanup = row => drafts.removeConfirmedDraftCopy(row, "worker");
db.exec(`INSERT INTO form_responses VALUES ('r','worker','WQ','1','house','woman1','woman','a','{"answer":1}','pending','primary')`);
assert.equal(await cleanup(stale), false);
db.exec("UPDATE form_responses SET sync_status='synced', subject_id='woman2'");
assert.equal(await cleanup(stale), false);
db.exec("UPDATE form_responses SET subject_id='woman1'");
save("a", 2);
assert.equal(await cleanup(stale), false);
assert.equal(await cleanup((await pending())[0]), false, "new answers preserved");
save("a", 1);
assert.equal(await cleanup(stale), false, "old callback cannot remove a new save");
assert.equal(await cleanup((await pending())[0]), true);
assert.equal((await pending()).length, 0);
db.close();
console.log("Incremental draft backup, failed retry, task resolution, autosave races and confirmed duplicate cleanup passed.");
