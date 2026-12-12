import assert from "node:assert/strict";
import test from "node:test";
import { db, schema } from "../db";
import { planHouseholdReopen, previewHouseholdReopen, applyHouseholdReopen, HouseholdReopenError } from "./householdReopen";

const householdId = "2-11-0001-01";
const excludedHousehold = () => ({ household_id: householdId, site_id: 2, locality_code: "11", cohort_status: "excluded", baseline_enrollment_status: "not_enrolled", household_characteristics: { retained: "mapping" }, closed_reason: "locked" });
const excludedResponse = () => ({ form_response_id: "excluded", household_id: householdId, form_code: "HHQ", response_status: "household_excluded", answers_json: { retained: "original" }, created_offline_at: new Date("2026-12-01T09:00Z") });
test("reopening requires explicit exclusion evidence and protects accepted, started, drafted and completed downstream work", () => {
  const household = excludedHousehold(), source = excludedResponse();
  assert.equal(planHouseholdReopen(household, [source], [], []).can_reopen, true);
  assert.equal(planHouseholdReopen({ ...household, baseline_enrollment_status: "excluded" }, [{ ...source, response_status: "excluded_after_revisits" }], [], []).can_reopen, true);
  assert.equal(planHouseholdReopen(household, [], [], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source, { ...source, form_code: "WQ", response_status: "primary" }], [], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source], [{ status: "in_progress" }], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source], [], [{ draft_status: "active" }]).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source], [{ form_code: "WQ", status: "completed" }], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source], [{ form_code: "WQ", status: "cancelled", closed_reason: "woman_reported_dead" }], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [source], [{ form_code: "HHQ", status: "cancelled", closed_reason: household.closed_reason }], []).can_reopen, true);
  for (const answers of [{ hhq_consent_study_provide_pis_explain_study_adult_member: 2 }, { hhq_result_interview: 6 }]) {
    assert.equal(planHouseholdReopen(household, [{ ...source, response_status: "primary", answers_json: answers }], [], []).can_reopen, true);
    assert.equal(planHouseholdReopen(household, [{ ...source, response_status: "primary", answers_json: JSON.stringify(answers) }], [], []).can_reopen, true);
    assert.equal(planHouseholdReopen({ ...household, cohort_status: "active" }, [{ ...source, response_status: "primary", answers_json: answers }], [], []).can_reopen, false);
  }
  assert.equal(planHouseholdReopen(household, [{ ...source, response_status: "primary", answers_json: { hhq_consent_study_provide_pis_explain_study_adult_member: 1, hhq_result_interview: 1 } }], [], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [{ ...source, response_status: "primary", answers_json: "malformed" }], [], []).can_reopen, false);
  assert.equal(planHouseholdReopen(household, [{ ...source, form_code: "WQ", response_status: "primary", answers_json: { hhq_result_interview: 6 } }], [], []).can_reopen, false);
});

test("scoped preview/save preserves evidence and allocations, reclassifies old exclusion and creates exactly one audited BHQ opportunity", async () => {
  const original = { select: db.select, transaction: db.transaction, execute: db.execute, update: db.update, insert: db.insert };
  let actor: any = { user_id: "admin", role: "central_admin", active: true, site_id: null }, household: any = excludedHousehold(), source: any = excludedResponse();
  let areas: any[] = [], tasks: any[] = [], drafts: any[] = [], writes: { table: unknown; value: any }[] = [];
  const allocations = [{ household_id: householdId, user_id: "worker" }];
  (db as any).select = () => ({ from: (table: unknown) => ({ where: () => {
    const rows = table === schema.users ? [actor] : table === schema.households ? [household] : table === schema.userAreaAssignments ? areas : table === schema.formResponses ? [source] : table === schema.followUpTasks ? tasks : table === schema.questionnaireDrafts ? drafts : table === schema.fieldWorkerHouseholdAssignments ? allocations : [];
    const result: any = Promise.resolve(rows); result.for = () => Promise.resolve(rows); return result;
  } }) });
  (db as any).execute = async () => [];
  (db as any).transaction = async (fn: any) => fn(db);
  (db as any).update = (table: unknown) => ({ set: (value: any) => ({ where: async () => {
    writes.push({ table, value }); if (table === schema.households) household = { ...household, ...value }; if (table === schema.formResponses) source = { ...source, ...value };
  } }) });
  (db as any).insert = (table: unknown) => ({ values: async (value: any) => { writes.push({ table, value }); if (table === schema.followUpTasks) tasks.push(value); } });
  const rejects = async (work: Promise<unknown>, code: string) => assert.rejects(work, (error: any) => error instanceof HouseholdReopenError && error.code === code);
  try {
    await rejects(applyHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion" }), "CONFIRM_REOPEN");
    let preview = await previewHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion" });
    assert.equal(writes.length, 0); assert.equal(preview.can_reopen, true); assert.equal(preview.assigned_workers, 1);
    household.updated_at = new Date();
    await rejects(applyHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion", preview_token: preview.preview_token, confirmed: true }), "STALE_PREVIEW");
    preview = await previewHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion" });
    const before = structuredClone(source);
    const result = await applyHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion", preview_token: preview.preview_token, confirmed: true });
    assert.equal(household.cohort_status, "listed"); assert.equal(household.baseline_enrollment_status, "pending"); assert.equal(household.household_characteristics.retained, "mapping");
    assert.deepEqual(source.answers_json, before.answers_json); assert.deepEqual(source.created_offline_at, before.created_offline_at); assert.equal(source.response_status, "superseded_revisit"); assert.ok(source.synced_at);
    assert.equal(tasks.length, 1); assert.equal(tasks[0].task_id, result.task_id); assert.equal(tasks[0].generation_source, "admin_household_reopen"); assert.equal(tasks[0].source_event_id, household.household_characteristics.admin_bhq_reopen.correction_event_id);
    assert.ok(!writes.some(write => write.table === schema.fieldWorkerHouseholdAssignments)); assert.ok(writes.some(write => write.table === schema.adminCorrectionEvents)); assert.ok(writes.some(write => write.table === schema.domainEvents));
    const repeated = await previewHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion" }); assert.equal(repeated.can_reopen, false);
    await rejects(applyHouseholdReopen(householdId, "admin", { reason: "Mistaken exclusion", preview_token: repeated.preview_token, confirmed: true }), "REOPEN_REVIEW_REQUIRED"); assert.equal(tasks.length, 1);
    household = excludedHousehold(); source = excludedResponse(); tasks = []; writes = [];
    actor = { ...actor, role: "site_research_scientist", site_id: 2 };
    await rejects(previewHouseholdReopen(householdId, "admin", { reason: "Verified" }), "OUT_OF_SCOPE");
    areas = [{ site_id: 2, locality_code: "11", role: "site_data_manager" }];
    await rejects(previewHouseholdReopen(householdId, "admin", { reason: "Verified" }), "OUT_OF_SCOPE");
    areas[0].role = actor.role; assert.equal((await previewHouseholdReopen(householdId, "admin", { reason: "Verified" })).can_reopen, true);
    areas[0].active_to = "2000-01-01"; await rejects(previewHouseholdReopen(householdId, "admin", { reason: "Verified" }), "OUT_OF_SCOPE");
    actor.role = "field_worker"; await rejects(previewHouseholdReopen(householdId, "admin", { reason: "Verified" }), "FORBIDDEN"); assert.equal(writes.length, 0);
    actor = { ...actor, role: "central_admin" };
    source = { ...excludedResponse(), response_status: "primary", answers_json: { hhq_consent_study_provide_pis_explain_study_adult_member: 2, retained: "refusal evidence" } };
    const refusalPreview = await previewHouseholdReopen(householdId, "admin", { reason: "Verified accidental refusal" });
    assert.equal(refusalPreview.can_reopen, true);
    await applyHouseholdReopen(householdId, "admin", { reason: "Verified accidental refusal", preview_token: refusalPreview.preview_token, confirmed: true });
    assert.equal(source.response_status, "superseded_revisit"); assert.equal(source.answers_json.retained, "refusal evidence"); assert.equal(tasks.length, 1);
    assert.deepEqual(household.household_characteristics.admin_bhq_reopen.source_response_ids, [source.form_response_id]);
  } finally { Object.assign(db, original); }
});
