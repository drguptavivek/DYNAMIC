import { childDeathRecorded, generatePregnancySurveillanceTaskDescriptors, pregnancyDetected, promoteFormSubmission } from "@dynamic/event-core";
import { buildChildId, buildDetectedPregnancyId } from "@dynamic/shared-domain";
import { buildPffPefSnapshot, parsePffTaskSnapshot } from "../../lib/pffPrefillHelpers.js";
import { getLocalCalendarDate } from "../../lib/localDate.js";
import { normalizeTaskAttemptLimits } from "../worklist/taskWorklist.js";
import { terminateWomanState } from "../tasks/womanTermination.js";
import { isWqVisitorAnswers } from "./wqVisitorExclusion.js";
import { isPefNegativeUptAnswers } from "../../lib/pefPrefillHelpers.js";
import { isPsfAgeEligibleInState, calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
import { stopPsfTrackingState } from "../tasks/psfTrackingStop.js";

export const POST_SUBMIT_FORM_CODES = ["WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
const terminal = new Set(["completed", "completed_on_time", "completed_late", "missed", "cancelled", "superseded", "closed", "closed_final_reason"]);
const clone = value => JSON.parse(JSON.stringify(value));

// The shared event kernel owns the study rules; this adapter only projects its output into offline rows.
export function projectFormPostSubmitState({ response, taskContext = {}, state: initial, timestamp = response.submitted_at }) {
  let state = clone(initial);
  const answers = response.answers_json || {};
  const code = response.form_code;
  if (code === "PSF") {
    const conflict = getPsfAnswerConflict(answers);
    if (conflict) throw new Error(conflict);
  }
  if (!POST_SUBMIT_FORM_CODES.includes(code)) throw new Error("This questionnaire is not available for this correction.");
  const sourceTask = taskContext;
  const womanId = sourceTask.woman_id || sourceTask.household_member_id || answers.pof_woman_hh_member_id || answers.baf_woman_hh_member_id ||
    parsePffTaskSnapshot(sourceTask).pef_woman_hh_member_id ||
    state.pregnancies.find(row => row.pregnancy_id === (sourceTask.pregnancy_id || response.subject_id))?.woman_id ||
    (["WQ", "PEF", "PSF"].includes(code) ? response.subject_id : null);
  const pregnancyId = sourceTask.pregnancy_id ||
    (code === "PEF" ? answers.pef_pregnancy_id || answers.pregnancy_id || buildDetectedPregnancyId(response.subject_id, response.id) : response.subject_type === "pregnancy" ? response.subject_id : null);
  const upsert = (table, key, row) => {
    const at = state[table].findIndex(item => item[key] === row[key]);
    if (at < 0) state[table].push(row); else state[table][at] = { ...state[table][at], ...row };
  };
  const changeTasks = (matches, change) => {
    state.follow_up_tasks = state.follow_up_tasks.map(task => matches(task) && !terminal.has(task.status) && !terminal.has(task.lifecycle_status)
      ? { ...task, ...change, updated_at: timestamp } : task);
  };
  const taskFrom = descriptor => {
    const existing = state.follow_up_tasks.find(task => task.task_key === descriptor.task_key);
    const planned = !["HHQ", "WQ"].includes(descriptor.task_type) && (descriptor.window_start || descriptor.target_date || "") > getLocalCalendarDate();
    const task = normalizeTaskAttemptLimits({
      id: existing?.id || `local-edit-task:${response.id}:${descriptor.task_key}`, task_key: descriptor.task_key,
      household_id: descriptor.household_id, subject_type: descriptor.subject_type, subject_id: descriptor.subject_id,
      woman_id: descriptor.woman_id, pregnancy_id: descriptor.pregnancy_id, child_id: descriptor.child_id,
      subject_name: sourceTask.subject_name, task_type: descriptor.task_type, form_code: descriptor.form_code,
      protocol_visit_label: descriptor.protocol_visit_label, default_expected_mode: descriptor.default_expected_mode,
      target_date: descriptor.target_date, window_start: descriptor.window_start, window_end: descriptor.deadline_date,
      status: "open", lifecycle_status: planned ? "planned" : "open", failed_attempt_count: 0,
      max_failed_attempts: descriptor.max_failed_attempts, requires_final_close_reason: descriptor.requires_final_close_reason ? 1 : 0,
      form_availability: descriptor.form_availability || "available", disabled_reason: descriptor.disabled_reason || null,
      assigned_locality_code: String(response.locality_code || ""), rules_version: descriptor.rules_version,
      generation_source: descriptor.generation_source, source_event_id: descriptor.source_event_id,
      source_form_response_id: response.id, sync_status: "pending", created_at: response.submitted_at, updated_at: timestamp,
    });
    if (descriptor.task_type === "PFF") task.pff_pef_snapshot_json = code === "PEF"
      ? JSON.stringify(buildPffPefSnapshot({ ...answers, pef_pregnancy_id: pregnancyId, pef_woman_hh_member_id: womanId }))
      : sourceTask.pff_pef_snapshot_json || null;
    return task;
  };
  const addTasks = descriptors => {
    for (const descriptor of descriptors) {
      if (descriptor.task_type === "PSF" && !isPsfAgeEligibleInState(state, descriptor.woman_id || descriptor.subject_id, code === "WQ" ? answers : undefined)) continue;
      const existing = state.follow_up_tasks.find(task => task.task_key === descriptor.task_key);
      if (existing && (terminal.has(existing.status) || terminal.has(existing.lifecycle_status))) continue;
      upsert("follow_up_tasks", "task_key", taskFrom(descriptor));
    }
  };
  const addEvent = event => {
    if (!event) return;
    upsert("domain_events_outbox", "id", { id: event.event_id, event_type: event.event_type,
      payload: JSON.stringify(event), created_at: response.submitted_at, updated_at: timestamp, sync_status: "pending" });
  };
  const promote = (eventId, context = {}, subjectId = response.subject_id) => promoteFormSubmission({ form_code: code, event_id: eventId,
    site_id: Number(response.site_id), locality_code: String(response.locality_code || ""), household_id: response.household_id,
    subject_id: subjectId, answers_json: answers, recorded_at: response.submitted_at, task_id: response.task_id,
    task_key: response.task_key || sourceTask.task_key, form_response_id: response.id, device_id: response.device_id,
    user_id: response.user_id, context });
  const resumePsf = (restoreAfterEnrollment = false) => {
    if (state.eligible_women.some(row => row.woman_id === womanId && row.current_eligibility_status === "deceased")) return;
    const active = state.pregnancies.find(row => row.woman_id === womanId && row.pregnancy_status === "active");
    const prior = state.follow_up_tasks.filter(task => task.subject_id === womanId && task.task_type === "PSF");
    const resumeDate = answers.pff_visit_date || response.submitted_at.slice(0, 10);
    for (const task of prior) {
      if (!isPsfAgeEligibleInState(state, womanId)) continue;
      if ((task.status === "cancelled" && task.closed_reason === "pregnancy_detected" && (!restoreAfterEnrollment || !task.window_end || task.window_end >= resumeDate)) ||
        (restoreAfterEnrollment && ["cancelled", "superseded"].includes(task.status) && task.closed_reason === "pregnancy_enrolled" && (!task.window_end || task.window_end >= resumeDate))) {
        Object.assign(task, { status: "planned", lifecycle_status: "planned", closed_reason: null, closed_at: null, updated_at: timestamp });
      }
    }
    state.pregnancies = state.pregnancies.map(row => row.woman_id === womanId && row.pregnancy_status === "active" ? { ...row, pregnancy_status: "closed", updated_at: timestamp } : row);
    state.eligible_women = state.eligible_women.map(row => row.woman_id === womanId || row.household_member_id === womanId ? { ...row, tracking_status: "not_pregnant", sync_status: "pending", updated_at: timestamp } : row);
    const actionable = prior.some(task => !terminal.has(task.status));
    if ((!restoreAfterEnrollment && !prior.length) || (restoreAfterEnrollment && !actionable)) {
      const anchor = restoreAfterEnrollment && prior.length ? resumeDate : active?.detected_date || sourceTask.anchor_date || answers.pef_enrollment_date || answers.pff_visit_date || response.submitted_at.slice(0, 10);
      addTasks(generatePregnancySurveillanceTaskDescriptors({ household_id: response.household_id, woman_id: womanId, eligibility_date: anchor, source_event_id: response.id }));
    }
  };

  if (code === "WQ") {
    if (isWqVisitorAnswers(answers)) {
      state.eligible_women = state.eligible_women.map(row => row.woman_id === womanId || row.household_member_id === womanId
        ? { ...row, wq_status: "excluded", tracking_status: "not_tracked", current_eligibility_status: "excluded", sync_status: "pending", updated_at: timestamp } : row);
      changeTasks(task => task.subject_id === womanId && ["WQ", "PSF", "PEF"].includes(task.task_type) && task.id !== response.task_id,
        { status: "superseded", lifecycle_status: "superseded", closed_reason: "wq_visitor_excluded", closed_at: timestamp });
    } else if ([1, 2, 98].includes(Number(answers.wq_pregnant))) {
      const promotion = promote(`local-wq-completed:${response.subject_id}:${response.id}`, { woman_id: womanId });
      addEvent(promotion?.event);
      addTasks((promotion?.task_descriptors || []).map(task => Number(answers.wq_pregnant) === 1 && task.task_type === "PEF"
        ? { ...task, pregnancy_id: buildDetectedPregnancyId(response.subject_id, response.id) } : task));
    }
  } else if (code === "PEF") {
    if (isPefNegativeUptAnswers(answers)) resumePsf();
    else {
      const promotion = promote(`local-pregnancy-enrolled:${pregnancyId}:${response.id}`, { pregnancy_id: pregnancyId, woman_id: womanId, household_member_id: response.subject_id });
      if (promotion) {
        upsert("pregnancies", "pregnancy_id", { ...promotion.projection, pregnancy_sequence: sourceTask.pregnancy_sequence || 1,
          source_form_response_id: response.id, source_sync_status: response.sync_status, sync_status: "pending", created_at: response.submitted_at, updated_at: timestamp });
        addEvent(promotion.event); addTasks(promotion.task_descriptors);
        changeTasks(task => task.household_id === response.household_id && task.subject_id === response.subject_id && task.task_type === "PSF",
          { status: "superseded", lifecycle_status: "superseded", closed_reason: "pregnancy_enrolled", closed_at: timestamp });
      }
    }
  } else if (code === "PFF") {
    if (!womanId) throw new Error("The woman's identity is missing from this pregnancy task.");
    const promotion = promote(`local-pregnancy-followup:${response.subject_id}:${response.id}`, { pregnancy_id: pregnancyId, woman_id: womanId });
    addEvent(promotion?.event);
    if (Number(answers.pff_vital_migration_status_woman) === 2) {
      state = terminateWomanState(state, { womanId, pregnancyId, householdId: response.household_id, timestamp });
    } else {
      addTasks(promotion?.task_descriptors || []);
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(answers.pff_visit_date || ""))) changeTasks(task => task.task_type === "PFF" && task.subject_id === pregnancyId && task.id !== response.task_id, { pff_last_visit_date: answers.pff_visit_date });
      const status = Number(answers.pff_pregnancy_status);
      if ([2, 3].includes(status)) changeTasks(task => task.task_type === "PFF" && task.pregnancy_id === pregnancyId && task.id !== response.task_id,
        { status: "superseded", lifecycle_status: "superseded", closed_reason: status === 3 ? "never_pregnant" : "pregnancy_outcome_reported", closed_at: timestamp });
      if (status === 3) resumePsf(true);
    }
  } else if (code === "POF") {
    const id = pregnancyId || answers.pof_pregnancy_id;
    const woman = womanId || answers.pof_woman_hh_member_id;
    if (id && woman) {
      const promotion = promote(`local-pregnancy-outcome:${id}:${response.id}`, { pregnancy_id: id, woman_id: woman }, id);
      addEvent(promotion?.event); addTasks(promotion?.task_descriptors || []);
      if (promotion) addTasks(generatePregnancySurveillanceTaskDescriptors({ household_id: response.household_id, woman_id: woman,
        eligibility_date: promotion.event.payload.outcome_date, source_event_id: promotion.event.event_id }));
    }
  } else if (code === "PSF" && calculatePsfTrackingDisposition(answers).disposition === "stopped" && womanId) {
    const { cancelledTasks, ...stopped } = stopPsfTrackingState(state, { womanId, householdId: response.household_id,
      currentTaskId: response.task_id, stopReason: calculatePsfTrackingDisposition(answers).stopReason, timestamp });
    state = stopped;
  } else if (code === "PSF" && Number(answers.psf_pregnant_now) === 1 && womanId) {
    const promotion = pregnancyDetected.promoteEvidence({ event_id: `local-pregnancy-detected:${womanId}:${response.id}`,
      site_id: Number(response.site_id), locality_code: String(response.locality_code || ""), household_id: response.household_id,
      woman_id: womanId, detected_date: answers.psf_interview_date || response.submitted_at.slice(0, 10), recorded_at: response.submitted_at,
      task_id: response.task_id, task_key: response.task_key, form_response_id: response.id, device_id: response.device_id });
    changeTasks(task => task.household_id === response.household_id && task.subject_id === womanId && task.task_type === "PSF",
      { status: "cancelled", lifecycle_status: "cancelled", closed_reason: "pregnancy_detected", closed_at: timestamp });
    addEvent(promotion.event); addTasks(promotion.task_descriptors.map(task => task.task_type === "PEF"
      ? { ...task, pregnancy_id: buildDetectedPregnancyId(womanId, response.id) } : task));
  } else if (["BAF", "NFF", "CDF"].includes(code)) {
    const pregnancy = pregnancyId || answers.baf_pregnancy_id;
    const woman = womanId || answers.baf_woman_hh_member_id;
    const rank = /^BAF-birth-(\d+)$/.exec(String(sourceTask.protocol_visit_label || ""));
    const child = sourceTask.child_id || answers.baf_birth_id || (response.subject_type === "child" ? response.subject_id : null) ||
      (pregnancy && rank ? buildChildId({ pregnancy_id: pregnancy, birth_rank: Number(rank[1]) }) : null);
    if (child && pregnancy && woman) {
      let promotion;
      if (code === "NFF" && Number(answers.nff_child_vital_status) === 2) {
        promotion = childDeathRecorded.promoteEvidence({ event_id: `local-child-death:${child}:${response.id}`,
          site_id: Number(response.site_id), locality_code: String(response.locality_code || ""), household_id: response.household_id,
          pregnancy_id: pregnancy, woman_id: woman, child_id: child, death_date: answers.nff_interview_date || response.submitted_at.slice(0, 10),
          recorded_at: response.submitted_at, task_id: response.task_id, task_key: response.task_key, form_response_id: response.id, device_id: response.device_id });
      } else if (code === "CDF" || code === "BAF" && (sourceTask.birth_date || answers.baf_birth_date) &&
        [1, 2].includes(Number(answers.baf_vital_status_infant_birth)) && [1, 2].includes(Number(answers.baf_child_vital_status))) {
        promotion = promote(`local-${code.toLowerCase()}:${child}:${response.id}`, { pregnancy_id: pregnancy, woman_id: woman, child_id: child,
          birth_date: sourceTask.birth_date || answers.baf_birth_date, birth_status: Number(answers.baf_vital_status_infant_birth) === 2 ? "stillbirth" : "live_birth",
          current_vital_status: Number(answers.baf_child_vital_status) === 2 ? "deceased" : "alive", death_date: sourceTask.death_date || answers.baf_death_date }, child);
      }
      addEvent(promotion?.event);
      addTasks((promotion?.task_descriptors || []).filter(task => code !== "CDF" || task.task_type !== "CDF").map(task => ({ ...task, pregnancy_id: task.pregnancy_id || pregnancy })));
    }
  }
  return state;
}
