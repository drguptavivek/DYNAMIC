import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import * as drafts from "../modules/questionnaires/questionnaireDraftRepository.js";

// Exercise the actual provider launch path: a recovery query must not strand the worklist.
const provider = fs.readFileSync(new URL("../shell/FieldAppProvider.js", import.meta.url), "utf8");
const begin = provider.indexOf("  const openFormFromTask = useCallback(async (task) => {");
const end = provider.indexOf("\n  }, [refreshClockGuard", begin);
const body = provider.slice(begin, end).split("async (task) => {")[1];
const launch = options => {
  const log = { alerts: [], routes: [], hidden: 0, guardCalls: 0 };
  const task = { id: "canonical", task_type: "HHQ", household_id: "2-42-0288-01", active_draft_id: "recovery" };
  const context = {
    openingTaskFormRef: { current: false }, openTaskIdRef: { current: task.id },
    startTiming: () => () => {}, refreshClockGuard: async () => ({ status: "ok" }),
    getTask: () => task, getTaskOpenBlockReason: () => null,
    normalizeEditableFormCode: value => value, getRuntimeFormByCode: () => ({}),
    confirmBhqDownstreamStart: async () => { log.guardCalls++; return true; },
    getHouseholdContextSync: () => { if (options?.failContext) throw new Error("local read unavailable"); return {}; },
    buildPrefillForTask: () => ({ prefill: { household: task.household_id }, readOnlyFields: [] }),
    getRouteForTaskForm: value => { assert.equal(value.active_draft_id, "recovery"); return "/questionnaires/HHQ/new"; },
    setCurrentTaskContext: () => {}, setPrefillData: () => {}, setReadOnlyFields: () => {},
    setShowTaskModal: visible => { if (!visible) log.hidden++; }, setSelectedTask: () => {},
    router: { push: route => log.routes.push(route) }, Alert: { alert: (...args) => log.alerts.push(args) },
    user: {}, locale: "default",
    // No full-payload draft lookup belongs before navigation; destination restores it once.
    resolveActiveDraftForTask: () => { throw new Error("duplicate draft lookup"); },
  };
  vm.createContext(context);
  vm.runInContext(`this.open = async task => {${body}\n};`, context);
  return { context, log, task };
};
const normal = launch();
await Promise.all([normal.context.open(normal.task), normal.context.open(normal.task)]);
assert.equal(normal.log.routes.length, 1);
assert.equal(normal.log.guardCalls, 1);
assert.equal(normal.log.alerts.length, 0);
const failed = launch({ failContext: true });
await failed.context.open(failed.task);
assert.equal(failed.log.routes.length, 0);
assert.equal(failed.log.hidden, 0, "A failed launch retains its task modal for retry");
assert.equal(failed.log.alerts[0][1], "local read unavailable");
assert.equal(failed.context.openingTaskFormRef.current, false);

const columns = ["draft_id", "draft_key", "form_code", "form_version", "task_id", "subject_type", "subject_id", "device_id", "user_id", "json_payload", "completion_state", "draft_status", "submitted_form_response_id", "created_at", "updated_at", "household_id", "site_id", "locality_code", "woman_id", "structure_map_id", "household_number", "answer_count", "respondent_label"];
for (const native of [false, true]) {
  let db;
  let onStorageRead;
  if (native) {
    delete globalThis.window;
    db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE questionnaire_drafts (${columns.map(name => `${name} TEXT${name === "draft_id" ? " PRIMARY KEY" : ""}`).join(",")})`);
    drafts.__setNativeDatabaseForTests({ runSync: (sql, args = []) => db.prepare(sql).run(...args), getFirstSync: (sql, args = []) => db.prepare(sql).get(...args), getAllSync: (sql, args = []) => db.prepare(sql).all(...args) });
  } else {
    const values = new Map();
    globalThis.window = { localStorage: { getItem: key => {
      const value = values.get(key) ?? null;
      onStorageRead?.(key);
      return value;
    }, setItem: (key, value) => values.set(key, value) } };
  }
  const context = { formCode: "WQ", formVersion: "1", householdId: "2-42-0288-01", subjectType: "woman", subjectId: "2-42-0288-01-01", taskId: "offline-task", userId: "worker", deviceId: "device" };
  const original = await drafts.saveQuestionnaireDraft({ ...context, payload: { answer: "keep" } });
  await drafts.markQuestionnaireDraftSubmitted({ draftId: original.draft_id, submittedFormResponseId: "final" });
  await assert.rejects(drafts.saveQuestionnaireDraft({ ...context, draftId: original.draft_id, payload: { answer: "stale autosave" } }), /draft has already ended/);
  const retained = (await drafts.listQuestionnaireDraftsForSync("worker")).find(row => row.draft_id === original.draft_id);
  assert.equal(retained.draft_status, "submitted");
  assert.equal(retained.submitted_form_response_id, "final");
  assert.equal(retained.json_payload.answer, "keep");
  const recovery = await drafts.saveQuestionnaireDraft({ ...context, draftId: "legacy-finalized", taskId: "local-task-old", payload: { answer: "newest offline recovery" }, completionState: { currentPageName: "page-4", locale: "hi" } });
  const proof = { draft_id: recovery.draft_id, user_id: "worker", form_code: "WQ", form_version: "1", subject_type: "person", subject_id: context.subjectId,
    household_id: context.householdId, site_id: 2, locality_code: "42", client_task_id: "local-task-old", task_id: "canonical-task", task_key: "stable-opportunity", submitted_form_response_id: "accepted-final" };
  for (const patch of [{ user_id: "other-worker" }, { draft_id: "missing" }, { form_code: "PEF" }, { form_version: "2" }, { subject_id: context.householdId + "-02" },
    { subject_type: "pregnancy" }, { household_id: "2-42-9999-01" }, { site_id: 1 }, { locality_code: "41" }, { submitted_form_response_id: null },
    { client_task_id: "another-round", task_id: "another-canonical" }]) {
    assert.equal(await drafts.reconcileFinalizedQuestionnaireDrafts([{ ...proof, ...patch }], { userId: "worker" }), 0, JSON.stringify(patch));
    assert.equal((await drafts.getQuestionnaireDraftById(recovery.draft_id)).draft_status, "active");
  }
  assert.equal(await drafts.reconcileFinalizedQuestionnaireDrafts([proof], { userId: "other-worker" }), 0);
  assert.equal(await drafts.reconcileFinalizedQuestionnaireDrafts([proof], { userId: "worker" }), 1);
  const acknowledged = (await drafts.listQuestionnaireDraftsForSync("worker")).find(row => row.draft_id === recovery.draft_id);
  assert.equal(acknowledged.draft_status, "submitted");
  assert.equal(acknowledged.submitted_form_response_id, "accepted-final");
  assert.equal(acknowledged.task_id, "local-task-old", "Acknowledgement records finalization, never rewrites local opportunity identity");
  assert.equal(acknowledged.json_payload.answer, "newest offline recovery");
  assert.equal(acknowledged.completion_state.currentPageName, "page-4");
  assert.equal(acknowledged.completion_state.locale, "hi");
  assert.equal(await drafts.reconcileFinalizedQuestionnaireDrafts([proof], { userId: "worker" }), 0, "Retry is idempotent");
  const sync = drafts.toDraftSyncRecord(retained, { task_key: "stable-opportunity" });
  assert.equal(sync.task_id, "offline-task");
  assert.equal(sync.task_key, "stable-opportunity");
  if (!native) {
    const racing = await drafts.saveQuestionnaireDraft({ ...context, draftId: "browser-racing-draft", taskId: "browser-racing-task",
      payload: { answer: "before autosave" }, completionState: { currentPageName: "page-4", locale: "hi" } });
    const racingProof = { ...proof, draft_id: racing.draft_id, client_task_id: "browser-racing-task", submitted_form_response_id: "racing-final" };
    let acknowledgment;
    // A proof arriving just after the storage read used to win, then get revived by an awaited stale snapshot.
    onStorageRead = key => {
      if (key !== "dynamic_questionnaire_drafts_v1" || !new Error().stack.includes("persistDraft")) return;
      onStorageRead = null;
      queueMicrotask(() => { acknowledgment = drafts.reconcileFinalizedQuestionnaireDrafts([racingProof], { userId: "worker" }); });
    };
    await drafts.saveQuestionnaireDraft({ ...context, draftId: racing.draft_id, taskId: "browser-racing-task",
      payload: { answer: "latest autosave" }, completionState: { currentPageName: "page-5", locale: "hi" } });
    assert.equal(await acknowledgment, 1, "Interleaved finalization proof was applied");
    const afterRace = (await drafts.listQuestionnaireDraftsForSync("worker")).find(row => row.draft_id === racing.draft_id);
    assert.equal(afterRace.draft_status, "submitted", "An autosave must not revive a proof-finalized browser draft");
    assert.equal(afterRace.submitted_form_response_id, "racing-final");
    assert.equal(afterRace.json_payload.answer, "latest autosave", "Latest browser recovery answers remain preserved");
    assert.equal(afterRace.completion_state.currentPageName, "page-5");
  }
  db?.close();
}
delete globalThis.window;
console.log("Field incident: launch succeeds without pre-navigation draft reads, launch errors are visible/retryable, repeated taps serialize, and terminal draft answers stay preserved on web/native.");

const baseline = fs.readFileSync(new URL("../modules/households/BaselineHouseholdForm.js", import.meta.url), "utf8");
const submitSource = baseline.slice(baseline.indexOf("  async function submitFinal() {"), baseline.indexOf("  function changeFormLocale("));
const bhqLog = { saved: 0, acknowledged: 0, left: 0 };
const bhq = {
  finalizedResponseRef: { current: null }, submissionSavingRef: { current: false }, dirtyRef: { current: true },
  model: { data: { answer: "retained" }, validate: () => true }, previewSignature: JSON.stringify({ answer: "retained" }),
  setMessage: () => {}, setView: () => {}, setSaving: () => {}, saveDraft: async () => ({}),
  applyHhqVisitNo: () => {}, isHhqAvailabilityStop: () => false, extractHouseholdRegistryFields: () => ({}),
  correctionContext: null, taskContext: {}, form: { form_code: "HHQ", version: "1" }, user: { user_id: "worker" },
  saveQuestionnaireSubmission: async () => { bhqLog.saved++; return { submission_id: "bhq-final" }; },
  draftIdRef: { current: "bhq-draft" }, markQuestionnaireDraftSubmitted: async () => { throw new Error("cleanup failed"); },
  onDraftSaved: () => {}, waitForSubmissionAcknowledgement: async () => { bhqLog.acknowledged++; },
  onSaved: async () => { bhqLog.left++; }, console: { warn: () => {} }, Alert: { alert: () => {} },
};
vm.createContext(bhq); vm.runInContext(submitSource + "this.submit = submitFinal;", bhq);
await Promise.all([bhq.submit(), bhq.submit()]);
assert.equal(bhqLog.saved, 1, "BHQ final confirmation is serialized even before React rerenders");
assert.equal(bhqLog.acknowledged, 1);
assert.equal(bhqLog.left, 1);
assert.equal(bhq.dirtyRef.current, false);
await bhq.submit();
assert.equal(bhqLog.saved, 1, "Draft cleanup failure cannot turn a successful BHQ into a retry");

const legacyUuf = {draft_id:"legacy-uuf",form_code:"UF",form_version:"1",subject_type:"pregnancy",subject_id:"pregnancy",user_id:"worker",household_id:"2-30-0353A-01",json_payload:{uf_pregnancy_id:"old display text"}};
assert.equal(drafts.toDraftSyncRecord(legacyUuf).json_payload.uf_pregnancy_id,"old display text","Unchanged historical clinical recovery remains evidence");
assert.equal(drafts.toDraftSyncRecord({...legacyUuf,json_payload:{...legacyUuf.json_payload,uf_ultrasound_reports:{report_count:0,reports:[]}}}).json_payload.uf_pregnancy_id,"pregnancy","New UUF backup uses canonical pregnancy, never restored hidden text");
