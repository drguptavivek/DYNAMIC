import { isPregnancySurveillanceAgeEligible } from "../../../../shared/pregnancySurveillanceRules.cjs";

export function isLocalPsfAgeEligible(db, womanId) {
  const hasMembers = db.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'household_members'");
  const member = hasMembers ? db.getFirstSync("SELECT age_years FROM household_members WHERE individual_id = ?", [womanId]) : null;
  if (!isPregnancySurveillanceAgeEligible(member?.age_years)) return false;
  const responses = db.getAllSync("SELECT answers_json FROM form_responses WHERE subject_id = ? AND form_code = 'WQ' AND COALESCE(server_response_status, '') NOT IN ('held', 'rejected', 'duplicate', 'superseded') ORDER BY submitted_at DESC", [womanId]);
  for (const response of responses) {
    const answers = typeof response.answers_json === "string" ? JSON.parse(response.answers_json) : response.answers_json || {};
    if (answers.wq_age_last_birthday != null && answers.wq_age_last_birthday !== "") return isPregnancySurveillanceAgeEligible(answers.wq_age_last_birthday);
  }
  return true;
}

export function withdrawAgeIneligiblePsfTasks(db) {
  const now = new Date().toISOString();
  const tasks = db.getAllSync("SELECT * FROM follow_up_tasks WHERE UPPER(task_type) = 'PSF' AND status IN ('open', 'planned', 'pending', 'due', 'overdue', 'urgent', 'in_progress', 'disabled')");
  const eligibility = new Map();
  for (const task of tasks) {
    const completedResponse = db.getFirstSync("SELECT id FROM form_responses WHERE form_code = 'PSF' AND (task_id = ? OR (task_key IS NOT NULL AND task_key = ?)) AND COALESCE(server_response_status, '') NOT IN ('held', 'rejected', 'duplicate', 'superseded') LIMIT 1", [task.id, task.task_key || null]);
    if (completedResponse) continue;
    const womanId = task.woman_id || task.subject_id;
    if (!eligibility.has(womanId)) eligibility.set(womanId, isLocalPsfAgeEligible(db, womanId));
    if (!eligibility.get(womanId)) db.runSync("UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled', closed_reason = 'psf_age_ineligible', updated_at = ? WHERE id = ?", [now, task.id]);
  }
}
