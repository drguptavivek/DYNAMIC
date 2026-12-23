import assert from "node:assert/strict";
import test from "node:test";
import { assertDraftTaskIdentity, canRebindDraftTask, canMigrateLegacyUfDraft, isFinalizedDraftResponse, isStoredDraftRecoveryIdentity } from "./formDraftIdentity";

const household = "2-42-0042-01", woman = `${household}-02`;
const incoming = { user_id: "worker", form_code: "WQ", form_version: "v1", subject_type: "person", subject_id: woman,
  household_id: household, site_id: 2, locality_code: "42", task_id: "canonical-task" };
const key = [household, "person", woman, "WQ", "baseline", "2026-12-01", "v1"].join("|");
const task = { ...incoming, task_id: "canonical-task", task_key: key, task_type: "WQ", protocol_visit_label: "baseline", generation_source: "event_triggered" };
const existing = { ...incoming, task_id: "local-task-uuid", draft_status: "active", completion_state: {} };

test("legacy baseline BWQ task UUID can converge without changing the exact interview owner", () => {
  assert.equal(canRebindDraftTask(existing, incoming, task), true);
  assert.equal(canRebindDraftTask({ ...existing, subject_type: "woman" }, incoming, task), true);
  for (const patch of [{ user_id: "other" }, { form_version: "v2" }, { subject_id: `${household}-03` },
    { household_id: "2-42-0043-01" }, { site_id: 1 }, { locality_code: "43" }, { draft_status: "submitted" },
    { draft_status: "discarded" }, { submitted_form_response_id: "final" }, { task_id: "another-server-task" }]) {
    assert.equal(canRebindDraftTask({ ...existing, ...patch }, incoming, task), false, JSON.stringify(patch));
  }
  assert.equal(canRebindDraftTask(existing, incoming, { ...task, generation_source: "wq_revisit" }), false);
  assert.equal(canRebindDraftTask(existing, incoming, { ...task, protocol_visit_label: "revisit" }), false);
  assert.equal(canRebindDraftTask(existing, incoming, task, { ...task, task_key: "different-opportunity" }), false);
});

test("scheduled rounds require exact deterministic task evidence and cannot use the BWQ baseline fallback", () => {
  const draft = { ...incoming, form_code: "PFF", subject_type: "pregnancy", subject_id: "pregnancy", task_id: "canonical-pff" };
  const canonical = { ...draft, task_type: "PFF", task_key: "same-pff-round" };
  const stored = { ...draft, draft_status: "active", task_id: "local-task-pff" };
  assert.equal(canRebindDraftTask(stored, draft, canonical), false);
  assert.equal(canRebindDraftTask({ ...stored, task_id: "same-pff-round" }, draft, canonical), true);
  assert.equal(canRebindDraftTask(stored, draft, canonical, { task_key: "same-pff-round" }), true);
  assert.equal(canRebindDraftTask(stored, draft, canonical, { task_key: "another-pff-round" }), false);
});

test("task authority cannot overwrite a different participant or claimed household scope", () => {
  assert.doesNotThrow(() => assertDraftTaskIdentity(incoming, task));
  for (const patch of [{ form_code: "PEF" }, { subject_id: `${household}-03` }, { household_id: "2-42-0043-01" },
    { site_id: 1 }, { locality_code: "43" }, { subject_type: "pregnancy" }, { task_key: "foreign" }]) {
    assert.throws(() => assertDraftTaskIdentity({ ...incoming, ...patch }, task), /workflow context/);
  }
});

test("only same-worker accepted evidence for the exact task can acknowledge a stale draft", () => {
  const response = { ...incoming, form_response_id: "final", task_id: task.task_id, submitted_by_user_id: incoming.user_id, response_status: "primary" };
  assert.equal(isFinalizedDraftResponse(incoming, task, response), true);
  for (const patch of [{ task_id: "another-round" }, { submitted_by_user_id: "other" }, { response_status: "held_for_review" },
    { response_status: "duplicate_task_completion" }, { response_status: "invalid_rejected" }, { subject_id: `${household}-03` },
    { form_version: "v2" }, { household_id: "2-42-0001-01" }, { site_id: 1 }, { locality_code: "43" }]) {
    assert.equal(isFinalizedDraftResponse(incoming, task, { ...response, ...patch }), false, JSON.stringify(patch));
  }
  assert.equal(canRebindDraftTask({ ...existing, draft_status: "submitted", submitted_form_response_id: "final" }, incoming, task, undefined, "final"), true);
  assert.equal(canRebindDraftTask({ ...existing, draft_status: "submitted", submitted_form_response_id: "another-final" }, incoming, task, undefined, "final"), false);
  const pef = { ...incoming, form_code: "PEF", subject_type: "woman" };
  const pefResponse = { ...response, form_code: "PEF", subject_type: "pregnancy", subject_id: "pregnancy", answers_json: { pef_woman_hh_member_id: woman } };
  const pefTask = { ...task, form_code: "PEF", task_type: "PEF", subject_type: "woman" };
  assert.equal(isFinalizedDraftResponse(pef, pefTask, pefResponse), true);
  assert.equal(isFinalizedDraftResponse(pef, pefTask, { ...pefResponse, answers_json: { pef_woman_hh_member_id: `${household}-03` } }), false);
});

test("stored recovery scope requires the exact draft owner and participant before filling missing metadata", () => {
  const saved = { ...existing, draft_id: "draft", draft_status: "submitted" };
  const local = { ...incoming, draft_id: "draft", household_id: null, site_id: null, locality_code: null };
  assert.equal(isStoredDraftRecoveryIdentity(saved, local), true);
  for (const patch of [{ user_id: "other" }, { draft_id: "another-draft" }, { form_code: "PEF" }, { form_version: "v2" },
    { subject_id: `${household}-03` }, { household_id: "2-42-0043-01" }, { site_id: 1 }, { locality_code: "43" }]) {
    assert.equal(isStoredDraftRecoveryIdentity(saved, { ...local, ...patch }), false, JSON.stringify(patch));
  }
});

test("legacy UF draft migration requires the exact owned pregnancy entry and never grants a general task alias", () => {
  const uf = { ...existing, draft_id: "uf-draft", form_code: "UF", subject_type: "pregnancy", subject_id: "pregnancy", task_id: "local-task-uf" };
  const ufKey = `${household}|pregnancy|pregnancy|UF|UF-pregnancy-enrolled|2026-12-01|v1`;
  const canonical = { ...task, form_code: "UF", task_type: "UF", subject_type: "pregnancy", subject_id: "pregnancy", task_id: "canonical-uf", task_key: ufKey, protocol_visit_label: "UF-pregnancy-enrolled" };
  const scoped = { ...uf, task_id: "canonical-uf", task_key: ufKey };
  const proof = { entry: "legacy", context_pregnancy_id: "pregnancy", submitted_by_user_id: "worker", household_id: household, site_id: 2, locality_code: "42" };
  assert.equal(canMigrateLegacyUfDraft(uf, scoped, proof, canonical), true);
  assert.equal(canMigrateLegacyUfDraft(uf, { ...scoped, task_key: undefined }, proof, canonical), false);
  const contextual = { ...proof, entry: "contextual" };
  const taskless = { ...uf, task_id: null, json_payload: { uf_upload_only: true, uf_pregnancy_id: "pregnancy" } };
  assert.equal(canMigrateLegacyUfDraft(uf, taskless, contextual), true);
  assert.equal(canMigrateLegacyUfDraft(uf, { ...taskless, json_payload: { uf_ultrasound_reports: { reports: [] } } }, contextual), true);
  assert.equal(canMigrateLegacyUfDraft(uf, { ...taskless, json_payload: {} }, contextual), false);
  const oldCanonical = { ...canonical, task_id: "old-canonical-uf" };
  assert.equal(canMigrateLegacyUfDraft({ ...uf, task_id: "old-canonical-uf" }, scoped, proof, canonical, oldCanonical), true);
  assert.equal(canMigrateLegacyUfDraft({ ...uf, task_id: "old-canonical-uf" }, scoped, proof, canonical, { ...oldCanonical, task_key: "another-entry" }), false);
  assert.equal(canMigrateLegacyUfDraft(uf, scoped, proof, canonical, { ...oldCanonical, task_type: "PFF" }), false);
  for (const patch of [{ draft_status: "submitted" }, { draft_status: "discarded" }, { draft_status: "superseded" },
    { submitted_form_response_id: "final" }, { user_id: "other" }, { subject_id: "other-pregnancy" }, { completion_state: { admin_workflow_withdrawal: {} } },
    { household_id: "2-42-0043-01" }, { form_code: "PFF" }]) {
    assert.equal(canMigrateLegacyUfDraft({ ...uf, ...patch }, taskless, contextual), false, JSON.stringify(patch));
  }
  assert.equal(canMigrateLegacyUfDraft(uf, taskless, { ...contextual, submitted_by_user_id: "other" }), false);
  assert.equal(canMigrateLegacyUfDraft(uf, taskless, { ...contextual, context_pregnancy_id: "other-pregnancy" }), false);
  assert.equal(canMigrateLegacyUfDraft(uf, taskless, { ...contextual, entry: "legacy" }), false);
});
