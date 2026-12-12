import assert from "node:assert/strict";
import test from "node:test";
import { applyFormAnswerCorrections, getEffectiveFormAnswersForResponses } from "./effectiveFormAnswers";
import { runWithDb } from "../lib/dbContext";
import { db } from "../db";

const source = { form_response_id: "bwq-1", form_code: "WQ", answers_json: { wq_pregnant: 2, wq_name: "Original" } };
function correction(field: string, value: unknown, day = 1) {
  return { correction_event_id: `${day}-${field}`, subject_type: "form_response", subject_id: source.form_response_id,
    field_name: field, new_value: JSON.stringify(value), reason_code: "clinical_form_correction",
    source_reference: `form_responses:${source.form_response_id}`, corrected_at: new Date(`2026-12-0${day}T00:00:00Z`) };
}

test("clinical effective answers compose source-specific corrections without changing evidence", () => {
  const before = JSON.stringify(source);
  const effective = applyFormAnswerCorrections(source, [
    correction("wq_name", "Corrected"),
    { ...correction("wq_name", "Wrong response"), subject_id: "other" },
    { ...correction("wq_pregnant", 1), source_reference: "form_responses:other" },
    correction("pef_name", "Wrong form"), correction("__proto__", { polluted: true }),
  ]);
  assert.equal(effective.wq_name, "Corrected");
  assert.equal(effective.wq_pregnant, 2);
  assert.equal(effective.pef_name, undefined);
  assert.equal(({} as any).polluted, undefined);
  assert.equal(JSON.stringify(source), before);
});

test("BWQ pregnancy shortcut corrections and full-form corrections use the same chronological order", () => {
  const shortcut = { ...correction("wq_pregnant", 1, 2), subject_type: "member", subject_id: "woman-1", reason_code: "member_workflow_correction" };
  assert.equal(applyFormAnswerCorrections(source, [shortcut, correction("wq_pregnant", 2, 1)]).wq_pregnant, 1);
  assert.equal(applyFormAnswerCorrections(source, [correction("wq_pregnant", 2, 3), shortcut]).wq_pregnant, 2);
  assert.equal(applyFormAnswerCorrections({ ...source, form_response_id: "later" }, [shortcut]).wq_pregnant, 2);
  assert.equal(applyFormAnswerCorrections(source, [{ ...shortcut, new_value: "99" }]).wq_pregnant, 2);
});

test("PEF/PFF corrections preserve nested fields and merge saved prefill without mutation", () => {
  for (const [code, prefix] of [["PEF", "pef"], ["PFF", "pff"]]) {
    const rows = [{ name: "Recorded report", attachment_id: "image-1" }];
    const clinical = { ...source, form_code: code, prefill_snapshot_json: JSON.stringify({ [`${prefix}_name`]: "Prefill" }),
      answers_json: { [`${prefix}_reports`]: rows } };
    const patch = correction(`${prefix}_reports`, [{ ...rows[0], name: "Corrected report" }]);
    const result = applyFormAnswerCorrections(clinical, [patch]);
    assert.equal(result[`${prefix}_name`], "Prefill");
    assert.equal(result[`${prefix}_reports`][0].name, "Corrected report");
    assert.equal(rows[0].name, "Recorded report");
  }
});

test("clinical batch fetch queries corrections once and keeps unsupported forms unchanged", async () => {
  let reads = 0;
  const fake = { select: () => ({ from: () => ({ where: async () => { reads++; return [correction("wq_name", "Corrected")]; } }) }) } as unknown as typeof db;
  await runWithDb(fake, async () => {
    const map = await getEffectiveFormAnswersForResponses([source, { ...source, form_code: "PEF", form_response_id: "pef-1" }, { ...source, form_code: "unknown", form_response_id: "unknown-1" }]);
    assert.equal(reads, 1);
    assert.equal(map.get("bwq-1")?.wq_name, "Corrected");
    assert.equal(map.get("pef-1")?.wq_name, "Original");
    assert.equal(map.has("unknown-1"), false);
    assert.equal((await getEffectiveFormAnswersForResponses([])).size, 0);
    assert.equal(reads, 1);
  });
});

test("every non-BHQ form resolves only its own audited answer corrections including the bare BAF field",()=>{
  for(const code of ["WQ","HRF","PEF","PFF","UF","PSF","POF","BAF","SBF","NFF","CDF"]){
    const key=`${code.toLowerCase()}_answer`,record={...source,form_code:code,form_response_id:`${code}-response`,answers_json:{[key]:"original"}};
    const patch={...correction(key,"verified"),subject_id:record.form_response_id,source_reference:`form_responses:${record.form_response_id}`};
    assert.equal(applyFormAnswerCorrections(record,[patch])[key],"verified",code);
    assert.equal(applyFormAnswerCorrections(record,[{...patch,source_reference:"form_responses:another"}])[key],"original");
    assert.equal(record.answers_json[key],"original");
  }
  const record={...source,form_code:"BAF",answers_json:{baf:5}};
  assert.equal(applyFormAnswerCorrections(record,[correction("baf",6)]).baf,6);
});
