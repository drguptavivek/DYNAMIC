import assert from "node:assert/strict";
import test from "node:test";
import { planHrfCorrectionWorkflow } from "./hrfCorrectionWorkflow";

const hh = "2-60-0001-01", woman = `${hh}-02`, other = `${hh}-03`;
const row = { hrf_new_woman_line_number: "02", hrf_new_woman_name: "Recorded", hrf_new_woman_age_years: "17", hrf_new_woman_current_marital_status: 1, hrf_new_woman_relationship_to_head: 3 };
const answers = { hrf_interview_date: "2026-12-01", hrf_new_woman_joined: 1, hrf_new_women_count: "1", hrf_new_women: [row], hrf_result_interview: 1 };
function context(patch: Record<string, any> = {}) {
  return { source: { form_response_id: "hrf-1", form_code: "HRF", household_id: hh, site_id: 2, locality_code: "60", created_offline_at: "2026-12-01T10:00:00Z", task_id: "hrf-task" },
    before: structuredClone(answers), after: { ...structuredClone(answers), ...patch }, household: { household_id: hh, site_id: 2, locality_code: "60", cohort_status: "listed", baseline_enrollment_status: "enrolled" },
    member: { household_member_id: woman }, members: [{ household_member_id: woman, household_id: hh, site_id: 2, locality_code: "60", sex: 2, member_status: "active", usual_resident: true, reported_age_years: 17, date_of_birth_precision: "inferred_from_age" }],
    women: [], tasks: [] as Record<string, any>[], responses: [] as Record<string, any>[], drafts: [] as Record<string, any>[] };
}
const eligibleRow = { ...row, hrf_new_woman_age_years: "20" };
const makeEligible = () => context({ hrf_new_women: [eligibleRow] });

test("HRF corrected age creates only the existing woman's canonical BWQ and updates typed age", () => {
  const input = makeEligible(), snapshot = JSON.stringify(input), plan = planHrfCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.descriptors.length, 1);
  assert.equal(plan.descriptors[0].form_code, "WQ"); assert.equal(plan.descriptors[0].subject_id, woman); assert.equal(plan.descriptors[0].anchor_date, "2026-12-01");
  assert.equal(plan.memberPatches[0].member.household_member_id, woman);
  assert.equal(plan.memberPatches[0].patch.reported_age_years, 20); assert.equal(plan.memberPatches[0].patch.woman_questionnaire_eligible, true);
  assert.equal(plan.memberPatches[0].patch.date_of_birth, "2006-01-01");
  assert.equal(plan.womanPatches[0].womanId, woman); assert.equal(JSON.stringify(input), snapshot);
  assert.equal(planHrfCorrectionWorkflow({ ...input, tasks: [{ ...plan.descriptors[0], task_id: "existing", status: "planned" }] }).descriptors.length, 0);
});

test("HRF eligibility uses its published 18-44 married/gauna/live-in rule", () => {
  for (const age of [17, 18, 44, 45]) for (const marital of [1, 2, 3, 7, 8, 98]) {
    const input = context({ hrf_new_women: [{ ...row, hrf_new_woman_age_years: String(age).padStart(2, "0"), hrf_new_woman_current_marital_status: marital }] });
    const plan = planHrfCorrectionWorkflow(input), expected = age >= 18 && age <= 44 && [1, 2, 8].includes(marital);
    assert.equal(plan.descriptors.length, expected ? 1 : 0, `${age}/${marital}`);
  }
});

test("HRF removes obsolete unfinished BWQ only for the corrected person and restores only correction-owned closures", () => {
  const eligible = makeEligible(), original = planHrfCorrectionWorkflow(eligible).descriptors[0];
  const input = context(); input.before.hrf_new_women = [eligibleRow];
  input.tasks = [{ ...original, task_id: "own", status: "in_progress" }, { ...original, task_id: "other", subject_id: other, woman_id: other, status: "planned" }, { ...original, task_id: "child", subject_type: "child", child_id: "child-1", status: "planned" }];
  const plan = planHrfCorrectionWorkflow(input);
  assert.deepEqual(plan.withdrawn.map(task => task.task_id), ["own"]); assert.equal(plan.descriptors.length, 0);
  eligible.tasks = [{ ...original, task_id: "withdrawn", status: "superseded", closed_reason: "clinical_form_correction" }];
  assert.equal(planHrfCorrectionWorkflow(eligible).restored.length, 1);
  eligible.tasks[0].closed_reason = "consent_refused"; assert.equal(planHrfCorrectionWorkflow(eligible).restored.length, 0);
});

test("HRF date shifts replace only unfinished semantic visits and retain completed history", () => {
  const input = makeEligible(), original = planHrfCorrectionWorkflow(input).descriptors[0];
  input.before.hrf_new_women = [eligibleRow]; input.after.hrf_interview_date = "2026-12-05";
  input.tasks = [{ ...original, task_id: "old", status: "planned" }];
  let plan = planHrfCorrectionWorkflow(input); assert.equal(plan.descriptors[0].anchor_date, "2026-12-05"); assert.deepEqual(plan.withdrawn.map(task => task.task_id), ["old"]);
  input.tasks[0].status = "completed"; plan = planHrfCorrectionWorkflow(input); assert.equal(plan.descriptors.length, 0); assert.equal(plan.withdrawn.length, 0);
});

test("HRF downstream evidence and active drafts require review before withdrawing their work", () => {
  const input = context(); input.before.hrf_new_women = [eligibleRow];
  const task = { ...planHrfCorrectionWorkflow(makeEligible()).descriptors[0], task_id: "wq", status: "in_progress" };
  input.tasks = [task]; input.drafts = [{ draft_status: "active", task_key: task.task_key }];
  assert.ok(planHrfCorrectionWorkflow(input).warnings.some(message => /draft/.test(message)));
  input.responses = [{ form_response_id: "wq-response", form_code: "WQ", household_id: hh, subject_id: woman, response_status: "primary", task_id: "wq" }];
  const plan = planHrfCorrectionWorkflow(input); assert.ok(plan.warnings.some(message => /downstream/.test(message))); assert.equal(plan.withdrawn.length, 0);
  input.responses[0].subject_id = other; input.responses[0].task_id = "another";
  assert.ok(!planHrfCorrectionWorkflow(input).warnings.some(message => /downstream/.test(message)));
});

test("HRF does not fabricate members, transfer identities, or change a roster count", () => {
  const input = makeEligible(); input.members = [];
  let plan = planHrfCorrectionWorkflow(input); assert.ok(plan.warnings.some(message => /unique existing/.test(message))); assert.equal(plan.descriptors.length, 0); assert.equal(plan.memberPatches.length, 0);
  const ordinary = context({ hrf_new_women: [{ ...row, hrf_new_woman_name: "Verified" }] }); ordinary.members = [];
  assert.deepEqual(planHrfCorrectionWorkflow(ordinary).warnings, [], "non-workflow answers remain correctable without fabricating a member");
  plan = planHrfCorrectionWorkflow(context({ hrf_new_women: [] })); assert.ok(plan.warnings.some(message => /original order/.test(message)));
  plan = planHrfCorrectionWorkflow(context({ hrf_new_women_count: 2 })); assert.ok(plan.warnings.some(message => /count/.test(message)));
  input.members = [{ ...context().members[0], household_id: "another-household" }]; assert.equal(planHrfCorrectionWorkflow(input).memberPatches.length, 0);
});

test("HRF ordinary edits preserve reported DOB and unchanged scheduling; later HRF cannot be silently overwritten", () => {
  const input = context({ hrf_new_women: [{ ...row, hrf_new_woman_name: "Verified", hrf_new_woman_relationship_to_head: 4 }] });
  let plan = planHrfCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.equal(plan.descriptors.length, 0);
  assert.deepEqual(plan.memberPatches[0].patch, { name: "Verified", relationship_to_head: 4 });
  const age = makeEligible(); Object.assign(age.members[0], { date_of_birth_precision: "reported", date_of_birth: "2006-05-03" });
  assert.ok(!Object.hasOwn(planHrfCorrectionWorkflow(age).memberPatches[0].patch, "date_of_birth"));
  input.responses = [{ ...input.source, form_response_id: "later", created_offline_at: "2026-12-05T00:00:00Z", answers_json: { hrf_new_women: [row] } }];
  plan = planHrfCorrectionWorkflow(input); assert.ok(plan.warnings.some(message => /later accepted HRF/.test(message)));
});
