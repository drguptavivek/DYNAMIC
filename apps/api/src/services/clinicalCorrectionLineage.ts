type Row = Record<string, any>;
export const submittedCorrectionCodes = ["WQ", "HRF", "PEF", "PFF", "UF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"];

/** The field app displays woman-rank, which can differ from the server pregnancy key. */
export function appliedCorrectionPregnancyId(source: Row, events: Row[]) {
  const type = source.form_code === "PEF" ? "pregnancy_enrolled" : source.form_code === "PFF" ? "pregnancy_followup_completed" : undefined;
  if (!type || !source.form_response_id) return undefined;
  const ids = new Set(events.filter(event => event.form_response_id === source.form_response_id &&
    event.event_type === type && event.apply_status === "applied" && event.subject_type === "pregnancy" &&
    event.household_id === source.household_id && event.site_id === source.site_id && event.locality_code === source.locality_code)
    .map(event => event.subject_id as string));
  return ids.size > 1 ? null : ids.values().next().value;
}

/** Resolve explicit participant lineage; household membership alone never grants another woman's form. */
export function belongsToCorrectionMember(source: Row, context: { household: Row; personIds: string[]; pregnancies: Row[]; children: Row[]; tasks: Row[]; events?: Row[] }) {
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
  const binding = appliedCorrectionPregnancyId(source, context.events || []);
  if (binding === null || binding && (!pregnancyIds.includes(binding) ||
    source.subject_id && !personIds.includes(source.subject_id) && source.subject_id !== binding ||
    task?.subject_type === "pregnancy" && task.subject_id !== binding)) return false;
  const recorded = answers[`${prefix}_pregnancy_id`];
  if (binding && recorded && recorded !== binding && !personIds.some(id =>
    typeof recorded === "string" && recorded.startsWith(id + "-") && /^[1-9]$/.test(recorded.slice(id.length + 1)))) return false;
  const explicitPregnancy = binding || recorded;
  if (explicitPregnancy && !pregnancyIds.includes(explicitPregnancy)) return false;
  for (const [field, ids] of [[`${prefix}_woman_id`, personIds], [`${prefix}_woman_hh_member_id`, personIds], [`${prefix}_child_id`, childIds]] as const) {
    if (answers[field] && !ids.includes(answers[field])) return false;
  }
  if (source.task_id && (!task || task.subject_id && !allowed.includes(task.subject_id) || task.woman_id && !personIds.includes(task.woman_id) ||
    task.pregnancy_id && !pregnancyIds.includes(task.pregnancy_id) || task.child_id && !childIds.includes(task.child_id))) return false;
  if (task?.form_code && task.form_code !== source.form_code) return false;
  if (explicitPregnancy && task?.pregnancy_id && explicitPregnancy !== task.pregnancy_id) return false;
  const child = children.find(row => row.child_id === source.subject_id || row.child_id === answers[`${prefix}_child_id`]);
  if (child && task?.child_id && child.child_id !== task.child_id || child && explicitPregnancy && child.pregnancy_id !== explicitPregnancy) return false;
  return allowed.includes(source.subject_id) || !!task && (allowed.includes(task.subject_id) || personIds.includes(task.woman_id) || pregnancyIds.includes(task.pregnancy_id) || childIds.includes(task.child_id));
}

export function correctionPregnancy(source: Row, answers: Row, pregnancies: Row[], children: Row[], tasks: Row[], events: Row[]) {
  const binding = appliedCorrectionPregnancyId(source, events);
  if (binding !== undefined) return binding ? pregnancies.find(row => row.pregnancy_id === binding) : undefined;
  const task = tasks.find(row => row.task_id === source.task_id), child = children.find(row => row.child_id === source.subject_id || row.child_id === task?.child_id || row.child_id === answers[`${source.form_code.toLowerCase()}_child_id`]);
  const ids = [source.subject_id, task?.pregnancy_id, child?.pregnancy_id, answers[`${source.form_code.toLowerCase()}_pregnancy_id`],
    ...events.filter(event => event.form_response_id === source.form_response_id && event.subject_type === "pregnancy" && event.apply_status === "applied" &&
      event.household_id === source.household_id && event.site_id === source.site_id && event.locality_code === source.locality_code).map(event => event.subject_id)];
  const matched = pregnancies.filter(row => ids.includes(row.pregnancy_id));
  return matched.length === 1 ? matched[0] : ["WQ", "PSF"].includes(source.form_code) && pregnancies.length === 1 ? pregnancies[0] : undefined;
}

export function pffVisitNumber(source: Row, tasks: Row[]) {
  const task = tasks.find(t => t.task_id === source.task_id && t.household_id === source.household_id);
  const visit = /^PFF-M([1-9][0-9]*)$/.exec(task?.protocol_visit_label ?? "");
  return visit ? Number(visit[1]) : task?.sequence_number || source.sequence_number || null;
}
