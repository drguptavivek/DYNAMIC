import assert from "node:assert/strict";
import { planBhqPostSubmitCorrection } from "../modules/questionnaires/bhqPostSubmitCorrection.js";

const source = { id: "bhq-1", form_code: "HHQ", household_id: "2-39-0001-01", site_id: 2,
  locality_code: "39", subject_id: "2-39-0001-01", subject_type: "household", user_id: "worker-1", submitted_at: "2026-12-02T10:00:00Z" };
const task = { id: "task-1", task_key: "wq:woman-1", household_id: source.household_id, subject_id: "woman-1", task_type: "WQ", status: "open", source_form_response_id: source.id };
const woman = { household_id: source.household_id, woman_id: "woman-1", wq_status: "pending", tracking_status: "not_tracked" };
const defaults = { sourceResponse: source, correctedResponse: { ...source }, originalTaskKeys: [task.task_key], nextTasks: [task], nextEligibleWomen: [woman], existingTasks: [task], existingWomen: [woman] };
const plan = overrides => planBhqPostSubmitCorrection({ ...defaults, ...overrides });

assert.equal(plan().canApply, true);
assert.deepEqual(plan().tasksToCreate, []);
assert.deepEqual(plan().tasksToWithdraw, []);
assert.equal(plan({ existingTasks: [] }).tasksToCreate[0], task);
const removed = plan({ nextTasks: [], nextEligibleWomen: [] });
assert.equal(removed.canApply, true);
assert.deepEqual(removed.tasksToWithdraw, [task]);
assert.deepEqual(removed.womenToWithdraw, ["woman-1"]);

const completed = { ...task, status: "completed" };
assert.equal(plan({ existingTasks: [completed] }).canApply, true);
assert.deepEqual(plan({ existingTasks: [completed] }).tasksToCreate, []);
assert.equal(plan({ existingTasks: [completed], nextTasks: [] }).canApply, false);
assert.equal(plan({ existingTasks: [{ ...task, completed_at: "2026-12-02" }], nextTasks: [] }).canApply, false);
const progressedWoman = { ...woman, wq_status: "completed", tracking_status: "pregnant", sync_status: "synced" };
assert.deepEqual(plan({ existingWomen: [progressedWoman] }).womenToUpsert, [progressedWoman]);
const withdrawn = { ...task, status: "cancelled", lifecycle_status: "cancelled", closed_reason: "bhq_corrected", closed_at: "2026-12-02T10:01:00Z" };
const ineligibleWoman = { ...woman, current_eligibility_status: "ineligible" };
const restored = plan({ existingTasks: [withdrawn], existingWomen: [ineligibleWoman] });
assert.equal(restored.canApply, true);
assert.deepEqual(restored.tasksToCreate, []);
assert.equal(restored.tasksToRestore.length, 1);
assert.equal(restored.tasksToRestore[0].id, task.id);
assert.equal(restored.tasksToRestore[0].task_key, task.task_key);
assert.equal(restored.tasksToRestore[0].status, "open");
assert.equal(restored.tasksToRestore[0].closed_reason, null);
assert.equal(restored.womenToUpsert[0].current_eligibility_status, "eligible");
assert.equal(plan({ existingTasks: [withdrawn], nextTasks: [], nextEligibleWomen: [] }).canApply, true, "Already withdrawn own task stays withdrawn during another ordinary edit");
for (const changed of [{ source_form_response_id: "another-bhq" }, { closed_reason: "other_reason" }, { completed_at: "2026-12-02" }]) {
  assert.deepEqual(plan({ existingTasks: [{ ...withdrawn, ...changed }] }).tasksToRestore, []);
  assert.equal(plan({ existingTasks: [{ ...withdrawn, ...changed }] }).canApply, false);
}
assert.equal(plan({ existingTasks: [withdrawn], existingWomen: [progressedWoman] }).canApply, false);
assert.deepEqual(plan({ existingTasks: [withdrawn], existingWomen: [progressedWoman] }).womenToUpsert, [progressedWoman]);

for (const form_code of ["WQ", "PEF", "PSF", "PFF"]) {
  assert.equal(plan({ descendantResponses: [{ household_id: source.household_id, form_code }] }).canApply, false);
  assert.equal(plan({ descendantDrafts: [{ household_id: source.household_id, form_code, draft_status: "active" }] }).canApply, false);
}
assert.equal(plan({ descendantResponses: [source] }).canApply, true);
assert.equal(plan({ descendantDrafts: [{ household_id: source.household_id, form_code: "WQ", draft_status: "discarded" }] }).canApply, true);
assert.equal(plan({ descendantResponses: [{ household_id: "another", form_code: "WQ" }] }).canApply, true);
for (const field of ["id", "form_code", "household_id", "site_id", "locality_code", "subject_id", "subject_type", "user_id", "submitted_at"]) {
  assert.equal(plan({ correctedResponse: { ...source, [field]: "changed" } }).canApply, false, field);
}
assert.equal(plan({ nextTasks: [{ ...task, household_id: "another" }] }).canApply, false);
assert.equal(plan({ nextEligibleWomen: [{ ...woman, household_id: "another" }] }).canApply, false);
assert.equal(planBhqPostSubmitCorrection().canApply, false);
assert.deepEqual(defaults.existingTasks, [task], "Planning does not mutate existing work");
console.log("BHQ post-submit correction task-impact checks passed.");
