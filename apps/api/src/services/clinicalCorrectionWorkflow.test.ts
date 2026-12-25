import assert from "node:assert/strict";
import test from "node:test";
import { promoteFormSubmission } from "@dynamic/event-core";
import { planClinicalCorrectionWorkflow, type ClinicalWorkflowInput } from "./clinicalCorrectionWorkflow";

const hh = "2-39-0001-01", woman = `${hh}-02`, pregnancy = `${woman}-1`;
function fixture(): ClinicalWorkflowInput {
  return { source: { form_response_id: "pef", form_code: "PEF", site_id: 2, locality_code: "39", household_id: hh, subject_id: woman, created_offline_at: "2026-11-28T09:00Z" },
    before: { pef_enrollment_date: "2026-05-12", pef_any_time_during_pregnancy_ultrasound: 1 }, after: { pef_enrollment_date: "2026-11-28", pef_any_time_during_pregnancy_ultrasound: 1 },
    pregnancy: { pregnancy_id: pregnancy, woman_id: woman, household_id: hh, enrollment_date: "2026-05-12", pregnancy_status: "enrolled", detected_date: "2026-05-10" },
    member: { household_member_id: woman, sex: 2, reported_age_years: 25, marital_status: 1, member_status: "active", usual_resident: true },
    woman: { woman_id: woman, tracking_status: "enrolled" }, household: { household_id: hh, site_id: 2, locality_code: "39", baseline_enrollment_status: "enrolled", cohort_status: "active" },
    tasks: [], responses: [], drafts: [], today: "2026-11-28" };
}
function canonical(input: ClinicalWorkflowInput, answers = input.before, code = "PEF") {
  return promoteFormSubmission({ form_code: code, event_id: input.source.form_response_id, site_id: 2, locality_code: "39", household_id: hh, subject_id: code === "PEF" ? woman : pregnancy,
    recorded_at: "2026-11-28T09:00Z", answers_json: answers, context: { woman_id: woman, pregnancy_id: pregnancy, household_member_id: woman } })!.task_descriptors;
}
function scheduled(input: ClinicalWorkflowInput) { return canonical(input).map((descriptor, index) => ({ ...descriptor, task_id: `task-${index}`, status: "planned" })); }

test("incorrect old PEF date is replaced by the exact canonical schedule without deleting evidence or unrelated work", () => {
  const input = fixture(); input.tasks = scheduled(input);
  const unrelated = { ...input.tasks[0], task_id: "other", pregnancy_id: "other-pregnancy", subject_id: "other-pregnancy" }; input.tasks.push(unrelated);
  const original = structuredClone(input), plan = planClinicalCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.pregnancyPatch, { enrollment_date: "2026-11-28", pregnancy_status: "enrolled" });
  assert.deepEqual(plan.descriptors.map(task => task.task_key).sort(), canonical(input, input.after).map(task => task.task_key).sort());
  assert.equal(plan.withdrawn.length, input.tasks.length - 1); assert.ok(!plan.withdrawn.some(task => task.task_id === "other")); assert.deepEqual(input, original);
});
test("completed protocol rounds and ultrasound work never regenerate under date-shifted keys", () => {
  const input = fixture(); input.tasks = scheduled(input);
  const first = input.tasks.find(task => task.form_code === "PFF")!; first.status = "completed";
  const ultrasound = { ...input.tasks[0], task_id: "legacy-uf", task_key: "legacy-uf", task_type: "UF", form_code: "UF", status: "completed" }; input.tasks.push(ultrasound);
  input.responses = [{ form_response_id: "pff-done", form_code: "PFF", task_id: first.task_id, household_id: hh, subject_id: pregnancy, response_status: "primary", answers_json: { pff_visit_date: "2026-11-28" } }];
  const plan = planClinicalCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.ok(!plan.withdrawn.includes(first)); assert.ok(!plan.descriptors.some(task => task.protocol_visit_label === first.protocol_visit_label)); assert.ok(!plan.descriptors.some(task => task.form_code === "UF"));
});
test("an older PEF cannot replace a later accepted same-pregnancy schedule, including timestamp ties", () => {
  const input = fixture(); input.tasks = scheduled(input);
  const newer = { form_response_id: "pef-z", form_code: "PEF", subject_id: pregnancy, household_id: hh, created_offline_at: "2026-11-29T09:00Z", answers_json: { pef_pregnancy_id: pregnancy } };
  input.responses = [newer]; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /later accepted PEF/);
  newer.created_offline_at = input.source.created_offline_at; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /later accepted PEF/);
  newer.answers_json.pef_pregnancy_id = "another-pregnancy"; assert.deepEqual(planClinicalCorrectionWorkflow(input).warnings, []);
});
test("a completed PFF with a display ID still protects the canonically enrolled pregnancy", () => {
  const input = fixture();
  input.responses = [{ ...input.source, form_code: "PFF", form_response_id: "visit", subject_id: pregnancy,
    answers_json: { pff_pregnancy_id: woman + "-2", pff_visit_date: "2026-10-28" } }];
  input.events = [{ ...input.household, form_response_id: "visit", event_type: "pregnancy_followup_completed",
    subject_type: "pregnancy", subject_id: pregnancy, apply_status: "applied" }];
  assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /completed PFF visit predates/);
  input.events[0].subject_id = "other-pregnancy";
  assert.deepEqual(planClinicalCorrectionWorkflow(input).warnings, []);
});
test("terminal woman states require review for both PEF and PFF before restoring work", () => {
  for (const formCode of ["PEF", "PFF"]) {
    const input = fixture();
    input.source.form_code = formCode;
    if (formCode === "PFF") { input.before = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 2 }; input.after = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 1 }; }
    input.woman!.tracking_status = "terminated";
    assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /tracking state is terminal/);
    input.woman!.tracking_status = "enrolled"; input.woman!.current_eligibility_status = "deceased";
    assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /tracking state is terminal/);
  }
});
test("an actual completed visit before the corrected enrollment, later outcomes and active drafts require review", () => {
  const input = fixture(); input.tasks = scheduled(input);
  input.responses = [{ form_response_id: "done", form_code: "PFF", subject_id: pregnancy, household_id: hh, answers_json: { pff_visit_date: "2026-10-01" } }];
  assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /predates/);
  input.responses = [{ form_response_id: "outcome", form_code: "POF", subject_id: pregnancy, household_id: hh }]; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /outcome evidence/);
  input.responses = []; input.drafts = [{ draft_id: "draft", task_id: input.tasks[0].task_id, draft_status: "active" }]; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /active saved draft/);
});
test("repeated corrections restore only correction-owned closed tasks and remain idempotent", () => {
  const input = fixture(); input.tasks = scheduled(input);
  const first = planClinicalCorrectionWorkflow(input);
  const correctedTasks = first.descriptors.map((task, index) => ({ ...task, task_id: `new-${index}`, status: "planned" }));
  const oldTasks = input.tasks.map(task => ({ ...task, status: "superseded", closed_reason: "clinical_form_correction" }));
  const reverse = { ...input, before: input.after, after: input.before, tasks: [...oldTasks, ...correctedTasks] };
  const back = planClinicalCorrectionWorkflow(reverse); assert.equal(back.descriptors.length, 0); assert.equal(back.restored.length, oldTasks.length); assert.equal(back.withdrawn.length, correctedTasks.length);
  const repeated = planClinicalCorrectionWorkflow({ ...input, before: input.after, tasks: correctedTasks }); assert.deepEqual(repeated.descriptors, []); assert.deepEqual(repeated.withdrawn, []);
  const independent = { ...oldTasks[0], closed_reason: "refused" }; reverse.tasks[0] = independent; const guarded = planClinicalCorrectionWorkflow(reverse); assert.ok(!guarded.restored.some(task => task.task.task_id === input.tasks[0].task_id));
});
test("ultrasound availability corrections affect only unfinished UF tasks", () => {
  const input = fixture(); input.after = { ...input.before, pef_any_time_during_pregnancy_ultrasound: 2 }; input.tasks = scheduled(input); input.tasks.push({ ...input.tasks[0], task_id:"legacy-uf",task_key:"legacy-uf",task_type:"UF",form_code:"UF" });
  const plan = planClinicalCorrectionWorkflow(input); assert.equal(plan.descriptors.length, 0); assert.equal(plan.withdrawn.length, 1); assert.equal(plan.withdrawn[0].form_code, "UF");
});
test("PEF negative confirmation withdraws pregnancy work and returns canonical PSF work", () => {
  const input = fixture(); input.after = { ...input.before, pef_on_spot_upt_result: 2 }; input.tasks = scheduled(input);
  const plan = planClinicalCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.equal(plan.withdrawn.length, input.tasks.length); assert.ok(plan.descriptors.length > 0 && plan.descriptors.every(task => task.form_code === "PSF")); assert.equal(plan.pregnancyPatch.pregnancy_status, "closed");
});
test("PFF outcome corrections create canonical POF work and withdraw only unfinished pregnancy work", () => {
  const input = fixture(); input.source = { ...input.source, form_code: "PFF", form_response_id: "pff", subject_id: pregnancy, task_id: "current" }; input.before = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1 }; input.after = { ...input.before, pff_pregnancy_status: 2 }; input.tasks = scheduled(input);
  const plan = planClinicalCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.descriptors.map(task => task.task_key), canonical(input, input.after, "PFF").map(task => task.task_key)); assert.ok(plan.withdrawn.every(task => task.form_code === "PFF")); assert.equal(plan.pregnancyPatch.outcome_recorded_date, "2026-11-28");
});
test("PFF reversal restores the enrollment schedule while preserving completed round and outcome history", () => {
  const input = fixture(); input.tasks = scheduled(input).map(task => ({ ...task, status: "superseded", closed_reason: "pregnancy_outcome_reported" })); input.source = { ...input.source, form_code: "PFF", form_response_id: "pff", subject_id: pregnancy, task_id: "current" }; input.before = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 2, pff_vital_migration_status_woman: 1 }; input.after = { ...input.before, pff_pregnancy_status: 1 };
  input.effectiveResponses = [{ ...input.source, form_code: "PEF", form_response_id: "pef", subject_id: woman, answers_json: { pef_enrollment_date: "2026-05-12", pef_any_time_during_pregnancy_ultrasound: 1 } }];
  const plan = planClinicalCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.ok(plan.restored.length > 0); assert.equal(plan.pregnancyPatch.outcome_recorded_date, null);
  input.responses = [{ form_code: "POF", household_id: hh, subject_id: pregnancy }]; input.effectiveResponses.push(input.responses[0]); assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /Later accepted/);
});
test("PFF date alone does not reset future PFF anchors and death changes demand longitudinal review", () => {
  const input = fixture(); input.source = { ...input.source, form_code: "PFF", form_response_id: "pff", subject_id: pregnancy }; input.before = { pff_visit_date: "2026-11-27", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1 }; input.after = { ...input.before, pff_visit_date: "2026-11-28" }; input.tasks = scheduled(input);
  const plan = planClinicalCorrectionWorkflow(input); assert.deepEqual(plan.descriptors, []); assert.deepEqual(plan.withdrawn, []);
  input.after.pff_vital_migration_status_woman = 2; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /death-status/);
});
test("BWQ date and pregnancy corrections use the canonical PEF/PSF plan and stable detected pregnancy identity", () => {
  const input = fixture(); input.source = { ...input.source, form_code: "WQ", form_response_id: "wq" }; input.pregnancy = undefined; input.before = { wq_interview_date: "2026-05-12", wq_pregnant: 2 }; input.after = { wq_interview_date: "2026-11-28", wq_pregnant: 1 }; input.woman!.tracking_status = "not_pregnant";
  const plan = planClinicalCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.ok(plan.descriptors.some(task => task.form_code === "PEF")); assert.ok(plan.descriptors.some(task => task.form_code === "PSF")); assert.equal(plan.newPregnancy?.detected_date, "2026-11-28"); assert.ok(plan.descriptors.find(task => task.form_code === "PEF")?.pregnancy_id);
  input.responses = [{ household_id: hh, subject_id: woman, form_code: "PEF" }]; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /Later accepted clinical/);
});
test("BWQ pregnancy-only edits retain the mature member workflow and later BWQ dates need review", () => {
  const input = fixture(); input.source = { ...input.source, form_code: "WQ", form_response_id: "wq" }; input.before = { wq_interview_date: "2026-05-12", wq_pregnant: 2 }; input.after = { ...input.before, wq_pregnant: 98 };
  assert.deepEqual(planClinicalCorrectionWorkflow(input).handledFields, []);
  input.after.wq_interview_date = "2026-11-28"; input.responses = [{ form_response_id: "later", form_code: "WQ", household_id: hh, subject_id: woman, created_offline_at: "2026-11-29T09:00Z" }];
  assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /later accepted BWQ/);
});
test("same-woman prior pregnancy evidence does not block a different current pregnancy and active parallel tracks require review", () => {
  const input = fixture(); input.tasks = scheduled(input); input.pregnancies = [input.pregnancy!, { pregnancy_id: "old-pregnancy", pregnancy_status: "closed", pregnancy_sequence: 1 }];
  input.responses = [{ household_id: hh, subject_id: woman, form_code: "POF", answers_json: { pof_pregnancy_id: "old-pregnancy" } }];
  assert.deepEqual(planClinicalCorrectionWorkflow(input).warnings, []);
  input.pregnancies[1].pregnancy_status = "active"; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /Another active pregnancy/);
});
test("task-key drafts and completed semantic duplicate work are preserved without keeping an open duplicate", () => {
  const input = fixture(); input.tasks = scheduled(input);
  input.drafts = [{ task_key: input.tasks[0].task_key, draft_status: "active" }]; assert.match(planClinicalCorrectionWorkflow(input).warnings.join(" "), /active saved draft/);
  input.drafts = []; const done = input.tasks[0]; done.status = "completed";
  const replacement = canonical(input,input.after).find(task => task.protocol_visit_label === done.protocol_visit_label)!;
  input.tasks.push({ ...replacement, task_id: "duplicate-open", status: "planned" });
  const plan = planClinicalCorrectionWorkflow(input); assert.ok(plan.withdrawn.some(task => task.task_id === "duplicate-open")); assert.ok(!plan.withdrawn.includes(done));
});


test("BWQ age-only correction to45 withdraws unfinished PSF without creating PEF", () => {
  const input = fixture(); input.source = {...input.source, form_code: "WQ", form_response_id: "wq", subject_id: woman};
  input.pregnancy = undefined; input.woman!.tracking_status = "not_pregnant";
  input.before = {wq_interview_date: "2026-11-28", wq_pregnant: 2, wq_age_last_birthday: 44};
  input.after = {...input.before, wq_age_last_birthday: 45};
  input.tasks = [{task_id: "psf-age", household_id: hh, subject_id: woman, woman_id: woman, subject_type: "woman", form_code: "PSF", task_type: "PSF", status: "planned", task_key: "psf-age"}];
  const plan = planClinicalCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []);
  assert.deepEqual(plan.descriptors, []);
  assert.deepEqual(plan.withdrawn.map(task => task.task_id), ["psf-age"]);
  assert.ok(plan.handledFields.includes("wq_age_last_birthday"));
});
