import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { stopPsfTrackingState, draftMatchesPsfStoppedTask } from "../modules/tasks/psfTrackingStop.js";
import psfRules from "../../../shared/pregnancySurveillanceRules.cjs";

const sqlite = new DatabaseSync(":memory:");
const db = {
  runSync(sql, params = []) { return sqlite.prepare(sql).run(...params.map(value => value ?? null)); },
  getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params); },
  getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params) || null; },
};
const require = stubOfflineDatabase(db, import.meta.url);
const { projectFormPostSubmitState } = require("../modules/questionnaires/formPostSubmitProjection.js");
const { createFormPostSubmitRepository } = require("../modules/questionnaires/formPostSubmitRepository.js");
const repository = require("../modules/tasks/taskRepository.js");
require("../modules/tasks/taskSchema.js").initTaskDb();
const householdId = "2-39-0001-01", womanId = `${householdId}-02`, otherWoman = `${householdId}-03`;
const timestamp = "2026-12-08T10:00:00.000Z";
const task = (id, props = {}) => ({ id, task_key: `key:${id}`, household_id: householdId,
  subject_id: womanId, woman_id: womanId, subject_type: "woman", task_type: "PSF", status: "planned", ...props });
const tasks = [task("current", { status: "in_progress" }), task("future"), task("draft-task", { status: "in_progress" }),
  task("pregnancy-only", { task_type: "PFF", subject_type: "pregnancy", subject_id: "pregnancy-a", woman_id: null, pregnancy_id: "pregnancy-a" }),
  task("other-woman", { subject_id: otherWoman, woman_id: otherWoman, status: "in_progress" }),
  task("child", { task_type: "NFF", subject_type: "child", subject_id: "child-a", child_id: "child-a" }),
  task("household", { task_type: "HHQ", subject_type: "household", subject_id: householdId }),
  ...["completed", "completed_on_time", "completed_late", "closed", "missed"].map(status => task(`history-${status}`, { status }))];
for (const item of tasks) repository.saveTask(item);
repository.saveEligibleWoman({ woman_id: womanId, household_member_id: womanId, household_id: householdId, tracking_status: "active" });
repository.saveEligibleWoman({ woman_id: otherWoman, household_member_id: otherWoman, household_id: householdId, tracking_status: "active" });
repository.savePregnancy({ pregnancy_id: "pregnancy-a", woman_id: womanId, household_id: householdId });
function insertDraft(id, taskId, form = "PSF", extra = {}) {
  db.runSync(`INSERT INTO questionnaire_drafts(draft_id,draft_key,form_code,task_id,subject_id,json_payload,completion_state,draft_status,created_at,updated_at,household_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [id, id, form, taskId, extra.subject_id || womanId, JSON.stringify({ private_answer: id }),
    JSON.stringify(extra.completion_state || {}), extra.draft_status || "active", timestamp, timestamp, householdId]);
}
insertDraft("remove-draft", "draft-task");
insertDraft("remove-key", "old-id", "PFF", { subject_id: "pregnancy-a", completion_state: { task_context: { task_key: "key:pregnancy-only" } } });
insertDraft("keep-other", "other-woman", "PSF", { subject_id: otherWoman });
insertDraft("keep-completed", "history-completed");
insertDraft("keep-submitted", "future", "PSF", { draft_status: "submitted" });
insertDraft("keep-child", "child", "NFF");
const response = { id: "stop-response", form_code: "PSF", form_version: "1", household_id: householdId,
  subject_type: "woman", subject_id: womanId, task_id: "current", task_key: "key:current",
  answers_json: { psf_pregnant_now: 2, psf_last_menstrual_period: 994 }, submitted_at: timestamp, user_id: "worker" };
const snapshot = () => ({ tasks: db.getAllSync("SELECT * FROM follow_up_tasks ORDER BY id"),
  drafts: db.getAllSync("SELECT * FROM questionnaire_drafts ORDER BY draft_id"),
  women: db.getAllSync("SELECT * FROM eligible_women ORDER BY woman_id"), responses: db.getAllSync("SELECT * FROM form_responses") });
const before = snapshot();
const editor = createFormPostSubmitRepository({ db, activeUserId: () => "worker", now: () => Date.parse(timestamp) + 1000,
  getEligibility: async () => ({ eligible: true, expiresAt: Date.parse(timestamp) + 600000 }) });
const editBaseline = editor.captureBefore(response, tasks[0]);
const projected = projectFormPostSubmitState({ response, taskContext: tasks[0], timestamp,
  state: { follow_up_tasks: tasks, pregnancies: [{ pregnancy_id: "pregnancy-a", woman_id: womanId, household_id: householdId }],
    eligible_women: before.women, domain_events_outbox: [] } });
assert.equal(projected.follow_up_tasks.find(row => row.id === "draft-task").status, "cancelled");
assert.equal(projected.follow_up_tasks.find(row => row.id === "other-woman").status, "in_progress");
assert.equal(projected.follow_up_tasks.find(row => row.id === "history-completed").status, "completed");
assert.equal(projected.eligible_women.find(row => row.woman_id === womanId).tracking_status, "not_tracked");
assert.ok(!Object.hasOwn(projected, "cancelledTasks"));
assert.throws(() => projectFormPostSubmitState({ response: { ...response, answers_json: { psf_pregnant_now: 1, psf_last_menstrual_period: 994 } },
  taskContext: tasks[0], state: { follow_up_tasks: tasks } }), /Conflict/);
assert.equal(stopPsfTrackingState({ follow_up_tasks: [task("stale-completed", { status: "in_progress", completed_at: timestamp })] },
  { womanId, householdId, stopReason: "menopause", timestamp }).cancelledTasks.length, 0, "completion marker protects stale-status completed history");
sqlite.exec("CREATE TRIGGER fail_stop_draft BEFORE DELETE ON questionnaire_drafts BEGIN SELECT RAISE(ABORT,'test draft delete failed'); END;");
assert.throws(() => repository.saveFormResponse(response), /test draft delete failed/);
assert.deepEqual(snapshot(), before, "response/task completion/closures/draft deletion all roll back together");
sqlite.exec("DROP TRIGGER fail_stop_draft");
repository.saveFormResponse(response);
editor.captureAfter(response, editBaseline);
for (const id of ["future", "draft-task", "pregnancy-only"]) {
  const saved = db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id = ?", [id]);
  assert.equal(saved.status, "cancelled", id);
  assert.equal(saved.closed_reason, "psf_tracking_stopped:menopause");
}
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'current'").status, "completed");
for (const original of tasks.filter(row => !["current", "future", "draft-task", "pregnancy-only"].includes(row.id))) {
  assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = ?", [original.id]).status, original.status, original.id);
}
assert.deepEqual(db.getAllSync("SELECT draft_id FROM questionnaire_drafts ORDER BY draft_id").map(row => row.draft_id),
  ["keep-child", "keep-completed", "keep-other", "keep-submitted"]);
assert.equal(db.getFirstSync("SELECT tracking_status FROM eligible_women WHERE woman_id = ?", [womanId]).tracking_status, "not_tracked");
assert.equal(db.getFirstSync("SELECT tracking_status FROM eligible_women WHERE woman_id = ?", [otherWoman]).tracking_status, "active");
const stable = snapshot();
assert.throws(() => repository.saveFormResponse({ ...response, id: "conflict", answers_json: { psf_pregnant_now: 1, psf_last_menstrual_period: 994 } }), /Conflict/);
assert.deepEqual(snapshot(), stable);
repository.saveTaskBatch(tasks);
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'draft-task'").status, "cancelled", "stale server pull must not reopen pending local stop");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'current'").status, "completed", "stale pull preserves submitted source task");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'other-woman'").status, "in_progress");

// Execute the actual browser response writer without importing React Native.
const source = fs.readFileSync(new URL("../modules/questionnaires/questionnaireSubmissionRepository.js", import.meta.url), "utf8");
const writer = source.slice(source.indexOf("function saveWebFormResponse("), source.indexOf("async function saveCanonicalFormResponse("));
const values = new Map();
const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
const state = { form_responses: [], follow_up_tasks: tasks, pregnancies: [{ pregnancy_id: "pregnancy-a", woman_id: womanId, household_id: householdId }],
  eligible_women: [{ woman_id: womanId, household_id: householdId, tracking_status: "active" }, { woman_id: otherWoman, household_id: householdId, tracking_status: "active" }] };
values.set("dynamic_web_sqlite_v2", JSON.stringify(state));
values.set("dynamic_questionnaire_drafts_v1", JSON.stringify(before.drafts));
const context = { getStorage: () => storage, readWebSqliteState: () => JSON.parse(values.get("dynamic_web_sqlite_v2")),
  readStorageArray: (_, key) => JSON.parse(values.get(key) || "[]"), WEB_SQLITE_STORAGE_KEY: "dynamic_web_sqlite_v2",
  calculatePsfTrackingDisposition: psfRules.calculatePsfTrackingDisposition, stopPsfTrackingState, draftMatchesPsfStoppedTask };
vm.createContext(context);
vm.runInContext(`${writer}\nthis.write=saveWebFormResponse;`, context);
context.write(response);
const webState = JSON.parse(values.get("dynamic_web_sqlite_v2"));
assert.equal(webState.follow_up_tasks.find(row => row.id === "draft-task").status, "cancelled");
assert.equal(webState.follow_up_tasks.find(row => row.id === "other-woman").status, "in_progress");
assert.equal(webState.form_responses.length, 1);
assert.deepEqual(JSON.parse(values.get("dynamic_questionnaire_drafts_v1")).map(row => row.draft_id).sort(),
  ["keep-child", "keep-completed", "keep-other", "keep-submitted"]);

const drafts = require("../modules/questionnaires/questionnaireDraftRepository.js");
drafts.__setNativeDatabaseForTests(db);
await assert.rejects(() => drafts.saveQuestionnaireDraft({ formCode: "PSF", formVersion: "1", taskId: "draft-task",
  subjectType: "woman", subjectId: womanId, householdId, userId: "worker", payload: { something: "stale answer" } }), /tracking has stopped/);
await drafts.mergeServerQuestionnaireDrafts([{ draft_id: "stale-server", draft_status: "active", form_code: "PSF", task_id: "draft-task",
  user_id: "worker", household_id: householdId, subject_id: womanId, json_payload: {}, completion_state: {} }], { userId: "worker" });
assert.equal(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'stale-server'"), null);
const otherDraft = db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'keep-other'");
await drafts.mergeServerQuestionnaireDrafts([{ draft_id: "keep-other", draft_status: "active", form_code: "PSF", task_id: "draft-task",
  user_id: "worker", household_id: householdId, subject_id: womanId, json_payload: {}, completion_state: {} }], { userId: "worker" });
assert.deepEqual(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'keep-other'"), otherDraft, "colliding incoming draft ID cannot delete another woman's draft");
globalThis.window = { localStorage: storage };
await drafts.mergeServerQuestionnaireDrafts([{ draft_id: "web-stale", draft_status: "active", form_code: "PSF", task_id: "draft-task",
  user_id: "worker", household_id: householdId, subject_id: womanId, json_payload: {}, completion_state: {} }], { userId: "worker" });
assert.equal(JSON.parse(values.get("dynamic_questionnaire_drafts_v1")).some(row => row.draft_id === "web-stale"), false);
assert.equal(JSON.parse(values.get("dynamic_questionnaire_drafts_v1")).some(row => row.draft_id === "keep-other"), true);
delete globalThis.window;
const edit = { responseId: response.id, userId: "worker", payload: { psf_pregnant_now: 2, psf_last_menstrual_period: 995, psf_tracking_disposition: "active" } };
const preview = await editor.preview(edit);
assert.equal(preview.canApply, true, preview.warnings.join(" "));
assert.equal(preview.tasksToRestore.length, 3, "correction restores this submission's own provisional cancellations");
assert.ok(!preview.tasksToRestore.some(task => task.id === "current"), "source task never reopens");
await editor.save({ ...edit, previewToken: preview.previewToken });
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'current'").status, "completed");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'draft-task'").status, "in_progress");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'other-woman'").status, "in_progress");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'history-completed'").status, "completed");
assert.equal(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'remove-draft'"), null, "restoring a task never recreates a deleted draft");

// A one-time edit may stop older BWQ-scheduled tasks, including their existing drafts.
const editHousehold = "2-39-0002-01", editWoman = `${editHousehold}-02`, editOther = `${editHousehold}-03`;
const editTasks = [task("edit-current", { household_id: editHousehold, subject_id: editWoman, woman_id: editWoman, status: "in_progress" }),
  task("old-wq-draft", { household_id: editHousehold, subject_id: editWoman, woman_id: editWoman, status: "in_progress", source_form_response_id: "earlier-BWQ" }),
  task("edit-other", { household_id: editHousehold, subject_id: editOther, woman_id: editOther, status: "in_progress" })];
for (const item of editTasks) repository.saveTask(item);
repository.saveEligibleWoman({ woman_id: editWoman, household_member_id: editWoman, household_id: editHousehold, tracking_status: "active" });
const editResponse = { ...response, id: "active-then-stop", household_id: editHousehold, subject_id: editWoman,
  task_id: "edit-current", task_key: "key:edit-current", answers_json: { psf_pregnant_now: 2, psf_last_menstrual_period: 995 } };
const beforeActive = editor.captureBefore(editResponse, editTasks[0]);
repository.saveFormResponse(editResponse);
editor.captureAfter(editResponse, beforeActive);
for (const [id, taskId, subjectId] of [["edit-remove", "old-wq-draft", editWoman], ["edit-keep", "edit-other", editOther]]) {
  db.runSync(`INSERT INTO questionnaire_drafts(draft_id,draft_key,form_code,task_id,subject_id,json_payload,completion_state,draft_status,created_at,updated_at,household_id)
    VALUES(?,?,'PSF',?,?,'{"answer":"draft"}','{}','active',?,?,?)`, [id, id, taskId, subjectId, timestamp, timestamp, editHousehold]);
}
const stopInput = { responseId: editResponse.id, userId: "worker", payload: { psf_pregnant_now: 2, psf_last_menstrual_period: 994 } };
const stopPreview = await editor.preview(stopInput);
assert.equal(stopPreview.canApply, true, stopPreview.warnings.join(" "));
assert.equal(stopPreview.tasksToWithdraw.length, 1);
const beforeEditStop = snapshot();
sqlite.exec("CREATE TRIGGER fail_edit_draft BEFORE DELETE ON questionnaire_drafts BEGIN SELECT RAISE(ABORT,'edit draft removal failed'); END;");
await assert.rejects(() => editor.save({ ...stopInput, previewToken: stopPreview.previewToken }), /edit draft removal failed/);
assert.deepEqual(snapshot(), beforeEditStop, "edited stop rolls back response, tasks and draft deletion together");
sqlite.exec("DROP TRIGGER fail_edit_draft");
await editor.save({ ...stopInput, previewToken: stopPreview.previewToken });
assert.equal(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'edit-remove'"), null);
assert.ok(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'edit-keep'"));
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'old-wq-draft'").status, "cancelled");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'edit-current'").status, "completed");
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = 'edit-other'").status, "in_progress");

const webDrafts = [
  { draft_id: "web-edit-remove", form_code: "PSF", task_id: "old-wq-draft", subject_id: editWoman, household_id: editHousehold, draft_status: "active" },
  { draft_id: "web-edit-keep", form_code: "PSF", task_id: "edit-other", subject_id: editOther, household_id: editHousehold, draft_status: "active" },
];
storage.setItem("dynamic_questionnaire_drafts_v1", JSON.stringify(webDrafts));
globalThis.window = { localStorage: storage };
let failPersist = true;
const webDb = { state: { follow_up_tasks: editTasks.map(row => row.id === "edit-current" ? { ...row, status: "completed", lifecycle_status: "completed" } : row),
  eligible_women: [], pregnancies: [], domain_events_outbox: [], form_responses: [{ ...editResponse, sync_status: "pending" }], questionnaire_drafts: webDrafts },
  persist() { if (failPersist) { failPersist = false; throw new Error("web persist failed"); } } };
const webEditor = createFormPostSubmitRepository({ db: webDb, activeUserId: () => "worker", now: () => Date.parse(timestamp) + 1000,
  getEligibility: async () => ({ eligible: true, expiresAt: Date.parse(timestamp) + 600000 }) });
const webBaseline = webEditor.captureBefore(editResponse, editTasks[0]);
failPersist = false; webEditor.captureAfter(editResponse, webBaseline); failPersist = true;
const webPreview = await webEditor.preview(stopInput);
const beforeWebEdit = structuredClone(webDb.state), beforeWebDrafts = storage.getItem("dynamic_questionnaire_drafts_v1");
await assert.rejects(() => webEditor.save({ ...stopInput, previewToken: webPreview.previewToken }), /web persist failed/);
assert.deepEqual(webDb.state, beforeWebEdit);
assert.equal(storage.getItem("dynamic_questionnaire_drafts_v1"), beforeWebDrafts, "standalone browser draft storage is rolled back too");
await webEditor.save({ ...stopInput, previewToken: webPreview.previewToken });
assert.deepEqual(JSON.parse(storage.getItem("dynamic_questionnaire_drafts_v1")).map(row => row.draft_id), ["web-edit-keep"]);
assert.deepEqual(webDb.state.questionnaire_drafts.map(row => row.draft_id), ["web-edit-keep"]);
delete globalThis.window;
const legacyHousehold = "2-39-0003-01", legacyWoman = `${legacyHousehold}-02`;
const legacyTask = task("legacy-conflict-task", { household_id: legacyHousehold, woman_id: legacyWoman, subject_id: legacyWoman, status: "in_progress" });
repository.saveTask(legacyTask);
db.runSync(`INSERT INTO questionnaire_drafts(draft_id,draft_key,form_code,task_id,subject_id,json_payload,completion_state,draft_status,created_at,updated_at,household_id)
  VALUES('legacy-draft','legacy-draft','PSF',?,?,'{"answer":"preserve"}','{}','active',?,?,?)`, [legacyTask.id, legacyWoman, timestamp, timestamp, legacyHousehold]);
db.runSync(`INSERT INTO form_responses(id,form_code,form_version,household_id,subject_id,answers_json,submitted_at,sync_status,device_id,created_at)
  VALUES('legacy-conflict','PSF','1',?,?,?,?,'pending','device',?)`, [legacyHousehold, legacyWoman,
  JSON.stringify({ psf_pregnant_now: 1, psf_last_menstrual_period: 994 }), timestamp, timestamp]);
for (const syncStatus of ["pending", "upload_error"]) {
  db.runSync("UPDATE form_responses SET sync_status = ? WHERE id = 'legacy-conflict'", [syncStatus]);
  repository.saveTaskBatch([legacyTask]);
  assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = ?", [legacyTask.id]).status, "in_progress", `${syncStatus}: contradictory legacy evidence never stops pulled work`);
  assert.ok(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'legacy-draft'"), `${syncStatus}: conflicting evidence preserves draft`);
}
db.runSync("UPDATE form_responses SET answers_json = ?, sync_status = 'upload_error' WHERE id = 'legacy-conflict'",
  [JSON.stringify({ psf_pregnant_now: 2, psf_last_menstrual_period: 994 })]);
repository.saveTaskBatch([legacyTask]);
assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id = ?", [legacyTask.id]).status, "in_progress",
  "rejected/held/duplicate upload-error evidence must not override authoritative pulled tasks");
assert.ok(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = 'legacy-draft'"));
sqlite.close();
console.log("PASS: native/web PSF stop, two-woman isolation, pregnancy links, draft deletion, completed/child preservation, conflict rejection, atomic rollback and stale draft prevention.");
