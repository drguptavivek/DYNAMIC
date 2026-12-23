import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { createFormPostSubmitRepository } from "../modules/questionnaires/formPostSubmitRepository.js";

delete globalThis.window;
const sqlite = new DatabaseSync(":memory:");
let failRevision = false;
const db = {
  runSync(sql, values = []) { if (failRevision && /INSERT INTO form_response_revisions/.test(sql)) throw new Error("audit failure"); return sqlite.prepare(sql).run(...values.map(value => value ?? null)); },
  getAllSync(sql, values = []) { return sqlite.prepare(sql).all(...values); },
  getFirstSync(sql, values = []) { return sqlite.prepare(sql).get(...values) || null; },
};
const require = stubOfflineDatabase(db, import.meta.url);
const { getDb } = require("../modules/tasks/taskSchema.js"); getDb();
const householdSchema = fs.readFileSync(new URL("../modules/households/householdRepository.js", import.meta.url), "utf8");
for (const table of ["households", "household_members"]) sqlite.exec(householdSchema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\);`))[0]);
const Module = require("module");
const captureFilename = require.resolve("../modules/questionnaires/formPostSubmitRepository.js");
const captureStub = new Module(captureFilename); captureStub.loaded = true;
captureStub.exports = { captureFormPostSubmitBefore: async () => null, captureFormPostSubmitAfter: async () => false };
require.cache[captureFilename] = captureStub;
// Finalized image writes also lazily load taskSchema; lower that import for this isolated native binding.
const attachmentFilename = require.resolve("../modules/attachments/attachmentRepository.js");
const nativeAttachments = new Module(attachmentFilename); nativeAttachments.filename = attachmentFilename;
nativeAttachments.paths = Module._nodeModulePaths(new URL("../modules/attachments", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"));
nativeAttachments._compile(require("esbuild").transformSync(fs.readFileSync(attachmentFilename, "utf8"),
  { format: "cjs", supported: { "dynamic-import": false } }).code, attachmentFilename);
require.cache[attachmentFilename] = nativeAttachments;

// Lower only the native lazy imports, as Metro does, so real repositories use the isolated SQLite binding.
const filename = require.resolve("../modules/questionnaires/questionnaireSubmissionRepository.js");
const compiled = require("esbuild").transformSync(fs.readFileSync(filename, "utf8"), { format: "cjs", supported: { "dynamic-import": false } }).code;
const nativeSubmission = new Module(filename); nativeSubmission.filename = filename;
nativeSubmission.paths = Module._nodeModulePaths(new URL("../modules/questionnaires", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"));
nativeSubmission._compile(compiled, filename);
const { saveQuestionnaireSubmission } = nativeSubmission.exports;
const hh = "2-39-0002-01", woman = `${hh}-02`, pregnancy = `${woman}-1`, child = `${pregnancy}-1`, user = "worker";
const timestamp = "2026-12-03T08:00:00.000Z";
const readProjection = () => {
  // Match the test worklist read on both normal submission and direct SQL replay.

  return Object.fromEntries(["follow_up_tasks", "pregnancies", "eligible_women", "domain_events_outbox"].map(table => [table,
  db.getAllSync(table === "domain_events_outbox" ? "SELECT * FROM domain_events_outbox WHERE json_extract(payload,'$.household_id') = ?" : `SELECT * FROM ${table} WHERE household_id = ?`, [hh])]));
};
const values = {
  WQ: { wq_pregnant: 1, wq_interview_date: "2026-12-03" },
  PEF: { pef_enrollment_date: "2026-12-03", pef_on_spot_upt_result: 1, pef_any_time_during_pregnancy_ultrasound: 2 },
  PFF: { pff_visit_date: "2026-12-03", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1 },
  POF: { pof_delivery_date: "2026-12-03", pof_number_live_born_infants_fill_one_birth_assessment: 1 },
  BAF: { baf_birth_date: "2026-12-03", baf_vital_status_infant_birth: 1, baf_child_vital_status: 1 },
  NFF: { nff_child_vital_status: 2, nff_interview_date: "2026-12-03" }, CDF: { cdf_death_date: "2026-12-03" },
  PSF: { psf_pregnant_now: 1, psf_interview_date: "2026-12-03" }, HRF: {}, UF: { uf_upload_only: true, uf_ultrasound_reports: { report_count: 1, reports: [{ report_id: "native-uuf-report", ultrasound_date: "2026-12-03", images: [{ attachment_id: "native-uuf-image", local_uri: "file:///documents/pef-ultrasound-reports/native-uuf-image.jpg", original_name: "native-uuf-image.jpg", mime_type: "image/jpeg", file_size: 100 }] }] } }, SBF: {},
};
const variants = Object.entries(values).concat([
  ["PEF", { ...values.PEF, pef_on_spot_upt_result: 2 }],
  ["PFF", { ...values.PFF, pff_first_ultrasound_report: 1,
    pff_first_ultrasound_report_image: { report_count: 2, reports: [0, 1].map(reportIndex => ({
      report_id: `native-report-${reportIndex}`, ultrasound_date: `2026-11-${20 + reportIndex}`,
      images: [0, 1].map(imageIndex => ({ attachment_id: `native-image-${reportIndex}-${imageIndex}`,
        local_uri: `file:///documents/pef-ultrasound-reports/native-image-${reportIndex}-${imageIndex}.jpg`,
        mime_type: "image/jpeg", original_name: "scan.jpg", file_size: 100 })),
    })) } }],

  ["PFF", { ...values.PFF, pff_pregnancy_status: 2 }], ["PFF", { ...values.PFF, pff_pregnancy_status: 3 }],
  ["PFF", { ...values.PFF, pff_vital_migration_status_woman: 2 }],
]);
function reset() {
  for (const table of ["form_response_revisions", "form_post_submit_baselines"]) {
    if (db.getFirstSync("SELECT name FROM sqlite_master WHERE type='table' AND name = ?", [table])) sqlite.exec(`DELETE FROM ${table}`);
  }
  for (const table of ["form_responses", "questionnaire_drafts", "form_attachments", "follow_up_tasks", "pregnancies", "eligible_women", "domain_events_outbox", "households"]) sqlite.exec(`DELETE FROM ${table}`);
  sqlite.exec("INSERT INTO households (household_id,site_id,locality_code) VALUES ('2-39-0002-01',2,'39')");
  db.runSync("INSERT INTO eligible_women (woman_id,household_member_id,household_id,tracking_status,current_eligibility_status) VALUES (?,?,?,'not_pregnant','eligible')", [woman, woman, hh]);
  db.runSync("INSERT INTO pregnancies (pregnancy_id,woman_id,household_id,pregnancy_status,detected_date,enrollment_date) VALUES (?,?,?,'active','2026-11-01','2026-11-01')", [pregnancy, woman, hh]);
}
const simplify = state => ({
  tasks: state.follow_up_tasks.map(row => [row.task_key, row.status, row.lifecycle_status, row.closed_reason, row.pff_last_visit_date]).sort(),
  pregnancies: state.pregnancies.map(row => [row.pregnancy_id, row.pregnancy_status, row.enrollment_date]).sort(),
  women: state.eligible_women.map(row => [row.woman_id, row.wq_status, row.tracking_status, row.current_eligibility_status]).sort(),
});
const originalWarn = console.warn;
console.warn = (...args) => { if (!String(args[0]).includes("local editing history")) originalWarn(...args); };
function routingFor(code, payload) {
  if (code === "PFF") return { ...payload, pff_vital_migration_status_woman: 1, pff_pregnancy_status: Number(payload.pff_pregnancy_status) === 1 && Number(payload.pff_vital_migration_status_woman) === 1 ? 2 : 1 };
  if (code === "PEF") return { ...payload, pef_on_spot_upt_result: Number(payload.pef_on_spot_upt_result) === 2 ? 1 : 2 };
  if (code === "PSF") return { ...payload, psf_pregnant_now: 2 };
  if (code === "NFF") return { ...payload, nff_child_vital_status: 1 };
  if (code === "POF") return { ...payload, pof_number_live_born_infants_fill_one_birth_assessment: 2 };
  if (code === "BAF") return { ...payload, baf_child_vital_status: 2, baf_death_date: "2026-12-03" };
  return null;
}
for (const [code, payload] of variants) for (const mode of routingFor(code, payload) ? ["ordinary", "routing"] : ["ordinary"]) {
  reset();
  const subjectType = code === "HRF" ? "household" : ["BAF", "NFF", "CDF"].includes(code) ? "child" : ["PFF", "UF", "POF", "SBF"].includes(code) ? "pregnancy" : "woman";
  const subjectId = subjectType === "household" ? hh : subjectType === "child" ? child : subjectType === "pregnancy" ? pregnancy : woman;
  const task = { id: "source-task", task_key: `${hh}|${code}|source`, task_type: code, household_id: hh,
    subject_type: subjectType, subject_id: subjectId, woman_id: woman, pregnancy_id: pregnancy,
    child_id: subjectType === "child" ? child : null, status: "completed", lifecycle_status: "completed",
    protocol_visit_label: code === "BAF" ? "BAF-birth-1" : "visit", birth_date: "2026-12-03" };
  db.runSync("INSERT INTO follow_up_tasks (id,task_key,household_id,subject_type,subject_id,woman_id,pregnancy_id,child_id,task_type,status,lifecycle_status) VALUES (?,?,?,?,?,?,?,?,?,'completed','completed')", [task.id, task.task_key, hh, subjectType, subjectId, woman, pregnancy, task.child_id, code]);
  if (code === "PFF") db.runSync("INSERT INTO follow_up_tasks (id,task_key,household_id,subject_type,subject_id,woman_id,pregnancy_id,task_type,status,lifecycle_status) VALUES ('sibling','sibling-key',?,'pregnancy',?,?,?,'PFF','open','open')", [hh, pregnancy, woman, pregnancy]);
  const before = readProjection();
  const response = await saveQuestionnaireSubmission({ formCode: code, formVersion: "test", payload, taskId: task.id, taskContext: task, deviceId: "device", userId: user });
  if (payload.pff_first_ultrasound_report_image?.reports) {
    const images = db.getAllSync("SELECT * FROM form_attachments WHERE form_response_id = ? ORDER BY report_sequence,image_sequence", [response.id]);
    assert.equal(images.length, 4);
    assert.deepEqual(images.map(row => [row.report_sequence, row.image_sequence, row.ultrasound_date]),
      [[1, 1, "2026-11-20"], [1, 2, "2026-11-20"], [2, 1, "2026-11-21"], [2, 2, "2026-11-21"]]);
    assert.equal(JSON.stringify(response.answers_json).includes("local_uri"), false);
  }
  const submitted = Date.parse(response.submitted_at); let time = submitted + 1000;
  const repo = createFormPostSubmitRepository({ db, activeUserId: () => user, now: () => time,
    getEligibility: async () => ({ eligible: true, expiresAt: submitted + 600000 }) });
  repo.captureAfter(response, { userId: user, formCode: code, householdId: hh, taskContext: task, before });
  const actual = readProjection();
  assert.ok(db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [response.id]), `Native response saved for ${code}: ${JSON.stringify(response)}`);
  const routing = routingFor(code, payload);
  if (code === "UF") assert.equal(response.answers_json.uf_pregnancy_id, pregnancy, "Upload-only UF pins its saved pregnancy identity to the task context");
  const input = { responseId: response.id, payload: mode === "routing" ? routing : { ...response.answers_json, verified_note: "ordinary correction" }, userId: user };
  const preview = await repo.preview(input);
  assert.equal(preview.canApply, true, `${code} ${mode}: ${preview.warnings}`);
  const beforeFailure = JSON.stringify({ projection: readProjection(), response: db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [response.id]) });
  failRevision = true;
  await assert.rejects(() => repo.save({ ...input, previewToken: preview.previewToken }), /audit failure/);
  failRevision = false;
  assert.equal(JSON.stringify({ projection: readProjection(), response: db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [response.id]) }), beforeFailure, "Failed save fully rolls back without consuming edit");
  assert.equal(db.getFirstSync("SELECT COUNT(*) AS count FROM form_response_revisions WHERE response_id = ?", [response.id]).count, 0);
  await repo.save({ ...input, previewToken: preview.previewToken });
  if (mode === "ordinary") {
    assert.deepEqual([preview.tasksToCreate.length, preview.tasksToWithdraw.length, preview.tasksToRestore.length], [0, 0, 0], `${code} ${JSON.stringify(payload)}`);
    assert.deepEqual(simplify(readProjection()), simplify(actual), `${code} ordinary editing preserves actual normal-submit workflow`);
  } else {
    if (code === "PFF" && routing.pff_pregnancy_status === 1) assert.equal(db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='sibling'").status, "open");
    if (code === "PFF" && routing.pff_pregnancy_status === 2) assert.ok(preview.tasksToCreate.some(task => task.task_type === "POF"));
    if (code === "POF") assert.ok(preview.tasksToCreate.some(task => task.task_type === "BAF"));
    if (code === "PSF") assert.ok(preview.tasksToWithdraw.some(task => task.task_type === "PEF"));
    if (code === "NFF") assert.ok(preview.tasksToWithdraw.some(task => task.task_type === "CDF"));
  }
  assert.equal(db.getFirstSync("SELECT submitted_at FROM form_responses WHERE id = ?", [response.id]).submitted_at, response.submitted_at);
  assert.equal(db.getFirstSync("SELECT COUNT(*) AS count FROM form_response_revisions WHERE response_id = ?", [response.id]).count, 1);
  assert.equal(db.getFirstSync("SELECT COUNT(*) AS count FROM form_responses").count, 1, "Editing never creates a second submission");
  const afterSave = JSON.stringify(readProjection());
  await assert.rejects(() => repo.preview({ ...input, payload }), /already been edited/);
  await assert.rejects(() => repo.save({ ...input, previewToken: preview.previewToken }), /already been edited/);
  const reopened = createFormPostSubmitRepository({ db, activeUserId: () => user });
  await assert.rejects(() => reopened.preview(input), /already been edited/, "Saved edit remains consumed after repository recreation");
  assert.equal(JSON.stringify(readProjection()), afterSave, "Second edit cannot change tasks");
}
console.warn = originalWarn;
sqlite.close();
console.log("Native SQLite actual-submit parity passed for all 11 forms plus negative PEF, PFF outcome/never-pregnant/death; single successful edit, failed-save retry, original deadlines, source completion and transaction rollback preserved.");
