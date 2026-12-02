import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createBhqDraftChanges, mergeBhqDraftCorrections } from "../../../shared/bhqDraftCorrections.cjs";
import * as repository from "../modules/questionnaires/questionnaireDraftRepository.js";

const payload = { hhq_household_id: "2-39-9001-01", hhq_language_questionnaire: 7, hhq_household_address: "Recorded", hhq_household_members: [
  { member_line_number: "01", member_individual_id: "2-39-9001-01-01", member_name: "Woman", member_sex: 1, member_age_years: 24 },
] };
const corrected = structuredClone(payload);
corrected.hhq_language_questionnaire = 1;
corrected.hhq_household_members[0].member_sex = 2;
const revision = { revision: "revision-1", changes: createBhqDraftChanges(payload, corrected) };
const base = { draft_id: "draft", form_code: "HHQ", form_version: "v1", user_id: "worker", device_id: "device", task_id: "task", subject_type: "household", subject_id: payload.hhq_household_id,
  draft_status: "active", json_payload: payload, completion_state: { locale: "default", currentPageName: "page_02" }, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" };
const server = { ...structuredClone(base), json_payload: corrected, completion_state: { ...base.completion_state, locale: "hi", bhq_admin_corrections: [revision] } };
const local = structuredClone(base);
local.updated_at = "2026-12-02T00:00:00.000Z";
local.json_payload.hhq_household_address = "New offline address";
local.completion_state.currentPageName = "page_03";
const input = JSON.stringify([local, server]);
let merged = mergeBhqDraftCorrections(local, server);
assert.equal(merged.json_payload.hhq_household_members[0].member_sex, 2);
assert.equal(merged.json_payload.hhq_household_address, "New offline address");
assert.equal(merged.completion_state.locale, "hi");
assert.equal(merged.completion_state.currentPageName, "page_03");
assert.equal(merged.completion_state.bhq_admin_revision, "revision-1");
assert.deepEqual(merged.completion_state.bhq_admin_conflicts, []);
assert.equal(JSON.stringify([local, server]), input);
const latestPayload = { ...corrected, hhq_language_questionnaire: 4 };
const latestServer = { ...server, json_payload: latestPayload, completion_state: { ...server.completion_state, bhq_admin_corrections: [revision, { revision: "revision-2", changes: createBhqDraftChanges(corrected, latestPayload) }] } };
const fresh = mergeBhqDraftCorrections(null, latestServer);
assert.equal(fresh.json_payload.hhq_language_questionnaire, 4);
assert.equal(fresh.completion_state.locale, "ta");
assert.deepEqual(fresh.completion_state.bhq_admin_conflicts, [], "restoring already-corrected server state must not replay old revisions as conflicts");
const lineOnly = { hhq_household_members: [{ member_line_number: "01", member_name: "First name" }] };
const renamedOnce = { hhq_household_members: [{ member_line_number: "01", member_name: "Second name" }] };
const renamedTwice = { hhq_household_members: [{ member_line_number: "01", member_name: "Final name" }] };
const renamedServer = { ...server, json_payload: renamedTwice, completion_state: { bhq_admin_corrections: [
  { revision: "name-1", changes: createBhqDraftChanges(lineOnly, renamedOnce) },
  { revision: "name-2", changes: createBhqDraftChanges(renamedOnce, renamedTwice) },
] } };
assert.equal(mergeBhqDraftCorrections(null, renamedServer).json_payload.hhq_household_members[0].member_name, "Final name");
const conflict = structuredClone(local);
conflict.json_payload.hhq_language_questionnaire = 4;
merged = mergeBhqDraftCorrections(conflict, server);
assert.equal(merged.json_payload.hhq_language_questionnaire, 1);
assert.equal(merged.completion_state.bhq_admin_conflicts[0].local_value, 4);
assert.equal(merged.completion_state.bhq_admin_conflicts[0].corrected_value, 1);
const acknowledged = structuredClone(merged);
acknowledged.json_payload.hhq_language_questionnaire = 7;
assert.equal(mergeBhqDraftCorrections(acknowledged, server).json_payload.hhq_language_questionnaire, 7);
assert.throws(() => mergeBhqDraftCorrections({ ...local, completion_state: { bhq_admin_revision: "unknown" } }, server), /history changed/);
assert.throws(() => mergeBhqDraftCorrections({ ...local, user_id: "another" }, server), /identity/);
assert.throws(() => mergeBhqDraftCorrections({ ...local, subject_id: "another" }, server), /another interview/);
const changedRoster = structuredClone(local);
changedRoster.json_payload.hhq_household_members[0].member_individual_id = "2-39-9001-01-02";
assert.throws(() => mergeBhqDraftCorrections(changedRoster, server), /roster changed/);
assert.deepEqual(mergeBhqDraftCorrections({ ...local, draft_status: "submitted" }, server).draft_status, "submitted");
assert.deepEqual(createBhqDraftChanges({ a: 1 }, { a: 1 }), []);
assert.throws(() => createBhqDraftChanges(JSON.parse('{"__proto__":1}'), JSON.parse('{"__proto__":2}')), /Invalid/);

for (const native of [false, true]) {
  let database;
  if (!native) {
    const store = new Map();
    globalThis.window = { localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
  } else {
    delete globalThis.window;
    database = new DatabaseSync(":memory:");
    const columns = ["draft_id", "draft_key", "form_code", "form_version", "task_id", "subject_type", "subject_id", "device_id", "user_id", "json_payload", "completion_state", "draft_status", "submitted_form_response_id", "created_at", "updated_at", "household_id", "site_id", "locality_code", "woman_id", "structure_map_id", "household_number", "answer_count", "respondent_label"];
    database.exec(`CREATE TABLE questionnaire_drafts (${columns.map(name => `${name} TEXT${name === "draft_id" ? " PRIMARY KEY" : ""}`).join(",")})`);
    repository.__setNativeDatabaseForTests({ runSync: (sql, params = []) => database.prepare(sql).run(...params), getFirstSync: (sql, params = []) => database.prepare(sql).get(...params), getAllSync: (sql, params = []) => database.prepare(sql).all(...params) });
  }
  const context = { draftId: "draft", formCode: "HHQ", formVersion: "v1", taskId: "task", subjectType: "household", subjectId: payload.hhq_household_id, householdId: payload.hhq_household_id, userId: "worker", deviceId: "device" };
  const saved = await repository.saveQuestionnaireDraft({ ...context, payload: local.json_payload, completionState: local.completion_state });
  assert.equal(await repository.mergeServerQuestionnaireDrafts([server], { userId: "worker", deviceId: "device" }), 1);
  let restored = await repository.getQuestionnaireDraftById(saved.draft_id);
  assert.equal(restored.json_payload.hhq_household_address, "New offline address");
  assert.equal(restored.json_payload.hhq_household_members[0].member_sex, 2);
  assert.equal(restored.completion_state.currentPageName, "page_03");
  assert.equal(restored.completion_state.locale, "hi");
  await repository.saveQuestionnaireDraft({ ...context, payload: restored.json_payload, completionState: { locale: "hi", currentPageName: "page_04" } });
  restored = await repository.getQuestionnaireDraftById(saved.draft_id);
  assert.equal(restored.completion_state.bhq_admin_revision, "revision-1", "autosave keeps acknowledged correction metadata");
  assert.equal(restored.completion_state.currentPageName, "page_04");
  assert.equal(repository.toDraftSyncRecord(restored).completion_state.bhq_admin_revision, "revision-1");
  await repository.markQuestionnaireDraftSubmitted({ draftId: saved.draft_id, submittedFormResponseId: "completed" });
  assert.equal(await repository.mergeServerQuestionnaireDrafts([server], { userId: "worker", deviceId: "device" }), 0);
  assert.equal((await repository.listQuestionnaireDraftsForSync("worker")).find(row => row.draft_id === saved.draft_id).draft_status, "submitted");
  database?.close();
}
console.log("BHQ draft correction merge: web/native recovery, newer local answers/page, language, field conflicts, acknowledgement, identities and terminal drafts passed.");
