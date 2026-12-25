import { permitsPsfAge } from "./psfAgeEligibility";
import { appliedCorrectionPregnancyId } from "./clinicalCorrectionLineage";
import { generatePregnancySurveillanceTaskDescriptors, promoteFormSubmission } from "@dynamic/event-core";
import { buildDetectedPregnancyId } from "@dynamic/shared-domain";
import { planHrfCorrectionWorkflow } from "./hrfCorrectionWorkflow";
import { planOutcomeChildCorrectionWorkflow } from "./outcomeChildCorrectionWorkflow";
import { planPsfUfCorrectionWorkflow } from "./psfUfCorrectionWorkflow";
import type { TaskDescriptor } from "@dynamic/shared-workflow";

type Row = Record<string, any>;
export type ClinicalWorkflowInput = {
  events?: Row[];
  source: Row; before: Row; after: Row; pregnancy?: Row; woman?: Row; household: Row; member: Row;
  members?: Row[]; women?: Row[]; householdPregnancies?: Row[]; children?: Row[]; outcomes?: Row[]; tasks: Row[]; responses: Row[]; drafts: Row[]; effectiveResponses?: Row[]; pregnancies?: Row[]; today?: string;
};
export type ClinicalWorkflowPlan = {
  descriptors: TaskDescriptor[]; withdrawn: Row[]; restored: { task: Row; descriptor: TaskDescriptor }[];
  taskUpdates: { task: Row; descriptor: TaskDescriptor }[];
  pregnancyPatch: Row; womanPatch: Row; newPregnancy?: Row; childPatches?: { child_id: string; patch: Row }[]; newChildren?: Row[]; outcomePatch?: { pregnancy_outcome_id: string; patch: Row }; memberPatches?: { member: Row; patch: Row }[]; womanPatches?: { womanId: string; patch: Row }[]; warnings: string[]; handledFields: string[];
};
const open = new Set(["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]);
const completed = new Set(["completed", "completed_on_time", "completed_late"]);
const correctionClosure = "clinical_form_correction";
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const primary = (response: Row) => (response.response_status ?? "primary") === "primary";
const form = (task: Row) => task.form_code || task.task_type;
const date = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value ? value : undefined;
const submitted = (response: Row) => new Date(response.created_offline_at ?? response.synced_at ?? response.created_at ?? 0).getTime();
const occurrence = (task: Row) => `${form(task)}|${task.subject_id || task.child_id || task.woman_id || ""}|${task.protocol_visit_label || task.task_key?.split("|")[4] || task.task_id}`;
const protectedTask = (task: Row, responses: Row[]) => !!task.completed_at || completed.has(task.status) || responses.some(response => primary(response) && response.task_id === task.task_id);
const taskForPregnancy = (task: Row, pregnancyId: string) => task.pregnancy_id === pregnancyId || task.subject_type === "pregnancy" && task.subject_id === pregnancyId;

/** Reconcile accepted evidence without replaying submission side effects or reopening completed visits. */
export function planClinicalCorrectionWorkflow(input: ClinicalWorkflowInput): ClinicalWorkflowPlan {
  if (input.source.form_code === "HRF") return planHrfCorrectionWorkflow({ ...input, members: input.members || [], pregnancies: input.householdPregnancies || input.pregnancies });
  if (["PSF", "UF"].includes(input.source.form_code)) return planPsfUfCorrectionWorkflow(input);
  const result: ClinicalWorkflowPlan = { descriptors: [], withdrawn: [], restored: [], taskUpdates: [], pregnancyPatch: {}, womanPatch: {}, warnings: [], handledFields: [] };
  if (["POF", "BAF", "SBF", "NFF", "CDF"].includes(input.source.form_code)) {
    const extra = planOutcomeChildCorrectionWorkflow(input);
    Object.assign(result, { handledFields: extra.handledFields, warnings: extra.warnings, pregnancyPatch: extra.pregnancyPatch, womanPatch: extra.womanPatch,
      childPatches: extra.childPatches, newChildren: extra.newChildren, outcomePatch: extra.outcomePatch });
    return reconcileClinicalTasks(result, input, extra.managed, extra.desired, new Set(extra.normalRestoreReasons));
  }
  const { source, before, after, household, member } = input;
  const changes = Object.keys({ ...before, ...after }).filter(key => !same(before[key], after[key]));
  const fields: Record<string, string[]> = { WQ: ["wq_interview_date", "wq_pregnant", "wq_age_last_birthday"], PEF: ["pef_enrollment_date", "pef_on_spot_upt_result", "pef_any_time_during_pregnancy_ultrasound"], PFF: ["pff_visit_date", "pff_pregnancy_status", "pff_vital_migration_status_woman"] };
  if (source.form_code === "WQ" && !changes.some(key => ["wq_interview_date", "wq_age_last_birthday"].includes(key))) return result;
  result.handledFields = changes.filter(key => (fields[source.form_code] || []).includes(key));
  if (!result.handledFields.length) return result;
  const womanId = input.woman?.woman_id || member.household_member_id;
  const recordedAt = new Date(source.created_offline_at ?? source.synced_at ?? source.created_at ?? 0).toISOString();
  const today = input.today || recordedAt.slice(0, 10);
  const ownResponses = (input.effectiveResponses || input.responses).filter(response => primary(response) && response.household_id === household.household_id);
  let pregnancy = input.pregnancy;
  let desired: TaskDescriptor[] = [], managed: Row[] = [];
  const normalRestores = new Set<string>();
  const warn = (message: string) => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  if (household.baseline_enrollment_status === "not_enrolled" || household.cohort_status === "excluded" || household.closed_reason || member.usual_resident === false || member.member_status && member.member_status !== "active") warn("This household/member is inactive or excluded. Review its study status before changing tasks.");
  if (input.woman?.tracking_status === "terminated" || ["deceased", "excluded"].includes(input.woman?.current_eligibility_status)) warn("This woman's tracking state is terminal. Review it before creating pregnancy work.");
  if ((input.pregnancies || []).some(row => row.pregnancy_id !== pregnancy?.pregnancy_id && ["active", "enrolled", "detected"].includes(row.pregnancy_status))) warn("Another active pregnancy exists for this woman. Review both tracks before changing her task pathway.");
  function promotion(code: string, answers: Row, pregnancyId = pregnancy?.pregnancy_id): TaskDescriptor[] {
    const promoted = promoteFormSubmission({ form_code: code, event_id: source.form_response_id, site_id: source.site_id, locality_code: source.locality_code,
      household_id: household.household_id, subject_id: source.subject_id, form_response_id: source.form_response_id, task_id: source.task_id, recorded_at: recordedAt,
      answers_json: answers, context: { pregnancy_id: pregnancyId, woman_id: womanId, household_member_id: member.household_member_id } });
    return promoted?.task_descriptors || [];
  }
  function ownPregnancyResponses() {
    const taskIds = new Set(input.tasks.filter(task => pregnancy && taskForPregnancy(task, pregnancy.pregnancy_id)).map(task => task.task_id));
    return ownResponses.filter(response => {
      const binding = appliedCorrectionPregnancyId(response, input.events || []);
      if (binding !== undefined) return binding === pregnancy?.pregnancy_id;
      const recordedPregnancy = response.answers_json?.[`${String(response.form_code).toLowerCase()}_pregnancy_id`];
      if (recordedPregnancy) return recordedPregnancy === pregnancy?.pregnancy_id;
      if (response.subject_id === pregnancy?.pregnancy_id || taskIds.has(response.task_id)) return true;
      return [womanId, member.household_member_id].includes(response.subject_id) && (input.pregnancies || [pregnancy]).filter(Boolean).length === 1;
    });
  }
  function enrollmentTasks() {
    const pef = ownPregnancyResponses().filter(response => response.form_code === "PEF").sort((a, b) => submitted(b) - submitted(a))[0];
    const enrollmentDate = date(pregnancy?.enrollment_date);
    if (!enrollmentDate) { warn("The pregnancy enrollment date is missing. Correct the accepted PEF before restoring its PFF schedule."); return []; }
    return promotion("PEF", { ...(pef?.answers_json || {}), pef_on_spot_upt_result: 1, pef_enrollment_date: enrollmentDate });
  }
  function resumePsf(anchor: string) {
    const existing = input.tasks.filter(task => form(task) === "PSF" && (task.woman_id === womanId || task.subject_id === womanId) && task.subject_type !== "child" && !task.child_id);
    normalRestores.add("pregnancy_detected"); normalRestores.add("pregnancy_enrolled");
    for (const task of existing) {
      if (task.deadline_date && task.deadline_date < today || protectedTask(task, ownResponses)) continue;
      if ((open.has(task.status || "planned") || normalRestores.has(task.closed_reason) || task.closed_reason === correctionClosure) && date(task.anchor_date)) {
        const descriptor = generatePregnancySurveillanceTaskDescriptors({ household_id: household.household_id, woman_id: womanId, eligibility_date: task.anchor_date, source_event_id: source.form_response_id }).find(item => item.task_key === task.task_key);
        if (descriptor) desired.push(descriptor);
      }
    }
    if (!desired.some(task => task.form_code === "PSF")) desired.push(...generatePregnancySurveillanceTaskDescriptors({ household_id: household.household_id, woman_id: womanId, eligibility_date: existing.length ? today : anchor, source_event_id: source.form_response_id }));
    managed.push(...existing);
    result.womanPatch = { tracking_status: "not_pregnant" };
  }
  if (source.form_code === "WQ") {
    if (Number(member.sex) !== 2 || Number(member.reported_age_years) < 18 || Number(member.reported_age_years) > 49 || !member.marital_status || Number(member.marital_status) === 7) warn("The current BHQ member details do not establish BWQ eligibility. Correct those verified details before changing the BWQ task pathway.");
    const interviewDate = date(after.wq_interview_date);
    if (!interviewDate) warn("Enter a valid BWQ interview date before recalculating its tasks.");
    const personResponses = ownResponses.filter(response => [womanId, member.household_member_id, pregnancy?.pregnancy_id].includes(response.subject_id));
    if (personResponses.some(response => response.form_code === "WQ" && response.form_response_id !== source.form_response_id && (submitted(response) > submitted(source) || submitted(response) === submitted(source) && response.form_response_id > source.form_response_id))) warn("A later accepted BWQ exists. Correct the latest accepted interview before changing its schedule.");
    if (personResponses.some(response => ["PEF", "PFF", "POF", "UF", "BAF", "SBF", "NFF", "CDF"].includes(response.form_code)) || pregnancy?.enrollment_date || pregnancy?.outcome_recorded_date) warn("Later accepted clinical work exists. Its completed history must be reviewed before changing the BWQ pregnancy schedule.");
    managed = input.tasks.filter(task => ["PSF", "PEF"].includes(form(task)) && (task.woman_id === womanId || task.subject_id === womanId) && !task.child_id);
    if (interviewDate) desired = promotion("WQ", after);
    result.womanPatch = { wq_status: "completed", tracking_status: Number(after.wq_pregnant) === 1 ? "enrolled" : "not_pregnant" };
    if (Number(after.wq_pregnant) === 1 && interviewDate) {
      const pregnancyId = pregnancy?.pregnancy_id || buildDetectedPregnancyId(womanId, source.form_response_id);
      desired = desired.map(task => task.form_code === "PEF" ? { ...task, pregnancy_id: pregnancyId } : task);
      result.pregnancyPatch = { detected_date: interviewDate, pregnancy_status: "active" };
      if (!pregnancy) result.newPregnancy = { pregnancy_id: pregnancyId, woman_id: womanId, household_member_id: member.household_member_id, household_id: household.household_id,
        site_id: household.site_id, locality_code: household.locality_code, pregnancy_sequence: Math.max(0,...(input.pregnancies || []).map(row => Number(row.pregnancy_sequence) || 0)) + 1, detected_date: interviewDate, pregnancy_status: "active", detection_source: "wq" };
    } else if (pregnancy?.pregnancy_status === "active") result.pregnancyPatch = { pregnancy_status: "closed" };
  } else {
    if (!pregnancy?.pregnancy_id) { warn("The saved questionnaire has no unambiguous pregnancy record. Review its identity before changing tasks."); return result; }
    const own = ownPregnancyResponses();
    const pregnancyTasks = input.tasks.filter(task => taskForPregnancy(task, pregnancy!.pregnancy_id));
    const acceptedOutcome = own.some(response => ["POF", "BAF", "SBF", "NFF", "CDF"].includes(response.form_code));
    if (source.form_code === "PEF") {
      managed = pregnancyTasks.filter(task => ["PFF", "UF"].includes(form(task)));
      const nextNegative = Number(after.pef_on_spot_upt_result) === 2, wasNegative = Number(before.pef_on_spot_upt_result) === 2;
      if (acceptedOutcome || pregnancy.outcome_recorded_date || pregnancy.pregnancy_status === "closed" && !wasNegative) warn("Later pregnancy outcome evidence exists. Review it before changing this PEF schedule.");
      if (own.some(response => response.form_code === "PEF" && response.form_response_id !== source.form_response_id && (submitted(response) > submitted(source) || submitted(response) === submitted(source) && response.form_response_id > source.form_response_id))) warn("A later accepted PEF exists for this pregnancy. Correct that interview before changing its schedule.");
      if (nextNegative !== wasNegative && own.some(response => ["PFF", "UF"].includes(response.form_code))) warn("Completed follow-up or ultrasound evidence exists. Review it before changing the PEF pregnancy confirmation.");
      if (nextNegative !== wasNegative && own.some(response => response.form_code === "PSF" && submitted(response) > submitted(source))) warn("Later accepted surveillance evidence exists. Review it before changing the PEF pregnancy confirmation.");
      const enrollmentDate = date(after.pef_enrollment_date);
      if (!enrollmentDate) warn("Enter a valid pregnancy enrollment date before recalculating its tasks.");
      if (enrollmentDate && own.some(response => response.form_code === "PFF" && date(response.answers_json?.pff_visit_date) && response.answers_json.pff_visit_date < enrollmentDate)) warn("A completed PFF visit predates the corrected enrollment date. Review that visit without deleting its submitted evidence.");
      if (nextNegative) {
        result.pregnancyPatch = { pregnancy_status: "closed", enrollment_date: null };
        resumePsf(date(pregnancy.detected_date) || enrollmentDate || today);
      } else if (enrollmentDate) {
        desired = promotion("PEF", after);
        result.pregnancyPatch = { enrollment_date: enrollmentDate, pregnancy_status: "enrolled" };
        result.womanPatch = { tracking_status: "enrolled" };
        managed.push(...input.tasks.filter(task => form(task) === "PSF" && (task.woman_id === womanId || task.subject_id === womanId) && !task.child_id));
      }
    } else if (source.form_code === "PFF") {
      const pregnancyStatus = Number(after.pff_pregnancy_status), priorStatus = Number(before.pff_pregnancy_status);
      const vital = Number(after.pff_vital_migration_status_woman), priorVital = Number(before.pff_vital_migration_status_woman);
      if (vital === 2 || priorVital === 2) warn("A death-status correction affects all of this woman's pregnancy tracks and requires verified longitudinal review before task changes.");
      const laterPff = own.some(response => response.form_response_id !== source.form_response_id && response.form_code === "PFF" && submitted(response) > submitted(source));
      if (acceptedOutcome || laterPff) warn("Later accepted follow-up/outcome evidence exists. Review it before changing this PFF pathway.");
      const visitDate = date(after.pff_visit_date);
      if (!visitDate) warn("Enter a valid PFF visit date before recalculating its tasks.");
      const sourcePof = pregnancyTasks.filter(task => form(task) === "POF" && (task.source_event_id === source.form_response_id || task.anchor_date === before.pff_visit_date));
      managed = [...pregnancyTasks.filter(task => form(task) === "PFF"), ...sourcePof];
      if (pregnancyStatus === 2 && visitDate) {
        desired = promotion("PFF", after);
        result.pregnancyPatch = { pregnancy_status: "enrolled", outcome_recorded_date: visitDate };
        result.womanPatch = { tracking_status: "enrolled" };
      } else if (pregnancyStatus === 3 && visitDate) {
        managed.push(...pregnancyTasks.filter(task => form(task) === "UF"));
        result.pregnancyPatch = { pregnancy_status: "closed", outcome_recorded_date: null };
        resumePsf(date(pregnancy.detected_date) || visitDate);
      } else if (pregnancyStatus === 1) {
        if (priorStatus !== 1) {
          normalRestores.add("pregnancy_outcome_reported"); normalRestores.add("never_pregnant");
          desired = enrollmentTasks();
          managed.push(...pregnancyTasks.filter(task => form(task) === "UF"), ...input.tasks.filter(task => form(task) === "PSF" && (task.woman_id === womanId || task.subject_id === womanId) && !task.child_id));
          result.pregnancyPatch = { pregnancy_status: "enrolled", outcome_recorded_date: null };
          result.womanPatch = { tracking_status: "enrolled" };
        } else managed = [];
      } else warn("Choose a known PFF pregnancy status before recalculating tasks.");
    }
  }
  return reconcileClinicalTasks(result, input, managed, desired, normalRestores);
}

function reconcileClinicalTasks(result: ClinicalWorkflowPlan, input: ClinicalWorkflowInput, managed: Row[], desired: TaskDescriptor[], normalRestores: Set<string>) {
  desired = desired.filter(task => task.task_type !== "UF");
  const ownResponses = (input.effectiveResponses || input.responses).filter(primary);
  const warn = (message: string) => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  const uniqueManaged = [...new Map(managed.map(task => [task.task_id, task])).values()];
  const womanId = input.woman?.woman_id || input.member.household_member_id;
  const wq = input.source.form_code === "WQ" ? input.after : (input.effectiveResponses || input.responses).filter(row => row.form_code === "WQ" && row.subject_id === womanId && primary(row)).sort((a,b) => submitted(b) - submitted(a))[0]?.answers_json;
  if (!permitsPsfAge(input.member.reported_age_years, wq?.wq_age_last_birthday)) desired = desired.filter(task => form(task) !== "PSF");
  const desiredByKey = new Map(desired.map(task => [task.task_key, task]));
  const allowedRestore = (task: Row) => task.closed_reason === correctionClosure || normalRestores.has(task.closed_reason);
  const fixedOccurrences = new Set(uniqueManaged.filter(task => protectedTask(task, ownResponses) || !open.has(task.status || "planned") && !allowedRestore(task)).map(occurrence));
  const requiredKeys = new Set([...desiredByKey.values()].filter(task => !fixedOccurrences.has(occurrence(task))).map(task => task.task_key));
  for (const descriptor of desiredByKey.values()) {
    const existing = input.tasks.find(task => task.task_key === descriptor.task_key);
    if (existing && (open.has(existing.status || "planned") || protectedTask(existing, ownResponses))) continue;
    if (fixedOccurrences.has(occurrence(descriptor))) continue;
    if (existing) { if (allowedRestore(existing)) result.restored.push({ task: existing, descriptor }); }
    else result.descriptors.push(descriptor);
  }
  result.withdrawn = uniqueManaged.filter(task => open.has(task.status || "planned") && !protectedTask(task, ownResponses) && !requiredKeys.has(task.task_key));
  if (result.withdrawn.some(task => input.drafts.some(draft => (draft.task_id === task.task_id || draft.task_key === task.task_key) && draft.draft_status === "active"))) warn("An active saved draft exists on a task that would be withdrawn. Review the draft before changing its schedule.");
  return result;
}
