import {
  generateBirthAssessmentTaskDescriptors,
  generatePregnancyOutcomeTaskDescriptors,
  generatePregnancySurveillanceTaskDescriptors,
} from "@dynamic/event-core";
import { buildChildId } from "@dynamic/shared-domain";
import type { TaskDescriptor } from "@dynamic/shared-workflow";

type Row = Record<string, any>;
export type OutcomeChildCorrectionInput = {
  source: Row; before: Row; after: Row; household: Row; member: Row;
  pregnancy?: Row; pregnancies?: Row[]; woman?: Row; children?: Row[]; outcomes?: Row[];
  tasks: Row[]; responses: Row[]; effectiveResponses?: Row[]; today?: string;
};
export type OutcomeChildCorrectionPlan = {
  desired: TaskDescriptor[]; managed: Row[]; normalRestoreReasons: string[];
  handledFields: string[]; warnings: string[]; pregnancyPatch: Row; womanPatch: Row;
  childPatches: { child_id: string; patch: Row }[]; newChildren: Row[];
  outcomePatch?: { pregnancy_outcome_id: string; patch: Row };
};
export const OUTCOME_CHILD_CORRECTION_FIELDS: Record<string, string[]> = {
  POF: ["pof_delivery_date", "pof_number_live_born_infants_fill_one_birth_assessment", "pof_number_miscarriages_stillbirths_fill_one_birth_assessment_form"],
  BAF: ["baf_birth_date", "baf_vital_status_infant_birth", "baf_child_vital_status", "baf_child_sex", "baf_weight_birth_grams"],
  NFF: ["nff_interview_date", "nff_child_vital_status"],
  CDF: ["cdf_death_date"],
  // SBF describes a previously established stillbirth. No SBF answer drives a
  // task transition in the production protocol; its other answers remain editable.
  SBF: [],
};
// Historical clients supplied these aliases. They are intentionally separate
// from the registry of questions available in today's prepared questionnaires.
const legacyFields: Record<string, string[]> = { BAF: ["baf_death_date"], NFF: ["nff_vital_status"] };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const code = (task: Row) => task.form_code || task.task_type;
const isoDate = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return undefined;
  return new Date(value).toISOString().slice(0, 10) === value ? value : undefined;
};
const vitalState = (value: unknown) => value === "deceased" ? "dead" : value;
const primary = (response: Row) => (response.response_status ?? "primary") === "primary";
const count = (value: unknown) => value !== "" && value != null && Number.isInteger(Number(value)) && Number(value) >= 0 ? Number(value) : undefined;
const timestamp = (response: Row) => new Date(response.created_offline_at ?? response.synced_at ?? response.created_at ?? 0).getTime();

/** Pure planning only. The caller locks projections and persists the audited
 * correction, typed patches and unfinished-task reconciliation atomically. */
export function planOutcomeChildCorrectionWorkflow(input: OutcomeChildCorrectionInput): OutcomeChildCorrectionPlan {
  const result: OutcomeChildCorrectionPlan = { desired: [], managed: [], normalRestoreReasons: [], handledFields: [], warnings: [], pregnancyPatch: {}, womanPatch: {}, childPatches: [], newChildren: [] };
  const { source, before, after, household } = input;
  result.handledFields = [...OUTCOME_CHILD_CORRECTION_FIELDS[source.form_code] || [], ...legacyFields[source.form_code] || []].filter(field => !same(before[field], after[field]));
  if (!result.handledFields.length) return result;
  const warn = (message: string) => { if (!result.warnings.includes(message)) result.warnings.push(message); };
  const pregnancy = input.pregnancy;
  const womanId = input.woman?.woman_id || input.member.household_member_id;
  if (!pregnancy || pregnancy.household_id !== household.household_id || pregnancy.woman_id !== womanId) {
    warn("The saved questionnaire has no unambiguous pregnancy and woman lineage. Review its identity before changing child tasks.");
    return result;
  }
  const children = (input.children || []).filter(child => child.pregnancy_id === pregnancy.pregnancy_id && child.household_id === household.household_id && child.woman_id === womanId);
  const responses = (input.effectiveResponses || input.responses).filter(response => primary(response) && response.household_id === household.household_id);
  const pregnancyTask = (task: Row) => task.household_id === household.household_id && (task.pregnancy_id === pregnancy.pregnancy_id || task.subject_type === "pregnancy" && task.subject_id === pregnancy.pregnancy_id);
  const childTasks = (child: Row) => input.tasks.filter(task => task.household_id === household.household_id && (task.child_id === child.child_id || task.subject_type === "child" && task.subject_id === child.child_id));
  function responseChild(response: Row): Row | undefined {
    const task = input.tasks.find(task => task.task_id === response.task_id);
    const explicit = response.answers_json?.[`${String(response.form_code).toLowerCase()}_child_id`];
    const byId = children.find(child => child.child_id === explicit || child.child_id === response.subject_id || child.child_id === task?.child_id || task?.subject_type === "child" && child.child_id === task.subject_id);
    if (byId) return byId;
    if (response.form_code === "BAF" && task && pregnancyTask(task)) {
      const rank = /^BAF-birth-(\d+)$/.exec(task.protocol_visit_label || "");
      const matches = rank ? children.filter(child => Number(child.birth_rank) === Number(rank[1])) : [];
      return matches.length === 1 ? matches[0] : undefined;
    }
    return undefined;
  }
  const childEvidence = (child: Row) => responses.filter(response => responseChild(response)?.child_id === child.child_id);
  function birthTasks(child: Row, patch: Row): TaskDescriptor[] {
    const state = { ...child, ...patch };
    const birthDate = isoDate(state.birth_date);
    if (!birthDate) { warn("A valid child birth date is needed before recalculating child tasks."); return []; }
    const deceased = ["dead", "deceased"].includes(state.current_vital_status);
    const stillborn = ["stillbirth", "fetal_loss_20plus"].includes(state.birth_status);
    const deathDate = isoDate(state.death_date);
    if (deceased && !stillborn && !deathDate) { warn("A valid child death date is needed before recalculating death tasks."); return []; }
    if (deathDate && deathDate < birthDate) { warn("The corrected death date is before this child's birth date."); return []; }
    return generateBirthAssessmentTaskDescriptors({ household_id: household.household_id, woman_id: womanId, child_id: child.child_id,
      birth_date: birthDate, birth_status: stillborn ? state.birth_status : "live_birth", current_vital_status: deceased && !stillborn ? "deceased" : "alive",
      death_date: deathDate, source_event_id: source.form_response_id });
  }
  if (source.form_code === "POF") {
    const deliveryDate = isoDate(after.pof_delivery_date);
    const live = count(after.pof_number_live_born_infants_fill_one_birth_assessment);
    const losses = count(after.pof_number_miscarriages_stillbirths_fill_one_birth_assessment_form);
    if (!deliveryDate || live == null || losses == null) { warn("Enter a valid delivery date and nonnegative whole birth counts before recalculating outcome tasks."); return result; }
    const womanResponses = responses.filter(response => {
      const task = input.tasks.find(task => task.task_id === response.task_id);
      const answers = response.answers_json || {}, prefix = String(response.form_code).toLowerCase();
      const pregnancyId = answers[`${prefix}_pregnancy_id`] || task?.pregnancy_id || (response.subject_type === "pregnancy" ? response.subject_id : null);
      const linkedPregnancy = (input.pregnancies || [pregnancy]).find(row => row.pregnancy_id === pregnancyId);
      return [womanId, input.member.household_member_id].includes(response.subject_id) ||
        [womanId, input.member.household_member_id].includes(answers[`${prefix}_woman_hh_member_id`]) || answers.psf_woman_id === womanId ||
        task?.woman_id === womanId || linkedPregnancy?.woman_id === womanId;
    });
    if (womanResponses.some(response => ["PSF", "PEF", "PFF"].includes(response.form_code) && response.form_response_id !== source.form_response_id && timestamp(response) >= timestamp(source))) {
      warn("Later accepted surveillance or pregnancy work exists for this woman. Review her current tracking pathway before rerouting the earlier POF.");
    }
    if (["terminated", "not_tracked", "stopped"].includes(input.woman?.tracking_status) || ["not_eligible", "deceased", "excluded"].includes(input.woman?.current_eligibility_status)) {
      warn("This woman's current tracking is stopped or ineligible. Review that state before restoring postpartum surveillance from the POF.");
    }
    const otherPregnancies = (input.pregnancies || []).filter(row => row.pregnancy_id !== pregnancy.pregnancy_id && row.woman_id === womanId && row.household_id === household.household_id);
    if (otherPregnancies.some(row => ["active", "enrolled", "detected"].includes(row.pregnancy_status))) warn("Another active pregnancy exists for this woman. Review the current pregnancy before rerouting the earlier POF.");
    if (otherPregnancies.some(row => [timestamp(row), Date.parse(row.detected_date || ""), Date.parse(row.enrollment_date || "")].filter(Number.isFinite).some(at => at >= timestamp(source)))) warn("A newer pregnancy record exists for this woman. Review her latest pregnancy before rerouting the earlier POF.");
    if (result.warnings.length) return result;
    const ownOutcomes = (input.outcomes || []).filter(outcome => outcome.pregnancy_id === pregnancy.pregnancy_id && outcome.source_form_response_id === source.form_response_id);
    if (ownOutcomes.length !== 1) warn("The POF does not identify exactly one saved pregnancy outcome. Review the outcome lineage before changing child records.");
    else result.outcomePatch = { pregnancy_outcome_id: ownOutcomes[0].pregnancy_outcome_id, patch: { outcome_date: deliveryDate, outcome_type: live > 0 ? "live_birth" : "stillbirth", live_birth_count: live, fetal_loss_count: losses } };
    const ownPof = responses.filter(response => response.form_code === "POF" && response.form_response_id !== source.form_response_id &&
      (response.subject_id === pregnancy.pregnancy_id || response.answers_json?.pof_pregnancy_id === pregnancy.pregnancy_id || input.tasks.some(task => task.task_id === response.task_id && pregnancyTask(task))));
    if (ownPof.some(response => timestamp(response) >= timestamp(source))) warn("A later accepted POF exists for this pregnancy. Correct the latest outcome before changing its children.");
    result.pregnancyPatch = { pregnancy_status: "closed", outcome_recorded_date: deliveryDate };
    result.womanPatch = { tracking_status: "not_pregnant" };
    result.desired.push(...generatePregnancyOutcomeTaskDescriptors({ household_id: household.household_id, pregnancy_id: pregnancy.pregnancy_id, woman_id: womanId, outcome_date: deliveryDate, live_birth_count: live, source_event_id: source.form_response_id }));
    result.desired.push(...generatePregnancySurveillanceTaskDescriptors({ household_id: household.household_id, woman_id: womanId, eligibility_date: deliveryDate, source_event_id: source.form_response_id }));
    result.managed.push(...input.tasks.filter(task => pregnancyTask(task) && ["BAF", "PFF"].includes(code(task))));
    result.managed.push(...input.tasks.filter(task => task.household_id === household.household_id && code(task) === "PSF" && (task.woman_id === womanId || task.subject_id === womanId) && !task.child_id &&
      (task.source_form_response_id === source.form_response_id || task.source_event_id === source.form_response_id || task.anchor_date === before.pof_delivery_date)));
    result.normalRestoreReasons.push("pregnancy_outcome_recorded", "pregnancy_outcome_reported");
    for (let rank = 1; rank <= live + losses; rank++) {
      const matches = children.filter(child => Number(child.birth_rank) === rank);
      if (matches.length > 1) { warn(`More than one child has birth rank ${rank}. Review the outcome lineage before changing it.`); continue; }
      const existing = matches[0], birthStatus = rank <= live ? "live_birth" : "stillbirth";
      if (!existing) {
        const childId = buildChildId({ pregnancy_id: pregnancy.pregnancy_id, birth_rank: rank });
        result.newChildren.push({ child_id: childId, pregnancy_id: pregnancy.pregnancy_id, woman_id: womanId, household_id: household.household_id,
          site_id: household.site_id, birth_rank: rank, birth_date: deliveryDate, birth_status: birthStatus, live_birth_status: birthStatus === "live_birth",
          current_vital_status: birthStatus === "live_birth" ? "alive" : "stillbirth", source_event_id: source.form_response_id, sync_status: "synced" });
        continue;
      }
      const evidence = childEvidence(existing);
      const patch: Row = {};
      if (existing.birth_status !== birthStatus) {
        if (evidence.length) warn(`Birth rank ${rank} has accepted child work. Review it before changing live-birth/stillbirth classification.`);
        else Object.assign(patch, { birth_status: birthStatus, live_birth_status: birthStatus === "live_birth", current_vital_status: birthStatus === "live_birth" ? "alive" : "stillbirth", death_date: null });
      }
      if (!same(existing.birth_date, deliveryDate)) {
        if (evidence.some(response => response.form_code === "BAF" && isoDate(response.answers_json?.baf_birth_date) && response.answers_json.baf_birth_date !== deliveryDate)) warn(`Birth rank ${rank} has a conflicting accepted BAF birth date. Review it before changing the delivery date.`);
        else patch.birth_date = deliveryDate;
      }
      if (Object.keys(patch).length) result.childPatches.push({ child_id: existing.child_id, patch });
      if (evidence.some(response => response.form_code === "BAF")) {
        result.managed.push(...childTasks(existing).filter(task => ["NFF", "SBF", "CDF", "VA"].includes(code(task))));
        result.desired.push(...birthTasks(existing, patch));
      }
    }
    for (const removed of children.filter(child => Number(child.birth_rank) > live + losses)) {
      result.managed.push(...childTasks(removed));
      warn(`Birth rank ${removed.birth_rank} already has a stable child record. Review its identity before reducing the outcome count; child records are not deleted by form correction.`);
    }
    return result;
  }
  const child = responseChild(source);
  if (!child) { warn("The saved questionnaire does not identify exactly one child. Review its child or birth-ranked task lineage before changing follow-up tasks."); return result; }
  const evidence = childEvidence(child).filter(response => response.form_response_id !== source.form_response_id);
  let patch: Row = {};
  if (source.form_code === "BAF") {
    for (const [field, target] of [["baf_child_sex", "sex"], ["baf_weight_birth_grams", "birth_weight_grams"]]) if (result.handledFields.includes(field)) {
      const value = after[field] === "" || after[field] == null ? null : Number(after[field]);
      if (value !== null && (!Number.isInteger(value) || value < 0)) warn("Child sex and birth-weight projection values must use valid nonnegative whole numbers.");
      else patch[target] = value;
    }
    const workflowChanged = result.handledFields.some(field => !["baf_child_sex", "baf_weight_birth_grams"].includes(field));
    if (!workflowChanged) { result.childPatches.push({ child_id: child.child_id, patch }); return result; }
    const birthDate = result.handledFields.includes("baf_birth_date") ? isoDate(after.baf_birth_date) : isoDate(after.baf_birth_date) || isoDate(child.birth_date);
    if (birthDate !== child.birth_date && evidence.some(response => response.form_code === "BAF" && timestamp(response) >= timestamp(source))) warn("A later accepted BAF, or one with the same recorded time, exists for this child. Review its current birth date before changing the older assessment.");
    const birthStatus = Number(after.baf_vital_status_infant_birth) === 2 ? "stillbirth" : Number(after.baf_vital_status_infant_birth) === 1 ? "live_birth" : child.birth_status;
    const vital = Number(after.baf_child_vital_status) === 2 ? "deceased" : Number(after.baf_child_vital_status) === 1 ? "alive" : child.current_vital_status;
    if (!birthDate) warn("Enter a valid BAF birth date before recalculating child tasks.");
    if (birthStatus === "stillbirth" && vital === "alive") warn("The infant cannot be both stillborn and alive at interview. Correct the BAF vital-status answers.");
    patch = { ...patch, birth_date: birthDate, birth_status: birthStatus, live_birth_status: birthStatus === "live_birth", current_vital_status: birthStatus === "stillbirth" ? "stillbirth" : vital,
      death_date: vital === "alive" || birthStatus === "stillbirth" ? null : result.handledFields.includes("baf_death_date") ? isoDate(after.baf_death_date) : isoDate(after.baf_death_date) || isoDate(child.death_date) };
    if ((patch.birth_status !== child.birth_status || !same(vitalState(patch.current_vital_status), vitalState(child.current_vital_status))) && evidence.some(response => ["NFF", "SBF", "CDF", "VA"].includes(response.form_code))) warn("Later accepted child evidence exists. Review it before reversing the BAF birth or vital status.");
    if (birthDate && evidence.some(response => response.form_code === "NFF" && isoDate(response.answers_json?.nff_interview_date) && response.answers_json.nff_interview_date < birthDate)) warn("A completed newborn visit predates the corrected birth date. Review that visit without deleting its evidence.");
    result.managed = childTasks(child).filter(task => ["NFF", "SBF", "CDF", "VA"].includes(code(task)));
    result.desired = birthTasks(child, patch);
  } else if (source.form_code === "NFF") {
    const vital = Object.prototype.hasOwnProperty.call(after, "nff_child_vital_status") ? Number(after.nff_child_vital_status) : after.nff_vital_status === "dead" ? 2 : after.nff_vital_status === "alive" ? 1 : NaN;
    const statusChanged = result.handledFields.some(field => ["nff_child_vital_status", "nff_vital_status"].includes(field));
    if (!statusChanged && vital !== 2) return result; // Ordinary visit dates do not regenerate the birth-anchored schedule.
    if (![1, 2].includes(vital)) { warn("Choose a known newborn vital status before recalculating child tasks."); return result; }
    const deathDate = vital === 2 ? isoDate(after.nff_interview_date) : null;
    if (vital === 2 && !deathDate) warn("Enter a valid newborn interview date before recalculating death tasks.");
    if (evidence.some(response => ["CDF", "VA"].includes(response.form_code) || response.form_code === "NFF" && timestamp(response) > timestamp(source))) warn("Later accepted newborn/death evidence exists. Review it before changing this newborn's vital status.");
    patch = { current_vital_status: vital === 2 ? "dead" : "alive", death_date: deathDate };
    result.managed = childTasks(child).filter(task => ["NFF", "CDF", "VA"].includes(code(task)));
    result.desired = birthTasks(child, patch);
    result.normalRestoreReasons.push("child_death", "child_death_recorded");
  } else if (source.form_code === "CDF") {
    const deathDate = isoDate(after.cdf_death_date);
    if (!deathDate) { warn("Enter a valid child death date before recalculating verbal-autopsy tasks."); return result; }
    if (isoDate(child.birth_date) && deathDate < child.birth_date) warn("The corrected death date is before this child's birth date.");
    patch = { current_vital_status: "dead", death_date: deathDate };
    result.managed = childTasks(child).filter(task => code(task) === "VA");
    result.desired = birthTasks(child, patch).filter(task => code(task) === "VA");
  }
  if (Object.keys(patch).length) result.childPatches.push({ child_id: child.child_id, patch });
  return result;
}
