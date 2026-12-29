import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { buildUfIdentityPrefill, findUfSourceResponse } from "../lib/ufPrefillHelpers.js";

const sqlite = new DatabaseSync(":memory:");
const db = {
  runSync(sql, params = []) { return sqlite.prepare(sql).run(...params); },
  getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params); },
  getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params); },
  execSync(sql) { sqlite.exec(sql); },
};
const require = stubOfflineDatabase(db, import.meta.url);
const { buildUfPrefill, buildPrefillForTask, mergePrefillIntoBlankValues } = require("../lib/prefillMapper.js");
const household = { household_id: "2-11-0001-01", site_id: 2 };
const womanId = `${household.household_id}-02`;
const pregnancyId = `${womanId}-1`;
const member = { individual_id: womanId, household_id: household.household_id, member_name: "Roster Woman" };
const task = { id: "uf-1", task_type: "UF", subject_type: "pregnancy", subject_id: pregnancyId,
  pregnancy_id: pregnancyId, woman_id: womanId, household_id: household.household_id, site_id: 2, source_form_response_id: "pef-1" };
const pef = { id: "pef-1", form_code: "PEF", household_id: household.household_id, site_id: 2, subject_type: "woman", subject_id: womanId,
  sync_status: "pending", submitted_at: "2026-12-01T10:00:00Z", answers_json: { pef_pregnancy_id: pregnancyId, pef_woman_hh_member_id: womanId,
    pef_woman_name: "Source Woman", pef_husband_name: "Source Husband", pef_enrollment_date: "2026-12-01", pef_height_cm: "160" } };
const expected = { uf_woman_name: "Source Woman", uf_husband_name: "Source Husband", uf_pregnancy_id: pregnancyId };
assert.deepEqual(buildUfIdentityPrefill([pef], task, member).prefill, expected);
const metadataOnlyPef = { ...pef, subject_type: "pregnancy", subject_id: pregnancyId,
  answers_json: { pef_woman_name: "Metadata Woman", pef_husband_name: "Metadata Husband" } };
assert.equal(buildUfIdentityPrefill([metadataOnlyPef], task, member).prefill.uf_woman_name, "Metadata Woman");
const pff = { ...pef, id: "pff-1", form_code: "PFF", subject_type: "pregnancy", subject_id: pregnancyId,
  answers_json: JSON.stringify({ pff_pregnancy_id: pregnancyId, pff_woman_name: "PFF Woman", pff_husband_name: "PFF Husband" }) };
assert.equal(buildUfIdentityPrefill([pff], { ...task, source_form_response_id: "pff-1" }, member).prefill.uf_woman_name, "PFF Woman");
assert.equal(buildUfIdentityPrefill([pff], { ...task, source_form_response_id: "pff-1" }, member).prefill.uf_husband_name, "PFF Husband");
assert.equal(findUfSourceResponse([{ ...pef, sync_status: "synced", server_response_status: "primary" }], task).id, "pef-1");
assert.equal(findUfSourceResponse([pef], { ...task, source_form_response_id: null }).id, "pef-1", "Legacy missing link resolves the same pregnancy only");
for (const invalid of [
  { ...pef, household_id: "2-11-0002-01" }, { ...pef, site_id: 3 }, { ...pef, subject_id: `${household.household_id}-03` },
  { ...pef, answers_json: { ...pef.answers_json, pef_woman_hh_member_id: `${household.household_id}-03` } },
  { ...pef, answers_json: { ...pef.answers_json, pef_pregnancy_id: `${womanId}-2` } },
  { ...pef, sync_status: "upload_error" }, { ...pef, server_response_status: "held_for_review" },
  { ...pef, server_response_status: "duplicate_task_completion" }, { ...pef, sync_status: "superseded" },
  { ...pef, form_code: "WQ" }, { ...pef, answers_json: "{invalid" }, { ...pef, answers_json: "[]" },
]) {
  assert.equal(findUfSourceResponse([invalid, { ...pef, id: "fallback" }], task), null,
    "Explicit bad source must not be replaced with a different interview");
  assert.equal(buildUfIdentityPrefill([invalid], task, null).prefill.uf_woman_name, "");
}
const anotherPregnancy = { ...pef, id: "newer-pef", submitted_at: "2026-12-10", answers_json: { ...pef.answers_json, pef_pregnancy_id: `${womanId}-2` } };
assert.equal(findUfSourceResponse([anotherPregnancy, pef], { ...task, source_form_response_id: null }).id, "pef-1");
assert.equal(findUfSourceResponse([anotherPregnancy], { ...task, source_form_response_id: null }), null);
assert.equal(findUfSourceResponse([pef], { ...task, woman_id: `${household.household_id}-03` }), null);
assert.equal(findUfSourceResponse([pef], { ...task, subject_id: `${womanId}-2` }), null);
assert.equal(buildUfIdentityPrefill([], task, { ...member, individual_id: `${household.household_id}-03` }).prefill.uf_woman_name, "");
assert.equal(buildUfIdentityPrefill([], task, { ...member, site_id: 3 }).prefill.uf_woman_name, "");
assert.equal(buildUfIdentityPrefill([], task, member).prefill.uf_woman_name, "Roster Woman");
assert.ok(!buildUfIdentityPrefill([], task, { ...member, husband_name: "" }).readOnlyFields.includes("uf_husband_name"));

const blankPef = { ...pef, answers_json: { ...pef.answers_json, pef_husband_name: "" } };
const wq = { id: "wq-1", form_code: "WQ", household_id: household.household_id, site_id: 2,
  subject_type: "woman", subject_id: womanId, sync_status: "synced", server_response_status: "primary",
  submitted_at: "2026-11-01T10:00:00Z", answers_json: { wq_enter_structure_id_woman: womanId,
    wq_husband_partner_name: "Recorded BWQ Husband" } };
const psf = { ...wq, id: "psf-1", form_code: "PSF", submitted_at: "2026-11-20T10:00:00Z",
  answers_json: { psf_woman_id: womanId, psf_household_id: household.household_id, psf_husband_name: "" } };
const recovered = buildUfIdentityPrefill([blankPef, psf, wq], task, member);
assert.equal(recovered.prefill.uf_husband_name, "Recorded BWQ Husband", "Recover the real WQ name through blank PSF/PEF copies");
assert.ok(recovered.readOnlyFields.includes("uf_husband_name"));
assert.equal(buildUfIdentityPrefill([pef, wq], task, member).prefill.uf_husband_name, "Source Husband", "Exact source name takes priority");
assert.equal(buildUfIdentityPrefill([blankPef, { ...psf, answers_json: { ...psf.answers_json, psf_husband_name: "PSF Husband" } }, wq], task, member)
  .prefill.uf_husband_name, "PSF Husband", "Use the most recent prior recorded woman-level name");
assert.equal(buildUfIdentityPrefill([blankPef, { ...wq, form_code: "BWQ", answers_json: JSON.stringify(wq.answers_json) }], task, member)
  .prefill.uf_husband_name, "Recorded BWQ Husband", "Synced legacy BWQ response shapes work");
assert.equal(buildUfIdentityPrefill([blankPef, { ...pef, id: "earlier-pef", submitted_at: "2026-11-25T10:00:00Z" }, wq], task, member)
  .prefill.uf_husband_name, "Source Husband", "Same-pregnancy source evidence precedes woman-level fallback");
assert.equal(buildUfIdentityPrefill([blankPef, { ...anotherPregnancy, submitted_at: "2026-11-25T10:00:00Z" }], task, member)
  .prefill.uf_husband_name, "", "An earlier different pregnancy cannot supply the missing name");
for (const invalid of [
  { ...wq, household_id: "2-11-0002-01" }, { ...wq, site_id: 3 },
  { ...wq, subject_id: `${household.household_id}-03` },
  { ...wq, answers_json: { ...wq.answers_json, wq_enter_structure_id_woman: `${household.household_id}-03` } },
  { ...wq, pregnancy_id: `${womanId}-2` }, { ...wq, answers_json: { ...wq.answers_json, wq_pregnancy_id: `${womanId}-2` } },
  { ...wq, sync_status: "upload_error" }, { ...wq, server_response_status: "held_for_review" },
  { ...wq, server_response_status: "duplicate_task_completion" }, { ...wq, sync_status: "superseded" },
  { ...wq, submitted_at: "2026-12-02T10:00:00Z" }, { ...wq, submitted_at: "invalid" },
  { ...wq, subject_id: null, answers_json: { wq_husband_partner_name: "Unidentified woman's husband" } },
  { ...wq, answers_json: "{invalid" }, { ...wq, answers_json: { ...wq.answers_json, wq_husband_partner_name: "Husband not in household" } },
  { ...psf, answers_json: { ...psf.answers_json, psf_household_id: "2-11-0002-01", psf_husband_name: "Wrong husband" } },
]) {
  const result = buildUfIdentityPrefill([blankPef, invalid], task, member);
  assert.equal(result.prefill.uf_husband_name, "", "Untrusted, future, unscoped or placeholder evidence cannot supply a spouse");
  assert.ok(!result.readOnlyFields.includes("uf_husband_name"), "Missing real names remain editable");
}
assert.equal(buildUfIdentityPrefill([{ ...blankPef, household_id: "other" }, wq], task, member).prefill.uf_husband_name, "",
  "A conflicting explicit source link never falls back to unrelated interviews");
assert.equal(buildUfIdentityPrefill([{ ...blankPef, submitted_at: "", created_at: "" }, wq], task, member).prefill.uf_husband_name, "",
  "Missing source chronology cannot borrow an unlinked interview");
assert.equal(buildUfIdentityPrefill([{ ...blankPef, submitted_at: "invalid" }, wq], task, member).prefill.uf_husband_name, "",
  "Invalid source chronology fails closed");
assert.equal(buildUfIdentityPrefill([blankPef, { ...wq, submitted_at: undefined, created_at: wq.submitted_at }], task, member)
  .prefill.uf_husband_name, "Recorded BWQ Husband", "A recorded creation time supports legacy source chronology");
assert.equal(buildUfIdentityPrefill([], task, { ...member, husband_name: "Invented roster husband" }).prefill.uf_husband_name, "",
  "The real roster has no spouse-name column; never invent a husband from roster or household head");
assert.equal(mergePrefillIntoBlankValues({ uf_husband_name: "Verified draft husband" }, recovered.prefill).uf_husband_name,
  "Verified draft husband", "Recovery never replaces a nonblank UF draft answer");

sqlite.exec(`CREATE TABLE form_responses (id TEXT PRIMARY KEY, task_id TEXT, form_code TEXT, household_id TEXT, site_id INTEGER,
  subject_type TEXT, subject_id TEXT, sync_status TEXT, server_response_status TEXT, submitted_at TEXT, created_at TEXT, answers_json TEXT);
  CREATE TABLE pregnancies (pregnancy_id TEXT, woman_id TEXT);
  CREATE TABLE household_members (individual_id TEXT, household_id TEXT, member_name TEXT);`);
db.runSync("INSERT INTO form_responses (id, form_code, household_id, site_id, subject_type, subject_id, sync_status, server_response_status, submitted_at, created_at, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  [pef.id, pef.form_code, pef.household_id, pef.site_id, pef.subject_type, pef.subject_id, "synced", "primary", pef.submitted_at, pef.submitted_at, JSON.stringify(pef.answers_json)]);
db.runSync("INSERT INTO pregnancies VALUES (?, ?)", [pregnancyId, womanId]);
db.runSync("INSERT INTO household_members VALUES (?, ?, ?)", [womanId, household.household_id, member.member_name]);
const today = new Date(2026, 11, 10, 12, 30);
const built = buildUfPrefill(member, household, task, today);
assert.deepEqual(built.prefill, { ...expected, uf_form_completed_date: "2026-12-10" });
assert.deepEqual(built.readOnlyFields.sort(), Object.keys(expected).sort());
assert.ok(!built.readOnlyFields.includes("uf_form_completed_date"));
assert.equal(buildPrefillForTask(task, household, member).prefill.uf_woman_name, "Source Woman", "Actual task dispatcher provides UF prefill");
assert.equal(buildUfPrefill(null, household, { ...task, woman_id: null }, today).prefill.uf_woman_name, "Source Woman", "Synced pregnancy resolves missing task woman");
assert.equal(buildUfPrefill(null, household, { ...task, source_form_response_id: "unavailable" }, today).prefill.uf_woman_name, "Source Woman");
const restored = mergePrefillIntoBlankValues({ uf_woman_name: "", uf_husband_name: "Draft Husband", uf_form_completed_date: "2026-12-03", uf_ultrasound_type: 2 }, built.prefill);
assert.equal(restored.uf_woman_name, "Source Woman");
assert.equal(restored.uf_husband_name, "Draft Husband");
assert.equal(restored.uf_form_completed_date, "2026-12-03");
assert.equal(restored.uf_ultrasound_type, 2);
assert.ok(!("uf_height_cm" in built.prefill), "Never copy unrelated measurements into UF");
db.runSync("UPDATE form_responses SET answers_json=? WHERE id=?", [JSON.stringify(blankPef.answers_json), pef.id]);
for (const response of [wq, psf]) {
  db.runSync("INSERT INTO form_responses (id, form_code, household_id, site_id, subject_type, subject_id, sync_status, server_response_status, submitted_at, created_at, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [response.id, response.form_code, response.household_id, response.site_id, response.subject_type, response.subject_id,
      response.sync_status, response.server_response_status, response.submitted_at, response.submitted_at, JSON.stringify(response.answers_json)]);
}
const realSchemaRecovery = buildPrefillForTask(task, household, null);
assert.equal(realSchemaRecovery.prefill.uf_husband_name, "Recorded BWQ Husband", "Actual mapper recovers BWQ husband with the real roster schema");
assert.equal(realSchemaRecovery.prefill.uf_woman_name, "Source Woman");
assert.ok(realSchemaRecovery.readOnlyFields.includes("uf_husband_name"));
sqlite.close();
console.log("Validated UF source-linked identity prefill, synced/offline lineage, person/pregnancy isolation, editable date and draft preservation.");
