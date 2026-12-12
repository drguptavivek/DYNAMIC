type Row = Record<string, any>;
export const submittedCorrectionCodes = ["WQ", "HRF", "PEF", "PFF", "UF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"];

/** Resolve explicit participant lineage; household membership alone never grants another woman's form. */
export function belongsToCorrectionMember(source: Row, context: { household: Row; personIds: string[]; pregnancies: Row[]; children: Row[]; tasks: Row[] }) {
  const { household, personIds, pregnancies, children, tasks } = context;
  if (!submittedCorrectionCodes.includes(source.form_code) || (source.response_status ?? "primary") !== "primary" ||
    source.household_id !== household.household_id || source.site_id !== household.site_id || source.locality_code !== household.locality_code) return false;
  const answers = source.answers_json || {}, prefix = source.form_code.toLowerCase();
  if (source.form_code === "HRF") return (!source.subject_id || source.subject_id === household.household_id) &&
    (!answers.hrf_household_id || answers.hrf_household_id === household.household_id) &&
    (!source.task_id || tasks.some(task => task.task_id === source.task_id && task.household_id === household.household_id &&
      task.site_id === household.site_id && task.locality_code === household.locality_code && task.subject_type === "household" &&
      task.subject_id === household.household_id && (task.form_code || task.task_type) === "HRF"));
  const pregnancyIds = pregnancies.map(row => row.pregnancy_id), childIds = children.map(row => row.child_id);
  const allowed = [...personIds, ...pregnancyIds, ...childIds];
  const task = tasks.find(row => row.task_id === source.task_id && row.household_id === household.household_id && row.site_id === household.site_id && row.locality_code === household.locality_code);
  if (source.subject_id && !allowed.includes(source.subject_id)) return false;
  for (const [field, ids] of [[`${prefix}_pregnancy_id`, pregnancyIds], [`${prefix}_woman_id`, personIds], [`${prefix}_woman_hh_member_id`, personIds], [`${prefix}_child_id`, childIds]] as const) {
    if (answers[field] && !ids.includes(answers[field])) return false;
  }
  if (source.task_id && (!task || task.subject_id && !allowed.includes(task.subject_id) || task.woman_id && !personIds.includes(task.woman_id) ||
    task.pregnancy_id && !pregnancyIds.includes(task.pregnancy_id) || task.child_id && !childIds.includes(task.child_id))) return false;
  if (task?.form_code && task.form_code !== source.form_code) return false;
  const explicitPregnancy = answers[`${prefix}_pregnancy_id`];
  if (explicitPregnancy && task?.pregnancy_id && explicitPregnancy !== task.pregnancy_id) return false;
  const child = children.find(row => row.child_id === source.subject_id || row.child_id === answers[`${prefix}_child_id`]);
  if (child && task?.child_id && child.child_id !== task.child_id || child && explicitPregnancy && child.pregnancy_id !== explicitPregnancy) return false;
  return allowed.includes(source.subject_id) || !!task && (allowed.includes(task.subject_id) || personIds.includes(task.woman_id) || pregnancyIds.includes(task.pregnancy_id) || childIds.includes(task.child_id));
}

export function correctionPregnancy(source: Row, answers: Row, pregnancies: Row[], children: Row[], tasks: Row[], events: Row[]) {
  const task = tasks.find(row => row.task_id === source.task_id), child = children.find(row => row.child_id === source.subject_id || row.child_id === task?.child_id || row.child_id === answers[`${source.form_code.toLowerCase()}_child_id`]);
  const ids = [source.subject_id, task?.pregnancy_id, child?.pregnancy_id, answers[`${source.form_code.toLowerCase()}_pregnancy_id`],
    ...events.filter(event => event.form_response_id === source.form_response_id && event.subject_type === "pregnancy" && event.apply_status === "applied").map(event => event.subject_id)];
  const matched = pregnancies.filter(row => ids.includes(row.pregnancy_id));
  return matched.length === 1 ? matched[0] : ["WQ", "PSF"].includes(source.form_code) && pregnancies.length === 1 ? pregnancies[0] : undefined;
}
