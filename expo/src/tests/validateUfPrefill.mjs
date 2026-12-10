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
const member = { individual_id: womanId, household_id: household.household_id, member_name: "Roster Woman", husband_name: "Roster Husband" };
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

sqlite.exec(`CREATE TABLE form_responses (id TEXT PRIMARY KEY, form_code TEXT, household_id TEXT, site_id INTEGER,
  subject_type TEXT, subject_id TEXT, sync_status TEXT, server_response_status TEXT, submitted_at TEXT, created_at TEXT, answers_json TEXT);
  CREATE TABLE pregnancies (pregnancy_id TEXT, woman_id TEXT);
  CREATE TABLE household_members (individual_id TEXT, household_id TEXT, member_name TEXT, husband_name TEXT);`);
db.runSync("INSERT INTO form_responses VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  [pef.id, pef.form_code, pef.household_id, pef.site_id, pef.subject_type, pef.subject_id, "synced", "primary", pef.submitted_at, pef.submitted_at, JSON.stringify(pef.answers_json)]);
db.runSync("INSERT INTO pregnancies VALUES (?, ?)", [pregnancyId, womanId]);
db.runSync("INSERT INTO household_members VALUES (?, ?, ?, ?)", [womanId, household.household_id, member.member_name, member.husband_name]);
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
sqlite.close();
console.log("Validated UF source-linked identity prefill, synced/offline lineage, person/pregnancy isolation, editable date and draft preservation.");
