import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`CREATE TABLE form_responses (
  id TEXT PRIMARY KEY, task_id TEXT, form_code TEXT NOT NULL, form_version TEXT,
  answers_json TEXT NOT NULL, submitted_at TEXT, sync_status TEXT, device_id TEXT, created_at TEXT
)`);
let activeDb = {
  runSync(sql, params = []) { return sqlite.prepare(sql).run(...params.map((value) => value ?? null)); },
  getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params.map((value) => value ?? null)); },
  getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params.map((value) => value ?? null)) || null; },
};
const db = {
  runSync: (...args) => activeDb.runSync(...args),
  getAllSync: (...args) => activeDb.getAllSync(...args),
  getFirstSync: (...args) => activeDb.getFirstSync(...args),
};
const require = stubOfflineDatabase(db, import.meta.url);
const { saveTask, saveFormResponse, getFormResponseById, getTask, getGeneratedTaskKeys,
  recoverFormResponseTaskKey, retryMissingHhqResponses, retryHhqTaskPlanErrors, saveSyncedFormResponsesBatch } =
  require("../modules/tasks/taskRepository.js");

function exercise() {
  const task = { id: "old-local-id", task_key: "household|woman|WQ|baseline",
    household_id: "household", subject_type: "person", subject_id: "woman", task_type: "WQ",
    source_form_response_id: "baseline-response" };
  saveTask(task);
  const otherWoman = { ...task, id: "other-woman-task", task_key: "household|other-woman|WQ|baseline",
    subject_id: "other-woman", status: "open", lifecycle_status: "open" };
  saveTask(otherWoman);
  saveFormResponse({ id: "wq-response", task_id: task.id, task_key: task.task_key,
    form_code: "WQ", form_version: "test", answers_json: {
      consent: 1, hhq_gps_accuracy_m: 12, hhq_gps_captured_at: "old",
    }, device_id: "device" });
  assert.equal(getTask(task.id).status, "completed");
  assert.equal(getTask(otherWoman.id).status, "open",
    "submitting one BWQ must leave the other woman in the same household open");
  assert.equal(getTask(task.id).source_form_response_id, "baseline-response");
  assert.deepEqual(getGeneratedTaskKeys("baseline-response"), [otherWoman.task_key, task.task_key].sort());
  saveTask({ ...task, id: "obsolete-after-edit", task_key: "obsolete-key", status: "cancelled", lifecycle_status: "cancelled", closed_reason: "form_corrected" });
  saveTask({ ...task, id: "independently-closed", task_key: "independent-key", status: "cancelled", lifecycle_status: "cancelled", closed_reason: "refusal" });
  assert.deepEqual(getGeneratedTaskKeys("baseline-response"), [otherWoman.task_key, task.task_key, "independent-key"].sort(),
    "only edit-withdrawn keys are excluded from the server task-plan evidence");
  // Pull replaces the provisional task ID with the authoritative server ID.
  saveTask({ ...task, id: "server-id", sync_status: "synced" });
  assert.equal(getTask(task.id), null);
  const response = getFormResponseById("wq-response");
  assert.equal(response.task_key, task.task_key);
  assert.equal(recoverFormResponseTaskKey(response), task.task_key);
  assert.deepEqual(response.answers_json, { consent: 1 });
  saveSyncedFormResponsesBatch([{ ...response, task_id: "server-id", task_key: null,
    answers_json: JSON.stringify({ consent: 1, hhq_gps_accuracy_m: 12,
      hhq_gps_captured_at: "old", prefill: { hhq_gps_accuracy_m: 10 } }) }]);
  assert.deepEqual(getFormResponseById(response.id).answers_json, { consent: 1, prefill: {} });
  assert.equal(getFormResponseById(response.id).task_key, task.task_key,
    "a pulled server response without a task key must retain the original finalized key");

  // Portal corrections arrive under the original response identity. They must
  // refresh prior-answer prefill without creating a second submitted form or
  // altering another member's work.
  const untouchedResponse = getFormResponseById(response.id);
  for (const code of ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"]) {
    const id = `corrected-${code}`;
    saveFormResponse({ id, form_code: code, form_version: "test",
      household_id: "household", subject_id: "corrected-person",
      answers_json: { answer: "mistake", preserved: "recorded" }, sync_status: "synced" });
    const original = getFormResponseById(id);
    assert.equal(saveSyncedFormResponsesBatch([{ ...original, sync_status: "synced",
      answers_json: { answer: "verified", preserved: "recorded" }, updated_at: "2026-12-13T10:00:00.000Z" }]), 1);
    const corrected = getFormResponseById(id);
    assert.deepEqual(corrected.answers_json, { answer: "verified", preserved: "recorded" }, `${code} receives corrected prior answers`);
    assert.equal(corrected.id, id);
    assert.equal(corrected.subject_id, original.subject_id);
    assert.equal(corrected.submitted_at, original.submitted_at);
    assert.equal(corrected.sync_status, "synced");
  }
  assert.deepEqual(getFormResponseById(response.id), untouchedResponse,
    "correction refresh leaves unrelated finalized evidence unchanged");

  db.runSync("INSERT INTO domain_events_outbox (id, event_type, payload, created_at, sync_status) VALUES (?, ?, ?, ?, ?)",
    ["event-legacy", "woman_baseline_recorded", JSON.stringify({ form_response_id: "legacy-response",
      task_key: task.task_key }), "2026-10-08", "upload_error"]);
  assert.equal(recoverFormResponseTaskKey({ id: "legacy-response" }), task.task_key);
  assert.equal(recoverFormResponseTaskKey({ id: "different-response" }), null,
    "an unrelated task must never be guessed for a finalized response");

  const waitingMessage = "BWQ is waiting for its household baseline to sync; sync the BHQ first and retry";
  for (const [id, form_code, sync_error] of [
    ["waiting-wq", "WQ", waitingMessage],
    ["invalid-wq", "WQ", "Server classified this form as invalid_rejected"],
    ["plan-hhq", "HHQ", "Generated task keys do not match server workflow"],
    ["invalid-hhq", "HHQ", "Invalid answers"],
  ]) {
    saveFormResponse({ id, form_code, form_version: "test", sync_status: "upload_error", sync_error,
      answers_json: { retained: id } });
  }
  assert.equal(retryMissingHhqResponses(), 1);
  assert.equal(retryHhqTaskPlanErrors(), 1);
  assert.equal(retryMissingHhqResponses(), 0);
  assert.equal(retryHhqTaskPlanErrors(), 0);
  for (const id of ["waiting-wq", "plan-hhq"]) {
    assert.equal(getFormResponseById(id).sync_status, "pending");
    assert.deepEqual(getFormResponseById(id).answers_json, { retained: id });
  }
  for (const id of ["invalid-wq", "invalid-hhq"]) assert.equal(getFormResponseById(id).sync_status, "upload_error");
}

exercise();
assert.ok(sqlite.prepare("PRAGMA table_info(form_responses)").all().some((column) => column.name === "task_key"),
  "the old native database receives the additive task_key column");
sqlite.close();

const storage = new Map();
globalThis.window = { localStorage: {
  getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value),
} };
const { openDatabaseSync } = await import("../shims/expo-sqlite.web.js");
activeDb = openDatabaseSync();
exercise();
window.localStorage.setItem("dynamic_questionnaire_submissions_v1", JSON.stringify([
  { submission_id: "browser-legacy", task_key: "original-browser-task" },
]));
assert.equal(recoverFormResponseTaskKey({ id: "browser-legacy" }), "original-browser-task");
console.log("Validated native/web finalized task provenance and targeted recovery.");
