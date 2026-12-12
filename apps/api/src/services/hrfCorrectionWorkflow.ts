import { eligibleWomanIdentified } from "@dynamic/event-core";
import type { TaskDescriptor } from "@dynamic/shared-workflow";
import type { ClinicalWorkflowInput, ClinicalWorkflowPlan } from "./clinicalCorrectionWorkflow";
// @ts-expect-error Shared pure JavaScript behavior is covered by HRF correction tests.
import { calculateHrfPregnancyTrackingEligibilityValue } from "../../../../expo/src/lib/householdRoundsSurveyBehaviors.js";

type Row = Record<string, any>;
export type HrfCorrectionPlan = ClinicalWorkflowPlan & {
  memberPatches: { member: Row; patch: Row }[];
  womanPatches: { womanId: string; patch: Row }[];
};
const open = new Set(["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]);
const completed = new Set(["completed", "completed_on_time", "completed_late"]);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const eligible = (row: Row) => calculateHrfPregnancyTrackingEligibilityValue(row) === 1;
const code = (row: Row) => row.form_code || row.task_type;
const time = (row: Row) => new Date(row.created_offline_at ?? row.synced_at ?? row.created_at ?? 0).getTime();
const date = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const fields = ["hrf_interview_date", "hrf_new_woman_joined", "hrf_new_women_count", "hrf_new_women", "hrf_result_interview"];

/** Existing HRF people only: corrections cannot fabricate a roster or replay household enrollment. */
export function planHrfCorrectionWorkflow(input: ClinicalWorkflowInput & { members: Row[]; women?: Row[] }): HrfCorrectionPlan {
  const result: HrfCorrectionPlan = { descriptors: [], withdrawn: [], restored: [], taskUpdates: [], pregnancyPatch: {}, womanPatch: {}, warnings: [], handledFields: [], memberPatches: [], womanPatches: [] };
  const { source, before, after, household } = input;
  result.handledFields = fields.filter(field => !same(before[field], after[field]));
  if (!result.handledFields.length) return result;
  const warn = (message: string) => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  const rows: Row[] = Array.isArray(after.hrf_new_women) ? after.hrf_new_women : [];
  const oldRows: Row[] = Array.isArray(before.hrf_new_women) ? before.hrf_new_women : [];
  if (rows.length !== oldRows.length || rows.some((row, index) => !same(row.hrf_new_woman_line_number, oldRows[index]?.hrf_new_woman_line_number))) {
    warn("Keep the recorded HRF women and their line numbers in the original order. Adding or removing people requires a verified identity workflow.");
    return result;
  }
  const scheduleChanged = !same(before.hrf_interview_date, after.hrf_interview_date) || !same(before.hrf_new_woman_joined, after.hrf_new_woman_joined) || !same(before.hrf_new_women_count, after.hrf_new_women_count) || rows.some((row, index) => ["hrf_new_woman_age_years", "hrf_new_woman_current_marital_status"].some(key => !same(oldRows[index]?.[key], row[key])));
  if (scheduleChanged && Number(after.hrf_new_woman_joined) === 1 && Number(after.hrf_new_women_count) !== rows.length) warn("The HRF new-women count must match the existing recorded roster. Review the roster without adding or deleting people.");
  if (scheduleChanged && !date(after.hrf_interview_date)) warn("Enter a valid HRF interview date before recalculating BWQ work.");
  if (!same(before.hrf_result_interview, after.hrf_result_interview) && Number(after.hrf_result_interview) !== 1) warn("A corrected HRF household relocation or incomplete interview requires household lifecycle review before changing its people or task schedule.");
  if (scheduleChanged && (household.closed_reason || household.cohort_status === "excluded" || household.baseline_enrollment_status === "not_enrolled")) warn("The household is closed or excluded. Review its study state before changing HRF eligibility.");
  const responses = (input.effectiveResponses || input.responses).filter(response => (response.response_status ?? "primary") === "primary" && response.household_id === household.household_id);
  const usedIds = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const old = oldRows[index];
    const rowChanged = !same(old, row);
    const rowScheduleChanged = rowChanged && ["hrf_new_woman_age_years", "hrf_new_woman_current_marital_status"].some(key => !same(old[key], row[key])) || !same(before.hrf_interview_date, after.hrf_interview_date) || !same(before.hrf_new_woman_joined, after.hrf_new_woman_joined);
    if (!rowChanged && !rowScheduleChanged) continue;
    const line = String(row.hrf_new_woman_line_number ?? "");
    const id = /^\d{1,2}$/.test(line) ? `${household.household_id}-${line.padStart(2, "0")}` : "";
    const member = input.members.find(value => value.household_member_id === id && value.household_id === household.household_id && Number(value.site_id) === Number(household.site_id) && value.locality_code === household.locality_code);
    if (!member || !id || usedIds.has(id)) {
      if (rowScheduleChanged) warn(`HRF woman ${index + 1} has no unique existing household member. Review her identity before correcting projected data or BWQ work.`);
      continue;
    }
    usedIds.add(id);
    if (Number(member.sex) !== 2 || member.member_status && member.member_status !== "active" || member.usual_resident === false) warn(`The current member state for ${id} requires review before changing this HRF woman's data.`);
    if (responses.some(response => response.form_code === "HRF" && response.form_response_id !== source.form_response_id && time(response) > time(source) && (response.answers_json?.hrf_new_women || []).some((later: Row) => String(later.hrf_new_woman_line_number).padStart(2, "0") === line.padStart(2, "0")))) warn(`A later accepted HRF records ${id}. Review that round before changing this earlier record.`);
    const patch: Row = {};
    for (const [answer, column] of [["hrf_new_woman_name", "name"], ["hrf_new_woman_relationship_to_head", "relationship_to_head"], ["hrf_new_woman_age_years", "reported_age_years"], ["hrf_new_woman_current_marital_status", "marital_status"], ["hrf_new_woman_last_residence_place", "last_residence_place"]]) {
      if (!same(old[answer], row[answer])) patch[column] = row[answer] == null || row[answer] === "" ? null : column === "name" ? row[answer] : Number(row[answer]);
    }
    if (!same(old.hrf_new_woman_residence_duration, row.hrf_new_woman_residence_duration)) {
      for (const unit of ["months", "years"]) patch[`residence_${unit}`] = row.hrf_new_woman_residence_duration?.[unit] == null || row.hrf_new_woman_residence_duration?.[unit] === "" ? null : Number(row.hrf_new_woman_residence_duration[unit]);
    }
    if (Object.hasOwn(patch, "reported_age_years") && date(after.hrf_interview_date)) {
      patch.reported_age_as_of_date = after.hrf_interview_date;
      if (patch.reported_age_years !== null && (!member.date_of_birth || member.date_of_birth_precision === "inferred_from_age")) {
        patch.date_of_birth = `${Number(after.hrf_interview_date.slice(0, 4)) - patch.reported_age_years}-01-01`;
        patch.date_of_birth_precision = "inferred_from_age";
      }
    }
    const woman = input.women?.find(value => value.household_member_id === id && value.household_id === household.household_id);
    const womanId = woman?.woman_id || id;
    const nextEligible = Number(after.hrf_new_woman_joined) === 1 && eligible(row);
    const previouslyEligible = Number(before.hrf_new_woman_joined) === 1 && eligible(old);
    if (rowScheduleChanged) {
      patch.woman_questionnaire_eligible = nextEligible;
      const pregnancyIds = new Set((input.pregnancies || []).filter(value => value.woman_id === womanId || value.household_member_id === id).map(value => value.pregnancy_id));
      const ownTasks = input.tasks.filter(task => task.household_id === household.household_id && !task.child_id && task.subject_type !== "child" && (task.woman_id === womanId || [id, womanId].includes(task.subject_id)));
      const ownTaskIds = new Set(ownTasks.map(task => task.task_id));
      const ownResponses = responses.filter(response => response.form_response_id !== source.form_response_id && (ownTaskIds.has(response.task_id) || [id, womanId].includes(response.subject_id) || pregnancyIds.has(response.subject_id)));
      if (previouslyEligible !== nextEligible && ownResponses.some(response => ["WQ", "PSF", "PEF", "PFF", "UF", "POF", "BAF", "SBF", "NFF", "CDF"].includes(code(response)))) warn(`Accepted downstream work exists for ${id}. Review that history before reversing her HRF eligibility.`);
      if (woman && (woman.tracking_status === "terminated" || ["deceased", "excluded"].includes(woman.current_eligibility_status))) warn(`The tracking state for ${id} is terminal. Review it before changing eligibility.`);
      const candidates = ownTasks.filter(task => code(task) === "WQ" && task.protocol_visit_label === "baseline");
      const protectedTask = (task: Row) => !!task.completed_at || completed.has(task.status) || responses.some(response => response.task_id === task.task_id);
      const fixed = candidates.some(task => protectedTask(task) || !open.has(task.status || "planned") && task.closed_reason !== "clinical_form_correction");
      let desired: TaskDescriptor[] = [];
      if (nextEligible && !fixed && !ownResponses.some(response => code(response) === "WQ") && date(after.hrf_interview_date)) desired = eligibleWomanIdentified.planWorkflow({ event: eligibleWomanIdentified.buildEvent({ event_id: source.form_response_id, form_response_id: source.form_response_id, household_id: household.household_id, site_id: household.site_id, locality_code: household.locality_code, woman_id: womanId, eligibility_start_date: after.hrf_interview_date, recorded_at: new Date(time(source)).toISOString() }) });
      const keys = new Set(desired.map(task => task.task_key));
      result.withdrawn.push(...candidates.filter(task => open.has(task.status || "planned") && !protectedTask(task) && !keys.has(task.task_key)));
      for (const descriptor of desired) {
        const existing = candidates.find(task => task.task_key === descriptor.task_key);
        if (!existing) result.descriptors.push(descriptor);
        else if (!protectedTask(existing) && !open.has(existing.status || "planned") && existing.closed_reason === "clinical_form_correction") result.restored.push({ task: existing, descriptor });
      }
      result.womanPatches.push({ womanId, patch: { current_eligibility_status: nextEligible ? "eligible" : "not_eligible", ...(nextEligible && date(after.hrf_interview_date) ? { eligibility_start_date: after.hrf_interview_date, eligibility_source_event_id: source.form_response_id } : {}) } });
    }
    if (Object.keys(patch).length) result.memberPatches.push({ member, patch });
  }
  if (result.withdrawn.some(task => input.drafts.some(draft => draft.draft_status === "active" && (draft.task_id === task.task_id || draft.task_key === task.task_key)))) warn("An active saved draft exists on BWQ work that would be withdrawn. Review the draft before changing HRF eligibility.");
  return result;
}
