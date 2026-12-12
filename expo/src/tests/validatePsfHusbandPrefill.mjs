import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import { prepareQuestionnaireSurveyJson } from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";
import { applyReadOnlyFields } from "../modules/questionnaires/questionnaireReadOnlyFields.js";

const sqlite = new DatabaseSync(":memory:");
const db = {
  runSync(sql, params = []) { return sqlite.prepare(sql).run(...params); },
  getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params); },
  getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params); },
};
const require = stubOfflineDatabase(db, import.meta.url);
const { buildPrefillForTask, buildPsfPrefill, mergePrefillIntoBlankValues } = require("../lib/prefillMapper.js");
sqlite.exec(`CREATE TABLE form_responses (id TEXT PRIMARY KEY, form_code TEXT, household_id TEXT, site_id INTEGER,
 subject_type TEXT, subject_id TEXT, sync_status TEXT, server_response_status TEXT, submitted_at TEXT, created_at TEXT, answers_json TEXT);
 CREATE TABLE pregnancies (pregnancy_id TEXT, woman_id TEXT);
 CREATE TABLE household_members (individual_id TEXT, household_id TEXT, member_name TEXT);`);
const household = { household_id: "2-11-0001-01", site_id: 2, household_head_name: "Not her husband", address: "Address" };
const womanId = `${household.household_id}-02`;
const pregnancyId = `${womanId}-1`;
const member = { individual_id: womanId, household_id: household.household_id, member_name: "Woman", member_number: "02" };
const task = { id: "psf-task", task_type: "PSF", household_id: household.household_id, site_id: 2,
  subject_type: "woman", subject_id: womanId, woman_id: womanId, source_form_response_id: "bwq-1", created_at: "2026-11-21T00:00:00Z" };
const wq = { id: "bwq-1", form_code: "WQ", household_id: household.household_id, site_id: 2,
  subject_type: "woman", subject_id: womanId, sync_status: "synced", server_response_status: "primary",
  submitted_at: "2026-11-01T10:00:00Z", answers_json: { wq_enter_structure_id_woman: womanId,
    wq_husband_partner_name: "Recorded husband", wq_husband_partner_line_number: "04" } };
const psf = { ...wq, id: "psf-1", form_code: "PSF", submitted_at: "2026-11-20T10:00:00Z",
  answers_json: { psf_household_id: household.household_id, psf_woman_id: womanId, psf_husband_name: "" } };
function seed(rows) {
  sqlite.exec("DELETE FROM form_responses");
  for (const row of rows) db.runSync("INSERT INTO form_responses (id,form_code,household_id,site_id,subject_type,subject_id,sync_status,server_response_status,submitted_at,created_at,answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [row.id, row.form_code, row.household_id, row.site_id, row.subject_type, row.subject_id, row.sync_status ?? "pending",
      row.server_response_status ?? null, row.submitted_at ?? null, row.created_at ?? row.submitted_at ?? null,
      typeof row.answers_json === "string" ? row.answers_json : JSON.stringify(row.answers_json)]);
}
const psfForm = JSON.parse(fs.readFileSync(new URL("../data/forms/pregnancy_surveillance_form_v2026.07.19.json", import.meta.url)));
const pefForm = JSON.parse(fs.readFileSync(new URL("../data/forms/pregnancy_enrollment_form_v2026.08.25.json", import.meta.url)));
function assertNativeEditability(form, built, field, editable) {
  const model = createSurveyModel(prepareQuestionnaireSurveyJson(form));
  model.data = built.prefill;
  applyReadOnlyFields(model, built.readOnlyFields);
  assert.equal(model.getQuestionByName(field).isReadOnly, !editable, `${field} actual native control editability`);
}
seed([wq]);
const built = buildPrefillForTask(task, household, member);
assert.equal(built.prefill.psf_husband_name, "Recorded husband", "Use the actual BWQ answer with the real roster schema");
assert.equal(built.prefill.psf_current_address, "Address");
assertNativeEditability(psfForm, built, "psf_husband_name", false);
assert.equal(mergePrefillIntoBlankValues({ psf_husband_name: "Draft husband" }, built.prefill).psf_husband_name, "Draft husband");
assert.equal(mergePrefillIntoBlankValues({ psf_husband_name: "" }, built.prefill).psf_husband_name, "Recorded husband");
assert.equal(buildPsfPrefill(member, household, new Date(2026, 11, 1), task).prefill.psf_interview_date, "2026-12-01",
  "The existing Date argument remains supported");
for (const formCode of ["PSF", "PEF", "PFF", "POF"]) {
  const prefix = formCode.toLowerCase();
  const source = { ...psf, form_code: formCode, answers_json: {
    [`${prefix}_woman_hh_member_id`]: womanId, [`${prefix}_husband_name`]: "Source husband",
    ...(formCode === "PSF" ? { psf_woman_id: womanId } : { [`${prefix}_pregnancy_id`]: pregnancyId }),
  } };
  seed([wq, source]);
  assert.equal(buildPrefillForTask({ ...task, source_form_response_id: psf.id }, household, member).prefill.psf_husband_name,
    "Source husband", `PSF originating ${formCode} supplies its recorded name`);
}
seed([wq, psf]);
const repeated = buildPrefillForTask({ ...task, source_form_response_id: psf.id }, household, member);
assert.equal(repeated.prefill.psf_husband_name, "Recorded husband", "Recover through an old blank PSF");

// Exercise the real mapper chain, storing only names that upstream forms actually received.
const populatedPsf = { ...psf, answers_json: { ...psf.answers_json, ...repeated.prefill } };
seed([wq, populatedPsf]);
const pefTask = { ...task, task_type: "PEF", source_form_response_id: psf.id };
const pefBuilt = buildPrefillForTask(pefTask, household, member);
assert.equal(pefBuilt.prefill.pef_husband_name, "Recorded husband");
seed([wq, psf]);
assert.equal(buildPrefillForTask(pefTask, household, member).prefill.pef_husband_name, "Recorded husband",
  "An already saved blank PSF recovers the earlier verified BWQ name for PEF");
const pef = { ...psf, id: "pef-1", form_code: "PEF", submitted_at: "2026-11-21T10:00:00Z",
  answers_json: { ...pefBuilt.prefill, pef_pregnancy_id: pregnancyId } };
seed([wq, populatedPsf, pef]);
db.runSync("INSERT INTO pregnancies (pregnancy_id,woman_id) VALUES (?, ?)", [pregnancyId, womanId]);
const ufTask = { ...task, task_type: "UF", subject_type: "pregnancy", subject_id: pregnancyId,
  pregnancy_id: pregnancyId, source_form_response_id: pef.id };
const ufBuilt = buildPrefillForTask(ufTask, household, member);
assert.equal(ufBuilt.prefill.uf_husband_name, "Recorded husband", "BWQ -> PSF -> PEF -> UF retains the actual recorded husband");
assert.equal(mergePrefillIntoBlankValues({ uf_husband_name: "UF draft husband" }, ufBuilt.prefill).uf_husband_name, "UF draft husband");

for (const invalid of [
  { ...wq, household_id: "2-11-9999-01" }, { ...wq, site_id: 3 }, { ...wq, subject_id: `${household.household_id}-03` },
  { ...wq, answers_json: { ...wq.answers_json, wq_enter_structure_id_woman: `${household.household_id}-03` } },
  { ...wq, sync_status: "upload_error" }, { ...wq, server_response_status: "held_for_review" },
  { ...wq, server_response_status: "duplicate_task_completion" }, { ...wq, submitted_at: "2026-12-01T10:00:00Z" },
  { ...wq, answers_json: { ...wq.answers_json, wq_husband_partner_name: "Husband not in household" } },
  { ...wq, answers_json: "{bad" },
]) {
  seed([invalid]);
  const unknown = buildPrefillForTask(task, household, member);
  assert.equal(unknown.prefill.psf_husband_name, "", "Never borrow untrusted or conflicting source names");
  assertNativeEditability(psfForm, unknown, "psf_husband_name", true);
}
seed([wq, { ...psf, answers_json: { ...psf.answers_json, psf_pregnancy_id: `${womanId}-2`, psf_husband_name: "Other pregnancy" } }]);
assert.equal(buildPrefillForTask({ ...task, pregnancy_id: pregnancyId, source_form_response_id: psf.id }, household, member)
  .prefill.psf_husband_name, "", "Conflicting explicit pregnancy does not enable fallback");
for (const badTask of [{ ...task, woman_id: `${household.household_id}-03` }, { ...task, site_id: 3 },
  { ...task, source_form_response_id: "missing" }]) {
  seed([wq]);
  assert.equal(buildPrefillForTask(badTask, household, member).prefill.psf_husband_name, "");
  assert.equal(buildPrefillForTask({ ...badTask, task_type: "PEF" }, household, member).prefill.pef_husband_name, "");
}
const unrelatedPregnancy = { ...psf, id: "old-pef", form_code: "PEF", submitted_at: "2026-11-10T10:00:00Z",
  answers_json: { pef_woman_hh_member_id: womanId, pef_pregnancy_id: `${womanId}-9`, pef_husband_name: "Other pregnancy husband" } };
seed([wq, psf, unrelatedPregnancy]);
assert.equal(buildPrefillForTask({ ...task, source_form_response_id: psf.id }, household, member).prefill.psf_husband_name,
  "Recorded husband", "A woman-level blank source must not borrow another pregnancy's clinical answers");
seed([psf, { ...wq, submitted_at: "2026-11-21T10:00:00Z" }]);
assert.equal(buildPrefillForTask({ ...task, source_form_response_id: psf.id }, household, member).prefill.psf_husband_name,
  "", "Fallback history is bounded by the actual source, not when its task is opened");
seed([]);
for (const [form, field, type] of [[psfForm, "psf_husband_name", "PSF"], [pefForm, "pef_husband_name", "PEF"]]) {
  const unknown = buildPrefillForTask({ ...task, task_type: type }, household, member);
  assert.equal(unknown.prefill[field], "", "Do not infer a husband from the household head");
  assertNativeEditability(form, unknown, field, true);
}
seed([wq]);
const legacy = buildPrefillForTask({ ...task, source_form_response_id: null }, household, member);
assert.equal(legacy.prefill.psf_husband_name, "Recorded husband", "A legacy task uses bounded same-woman evidence");
sqlite.close();
console.log("PSF/PEF/UF husband prefill: real roster, source chain, native editability, evidence isolation and draft preservation passed.");
