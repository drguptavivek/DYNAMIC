import assert from "node:assert/strict";
import test from "node:test";
import { generatePregnancySurveillanceTaskDescriptors } from "@dynamic/event-core";
import type { ClinicalWorkflowInput } from "./clinicalCorrectionWorkflow";
import { planPsfUfCorrectionWorkflow, resolveUfEddAnswer } from "./psfUfCorrectionWorkflow";
import { getPreparedFormJson } from "../lib/formCatalog";

function fixture(): ClinicalWorkflowInput {
  const household = "2-11-0001-01", woman = `${household}-02`;
  const tasks = generatePregnancySurveillanceTaskDescriptors({ household_id: household, woman_id: woman, eligibility_date: "2026-01-01", source_event_id: "wq" }).map((task, index) => ({ ...task, task_id: `psf-${index}`, status: "planned" }));
  return { source: { form_response_id: "psf", form_code: "PSF", subject_id: woman, household_id: household, site_id: 2, locality_code: "11", task_id: "psf-0", created_offline_at: "2026-03-01T09:00Z" },
    before: { psf_interview_date: "2026-03-01", psf_pregnant_now: 2, psf_current_marital_status: 1 }, after: { psf_interview_date: "2026-03-01", psf_pregnant_now: 1, psf_current_marital_status: 1 },
    household: { household_id: household, baseline_enrollment_status: "enrolled" }, member: { household_member_id: woman, member_status: "active" }, woman: { woman_id: woman }, tasks, responses: [], drafts: [], pregnancies: [] };
}

test("PSF positive correction creates deterministic PEF and withdraws only this woman's unfinished PSF", () => {
  const input = fixture(); input.tasks.push({ ...input.tasks[1], task_id: "other", woman_id: "other-woman", subject_id: "other-woman" });
  const original = structuredClone(input), plan = planPsfUfCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.descriptors.length, 1); assert.equal(plan.descriptors[0].form_code, "PEF"); assert.ok(plan.newPregnancy?.pregnancy_id);
  assert.equal(plan.descriptors[0].pregnancy_id, plan.newPregnancy!.pregnancy_id);
  assert.ok(!plan.withdrawn.some(task => ["psf-0", "other"].includes(task.task_id))); assert.deepEqual(input, original);
  input.pregnancy = plan.newPregnancy; input.pregnancies = [plan.newPregnancy!];
  input.tasks = [...input.tasks.map(task => plan.withdrawn.includes(task) ? { ...task, status: "superseded", closed_reason: "clinical_form_correction" } : task), ...plan.descriptors.map(task => ({ ...task, task_id: "pef", status: "planned" }))];
  const repeat = planPsfUfCorrectionWorkflow(input); assert.deepEqual(repeat.descriptors, []); assert.deepEqual(repeat.withdrawn, []);
});

test("PSF stop includes started tasks/drafts, protects completed/child/other-woman evidence", () => {
  const input = fixture(); input.after = { ...input.before, psf_current_marital_status: 3 };
  input.tasks[1].status = "in_progress";
  input.tasks.push({ ...input.tasks[2], task_id: "completed", status: "completed" }, { ...input.tasks[2], task_id: "child", child_id: "baby" });
  input.drafts = [{ task_id: input.tasks[1].task_id, draft_status: "active" }];
  const plan = planPsfUfCorrectionWorkflow(input);
  assert.ok(plan.withdrawn.some(task => task.task_id === input.tasks[1].task_id)); assert.ok(!plan.withdrawn.some(task => ["completed", "child", "psf-0"].includes(task.task_id)));
  assert.match(plan.warnings.join(" "), /active saved draft/); assert.equal(plan.womanPatch.tracking_status, "not_tracked");
});

test("reversing PSF stop restores canonical series without reopening independently closed or completed tasks", () => {
  const input = fixture(); input.before = { ...input.before, psf_current_marital_status: 3 }; input.after = { ...input.before, psf_current_marital_status: 1 };
  input.tasks = input.tasks.map(task => ({ ...task, status: "cancelled", closed_reason: "psf_tracking_stopped:marital_status" }));
  input.tasks[1].closed_reason = "refused"; input.tasks[2].status = "completed";
  const plan = planPsfUfCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.ok(plan.restored.length > 0); assert.ok(!plan.restored.some(item => ["psf-0", input.tasks[1].task_id, input.tasks[2].task_id].includes(item.task.task_id)));
  assert.equal(plan.womanPatch.tracking_status, "not_pregnant");
});

test("PSF pregnancy reversal closes only detection owned by this response and requires review for later evidence/conflicts", () => {
  const input = fixture(); input.before = { ...input.after }; input.after = { ...input.before, psf_pregnant_now: 2 };
  input.pregnancy = { pregnancy_id: "pregnancy", woman_id: input.woman!.woman_id, household_id: input.household.household_id, source_event_id: "psf", pregnancy_status: "active" }; input.pregnancies = [input.pregnancy];
  input.tasks.push({ task_id: "pef", form_code: "PEF", household_id: input.household.household_id, pregnancy_id: "pregnancy", status: "planned" });
  let plan = planPsfUfCorrectionWorkflow(input); assert.equal(plan.pregnancyPatch.pregnancy_status, "closed"); assert.ok(plan.withdrawn.some(task => task.task_id === "pef"));
  input.pregnancy.source_event_id = "another-psf"; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /not an unstarted track/);
  input.responses = [{ form_response_id: "later", form_code: "PEF", household_id: input.household.household_id, subject_id: "pregnancy", created_at: "2026-03-02T00:00Z" }]; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /Later accepted/);
  input.after = { ...input.after, psf_pregnant_now: 1, psf_last_menstrual_period: 993 }; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /Conflict in the answers/);
});

test("UF EDD corrections update only typed EDD, guard identity and later same-pregnancy ultrasound", () => {
  const definition = getPreparedFormJson("UF");
  assert.ok(definition);
  const names = (value: any): string[] => value && typeof value === "object" ? [typeof value.name === "string" ? value.name : "", ...Object.values(value).flatMap(names)] : [];
  assert.ok(names(definition).includes("uf_edd_by_ultrasound"));
  assert.ok(!names(definition).includes("uf_edd"), "legacy alias must not be presented as an editable questionnaire field");
  const input = fixture(); input.source = { ...input.source, form_code: "UF", subject_id: "pregnancy" }; input.before = { uf_edd_by_ultrasound: "2026-10-01" }; input.after = { uf_edd_by_ultrasound: "2026-10-10" };
  input.pregnancy = { pregnancy_id: "pregnancy", woman_id: input.woman!.woman_id, household_id: input.household.household_id }; input.pregnancies = [input.pregnancy];
  const plan = planPsfUfCorrectionWorkflow(input); assert.deepEqual(plan.pregnancyPatch, { edd_date: "2026-10-10" }); assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.descriptors, []); assert.deepEqual(plan.withdrawn, []);
  input.responses = [{ form_response_id: "later", form_code: "UF", household_id: input.household.household_id, subject_id: "pregnancy", created_at: "2026-03-02T00:00Z" }]; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /later accepted ultrasound/);
  input.source.subject_id = "another-pregnancy"; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /unambiguous pregnancy/);
  input.after.uf_edd_by_ultrasound = "invalid"; assert.match(planPsfUfCorrectionWorkflow(input).warnings.join(" "), /valid ultrasound EDD/);
});

test("UF canonical EDD overrides legacy alias, explicit clearing never revives the old value", () => {
  assert.equal(resolveUfEddAnswer({ uf_edd: "2026-10-01" }), "2026-10-01");
  assert.equal(resolveUfEddAnswer({ uf_edd: "2026-10-01", uf_edd_by_ultrasound: "2026-10-10" }), "2026-10-10");
  for (const cleared of [null, ""]) assert.equal(resolveUfEddAnswer({ uf_edd: "2026-10-01", uf_edd_by_ultrasound: cleared }), cleared);
  const input = fixture(); input.source = { ...input.source, form_code: "UF", subject_id: "pregnancy" };
  input.pregnancy = { pregnancy_id: "pregnancy", woman_id: input.woman!.woman_id, household_id: input.household.household_id }; input.pregnancies = [input.pregnancy];
  input.before = { uf_edd: "2026-10-01" }; input.after = { ...input.before, uf_edd_by_ultrasound: "2026-10-10" };
  assert.deepEqual(planPsfUfCorrectionWorkflow(input).pregnancyPatch, { edd_date: "2026-10-10" });
  input.before = { ...input.after }; input.after = { ...input.before, uf_edd_by_ultrasound: null };
  assert.deepEqual(planPsfUfCorrectionWorkflow(input).pregnancyPatch, { edd_date: null });
});
