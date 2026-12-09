import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createBhqDraftChanges, mergeBhqDraftCorrections } from "../../../shared/bhqDraftCorrections.cjs";
import * as repository from "../modules/questionnaires/questionnaireDraftRepository.js";
import { NATIVE_FORM_TEXT } from "../lib/nativeFormText.js";
import { getDraftFormLocale } from "../lib/formLanguage.js";

const codes = ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
const columns = ["draft_id", "draft_key", "form_code", "form_version", "task_id", "subject_type", "subject_id", "device_id", "user_id", "json_payload", "completion_state", "draft_status", "submitted_form_response_id", "created_at", "updated_at", "household_id", "site_id", "locality_code", "woman_id", "structure_map_id", "household_number", "answer_count", "respondent_label"];
for (const native of [false, true]) for (const code of codes) {
  let database;
  if (native) {
    delete globalThis.window;
    database = new DatabaseSync(":memory:");
    database.exec(`CREATE TABLE questionnaire_drafts (${columns.map(name => `${name} TEXT${name === "draft_id" ? " PRIMARY KEY" : ""}`).join(",")})`);
    database.exec("CREATE TABLE follow_up_tasks (id,task_key,household_id,subject_id,woman_id,pregnancy_id,task_type,status,lifecycle_status,closed_reason)");
    repository.__setNativeDatabaseForTests({ runSync: (sql, params = []) => database.prepare(sql).run(...params), getFirstSync: (sql, params = []) => database.prepare(sql).get(...params), getAllSync: (sql, params = []) => database.prepare(sql).all(...params) });
  } else {
    const data = new Map();
    globalThis.window = { localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) } };
  }
  const household = "2-39-9001-01";
  const context = { draftId: `draft-${code}`, formCode: code, formVersion: "v1", taskId: `task-${code}`, subjectType: code === "HHQ" || code === "HRF" ? "household" : "woman", subjectId: code === "HHQ" || code === "HRF" ? household : household + "-01", householdId: household, userId: "worker", deviceId: "device" };
  const languageField = { HHQ: "hhq_language_questionnaire", WQ: "wq_language_questionnaire" }[code];
  const before = { household_id: household, answer: "recorded", offline_answer: "initial", ...(languageField ? { [languageField]: 7 } : {}) };
  const corrected = { ...before, answer: "verified", ...(languageField ? { [languageField]: 1 } : {}) };
  const revision = { revision: "verified-1", changes: createBhqDraftChanges(before, corrected), locale: { before: "default", after: "hi" } };
  const saved = await repository.saveQuestionnaireDraft({ ...context, payload: { ...before, offline_answer: "latest offline answer" }, completionState: { locale: "kn", currentPageName: "saved-page-3" } });
  const server = { ...structuredClone(saved), json_payload: corrected, completion_state: { locale: "hi", currentPageName: "older-server-page", bhq_admin_corrections: [revision], bhq_admin_source_updated_at: "2000-01-01T00:00:00.000Z", bhq_admin_source_device_id: "device" }, updated_at: "2099-01-01T00:00:00.000Z" };
  const original = JSON.stringify([saved, server]);
  const merged = mergeBhqDraftCorrections(saved, server);
  assert.equal(JSON.stringify([saved, server]), original, "Patch merge does not mutate source snapshots");
  assert.equal(merged.json_payload.answer, "verified");
  assert.equal(merged.json_payload.offline_answer, "latest offline answer");
  assert.equal(merged.completion_state.currentPageName, "saved-page-3");
  assert.equal(merged.completion_state.locale, "hi");
  assert.ok(merged.completion_state.bhq_admin_conflicts.some(conflict => conflict.path[0] === "$locale"), "Displaced locale is retained for review");
  assert.equal(await repository.mergeServerQuestionnaireDrafts([server], { userId: "worker", deviceId: "device" }), 1, `${code} pending corrections apply over a newer local draft`);
  let restored = await repository.getQuestionnaireDraftById(saved.draft_id);
  assert.equal(restored.json_payload.answer, "verified");
  assert.equal(restored.json_payload.offline_answer, "latest offline answer");
  assert.equal(restored.completion_state.currentPageName, "saved-page-3");
  assert.equal(getDraftFormLocale(restored, { getAllQuestions: () => [] }), "hi");
  if (languageField) assert.equal(restored.json_payload[languageField], 1);
  else assert.equal(Object.keys(restored.json_payload).some(key => key.endsWith("language_questionnaire")), false, "Metadata-only language does not create analysis answers");
  await repository.saveQuestionnaireDraft({ ...context, payload: { ...restored.json_payload, offline_answer: "continued later" }, completionState: { locale: "hi", currentPageName: "saved-page-4" } });
  restored = await repository.getQuestionnaireDraftById(saved.draft_id);
  assert.equal(restored.completion_state.bhq_admin_revision, revision.revision, "Autosave retains correction acknowledgement for every form");
  assert.equal(repository.toDraftSyncRecord(restored).completion_state.bhq_admin_revision, revision.revision);
  await repository.mergeServerQuestionnaireDrafts([server], { userId: "worker", deviceId: "device" });
  restored = await repository.getQuestionnaireDraftById(saved.draft_id);
  assert.equal(restored.json_payload.offline_answer, "continued later", "Acknowledged correction with a promoted wire timestamp preserves continued work");
  assert.equal(restored.completion_state.currentPageName, "saved-page-4");
  await repository.markQuestionnaireDraftSubmitted({ draftId: saved.draft_id, submittedFormResponseId: "final" });
  assert.equal(await repository.mergeServerQuestionnaireDrafts([{ ...server, updated_at: "2099-01-01T00:00:00.000Z" }], { userId: "worker", deviceId: "device" }), 0, "Submitted work never returns to active");
  assert.equal(await repository.mergeServerQuestionnaireDrafts([{ ...server, completion_state: {}, updated_at: "2099-01-01T00:00:00.000Z" }], { userId: "worker", deviceId: "device" }), 0, "Whole-draft sync cannot revive terminal work either");
  assert.equal((await repository.listQuestionnaireDraftsForSync("worker")).find(row => row.draft_id === saved.draft_id).draft_status, "submitted");
  assert.throws(() => mergeBhqDraftCorrections({ ...saved, subject_id: "another-woman" }, server), /another interview/);
  assert.throws(() => mergeBhqDraftCorrections({ ...saved, form_code: "different-form" }, server), /identity/);
  database?.close();
}
delete globalThis.window;
const originalRows = { visits: [{ visit_id: "first", answer: 1 }, { visit_id: "second", answer: 2 }] };
const changedRows = { visits: [{ visit_id: "first", answer: 3 }, { visit_id: "second", answer: 2 }] };
const rowServer = { form_code: "PFF", user_id: "worker", draft_status: "active", updated_at: "2000-01-01", json_payload: changedRows, completion_state: { bhq_admin_corrections: [{ revision: "rows", changes: createBhqDraftChanges(originalRows, changedRows) }] } };
const localRows = { ...rowServer, updated_at: "2099-01-01", json_payload: { visits: [{ visit_id: "first", answer: 1, extra: "new offline work" }, { visit_id: "second", answer: 2 }] }, completion_state: {} };
assert.equal(mergeBhqDraftCorrections(localRows, rowServer).json_payload.visits[0].extra, "new offline work");
assert.throws(() => mergeBhqDraftCorrections({ ...localRows, json_payload: { visits: [...localRows.json_payload.visits].reverse() } }, rowServer), /repeated rows changed/);
assert.throws(() => mergeBhqDraftCorrections({ ...localRows, json_payload: { visits: [...localRows.json_payload.visits, { visit_id: "third" }] } }, rowServer), /repeated rows changed/);
const indexedBefore = { history: [{ pregnancy_02_reproduction_pregnancy_group_index: 1, answer: 1 }] };
const indexedAfter = { history: [{ pregnancy_02_reproduction_pregnancy_group_index: 1, answer: 2 }] };
const indexedServer = { ...rowServer, json_payload: indexedAfter, completion_state: { bhq_admin_corrections: [{ revision: "indexed", changes: createBhqDraftChanges(indexedBefore, indexedAfter) }] } };
const indexedLocal = { ...localRows, json_payload: { history: [{ pregnancy_02_reproduction_pregnancy_group_index: 1, answer: 1, extra: "continued" }] } };
assert.equal(mergeBhqDraftCorrections(indexedLocal, indexedServer).json_payload.history[0].extra, "continued");
const unindexedBefore = { rows: [{ answer: 1, unchanged: "saved" }] }, unindexedAfter = { rows: [{ answer: 2, unchanged: "saved" }] };
const unindexedServer = { ...rowServer, json_payload: unindexedAfter, completion_state: { bhq_admin_corrections: [{ revision: "unindexed", changes: createBhqDraftChanges(unindexedBefore, unindexedAfter) }] } };
assert.deepEqual(mergeBhqDraftCorrections({ ...localRows, json_payload: unindexedAfter }, unindexedServer).json_payload, unindexedAfter, "Already-corrected unchanged rows are safe on replay");
assert.throws(() => mergeBhqDraftCorrections({ ...localRows, json_payload: { rows: [{ answer: 1, unchanged: "different entry" }] } }, unindexedServer), /repeated rows changed/);
for (const code of codes.filter(code => code !== "HHQ")) {
  assert.ok(NATIVE_FORM_TEXT[code].draft_admin_corrected);
  assert.ok(NATIVE_FORM_TEXT[code].draft_admin_conflict);
}
const dashboard = fs.readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
assert.match(dashboard, /setDraftCorrection\(draft\.completion_state\?\.bhq_admin_revision/);
assert.match(dashboard, /getNativeFormText\(survey, "draft_admin_corrected"/);
console.log("All 12 draft forms: web/native field corrections, language/page preservation, metadata acknowledgement, repeat identity and terminal protection passed.");
