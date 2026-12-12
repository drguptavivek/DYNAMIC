import assert from "node:assert/strict";
import test from "node:test";
import { promoteFormSubmission } from "@dynamic/event-core";
import { getPreparedFormJson } from "../lib/formCatalog";
import { OUTCOME_CHILD_CORRECTION_FIELDS, planOutcomeChildCorrectionWorkflow, type OutcomeChildCorrectionInput } from "./outcomeChildCorrectionWorkflow";

const household = "2-39-0001-01", woman = `${household}-02`, pregnancy = `${woman}-P1`, childId = `${pregnancy}-B1`;
function fixture(code = "BAF"): OutcomeChildCorrectionInput {
  return {
    source: { form_response_id: "source", form_code: code, task_id: "source-task", household_id: household, subject_id: code === "POF" || code === "BAF" ? pregnancy : childId, created_offline_at: "2026-11-25T09:00:00.000Z" },
    before: { baf_birth_date: "2026-11-20", baf_child_vital_status: 1, baf_vital_status_infant_birth: 1 },
    after: { baf_birth_date: "2026-11-21", baf_child_vital_status: 1, baf_vital_status_infant_birth: 1 },
    household: { household_id: household, site_id: 2, locality_code: "39" }, member: { household_member_id: woman }, woman: { woman_id: woman },
    pregnancy: { pregnancy_id: pregnancy, woman_id: woman, household_id: household },
    children: [{ child_id: childId, birth_id: "immutable-birth-id", pregnancy_id: pregnancy, woman_id: woman, household_id: household, site_id: 2, birth_rank: 1, birth_date: "2026-11-20", birth_status: "live_birth", live_birth_status: true, current_vital_status: "alive" }],
    outcomes: [{ pregnancy_outcome_id: "outcome", pregnancy_id: pregnancy, source_form_response_id: "source" }],
    tasks: [{ task_id: "source-task", task_type: "BAF", pregnancy_id: pregnancy, household_id: household, subject_type: "pregnancy", subject_id: pregnancy, protocol_visit_label: "BAF-birth-1" }], responses: [],
  };
}
function childTask(form: string, id = `${form}-task`, child = childId) {
  return { task_id: id, household_id: household, subject_type: "child", subject_id: child, child_id: child, task_type: form, pregnancy_id: pregnancy, status: "planned" };
}

test("every current outcome/child driver is present in its actual prepared production questionnaire", () => {
  function names(value: unknown, found = new Set<string>()): Set<string> {
    if (Array.isArray(value)) value.forEach(item => names(item, found));
    else if (value && typeof value === "object") {
      const row = value as Record<string, unknown>;
      if (typeof row.name === "string") found.add(row.name);
      Object.values(row).forEach(item => names(item, found));
    }
    return found;
  }
  for (const [code, fields] of Object.entries(OUTCOME_CHILD_CORRECTION_FIELDS)) {
    const definition = getPreparedFormJson(code); assert.ok(definition, code);
    const actual = names(definition);
    for (const field of fields) assert.ok(actual.has(field), `${code} driver ${field} must be a real prepared question`);
  }
});

test("every nonworkflow outcome/child answer remains editable without requiring lineage or creating tasks", () => {
  for (const form of ["POF", "BAF", "SBF", "NFF", "CDF"]) {
    const input = fixture(form); input.before = { note: "mistake" }; input.after = { note: "verified" }; input.pregnancy = undefined;
    const plan = planOutcomeChildCorrectionWorkflow(input);
    assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.handledFields, []); assert.deepEqual(plan.desired, []);
  }
});
test("BAF date correction preserves child identity and uses its birth-ranked task instead of siblings", () => {
  const input = fixture(); input.tasks.push(childTask("NFF"), childTask("NFF", "sibling", `${pregnancy}-B2`));
  input.children!.push({ ...input.children![0], child_id: `${pregnancy}-B2`, birth_rank: 2 });
  const snapshot = structuredClone(input), plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.childPatches[0].child_id, childId);
  assert.equal(plan.childPatches[0].patch.birth_date, "2026-11-21");
  assert.deepEqual(plan.managed.map(task => task.task_id), ["NFF-task"]);
  assert.ok(plan.desired.length); assert.ok(plan.desired.every(task => task.child_id === childId && task.anchor_date === "2026-11-21"));
  assert.deepEqual(input, snapshot);
});
test("BAF numeric projection fields do not regenerate schedules", () => {
  const input = fixture(); input.before = { baf_child_sex: 1, baf_weight_birth_grams: 2400 }; input.after = { baf_child_sex: 2, baf_weight_birth_grams: 2600 };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.childPatches, [{ child_id: childId, patch: { sex: 2, birth_weight_grams: 2600 } }]);
  assert.deepEqual(plan.desired, []); assert.deepEqual(plan.managed, []);
});
test("BAF death selects CDF/VA and withdraws only this child's unfinished newborn pathway", () => {
  const input = fixture(); input.after = { ...input.before, baf_child_vital_status: 2, baf_death_date: "2026-11-24" }; input.tasks.push(childTask("NFF"), childTask("NFF", "sibling", "other-child"));
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.desired.map(task => task.form_code).sort(), ["CDF", "VA"]);
  assert.deepEqual(plan.managed.map(task => task.task_id), ["NFF-task"]);
  assert.equal(plan.childPatches[0].patch.current_vital_status, "deceased");
});
test("stillbirth classification chooses SBF/VA without creating live newborn tasks", () => {
  const input = fixture(); input.after = { ...input.before, baf_child_vital_status: 2, baf_vital_status_infant_birth: 2 };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.desired.map(task => task.form_code).sort(), ["SBF", "VA"]);
  assert.equal(plan.childPatches[0].patch.birth_status, "stillbirth"); assert.equal(plan.childPatches[0].patch.death_date, null);
});
test("ambiguous birth rank or incompatible later accepted child history requires review", () => {
  const input = fixture(); input.children!.push({ ...input.children![0], child_id: "duplicate-child" });
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /exactly one child/);
  input.children!.pop(); input.after = { ...input.before, baf_child_vital_status: 2, baf_death_date: "2026-11-24" };
  input.responses = [{ form_response_id: "later", form_code: "NFF", household_id: household, subject_id: childId, answers_json: {} }];
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /Later accepted child/);
});
test("cleared or invalid BAF workflow dates cannot silently fall back to the old typed projection", () => {
  const input = fixture(); input.after.baf_birth_date = "";
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /valid BAF birth date/);
  input.after = { ...input.before, baf_child_vital_status: 2, baf_death_date: "" };
  input.before.baf_death_date = "2026-11-24"; input.children![0].death_date = "2026-11-24";
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /valid child death date/);
});
test("a real BAF dead-status correction without verified death date requires review instead of inferring interview date", () => {
  const input = fixture(); input.after = { ...input.before, baf_child_vital_status: 2, baf_interview_date: "2026-11-24" };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.match(plan.warnings.join(" "), /valid child death date/); assert.deepEqual(plan.desired, []);
});
test("NFF alive interview-date corrections do not move birth-anchored schedules", () => {
  const input = fixture("NFF"); input.before = { nff_child_vital_status: 1, nff_interview_date: "2026-11-24" }; input.after = { ...input.before, nff_interview_date: "2026-11-25" };
  const plan = planOutcomeChildCorrectionWorkflow(input); assert.deepEqual(plan.desired, []); assert.deepEqual(plan.managed, []); assert.deepEqual(plan.childPatches, []);
});
test("newborn death cannot be corrected to a date before that child's birth", () => {
  const input = fixture("NFF"); input.before = { nff_child_vital_status: 1, nff_interview_date: "2026-11-24" }; input.after = { nff_child_vital_status: 2, nff_interview_date: "2026-11-19" };
  const plan = planOutcomeChildCorrectionWorkflow(input); assert.match(plan.warnings.join(" "), /before this child's birth/); assert.deepEqual(plan.desired, []);
});
test("NFF death reversal restores canonical newborn work and withdraws death work for the same individual", () => {
  const input = fixture("NFF"); input.children![0].current_vital_status = "dead"; input.children![0].death_date = "2026-11-24";
  input.before = { nff_child_vital_status: 2, nff_interview_date: "2026-11-24" }; input.after = { ...input.before, nff_child_vital_status: 1 };
  input.tasks.push(childTask("CDF"), childTask("VA"), childTask("VA", "sibling", "sibling"));
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.ok(plan.desired.every(task => task.form_code === "NFF")); assert.ok(plan.desired.length);
  assert.deepEqual(plan.managed.map(task => task.task_id), ["CDF-task", "VA-task"]); assert.equal(plan.childPatches[0].patch.death_date, null);
});
test("current NFF vital-status answer takes priority over a retained legacy dead alias", () => {
  const input = fixture("NFF"); input.before = { nff_child_vital_status: 2, nff_vital_status: "dead", nff_interview_date: "2026-11-24" };
  input.after = { ...input.before, nff_child_vital_status: 1 };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.childPatches[0].patch.current_vital_status, "alive");
  input.after.nff_child_vital_status = "";
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /known newborn vital status/);
});
test("NFF death date correction and CDF death date correction preserve completed source and only replan appropriate descendants", () => {
  for (const form of ["NFF", "CDF"]) {
    const input = fixture(form); input.children![0].current_vital_status = "dead"; input.children![0].death_date = "2026-11-23";
    input.before = form === "NFF" ? { nff_child_vital_status: 2, nff_interview_date: "2026-11-23" } : { cdf_death_date: "2026-11-23" };
    input.after = form === "NFF" ? { ...input.before, nff_interview_date: "2026-11-24" } : { cdf_death_date: "2026-11-24" };
    input.tasks.push(childTask("CDF"), childTask("VA"));
    const plan = planOutcomeChildCorrectionWorkflow(input);
    assert.deepEqual(plan.warnings, []); assert.equal(plan.childPatches[0].patch.death_date, "2026-11-24");
    assert.deepEqual(plan.desired.map(task => task.form_code).sort(), form === "CDF" ? ["VA"] : ["CDF", "VA"]);
    if (form === "CDF") assert.deepEqual(plan.managed.map(task => task.task_id), ["VA-task"]);
  }
});
function pof() {
  const input = fixture("POF");
  input.before = { pof_delivery_date: "2026-11-20", pof_number_live_born_infants_fill_one_birth_assessment: 1, pof_number_miscarriages_stillbirths_fill_one_birth_assessment_form: 0 };
  input.after = { ...input.before, pof_delivery_date: "2026-11-21" };
  return input;
}
test("POF corrected delivery date updates outcome and unused child date with canonical BAF/PSF work", () => {
  const input = pof(), plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.outcomePatch?.patch.outcome_date, "2026-11-21");
  assert.equal(plan.childPatches[0].child_id, childId); assert.equal(plan.childPatches[0].patch.birth_date, "2026-11-21");
  assert.ok(plan.desired.some(task => task.form_code === "BAF")); assert.ok(plan.desired.some(task => task.form_code === "PSF"));
});
test("POF added birth keeps existing IDs and creates a deterministic next child identity", () => {
  const input = pof(); input.after = { ...input.before, pof_number_live_born_infants_fill_one_birth_assessment: 2 };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []); assert.equal(plan.newChildren.length, 1); assert.equal(plan.newChildren[0].child_id, `${pregnancy}-B2`);
  assert.equal(plan.desired.filter(task => task.form_code === "BAF").length, 2); assert.equal(input.children![0].birth_id, "immutable-birth-id");
});
test("POF count keys match the production questionnaire trigger exactly for mixed live births and fetal losses", () => {
  const input = pof(); input.after = { ...input.before, pof_number_live_born_infants_fill_one_birth_assessment: 2, pof_number_miscarriages_stillbirths_fill_one_birth_assessment_form: 1 };
  const plan = planOutcomeChildCorrectionWorkflow(input);
  const canonical = promoteFormSubmission({ form_code: "POF", event_id: input.source.form_response_id, site_id: 2, locality_code: "39", household_id: household, subject_id: pregnancy,
    recorded_at: input.source.created_offline_at, answers_json: input.after, context: { pregnancy_id: pregnancy, woman_id: woman } })!;
  assert.deepEqual(plan.desired.filter(task => task.form_code === "BAF"), canonical.task_descriptors);
  assert.equal(plan.newChildren.length, 2); assert.equal(plan.newChildren[1].birth_status, "stillbirth"); assert.equal(plan.newChildren[1].birth_rank, 3);
});
test("POF may reclassify an unused rank but cannot reinterpret accepted child history", () => {
  const input = pof(); input.after = { ...input.before, pof_number_live_born_infants_fill_one_birth_assessment: 0, pof_number_miscarriages_stillbirths_fill_one_birth_assessment_form: 1 };
  let plan = planOutcomeChildCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.equal(plan.childPatches[0].patch.birth_status, "stillbirth");
  input.responses = [{ form_response_id: "accepted-baf", form_code: "BAF", household_id: household, task_id: "source-task", subject_id: pregnancy, answers_json: { baf_birth_date: "2026-11-20" } }];
  plan = planOutcomeChildCorrectionWorkflow(input); assert.match(plan.warnings.join(" "), /accepted child work/);
});
test("POF cannot remove a stable child record or silently pick among outcome rows", () => {
  const input = pof(); input.after = { ...input.before, pof_number_live_born_infants_fill_one_birth_assessment: 0 };
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /stable child record/);
  input.outcomes!.push({ ...input.outcomes![0], pregnancy_outcome_id: "duplicate" });
  assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /exactly one saved pregnancy outcome/);
});
test("an earlier POF cannot reopen surveillance after later accepted same-woman tracking work or timestamp ties", () => {
  for (const form of ["PSF", "PEF", "PFF"]) for (const at of ["2026-11-26T09:00:00.000Z", "2026-11-25T09:00:00.000Z"]) {
    const input = pof();
    input.responses.push({ form_response_id: "later", form_code: form, household_id: household, subject_id: woman, created_offline_at: at, answers_json: {} });
    const plan = planOutcomeChildCorrectionWorkflow(input);
    assert.match(plan.warnings.join(" "), /Later accepted surveillance or pregnancy work/);
    assert.deepEqual(plan.womanPatch, {}); assert.deepEqual(plan.desired, []); assert.deepEqual(plan.managed, []);
  }
});
test("POF preserves another woman's surveillance history and allows ordinary edits despite later own tracking", () => {
  const input = pof(); input.responses.push({ form_response_id: "other", form_code: "PSF", household_id: household, subject_id: "other-woman", created_offline_at: "2026-12-01", answers_json: {} });
  assert.deepEqual(planOutcomeChildCorrectionWorkflow(input).warnings, []);
  input.responses[0].subject_id = woman; input.after = { ...input.before, note: "verified" };
  const plan = planOutcomeChildCorrectionWorkflow(input); assert.deepEqual(plan.warnings, []); assert.deepEqual(plan.desired, []); assert.deepEqual(plan.womanPatch, {});
});
test("POF cannot overwrite terminal tracking, another active pregnancy or a newer closed pregnancy", () => {
  for (const womanPatch of [{ tracking_status: "not_tracked" }, { tracking_status: "terminated" }, { current_eligibility_status: "not_eligible" }]) {
    const input = pof(); Object.assign(input.woman!, womanPatch);
    const plan = planOutcomeChildCorrectionWorkflow(input); assert.match(plan.warnings.join(" "), /stopped or ineligible/); assert.deepEqual(plan.womanPatch, {}); assert.deepEqual(plan.desired, []);
  }
  for (const next of [{ pregnancy_status: "active" }, { pregnancy_status: "closed", detected_date: "2026-12-01" }]) {
    const input = pof(); input.pregnancies = [input.pregnancy!, { ...input.pregnancy, pregnancy_id: "next-pregnancy", ...next }];
    const plan = planOutcomeChildCorrectionWorkflow(input); assert.match(plan.warnings.join(" "), /Another active pregnancy|newer pregnancy record/); assert.deepEqual(plan.desired, []); assert.deepEqual(plan.womanPatch, {});
  }
});
test("an older BAF birth-date change cannot overwrite newer or tied accepted assessment, but matching the current date is safe", () => {
  for (const at of ["2026-11-26T09:00:00.000Z", "2026-11-25T09:00:00.000Z"]) {
    const input = fixture(); input.children![0].birth_date = "2026-11-22";
    input.responses.push({ form_response_id: "later-baf", form_code: "BAF", household_id: household, subject_id: childId, created_offline_at: at, answers_json: { baf_birth_date: "2026-11-22" } });
    assert.match(planOutcomeChildCorrectionWorkflow(input).warnings.join(" "), /later accepted BAF/);
    input.after.baf_birth_date = "2026-11-22";
    assert.deepEqual(planOutcomeChildCorrectionWorkflow(input).warnings, []);
  }
});
test("wrong pregnancy/woman/household lineage never targets sibling or other woman's work", () => {
  for (const key of ["woman_id", "household_id"]) {
    const input = fixture(); input.pregnancy![key] = "another";
    const plan = planOutcomeChildCorrectionWorkflow(input); assert.deepEqual(plan.managed, []); assert.deepEqual(plan.childPatches, []); assert.ok(plan.warnings.length);
  }
});

test("BAF death aliases do not turn an ordinary date correction into a false status reversal", () => {
  const input = fixture();
  input.before.baf_child_vital_status = 2; input.after.baf_child_vital_status = 2;
  input.children![0].current_vital_status = "dead"; input.children![0].death_date = "2026-11-24";
  input.responses.push({ ...input.source, form_response_id: "cdf-later", form_code: "CDF", subject_id: input.children![0].child_id, subject_type: "child" });
  const plan = planOutcomeChildCorrectionWorkflow(input);
  assert.deepEqual(plan.warnings, []);
  assert.equal(plan.childPatches[0].patch.death_date, "2026-11-24");
});
