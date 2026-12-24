import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";

const sqlite = new DatabaseSync(":memory:");
const db = {
  runSync(sql, params = []) { return sqlite.prepare(sql).run(...params); },
  getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params); },
  getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params); },
};
const require = stubOfflineDatabase(db, import.meta.url);
const { buildPffPrefill, buildPrefillForTask, getBwqWomanMobile, mergePrefillIntoBlankValues } = require("../lib/prefillMapper.js");
sqlite.exec(`CREATE TABLE form_responses (id TEXT PRIMARY KEY, form_code TEXT, household_id TEXT, site_id INTEGER,
 subject_type TEXT, subject_id TEXT, sync_status TEXT, server_response_status TEXT, submitted_at TEXT, created_at TEXT, answers_json TEXT);
 CREATE TABLE pregnancies (pregnancy_id TEXT, woman_id TEXT);`);
const household = { household_id: "2-11-0001-01", site_id: 2, address: "Current household address" };
const womanId = `${household.household_id}-02`;
const pregnancyId = `${womanId}-1`;
const member = { individual_id: womanId, household_id: household.household_id, member_name: "Woman" };
const task = { id: "pff-1", task_type: "PFF", subject_type: "pregnancy", subject_id: pregnancyId,
 pregnancy_id: pregnancyId, woman_id: womanId, household_id: household.household_id, site_id: 2, source_form_response_id: "pef-1" };
const pef = { id: "pef-1", form_code: "PEF", household_id: household.household_id, site_id: 2,
 subject_type: "woman", subject_id: womanId, sync_status: "synced", server_response_status: "primary", submitted_at: "2026-12-01T10:00:00Z",
 answers_json: { pef_pregnancy_id: pregnancyId, pef_woman_hh_member_id: womanId, pef_woman_name: "Woman", pef_husband_name: "",
 pef_height_cm: "160", pef_ultrasound_uploaded: true } };
const wq = { ...pef, id: "wq-1", form_code: "WQ", submitted_at: "2026-11-01T10:00:00Z",
 answers_json: { wq_enter_structure_id_woman: womanId, wq_husband_partner_name: "Recorded BWQ Husband", wq_height_measured_site_cm: "165" } };
const psf = { ...wq, id: "psf-1", form_code: "PSF", submitted_at: "2026-11-20T10:00:00Z",
 answers_json: { psf_woman_id: womanId, psf_household_id: household.household_id, psf_husband_name: "" } };
const priorPff = { ...pef, id: "prior-pff", form_code: "PFF", subject_type: "pregnancy", subject_id: pregnancyId,
 submitted_at: "2026-12-05T10:00:00Z", answers_json: { pff_pregnancy_id: pregnancyId, pff_visit_date: "2026-12-05" } };
function seed(rows) {
 sqlite.exec("DELETE FROM form_responses");
 for (const row of rows) db.runSync("INSERT INTO form_responses (id, form_code, household_id, site_id, subject_type, subject_id, sync_status, server_response_status, submitted_at, created_at, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  [row.id, row.form_code, row.household_id, row.site_id, row.subject_type, row.subject_id, row.sync_status ?? "pending",
   row.server_response_status ?? null, row.submitted_at ?? null, row.created_at ?? row.submitted_at ?? null,
   typeof row.answers_json === "string" ? row.answers_json : JSON.stringify(row.answers_json)]);
}
db.runSync("INSERT INTO pregnancies VALUES (?, ?)", [pregnancyId, womanId]);
const today = new Date(2026, 11, 11, 12);
seed([pef, wq, psf, priorPff]);
const built = buildPffPrefill(member, household, task, today);
assert.equal(built.prefill.pff_husband_name, "Recorded BWQ Husband", "A blank PSF/PEF copy recovers the woman's BWQ husband");
assert.ok(built.readOnlyFields.includes("pff_husband_name"));
assert.equal(buildPrefillForTask(task, household, member).prefill.pff_husband_name, "Recorded BWQ Husband");
assert.equal(built.prefill.pff_current_address, household.address);
assert.equal(built.prefill.pff_visit_date, "2026-12-11");
assert.equal(built.prefill.pff_last_contact_date, "2026-12-05");
assert.equal(built.prefill.pff_ultrasound_form_already_been_filled, 2);
assert.equal(built.prefill.pff_height_cm_automatically_filled_woman_s_questionnaire, "165");
assert.equal(mergePrefillIntoBlankValues({ pff_husband_name: "Draft husband", pff_visit_date: "2026-12-07" }, built.prefill).pff_husband_name,
 "Draft husband", "Keep a nonblank draft answer");
assert.equal(mergePrefillIntoBlankValues({ pff_husband_name: "" }, built.prefill).pff_husband_name, "Recorded BWQ Husband");
const snapshot = { pef_pregnancy_id: pregnancyId, pef_woman_hh_member_id: womanId, pef_husband_name: "Retained PEF Husband" };
seed([{ ...pef, answers_json: { ...pef.answers_json, pef_husband_name: "Actual PEF Husband" } }, wq]);
for (const retained of [{ ...snapshot, pef_husband_name: "" }, snapshot]) {
 const result = buildPffPrefill(member, household, { ...task, pff_pef_snapshot_json: JSON.stringify(retained) }, today);
 assert.equal(result.prefill.pff_husband_name, "Actual PEF Husband", "Neither empty nor stale retained names override the actual PEF");
}
seed([pef, wq]);
assert.equal(buildPffPrefill(member, household, { ...task, pff_pef_snapshot_json: snapshot }, today).prefill.pff_husband_name,
 "Retained PEF Husband", "An identified retained PEF name precedes upstream fallback");
seed([wq]);
assert.equal(buildPffPrefill(member, household, { ...task, pff_pef_snapshot_json: JSON.stringify(snapshot) }, today).prefill.pff_husband_name,
 "Retained PEF Husband", "A valid snapshot-only source remains usable after Sync");
seed([wq, { ...pef, id: "different-pef", answers_json: { ...pef.answers_json, pef_husband_name: "Different PEF Husband" } }]);
assert.equal(buildPffPrefill(member, household, { ...task, source_form_response_id: "missing-linked-pef", pff_pef_snapshot_json: snapshot }, today)
 .prefill.pff_husband_name, "Retained PEF Husband", "A missing explicit source cannot displace its retained snapshot with a different PEF");
const missingSource = buildPffPrefill(member, household, { ...task, source_form_response_id: "missing-linked-pef" }, today);
assert.equal(missingSource.prefill.pff_husband_name, "", "Do not borrow another PEF or BWQ without the explicit source's chronology");
assert.ok(!missingSource.readOnlyFields.includes("pff_husband_name"));
seed([wq]);
for (const badSnapshot of [
 { ...snapshot, pef_woman_hh_member_id: `${household.household_id}-03` },
 { ...snapshot, pef_pregnancy_id: `${womanId}-2` }, { ...snapshot, site_id: 3 },
 { ...snapshot, household_id: "2-11-0002-01" }, { pef_husband_name: "Unidentified husband" },
 { ...snapshot, pef_husband_name: "Husband not in household" }, "{bad",
]) {
 const result = buildPffPrefill(member, household, { ...task, pff_pef_snapshot_json: badSnapshot }, today);
 assert.equal(result.prefill.pff_husband_name, "");
 assert.ok(!result.readOnlyFields.includes("pff_husband_name"), "An unknown name remains editable");
}
for (const invalid of [
 { ...wq, household_id: "2-11-0002-01" }, { ...wq, site_id: 3 }, { ...wq, subject_id: `${household.household_id}-03` },
 { ...wq, answers_json: { ...wq.answers_json, wq_enter_structure_id_woman: `${household.household_id}-03` } },
 { ...wq, answers_json: { ...wq.answers_json, wq_pregnancy_id: `${womanId}-2` } },
 { ...wq, server_response_status: "held_for_review" }, { ...wq, server_response_status: "duplicate_task_completion" },
 { ...wq, submitted_at: "2026-12-02T10:00:00Z" }, { ...wq, submitted_at: "invalid" },
 { ...wq, answers_json: { ...wq.answers_json, wq_husband_partner_name: "Husband not in household" } },
]) {
 seed([pef, invalid]);
 assert.equal(buildPffPrefill(member, household, task, today).prefill.pff_husband_name, "", "Untrusted or unrelated upstream evidence cannot supply a husband");
}
for (const badSource of [
 { ...pef, household_id: "2-11-0002-01" }, { ...pef, site_id: 3 }, { ...pef, server_response_status: "held_for_review" },
 { ...pef, subject_id: `${household.household_id}-03` }, { ...pef, answers_json: { ...pef.answers_json, pef_pregnancy_id: `${womanId}-2` } },
 { ...pef, form_code: "WQ", answers_json: wq.answers_json },
]) {
 seed([badSource, wq]);
 assert.equal(buildPffPrefill(member, household, { ...task, pff_pef_snapshot_json: snapshot }, today).prefill.pff_husband_name,
  "", "An explicit bad link must not fall back even to a seemingly matching snapshot");
}
seed([pef, wq, { ...pef, id: "other-pregnancy", submitted_at: "2026-12-10T10:00:00Z",
 answers_json: { ...pef.answers_json, pef_pregnancy_id: `${womanId}-2`, pef_husband_name: "Other pregnancy husband" } }]);
assert.equal(buildPffPrefill(member, household, { ...task, source_form_response_id: null }, today).prefill.pff_husband_name,
 "Recorded BWQ Husband", "A missing legacy link still resolves only the correct pregnancy");
assert.equal(buildPffPrefill({ ...member, individual_id: `${household.household_id}-03` }, household, task, today).prefill.pff_husband_name,
 "Recorded BWQ Husband", "A mismatched UI member cannot replace the task's woman identity");
assert.equal(buildPffPrefill(null, household, { ...task, woman_id: null, pff_pef_snapshot_json: { ...snapshot, pef_woman_hh_member_id: `${household.household_id}-03` } }, today)
 .prefill.pff_husband_name, "Recorded BWQ Husband", "Synced pregnancy ownership precedes a mismatched snapshot woman");
sqlite.exec("DELETE FROM pregnancies");
seed([]);
assert.equal(buildPffPrefill(null, household, { ...task, woman_id: null, pff_pef_snapshot_json: snapshot }, today).prefill.pff_husband_name,
 "", "A snapshot cannot invent its own target woman without an independent identity");
assert.equal(buildPffPrefill(member, household, { ...task, woman_id: null, pff_pef_snapshot_json: snapshot }, today).prefill.pff_husband_name,
 "Retained PEF Husband", "A matching roster identity can independently verify a retained snapshot");
const phoneTask = { ...task, task_type: "PSF", subject_type: "woman", subject_id: womanId, pregnancy_id: null };
const phoneWq = { ...wq, answers_json: { ...wq.answers_json, wq_woman_mobile_numbers: [
  { wq_woman_mobile: "9876543210" }, { wq_woman_mobile: "9876543210" }, { wq_woman_mobile: "9123456789" },
], wq_husband_partner_mobile: "9000000000" } };
const otherId = household.household_id + "-03";
for (const active of [task, phoneTask]) {
  for (const sync_status of ["pending", "synced"]) {
    seed([{ ...phoneWq, sync_status, server_response_status: sync_status === "pending" ? null : "primary" }]);
    assert.equal(getBwqWomanMobile(active), "9876543210, 9123456789");
    assert.equal(JSON.stringify(buildPrefillForTask(active, household, member)).includes("9876543210"), false);
  }
  seed([{ ...phoneWq, form_code: "BWQ", answers_json: { wq_woman_mobile: "9000000001" } }]);
  assert.equal(getBwqWomanMobile(active), "9000000001");
  seed([phoneWq, { ...wq, id: "cleared", submitted_at: "2026-12-15T10:00:00Z",
    answers_json: { wq_woman_mobile_numbers: [], wq_husband_partner_mobile: "9000000000" } }]);
  assert.equal(getBwqWomanMobile(active), "");
  for (const mismatch of [{ site_id: 3 }, { household_id: "other" }, { subject_id: otherId },
    { server_response_status: "rejected" }, { answers_json: { ...phoneWq.answers_json, wq_enter_structure_id_woman: otherId } }]) {
    seed([{ ...phoneWq, ...mismatch }]);
    assert.equal(getBwqWomanMobile(active), "");
  }
}
seed([phoneWq]);
db.runSync("INSERT INTO pregnancies (pregnancy_id, woman_id) VALUES (?,?)", [pregnancyId, womanId]);
assert.equal(getBwqWomanMobile({ ...task, woman_id: null }), "9876543210, 9123456789");
assert.equal(getBwqWomanMobile({ ...task, woman_id: otherId }), "");
sqlite.close();
console.log("PSF and PFF display-only BWQ mobile lookup passed for pending, synced, legacy and conflicting records.");
console.log("PFF husband prefill: exact source, retained snapshot, verified prior records, isolation and draft preservation passed.");
