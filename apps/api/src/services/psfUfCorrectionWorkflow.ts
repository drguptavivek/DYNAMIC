import { permitsPsfAge } from "./psfAgeEligibility";
import { generatePregnancySurveillanceTaskDescriptors, pregnancyDetected } from "@dynamic/event-core";
import { buildDetectedPregnancyId } from "@dynamic/shared-domain";
import type { TaskDescriptor } from "@dynamic/shared-workflow";
import { calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
import type { ClinicalWorkflowInput, ClinicalWorkflowPlan } from "./clinicalCorrectionWorkflow";

type Row = Record<string, any>;
const open = new Set(["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]);
const completed = new Set(["completed", "completed_on_time", "completed_late"]);
const code = (row: Row) => row.form_code || row.task_type;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const date = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : undefined;
const time = (row: Row) => new Date(row.created_offline_at ?? row.synced_at ?? row.created_at ?? 0).getTime();
export function resolveUfEddAnswer(answers: Row): unknown {
  return Object.prototype.hasOwnProperty.call(answers, "uf_edd_by_ultrasound") ? answers.uf_edd_by_ultrasound : answers.uf_edd;
}

/** Plan only: the correction transaction writes audits, typed projections and draft tombstones. */
export function planPsfUfCorrectionWorkflow(input: ClinicalWorkflowInput): ClinicalWorkflowPlan {
  const result: ClinicalWorkflowPlan = { descriptors: [], withdrawn: [], restored: [], taskUpdates: [], pregnancyPatch: {}, womanPatch: {}, warnings: [], handledFields: [] };
  const { source, before, after, household, member, pregnancy } = input;
  const fields = source.form_code === "UF" ? ["uf_edd_by_ultrasound", ...(!("uf_edd_by_ultrasound" in before) && !("uf_edd_by_ultrasound" in after) ? ["uf_edd"] : [])] : source.form_code === "PSF" ? ["psf_interview_date", "psf_same_address_status", "psf_current_marital_status", "psf_sterilization_status", "psf_hysterectomy_status", "psf_pregnant_now", "psf_last_menstrual_period"] : [];
  result.handledFields = fields.filter(field => !same(before[field], after[field]));
  if (!result.handledFields.length) return result;
  const womanId = input.woman?.woman_id || member.household_member_id;
  const pregnancies = (input.pregnancies || (pregnancy ? [pregnancy] : [])).filter(row => row.woman_id === womanId && row.household_id === household.household_id);
  const pregnancyIds = new Set(pregnancies.map(row => row.pregnancy_id));
  const owns = (row: Row) => row.household_id === household.household_id && (row.woman_id === womanId || row.subject_id === womanId || pregnancyIds.has(row.pregnancy_id) || pregnancyIds.has(row.subject_id));
  const responses = (input.effectiveResponses || input.responses).filter(row => (row.response_status ?? "primary") === "primary" && owns(row));
  const later = (row: Row) => row.form_response_id !== source.form_response_id && (time(row) > time(source) || time(row) === time(source) && row.form_response_id > source.form_response_id);
  const warn = (message: string) => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  if (source.form_code === "UF") {
    const edd = resolveUfEddAnswer(after);
    if (!pregnancy || !pregnancyIds.has(pregnancy.pregnancy_id) || source.subject_id !== pregnancy.pregnancy_id && after.uf_pregnancy_id !== pregnancy.pregnancy_id) warn("The saved ultrasound has no unambiguous pregnancy identity. Review it before correcting its EDD.");
    if (edd != null && edd !== "" && !date(edd)) warn("Enter a valid ultrasound EDD.");
    if (responses.some(row => code(row) === "UF" && later(row) && (row.subject_id === pregnancy?.pregnancy_id || row.answers_json?.uf_pregnancy_id === pregnancy?.pregnancy_id))) warn("A later accepted ultrasound exists for this pregnancy. Correct the latest EDD evidence instead.");
    result.pregnancyPatch = { edd_date: date(edd) ?? null };
    return result;
  }
  const conflict = getPsfAnswerConflict(after);
  if (conflict) warn(conflict);
  const tracking = calculatePsfTrackingDisposition(after), priorTracking = calculatePsfTrackingDisposition(before);
  const positive = Number(after.psf_pregnant_now) === 1 && tracking.disposition !== "stopped";
  const wasPositive = Number(before.psf_pregnant_now) === 1 && priorTracking.disposition !== "stopped";
  const anchor = date(after.psf_interview_date);
  if (!anchor) warn("Enter a valid PSF interview date before recalculating tasks.");
  if (household.cohort_status === "excluded" || household.baseline_enrollment_status === "not_enrolled" || household.closed_reason || member.usual_resident === false || member.member_status && member.member_status !== "active" || input.woman?.tracking_status === "terminated" || input.woman?.current_eligibility_status === "deceased") warn("This household or woman's current study state requires review before changing surveillance tasks.");
  if (responses.some(row => later(row) && ["PSF", "PEF", "PFF", "UF", "POF", "BAF", "SBF", "NFF", "CDF"].includes(code(row)))) warn("Later accepted surveillance or clinical work exists. Review that history before changing this PSF pathway.");
  const ownTasks = input.tasks.filter(task => owns(task) && !task.child_id && !["child", "household"].includes(task.subject_type));
  const protectedTask = (task: Row) => task.task_id === source.task_id || task.completed_at || completed.has(task.status) || responses.some(response => response.task_id === task.task_id);
  let managed: Row[] = [], desired: TaskDescriptor[] = [];
  if (tracking.disposition === "stopped") {
    managed = ownTasks.filter(task => ["PSF", "PEF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF"].includes(code(task)));
    result.womanPatch = { tracking_status: "not_tracked", current_eligibility_status: "not_eligible" };
  } else if (positive && anchor) {
    const detected = pregnancy || pregnancies.find(row => row.pregnancy_status === "active");
    if (detected?.enrollment_date || pregnancies.some(row => row.pregnancy_id !== detected?.pregnancy_id && ["active", "enrolled"].includes(row.pregnancy_status))) warn("An enrolled or parallel pregnancy exists. Review its identity before changing surveillance detection.");
    if (detected && detected.source_event_id !== source.form_response_id) warn("The existing pregnancy was detected by another accepted source. Review it before replacing its detection date.");
    const pregnancyId = detected?.pregnancy_id || buildDetectedPregnancyId(womanId, source.form_response_id);
    desired = pregnancyDetected.planWorkflow({ event: pregnancyDetected.buildEvent({ event_id: source.form_response_id, form_response_id: source.form_response_id, site_id: source.site_id, locality_code: source.locality_code, household_id: household.household_id, woman_id: womanId, detected_date: anchor, recorded_at: new Date(time(source)).toISOString() }) }).map(task => ({ ...task, pregnancy_id: pregnancyId }));
    managed = ownTasks.filter(task => code(task) === "PSF" || code(task) === "PEF" && (task.pregnancy_id === pregnancyId || task.source_event_id === source.form_response_id));
    result.womanPatch = { tracking_status: "enrolled", current_eligibility_status: "eligible" };
    result.pregnancyPatch = { detected_date: anchor, pregnancy_status: "active" };
    if (!detected) result.newPregnancy = { pregnancy_id: pregnancyId, woman_id: womanId, household_member_id: member.household_member_id, household_id: household.household_id, site_id: source.site_id, locality_code: source.locality_code, pregnancy_sequence: Math.max(0, ...pregnancies.map(row => Number(row.pregnancy_sequence) || 0)) + 1, detected_date: anchor, pregnancy_status: "active", detection_source: "psf", source_event_id: source.form_response_id };
  } else if (anchor) {
    managed = ownTasks.filter(task => code(task) === "PSF");
    if (wasPositive) {
      if (!pregnancy || pregnancy.source_event_id !== source.form_response_id || pregnancy.enrollment_date || pregnancy.outcome_recorded_date) warn("The detected pregnancy is not an unstarted track owned by this PSF. Review its history before reversing detection.");
      else {
        managed.push(...ownTasks.filter(task => code(task) === "PEF" && task.pregnancy_id === pregnancy.pregnancy_id));
        result.pregnancyPatch = { pregnancy_status: "closed" };
      }
    }
    // Keep the original eligibility anchor: an ordinary PSF visit does not restart its series.
    const anchors = [...new Set(managed.filter(task => code(task) === "PSF" && date(task.anchor_date)).map(task => task.anchor_date))];
    for (const eligibilityDate of anchors.length ? anchors : [anchor]) desired.push(...generatePregnancySurveillanceTaskDescriptors({ household_id: household.household_id, woman_id: womanId, eligibility_date: eligibilityDate, source_event_id: source.form_response_id }));
    result.womanPatch = { tracking_status: "not_pregnant", current_eligibility_status: "eligible" };
  }
  const restorable = (task: Row) => task.closed_reason === "clinical_form_correction" || priorTracking.disposition === "stopped" && String(task.closed_reason).startsWith("psf_tracking_stopped:") || wasPositive && task.closed_reason === "pregnancy_detected";
  const occurrence = (task: Row) => `${code(task)}|${task.protocol_visit_label || task.task_key}`;
  if (!permitsPsfAge(member.reported_age_years, responses.filter(row => code(row) === "WQ").sort((a,b) => time(b) - time(a))[0]?.answers_json?.wq_age_last_birthday)) desired = desired.filter(task => code(task) !== "PSF");
  const fixed = new Set(managed.filter(task => protectedTask(task) || !open.has(task.status) && !restorable(task)).map(occurrence));
  const required = new Set(desired.filter(task => !fixed.has(occurrence(task))).map(task => task.task_key));
  for (const descriptor of new Map(desired.map(task => [task.task_key, task])).values()) {
    if (fixed.has(occurrence(descriptor))) continue;
    const existing = ownTasks.find(task => task.task_key === descriptor.task_key);
    if (!existing) result.descriptors.push(descriptor);
    else if (!protectedTask(existing) && !open.has(existing.status) && restorable(existing)) result.restored.push({ task: existing, descriptor });
  }
  result.withdrawn = managed.filter(task => open.has(task.status) && !protectedTask(task) && !required.has(task.task_key));
  if (result.withdrawn.some(task => input.drafts.some(draft => draft.draft_status === "active" && (draft.task_id === task.task_id || draft.task_key === task.task_key)))) warn("An active saved draft exists on a task that would be withdrawn. Review the draft before changing its schedule.");
  return result;
}
