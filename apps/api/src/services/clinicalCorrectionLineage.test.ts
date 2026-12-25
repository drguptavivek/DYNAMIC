import assert from "node:assert/strict";
import test from "node:test";
import { belongsToCorrectionMember, correctionPregnancy } from "./clinicalCorrectionLineage";

const household = { household_id: "2-11-0001-01", site_id: 2, locality_code: "11" };
const context = { household, personIds: ["woman"], pregnancies: [{ pregnancy_id: "p1" }, { pregnancy_id: "p2" }],
  children: [{ child_id: "c1", pregnancy_id: "p1" }, { child_id: "c2", pregnancy_id: "p2" }],
  tasks: [{ task_id: "t", ...household, subject_id: "c1", child_id: "c1", pregnancy_id: "p1", woman_id: "woman" }] };
const source = (changes = {}) => ({ ...household, form_code: "BAF", subject_id: "c1", task_id: "t", answers_json: {}, ...changes });
test("household, woman, pregnancy and child forms have explicit correction lineage", () => {
  assert.equal(belongsToCorrectionMember(source(), context), true);
  assert.equal(belongsToCorrectionMember(source({ form_code: "HRF", subject_id: household.household_id, task_id: undefined }), context), true);
  assert.equal(belongsToCorrectionMember(source({ subject_id: "other-child" }), context), false);
  assert.equal(belongsToCorrectionMember(source({ site_id: 1 }), context), false);
  assert.equal(belongsToCorrectionMember(source({ response_status: "duplicate" }), context), false);
});
test("typed IDs and contradictory task lineage cannot be forged", () => {
  assert.equal(belongsToCorrectionMember(source({ answers_json: { baf_pregnancy_id: "woman" } }), context), false);
  assert.equal(belongsToCorrectionMember(source({ answers_json: { baf_pregnancy_id: "p2" } }), context), false);
  assert.equal(belongsToCorrectionMember(source({ subject_id: "c2" }), context), false);
  assert.equal(belongsToCorrectionMember(source(), { ...context, tasks: [{ ...context.tasks[0], woman_id: "other" }] }), false);
});
test("child tasks resolve the exact pregnancy rather than another active maternal track", () => {
  assert.equal(correctionPregnancy(source(), {}, context.pregnancies, context.children, context.tasks, [])?.pregnancy_id, "p1");
  assert.equal(correctionPregnancy(source({ subject_id: "woman", task_id: undefined, form_code: "PEF" }), {}, context.pregnancies, context.children, [], []), undefined);
});
test("applied PEF and PFF bindings resolve the woman's displayed rank without mixing pregnancies", () => {
  for (const [form_code, event_type] of [["PEF", "pregnancy_enrolled"], ["PFF", "pregnancy_followup_completed"]]) {
    const answers_json = { [`${form_code.toLowerCase()}_pregnancy_id`]: "woman-1" };
    const form = source({ form_code, form_response_id: "response", subject_id: form_code === "PEF" ? "woman" : "p1", answers_json });
    const task = { ...household, task_id: "t", form_code, subject_id: "p1", subject_type: "pregnancy", pregnancy_id: "p1", woman_id: "woman" };
    const event = { ...household, form_response_id: "response", event_type, subject_id: "p1", subject_type: "pregnancy", apply_status: "applied" };
    const scoped = { ...context, tasks: [task], events: [event] };
    assert.ok(belongsToCorrectionMember(form, scoped));
    assert.equal(correctionPregnancy(form, answers_json, [...context.pregnancies, { pregnancy_id: "woman-1" }], [], [task], [event])?.pregnancy_id, "p1");
    for (const change of [{ site_id: 3 }, { household_id: "elsewhere" }, { locality_code: "12" }, { apply_status: "held_duplicate" }, { form_response_id: "different" }, { subject_id: "p2" }]) {
      assert.equal(belongsToCorrectionMember(form, { ...scoped, events: [{ ...event, ...change }] }), false);
    }
    assert.equal(belongsToCorrectionMember(form, { ...scoped, events: [event, { ...event, subject_id: "p2" }] }), false);
    assert.equal(belongsToCorrectionMember({ ...form, answers_json: { [`${form_code.toLowerCase()}_pregnancy_id`]: "other-1" } }, scoped), false);
    assert.equal(belongsToCorrectionMember(form, { ...scoped, tasks: [{ ...task, pregnancy_id: "p2" }] }), false);
  }
});
