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

const activePsf = "task_type = 'PSF' COLLATE NOCASE AND status IN ('open', 'planned', 'pending', 'due', 'overdue', 'urgent', 'in_progress', 'disabled')";
const taskWoman = "COALESCE(NULLIF(woman_id, ''), subject_id)";

// One small row per woman instead of fetching every visit and every BWQ answer
// across the native bridge. Use the same age rule and evidence order as a single task.
function readPsfAgeCandidates(db) {
  if (!db.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'household_members'")) return null;
  try {
    return db.getAllSync(`WITH women AS (
      SELECT DISTINCT ${taskWoman} AS id FROM follow_up_tasks WHERE ${activePsf}
    )
    SELECT women.id, m.age_years, (
      SELECT json_extract(r.answers_json, '$.wq_age_last_birthday')
      FROM form_responses r
      WHERE r.subject_id = women.id AND r.form_code = 'WQ'
        AND COALESCE(r.server_response_status, '') NOT IN ('held', 'rejected', 'duplicate', 'superseded')
        AND NULLIF(json_extract(r.answers_json, '$.wq_age_last_birthday'), '') IS NOT NULL
      ORDER BY r.submitted_at DESC LIMIT 1
    ) AS bwq_age
    FROM women LEFT JOIN household_members m ON m.individual_id = women.id`);
  } catch (error) {
    if (!/no such function: json_extract|malformed JSON/i.test(error.message)) throw error;
    return null;
  }
}

export function withdrawAgeIneligiblePsfTasks(db, selectedTask = null) {
  const now = new Date().toISOString();
  const eligibility = new Map();
  let tasks;
  if (selectedTask) {
    tasks = [selectedTask];
  } else {
    const candidates = readPsfAgeCandidates(db);
    if (candidates) {
      const ids = candidates.filter(row =>
        !isPregnancySurveillanceAgeEligible(row.age_years) || !isPregnancySurveillanceAgeEligible(row.bwq_age)
      ).map(row => row.id);
      tasks = [];
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        tasks.push(...db.getAllSync(`SELECT id, task_key, woman_id, subject_id FROM follow_up_tasks
          WHERE ${activePsf} AND ${taskWoman} IN (${batch.map(() => "?").join(",")})`, batch));
      }
    } else {
      tasks = db.getAllSync("SELECT * FROM follow_up_tasks WHERE UPPER(task_type) = 'PSF' AND status IN ('open', 'planned', 'pending', 'due', 'overdue', 'urgent', 'in_progress', 'disabled')");
    }
  }
  for (const task of tasks) {
    const womanId = task.woman_id || task.subject_id;
    if (!eligibility.has(womanId)) eligibility.set(womanId, isLocalPsfAgeEligible(db, womanId));
    if (eligibility.get(womanId)) continue;
    const completedResponse = db.getFirstSync("SELECT id FROM form_responses WHERE form_code = 'PSF' AND (task_id = ? OR (task_key IS NOT NULL AND task_key = ?)) AND COALESCE(server_response_status, '') NOT IN ('held', 'rejected', 'duplicate', 'superseded') LIMIT 1", [task.id, task.task_key || null]);
    if (completedResponse) continue;
    db.runSync("UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled', closed_reason = 'psf_age_ineligible', updated_at = ? WHERE id = ?", [now, task.id]);
  }
}
