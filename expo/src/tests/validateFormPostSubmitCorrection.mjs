import assert from "node:assert/strict";
import { createFormPostSubmitRepository } from "../modules/questionnaires/formPostSubmitRepository.js";
import { projectFormPostSubmitState, POST_SUBMIT_FORM_CODES } from "../modules/questionnaires/formPostSubmitProjection.js";

const user = "worker", hh = "2-39-0002-01", woman = `${hh}-02`, pregnancy = `${woman}-1`, child = `${pregnancy}-1`;
const submitted = "2026-12-03T08:00:00.000Z", initialNow = Date.parse(submitted), clone = value => JSON.parse(JSON.stringify(value));
globalThis.window = { localStorage: { values: new Map(), getItem(key) { return this.values.get(key) || null; }, setItem(key, value) { this.values.set(key, value); }, removeItem(key) { this.values.delete(key); } } };
const dbFor = state => ({ state, persist() {} });
const empty = () => ({ follow_up_tasks: [], eligible_women: [], pregnancies: [], domain_events_outbox: [], form_responses: [], questionnaire_drafts: [] });
const originTask = code => ({ id: `task-${code}`, task_key: `${hh}|${code}|visit`, task_type: code,
  household_id: hh, subject_type: ["HRF"].includes(code) ? "household" : ["BAF", "NFF", "CDF"].includes(code) ? "child" : ["PFF", "UF", "POF", "SBF"].includes(code) ? "pregnancy" : "woman",
  subject_id: ["HRF"].includes(code) ? hh : ["BAF", "NFF", "CDF"].includes(code) ? child : ["PFF", "UF", "POF", "SBF"].includes(code) ? pregnancy : woman,
  woman_id: woman, pregnancy_id: pregnancy, child_id: ["BAF", "NFF", "CDF"].includes(code) ? child : null,
  status: "completed", lifecycle_status: "completed", birth_date: "2026-11-01", protocol_visit_label: code === "BAF" ? "BAF-birth-1" : "visit" });
const payloads = {
  WQ: { wq_pregnant: 1, wq_interview_date: "2026-12-03" }, HRF: {},
  PEF: { pef_enrollment_date: "2026-12-03", pef_on_spot_upt_result: 1, pef_any_time_during_pregnancy_ultrasound: 2 }, UF: { uf_upload_only: true, uf_ultrasound_reports: { report_count: 1, reports: [{ report_id: "uf-report", ultrasound_date: "2026-12-03", images: [{ attachment_id: "uf-image", local_uri: "file:///documents/pef-ultrasound-reports/uf-image.jpg", original_name: "uf-image.jpg", mime_type: "image/jpeg", file_size: 100 }] }] } },
  PFF: { pff_visit_date: "2026-12-03", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1 },
  POF: { pof_delivery_date: "2026-11-01", pof_number_live_born_infants_fill_one_birth_assessment: 1 },
  BAF: { baf_birth_date: "2026-11-01", baf_vital_status_infant_birth: 1, baf_child_vital_status: 1 },
  SBF: {}, NFF: { nff_child_vital_status: 1, nff_interview_date: "2026-12-03" }, CDF: { cdf_death_date: "2026-12-03" },
  PSF: { psf_pregnant_now: 2, psf_interview_date: "2026-12-03" },
};
function fixture(code, extra = {}) {
  const task = originTask(code); const state = empty(); state.follow_up_tasks.push(task);
  state.eligible_women.push({ woman_id: woman, household_member_id: woman, household_id: hh, tracking_status: "not_pregnant", current_eligibility_status: "eligible" });
  state.pregnancies.push({ pregnancy_id: pregnancy, woman_id: woman, household_id: hh, pregnancy_status: code === "PEF" ? "active" : "enrolled", detected_date: "2026-11-01", enrollment_date: "2026-11-01" });
  Object.assign(state, extra);
  const response = { id: `response-${code}`, form_code: code, task_id: task.id, task_key: task.task_key, household_id: hh,
    site_id: 2, locality_code: "39", subject_type: task.subject_type, subject_id: task.subject_id,
    user_id: user, sync_status: "pending", submitted_at: submitted, answers_json: clone(payloads[code]), created_at: submitted };
  state.form_responses.push({ ...response, answers_json: JSON.stringify(response.answers_json) });
  const db = dbFor(state); let clock = initialNow + 2000;
  const repo = createFormPostSubmitRepository({ db, activeUserId: () => user, now: () => clock,
    getEligibility: async () => ({ eligible: clock < initialNow + 600000, expiresAt: initialNow + 600000 }) });
  const before = repo.captureBefore(response, task);
  Object.assign(db.state, projectFormPostSubmitState({ response, taskContext: task, state: db.state }));
  repo.captureAfter(response, before);
  return { db, repo, response, task, setClock: value => { clock = value; } };
}
const input = (fx, payload) => ({ responseId: fx.response.id, payload, userId: user });
async function save(fx, payload) {
  const preview = await fx.repo.preview(input(fx, payload));
  assert.equal(preview.canApply, true, preview.warnings.join(" "));
  return fx.repo.save({ ...input(fx, payload), previewToken: preview.previewToken });
}
for (const code of POST_SUBMIT_FORM_CODES) {
  const fx = fixture(code), before = clone(fx.db.state.follow_up_tasks);
  const editInput = input(fx, { ...fx.response.answers_json, interviewer_notes: "verified correction" });
  const preview = await fx.repo.preview(editInput);
  await fx.repo.preview(editInput);
  assert.equal((fx.db.state.form_response_revisions || []).length, 0, "Opening/previewing never consumes editing");
  const attempts = await Promise.allSettled([fx.repo.save({ ...editInput, previewToken: preview.previewToken }), fx.repo.save({ ...editInput, previewToken: preview.previewToken })]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1, "Only one competing save may commit");
  assert.match(attempts.find(result => result.status === "rejected").reason.message, /already been edited/);
  const result = attempts.find(result => result.status === "fulfilled").value;
  assert.equal(result.response.id, fx.response.id); assert.equal(result.response.submitted_at, submitted);
  assert.equal(result.response.answers_json.interviewer_notes, "verified correction");
  assert.equal(fx.db.state.follow_up_tasks.find(task => task.id === fx.task.id).status, "completed");
  assert.deepEqual(fx.db.state.follow_up_tasks.map(task => [task.id, task.task_key, task.status]).sort(), before.map(task => [task.id, task.task_key, task.status]).sort(), code);
  assert.equal(fx.db.state.form_response_revisions.length, 1);
  await assert.rejects(() => save(fx, { ...result.response.answers_json, interviewer_notes: "second correction" }), /already been edited/);
  const reopened = createFormPostSubmitRepository({ db: fx.db, activeUserId: () => user });
  await assert.rejects(() => reopened.preview(input(fx, result.response.answers_json)), /already been edited/);
  assert.equal(fx.db.state.form_response_revisions.length, 1);
}
{
  const fx = fixture("UF");
  await save(fx, fx.response.answers_json);
  await assert.rejects(() => save(fx, fx.response.answers_json), /already been edited/, "Saving unchanged answers still consumes one successful edit");
}
{
  const fx = fixture("WQ"); const pef = fx.db.state.follow_up_tasks.find(task => task.task_type === "PEF");
  const first = await save(fx, { ...fx.response.answers_json, wq_pregnant: 2 });
  assert.ok(first.tasksToWithdraw.some(task => task.id === pef.id));
  assert.ok(fx.db.state.follow_up_tasks.some(task => task.task_type === "PSF" && !["cancelled", "superseded"].includes(task.status)));
  assert.equal(fx.db.state.follow_up_tasks.find(task => task.id === pef.id).closed_reason, "form_corrected");
  await assert.rejects(() => save(fx, fx.response.answers_json), /already been edited/);
  assert.equal(fx.db.state.follow_up_tasks.find(task => task.id === pef.id).status, "cancelled");
  assert.equal(fx.db.state.follow_up_tasks.filter(task => task.task_type === "PEF").length, 1);
}
{
  const fx = fixture("PEF"); const previous = fx.db.state.follow_up_tasks.filter(task => task.task_type === "PFF");
  const result = await save(fx, { ...fx.response.answers_json, pef_enrollment_date: "2026-12-04" });
  assert.ok(result.tasksToCreate.length); assert.equal(result.tasksToWithdraw.length, previous.length);
  assert.equal(fx.db.state.pregnancies.find(row => row.pregnancy_id === pregnancy).enrollment_date, "2026-12-04");

}
{
  const fx = fixture("PEF"), payload = { ...fx.response.answers_json, note: "stale preview" };
  const preview = await fx.repo.preview(input(fx, payload));
  fx.db.state.follow_up_tasks[0].updated_at = "changed";
  await assert.rejects(() => fx.repo.save({ ...input(fx, payload), previewToken: preview.previewToken }), /changed/);
  assert.equal((fx.db.state.form_response_revisions || []).length, 0);
}
{
  const fx = fixture("WQ"); const pef = fx.db.state.follow_up_tasks.find(task => task.task_type === "PEF");
  fx.db.state.questionnaire_drafts.push({ household_id: hh, task_id: pef.id, draft_status: "active" });
  const preview = await fx.repo.preview(input(fx, { ...fx.response.answers_json, wq_pregnant: 2 }));
  assert.equal(preview.canApply, false); assert.match(preview.warnings.join(), /started/);
  await assert.rejects(() => fx.repo.save({ ...input(fx, { ...fx.response.answers_json, wq_pregnant: 2 }), previewToken: preview.previewToken }));
}
{
  const fx = fixture("UF"); const preview = await fx.repo.preview(input(fx, { ...fx.response.answers_json, note: "fixed" }));
  fx.setClock(initialNow + 600000); await assert.rejects(() => fx.repo.save({ ...input(fx, { ...fx.response.answers_json, note: "fixed" }), previewToken: preview.previewToken }), /ended/);
  await assert.rejects(() => fx.repo.preview({ ...input(fx, {}), userId: "other" }), /own/);
}
{
  const fx = fixture("WQ"); const other = { id: "other-woman-task", task_key: "other-key", household_id: hh,
    subject_id: `${hh}-08`, woman_id: `${hh}-08`, task_type: "PEF", status: "open", source_form_response_id: "another-response" };
  const event = { id: "other-event", event_type: "wq_completed", payload: JSON.stringify({ household_id: hh, form_response_id: "another-response" }), sync_status: "pending" };
  fx.db.state.follow_up_tasks.push(clone(other)); fx.db.state.domain_events_outbox.push(clone(event));
  const legacy = [{ ...other, id: "legacy-1", task_key: null }, { ...other, id: "legacy-2", task_key: null }];
  fx.db.state.follow_up_tasks.push(...clone(legacy));
  await save(fx, { ...fx.response.answers_json, note: "first" });
  await assert.rejects(() => save(fx, { ...fx.response.answers_json, note: "second" }), /already been edited/);
  assert.deepEqual(fx.db.state.follow_up_tasks.find(task => task.id === other.id), other);
  assert.deepEqual(fx.db.state.domain_events_outbox.find(row => row.id === event.id), event);
  assert.deepEqual(fx.db.state.follow_up_tasks.filter(task => task.id.startsWith("legacy-")), legacy);
  assert.equal(fx.db.state.form_post_submit_baselines.some(row => row.baseline_json.includes("other-woman-task")), false);
}
console.log("All 11 non-BHQ forms preserve identity/deadline and source completion; WQ/PEF task reconciliation, single successful edit, stale preview and downstream/expiry/owner guards passed.");
