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
