import { eligibleWomanIdentified, householdBaselineConfirmed } from "@dynamic/event-core";
import type { TaskDescriptor } from "@dynamic/shared-workflow";
import { getHhqDwellingExclusion } from "../../../../shared/householdDwellingOutcome.cjs";

type Row = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const open = new Set(["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]);
const completed = new Set(["completed", "completed_on_time", "completed_late"]);
const lifecycle = ["hhq_interview_date", "hhq_competent_respondent_available", "hhq_consent_study_provide_pis_explain_study_adult_member", "hhq_result_interview", "hhq_competent_respondent_other_specify"];
const code = (task: Row) => task.form_code || task.task_type;
const enrolled = (answers: Row) => !getHhqDwellingExclusion(answers) && Number(answers.hhq_competent_respondent_available) === 1 && Number(answers.hhq_consent_study_provide_pis_explain_study_adult_member) === 1 && Number(answers.hhq_result_interview) === 1;
const eligible = (row: Row) => Number(row.member_sex) === 2 && Number(row.member_age_years) >= 18 && Number(row.member_age_years) <= 49 && Number(row.member_marital_status) > 0 && Number(row.member_marital_status) !== 7;
function occurrence(task: Row) { return [code(task), task.subject_id, task.protocol_visit_label].join("|"); }

export function planBhqCorrectionWorkflow(input: { before: Row; after: Row; source: Row; household: Row; members: Row[]; tasks: Row[]; responses: Row[]; drafts: Row[]; pregnancies: Row[] }) {
  const { before, after, source, household, tasks, responses, drafts } = input;
  const changed = lifecycle.some(name => !same(before[name], after[name]));
  const result = { changed, descriptors: [] as TaskDescriptor[], withdrawn: [] as Row[], restored: [] as { task: Row; descriptor: TaskDescriptor }[], householdPatch: {} as Row, warnings: [] as string[] };
  if (!changed) return result;
  const beforeEnrolled = enrolled(before), afterEnrolled = enrolled(after), exclusion = getHhqDwellingExclusion(after);
  const refused = Number(after.hhq_consent_study_provide_pis_explain_study_adult_member) === 2 || Number(after.hhq_result_interview) === 6;
  if (!afterEnrolled && !exclusion && !refused) {
    result.warnings.push("The corrected interview is incomplete or requires a household revisit. Review its visit outcome before changing completed baseline work.");
    return result;
  }
  const baseline = after.hhq_interview_date;
  if (typeof baseline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(baseline) || !Number.isFinite(Date.parse(`${baseline}T00:00:00Z`))) {
    result.warnings.push("A valid recorded BHQ interview date is required before recalculating household work."); return result;
  }
  const primary = responses.filter(response => (response.response_status ?? "primary") === "primary");
  if (beforeEnrolled !== afterEnrolled && (primary.some(response => response.form_response_id !== source.form_response_id && ["WQ", "PEF", "PFF", "POF", "PSF", "UF", "BAF", "SBF", "NFF", "CDF"].includes(response.form_code)) || input.pregnancies.length)) {
    result.warnings.push("Accepted downstream clinical work exists. Review that evidence before reversing household enrollment; completed records are preserved.");
  }
  if (afterEnrolled && (household.closed_reason || household.cohort_status === "excluded" || ["excluded","not_enrolled"].includes(household.baseline_enrollment_status)) && (beforeEnrolled || !tasks.some(task => task.closed_reason === "bhq_form_correction"))) result.warnings.push("This household was closed independently. Its baseline cannot be reopened by changing an answer alone.");
  result.householdPatch = {
    baseline_completed_date: baseline, consent_status: afterEnrolled ? "Yes" : "No", result_interview: exclusion?.outcome ?? after.hhq_result_interview,
    baseline_enrollment_status: afterEnrolled ? "enrolled" : "not_enrolled", cohort_status: afterEnrolled ? (beforeEnrolled ? household.cohort_status || "listed" : "listed") : "excluded",
    closed_reason: afterEnrolled ? null : exclusion?.reason_text ?? exclusion?.reason ?? "consent_refused",
  };
  const protectedIds = new Set(primary.map(response => response.task_id).filter(Boolean));
  const protectedTask = (task: Row) => completed.has(task.status) || task.completed_at || protectedIds.has(task.task_id);
  const candidates = tasks.filter(task => task.household_id === household.household_id && task.task_id !== source.task_id &&
    (!afterEnrolled || code(task) === "HRF" || code(task) === "WQ" && task.protocol_visit_label === "baseline"));
  const terminalOccurrences = new Set(candidates.filter(task => protectedTask(task) || !open.has(task.status || "planned") && task.closed_reason !== "bhq_form_correction").map(occurrence));
  let desired: TaskDescriptor[] = [];
  if (afterEnrolled) {
    const common = { event_id: source.form_response_id, form_response_id: source.form_response_id, household_id: household.household_id, site_id: household.site_id, locality_code: household.locality_code, recorded_at: new Date(source.created_offline_at || source.created_at || `${baseline}T00:00:00Z`).toISOString() };
    desired.push(...householdBaselineConfirmed.planWorkflow({ event: householdBaselineConfirmed.buildEvent({ ...common, household_number: household.household_number, structure_map_id: household.structure_map_id, baseline_date: baseline }) }));
    for (const [index, row] of (after.hhq_household_members || []).entries()) {
      const id = String(row.member_individual_id || `${household.household_id}-${String(row.member_line_number || index + 1).padStart(2, "0")}`);
      const member = input.members.find(value => value.household_member_id === id);
      if (!eligible(row) || !member || member.member_status !== "active" || !member.usual_resident || primary.some(response => response.form_code === "WQ" && response.subject_id === id)) continue;
      desired.push(...eligibleWomanIdentified.planWorkflow({ event: eligibleWomanIdentified.buildEvent({ ...common, woman_id: id, eligibility_start_date: baseline }) }));
    }
    desired = desired.filter(descriptor => !terminalOccurrences.has(occurrence(descriptor)));
  }
  const desiredKeys = new Set(desired.map(descriptor => descriptor.task_key));
  result.withdrawn = candidates.filter(task => open.has(task.status || "planned") && !protectedTask(task) && !desiredKeys.has(task.task_key));
  for (const descriptor of desired) {
    const existing = tasks.find(task => task.task_key === descriptor.task_key);
    if (!existing) result.descriptors.push(descriptor);
    else if (!protectedTask(existing) && !open.has(existing.status || "planned") && existing.closed_reason === "bhq_form_correction") result.restored.push({ task: existing, descriptor });
  }
  if (result.withdrawn.some(task => drafts.some(draft => draft.draft_status === "active" && (draft.task_id === task.task_id || draft.task_key === task.task_key)))) result.warnings.push("An active saved draft belongs to work that would be withdrawn. Review that draft before applying the corrected household schedule.");
  return result;
}
