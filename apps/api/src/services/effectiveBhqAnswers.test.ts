import assert from "node:assert/strict";
import test from "node:test";
import { applyBhqAnswerCorrections, getEffectiveBhqAnswersForResponses } from "./effectiveBhqAnswers";
import { runWithDb } from "../lib/dbContext";
import { db } from "../db";

const source = {
  form_response_id: "bhq", form_code: "HHQ", household_id: "2-10-0001-01",
  answers_json: { hhq_household_head_name: "Original", hhq_household_members: [
    { member_individual_id: "2-10-0001-01-01", member_line_number: "01", member_name: "Original", member_sex: 1, member_age_years: 17, member_marital_status: 1 },
  ] },
};
const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T00:00:00Z`);
function correction(field: string, value: unknown, day = 1) {
  return { correction_event_id: `${day}-${field}`, subject_type: "form_response", subject_id: "bhq", field_name: field,
    new_value: JSON.stringify(value), reason_code: "bhq_form_correction", source_reference: "form_responses:bhq", corrected_at: at(day) };
}
function memberCorrection(field: string, value: number, day = 2) {
  return { ...correction(field, value, day), subject_type: "member", subject_id: "2-10-0001-01-01", reason_code: "member_workflow_correction", new_value: String(value) };
}

test("BHQ answers apply only matching source corrections and never mutate evidence", () => {
  const before = JSON.stringify(source);
  const effective = applyBhqAnswerCorrections(source, [
    correction("hhq_household_head_name", "Corrected"),
    { ...correction("hhq_household_address", "Wrong source"), source_reference: "form_responses:other" },
    { ...correction("hhq_contact_mobile", "Other response"), subject_id: "other" },
    { ...correction("hhq_contact_mobile", "Wrong reason"), reason_code: "unrelated" },
    correction("__proto__", { polluted: true }),
  ]);
  assert.equal(effective.hhq_household_head_name, "Corrected");
  assert.equal(effective.hhq_household_address, undefined);
  assert.equal(effective.hhq_contact_mobile, undefined);
  assert.equal(({} as any).polluted, undefined);
  assert.equal(JSON.stringify(source), before);
  assert.equal(applyBhqAnswerCorrections({ ...source, form_code: "WQ" }, [correction("hhq_household_head_name", "Wrong")]).hhq_household_head_name, "Original");
});

test("BHQ roster revisions compose with later member corrections and derive current counts", () => {
  const roster = [{ ...source.answers_json.hhq_household_members[0], member_name: "Corrected name" }];
  const corrections = [memberCorrection("sex", 2, 2), correction("hhq_household_members", roster, 3),
    memberCorrection("sex", 2, 4), memberCorrection("reported_age_years", 19, 4)];
  const effective = applyBhqAnswerCorrections(source, corrections.reverse());
  assert.equal(effective.hhq_household_members[0].member_name, "Corrected name");
  assert.equal(effective.hhq_household_members[0].member_sex, 2);
  assert.equal(effective.hhq_household_members[0].member_age_years, 19);
  assert.equal(effective.hhq_household_members[0].member_woman_questionnaire_eligible, 1);
  assert.equal(effective.hhq_total_household_members, 1);
  assert.equal(effective.hhq_total_eligible_women, 1);
  const legacy = applyBhqAnswerCorrections({ ...source, answers_json: "{}", prefill_snapshot_json: JSON.stringify(source.answers_json) }, corrections);
  assert.equal(legacy.hhq_household_members[0].member_name, "Corrected name");
});

test("BHQ batch resolution shares one query and skips other questionnaires", async () => {
  let reads = 0;
  const fake = { select: () => ({ from: () => ({ where: async () => { reads++; return [correction("hhq_household_head_name", "Corrected")]; } }) }) } as unknown as typeof db;
  await runWithDb(fake, async () => {
    const map = await getEffectiveBhqAnswersForResponses([source, { ...source, form_response_id: "second" }, { ...source, form_code: "PEF", form_response_id: "pef" }]);
    assert.equal(reads, 1);
    assert.equal(map.get("bhq")?.hhq_household_head_name, "Corrected");
    assert.equal(map.get("second")?.hhq_household_head_name, "Original");
    assert.equal(map.has("pef"), false);
    assert.equal((await getEffectiveBhqAnswersForResponses([{ ...source, form_code: "PEF" }])).size, 0);
    assert.equal(reads, 1);
  });
});

test("legacy BHQ phone numbers are editable without reviving explicitly cleared phones", () => {
  const legacy = { ...source, answers_json: { hhq_contact_mobile: "9876543210; 9123456780" } };
  assert.deepEqual(applyBhqAnswerCorrections(legacy, []).hhq_contact_mobile_numbers,
    [{ mobile_number: "9876543210" }, { mobile_number: "9123456780" }]);
  assert.deepEqual(applyBhqAnswerCorrections(legacy, [correction("hhq_contact_mobile_numbers", [])]).hhq_contact_mobile_numbers, []);
  assert.equal((legacy.answers_json as any).hhq_contact_mobile_numbers, undefined);
});
