import { isLocalPsfAgeEligible, withdrawAgeIneligiblePsfTasks } from "./psfAgeEligibility.js";
import { getDraftComparableIds } from "../questionnaires/draftPendingForms.js";
import { getHhqDwellingExclusion } from "../../../../shared/householdDwellingOutcome.cjs";
import { stripHouseholdGpsMetadata } from "../../../../shared/householdGpsStorage.cjs";
import { getAssignedHouseholdIds, householdScopePredicate } from "../sync/householdAssignmentScope.js";
import { getDb } from "./taskSchema.js";
import { getLocalCalendarDate } from "../../lib/localDate.js";
import { getTaskWorklistDate } from "../worklist/taskWorklistDate.js";
import { cancelWomanTask, isDeceasedWoman, terminateWomanState } from "./womanTermination.js";
import { calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
import { draftMatchesPsfStoppedTask, isPsfStoppedTask, stopPsfTrackingState } from "./psfTrackingStop.js";

function removePsfStoppedTaskDrafts(db, tasks) {
  const stopped = tasks.filter(isPsfStoppedTask);
  if (!stopped.length) return;
  for (const draft of db.getAllSync("SELECT * FROM questionnaire_drafts WHERE draft_status = 'active'")) {
    if (stopped.some(task => draftMatchesPsfStoppedTask(draft, task))) {
      db.runSync("DELETE FROM questionnaire_drafts WHERE draft_id = ?", [draft.draft_id]);
    }
  }
}

function applyLocalPsfStop(db, response, timestamp) {
  if (String(response.form_code).toUpperCase() !== "PSF") return;
  const answers = typeof response.answers_json === "string" ? JSON.parse(response.answers_json) : response.answers_json || {};
  const conflict = getPsfAnswerConflict(answers);
  if (conflict) throw new Error(conflict);
  const tracking = calculatePsfTrackingDisposition(answers);
  if (tracking.disposition !== "stopped") return;
  const womanId = response.subject_id;
  const householdId = response.household_id;
  const state = {
    pregnancies: db.getAllSync("SELECT * FROM pregnancies WHERE woman_id = ?", [womanId]),
    follow_up_tasks: db.getAllSync("SELECT * FROM follow_up_tasks WHERE household_id = ?", [householdId]),
  };
  const stopped = stopPsfTrackingState(state, { womanId, householdId, currentTaskId: response.task_id,
    stopReason: tracking.stopReason, timestamp });
  for (const task of stopped.cancelledTasks) {
    db.runSync(`UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled',
      closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ?`, [task.closed_reason, timestamp, timestamp, task.id]);
  }
  removePsfStoppedTaskDrafts(db, stopped.cancelledTasks);
  db.runSync(`UPDATE eligible_women SET tracking_status = 'not_tracked', current_eligibility_status = 'not_eligible',
    updated_at = ? WHERE woman_id = ? AND household_id = ?`, [timestamp, womanId, householdId]);
}

function getDeceasedWoman(db, womanId) {
  if (!womanId) return null;
  const woman = db.getFirstSync("SELECT * FROM eligible_women WHERE woman_id = ?", [womanId]);
  return isDeceasedWoman(woman) ? woman : null;
}

export function isLocalWomanTerminated(womanId) {
  const woman = getDb().getFirstSync("SELECT * FROM eligible_women WHERE woman_id = ?", [womanId]);
  return isDeceasedWoman(woman) || woman?.tracking_status === "terminated";
}

export function getLocalPregnancyWomanId(pregnancyId) {
  return getDb().getFirstSync("SELECT * FROM pregnancies WHERE pregnancy_id = ?", [pregnancyId])?.woman_id;
}

function hasFinalizedUufEvidence(db, task) {
 return Boolean(task.completed_at || db.getFirstSync("SELECT id FROM form_responses WHERE form_code = 'UF' AND (task_id = ? OR (task_key IS NOT NULL AND task_key = ?)) AND COALESCE(server_response_status, '') NOT IN ('held','rejected','duplicate','superseded','invalid_rejected','held_for_review') LIMIT 1", [task.id || task.task_id, task.task_key || null]));
}
function hasResumableLegacyUuf(db, task) {
 if (task.status === 'in_progress' || task.lifecycle_status === 'in_progress') return true;
 const existing = db.getFirstSync("SELECT status,lifecycle_status FROM follow_up_tasks WHERE id = ?", [task.id || task.task_id]);
 if (existing?.status === 'in_progress' || existing?.lifecycle_status === 'in_progress') return true;
 return db.getAllSync("SELECT * FROM questionnaire_drafts WHERE task_id = ? AND UPPER(form_code) = 'UF' AND draft_status = 'active'", [task.id || task.task_id]).some(draft =>
   (!draft.household_id || draft.household_id === task.household_id) &&
   (!draft.subject_id || draft.subject_id === task.subject_id) &&
   (!draft.subject_type || draft.subject_type === task.subject_type));
}
function withdrawScheduledUufTasks(db, selectedTask = null) {
 for(const task of selectedTask ? [selectedTask] : db.getAllSync("SELECT * FROM follow_up_tasks WHERE UPPER(task_type)='UF' AND status IN ('open','planned','pending','due','urgent','overdue','in_progress','disabled')")) {
  if(hasFinalizedUufEvidence(db,task))continue;
  if(hasResumableLegacyUuf(db,task)) {
   db.runSync("UPDATE follow_up_tasks SET status='in_progress', lifecycle_status='in_progress' WHERE id=?",[task.id]);
   continue;
  }
  db.runSync("UPDATE follow_up_tasks SET status='cancelled', lifecycle_status='cancelled', closed_reason='uuf_contextual_only' WHERE id=?",[task.id]);
 }
}

// Reuse read-only evidence for repeated visits only within one synchronous task batch.
function readBatchEvidence(cache, key, read) {
  if (cache?.has(key)) return cache.get(key);
  const result = read();
  cache?.set(key, result);
  return result;
}

function protectWomanTask(db, task, now, cache) {
  const exclusions = cache?.exclusions;
 if(String(task.task_type).toUpperCase()==='UF'&&!['completed','completed_on_time','completed_late','closed','closed_final_reason','missed','cancelled','superseded'].includes(task.status)&&!hasFinalizedUufEvidence(db,task)) {
  if(hasResumableLegacyUuf(db,task)) task={...task,status:'in_progress',lifecycle_status:'in_progress'};
  else return {...task,status:'cancelled',lifecycle_status:'cancelled',closed_reason:'uuf_contextual_only',updated_at:now};
 }
  const excluded = exclusions?.has(task.household_id) ? exclusions.get(task.household_id) : db.getFirstSync(
    "SELECT id, answers_json FROM form_responses WHERE household_id = ? AND form_code = 'HHQ' AND server_response_status = 'household_excluded' LIMIT 1",
    [task.household_id]);
  exclusions?.set(task.household_id, excluded);
  if (excluded && ["open", "planned", "pending", "due", "overdue", "in_progress", "disabled"].includes(task.status || "open")) {
    const answers = typeof excluded.answers_json === "string" ? JSON.parse(excluded.answers_json) : excluded.answers_json;
    const exclusion = getHhqDwellingExclusion(answers);
    return { ...task, status: "cancelled", lifecycle_status: "cancelled",
      closed_reason: exclusion?.reason_text ?? exclusion?.reason ?? "household_excluded", updated_at: now };
  }
  if (task.child_id || ["child", "household"].includes(task.subject_type) || task.task_type === "HHQ") return task;
  const pregnancyId = task.pregnancy_id || task.subject_id;
  const pregnancy = readBatchEvidence(cache?.pregnancies, pregnancyId, () =>
    db.getFirstSync("SELECT * FROM pregnancies WHERE pregnancy_id = ?", [pregnancyId]));
  const womanId = task.woman_id || pregnancy?.woman_id || task.subject_id;
  if (String(task.task_type).toUpperCase() === "PSF" &&
      ["open", "planned", "pending", "due", "overdue", "urgent", "in_progress", "disabled"].includes(task.status || "open") &&
      !readBatchEvidence(cache?.ages, womanId, () => isLocalPsfAgeEligible(db, womanId)) &&
      !db.getFirstSync("SELECT id FROM form_responses WHERE form_code = 'PSF' AND (task_id = ? OR (task_key IS NOT NULL AND task_key = ?)) AND COALESCE(server_response_status, '') NOT IN ('held', 'rejected', 'duplicate', 'superseded') LIMIT 1", [task.id, task.task_key || null])) return { ...task, status: "cancelled", lifecycle_status: "cancelled",
        closed_reason: "psf_age_ineligible", updated_at: now };

  if (["PSF", "PEF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF"].includes(String(task.task_type).toUpperCase()) &&
      !["completed", "completed_on_time", "completed_late", "missed", "cancelled", "superseded", "closed", "closed_final_reason"].includes(task.status)) {
    const pendingStops = readBatchEvidence(cache?.stops, JSON.stringify([task.household_id, womanId]), () =>
      db.getAllSync(`SELECT answers_json, task_id, task_key FROM form_responses WHERE household_id = ? AND subject_id = ?
      AND form_code = 'PSF' AND sync_status = 'pending'`, [task.household_id, womanId]));
    for (const row of pendingStops) {
      const answers = typeof row.answers_json === "string" ? JSON.parse(row.answers_json) : row.answers_json;
      if (getPsfAnswerConflict(answers)) continue;
      const tracking = calculatePsfTrackingDisposition(answers);
      if (tracking.disposition === "stopped") {
        if (row.task_id === task.id || (row.task_key && row.task_key === task.task_key)) {
          return { ...task, status: "completed", lifecycle_status: "completed", updated_at: now };
        }
        const stopped = stopPsfTrackingState({ follow_up_tasks: [task], pregnancies: pregnancy ? [pregnancy] : [] },
          { womanId, householdId: task.household_id, stopReason: tracking.stopReason, timestamp: now });
        if (stopped.cancelledTasks.length) {
          const existing = db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id = ? OR task_key = ?", [task.id, task.task_key || task.id]);
          return { ...stopped.cancelledTasks[0], closed_at: isPsfStoppedTask(existing) ? existing.closed_at : now };
        }
      }
    }
  }
  return readBatchEvidence(cache?.deceased, womanId, () => getDeceasedWoman(db, womanId)) ? cancelWomanTask(task, now) : task;
}

export function terminateLocalWoman({ womanId, pregnancyId, householdId, timestamp = new Date().toISOString() }) {
  if (!womanId) throw new Error("Woman identity is required to terminate tracking");
  const db = getDb();
  const state = {
    eligible_women: db.getAllSync("SELECT * FROM eligible_women WHERE woman_id = ?", [womanId]) || [],
    pregnancies: db.getAllSync("SELECT * FROM pregnancies WHERE woman_id = ?", [womanId]) || [],
    follow_up_tasks: db.getAllSync("SELECT * FROM follow_up_tasks WHERE 1=1", []) || [],
  };
  const terminated = terminateWomanState(state, { womanId, pregnancyId, householdId, timestamp });
  try {
    db.runSync("BEGIN TRANSACTION");
    saveEligibleWoman(terminated.eligible_women[0]);
    terminated.pregnancies.forEach((row, index) => {
      if (row !== state.pregnancies[index]) savePregnancy(row);
    });
    terminated.follow_up_tasks.forEach((row, index) => {
      if (row !== state.follow_up_tasks[index]) saveTask(row);
    });
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    throw error;
  }
}

export function excludeLocalHousehold({ householdId, currentTaskId, reason, timestamp }) {
  getDb().runSync(`UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled',
    closed_reason = ?, sync_status = 'pending', updated_at = ?
    WHERE household_id = ? AND (? IS NULL OR id <> ?)
      AND status IN ('open', 'planned', 'pending', 'due', 'overdue', 'in_progress', 'disabled')`,
    [reason, timestamp, householdId, currentTaskId ?? null, currentTaskId ?? null]);
}

export function listTasks(filters = {}) {
  const db = getDb();
  withdrawAgeIneligiblePsfTasks(db);
  withdrawScheduledUufTasks(db);
  const { status, task_type, locality_code, overdue } = filters;

  let sql = "SELECT * FROM follow_up_tasks WHERE 1=1";
  const params = [];

  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }

  if (task_type) {
    sql += " AND task_type = ?";
    params.push(task_type);
  }

  if (locality_code) {
    sql += " AND assigned_locality_code = ?";
    params.push(locality_code);
  }

  if (overdue) {
    const today = getLocalCalendarDate();
    sql += " AND target_date < ?";
    params.push(today);
  }

  const assignedIds = filters.assignmentScope ? getAssignedHouseholdIds(db) : null;
  if (assignedIds !== null && typeof db.getAllAsync === "function") {
    const scope = householdScopePredicate("household_id", assignedIds);
    sql += ` AND ${scope.sql}`;
    params.push(...scope.params);
  }

  sql += " ORDER BY target_date ASC";

  try {
    const tasks = db.getAllSync(sql, params);
    return assignedIds === null ? (tasks || [])
      : (tasks || []).filter((task) => assignedIds.includes(String(task.household_id)));
  } catch (error) {
    console.error("Error listing tasks:", error);
    return [];
  }
}

// Drafts need matching identities, not every task's pregnancy snapshot and form data.
export async function listDraftTaskRows(drafts) {
  if (!drafts.length) return [];
  const db = getDb();
  if (typeof db.getAllAsync !== "function") return listTasks({ assignmentScope: true });
  const ids = new Set();
  const forms = new Set();
  for (const draft of drafts) {
    forms.add(String(draft.form_code || "").toUpperCase());
    for (const id of getDraftComparableIds(draft)) ids.add(id);
  }
  if (!ids.size) return [];
  if (forms.has("PSF")) withdrawAgeIneligiblePsfTasks(db);
  if (forms.has("UF")) withdrawScheduledUufTasks(db);
  const scope = householdScopePredicate("t.household_id", getAssignedHouseholdIds(db));
  // Include peers from the same household for legacy/provisional key reconciliation.
  // The existing JS matcher still checks form, subject and terminal state.
  return db.getAllAsync(`
    WITH ids AS (SELECT value FROM json_each(?)),
    matches AS (
      SELECT DISTINCT household_id FROM follow_up_tasks
      WHERE TRIM(id) IN ids OR TRIM(task_key) IN ids
        OR TRIM(subject_id) IN ids OR TRIM(household_id) IN ids
    )
    SELECT t.id, t.task_key, t.household_id, t.subject_id, t.subject_type, t.task_type,
      t.status, t.lifecycle_status, t.target_date, t.protocol_visit_label, t.rules_version,
      t.sync_status, t.server_commit_sequence
    FROM follow_up_tasks t
    WHERE t.household_id IN matches AND UPPER(t.task_type) IN (SELECT value FROM json_each(?))
      AND ${scope.sql}
    ORDER BY t.target_date ASC`, [JSON.stringify([...ids]), JSON.stringify([...forms]), ...scope.params]);
}

const TERMINAL_TASK_STATUSES = [
  "completed",
  "missed",
  "cancelled",
  "superseded",
  "closed",
  "closed_final_reason",
];
const WORKLIST_PAGE_SIZE = 100;

// A target-date correction must not create a second active local task. Visit
// labels still distinguish legitimate repeated visits (HRF-R1 vs HRF-R2).
function localSemanticTaskKey(task) {
  const parts = [
    String(task?.household_id || "").trim().toLowerCase(),
    String(task?.subject_type || "").trim().toLowerCase(),
    String(task?.subject_id || "").trim().toLowerCase(),
    String(task?.task_type || "").trim().toUpperCase(),
    String(task?.protocol_visit_label || "").trim().toLowerCase(),
    String(task?.rules_version || "").trim().toLowerCase(),
  ];
  return parts.every(Boolean) ? parts.join("|") : null;
}

export function deduplicateLocalTasks() {
  const db = getDb();
  const terminal = ["completed", "missed", "cancelled", "superseded", "closed", "closed_final_reason"];
  const placeholders = terminal.map(() => "?").join(",");
  let rows;
  try {
    rows = db.getAllSync(
      `SELECT id, household_id, subject_type, subject_id, task_type,
              protocol_visit_label, rules_version, target_date, updated_at
         FROM follow_up_tasks
        WHERE COALESCE(status, lifecycle_status, 'open') NOT IN (${placeholders})
          AND COALESCE(lifecycle_status, status, 'open') NOT IN (${placeholders})`,
      [...terminal, ...terminal],
    ) || [];
  } catch (error) {
    console.error("Error reading local tasks for deduplication:", error);
    return 0;
  }

  const winners = new Map();
  const duplicateIds = [];
  for (const row of rows) {
    const key = localSemanticTaskKey(row);
    if (!key) continue;
    const best = winners.get(key);
    if (!best) {
      winners.set(key, row);
      continue;
    }
    const order = String(row.target_date || "").localeCompare(String(best.target_date || "")) ||
      String(best.updated_at || "").localeCompare(String(row.updated_at || "")) ||
      String(row.id || "").localeCompare(String(best.id || ""));
    const duplicate = order < 0 ? best : row;
    if (duplicate.id) duplicateIds.push(duplicate.id);
    if (order < 0) winners.set(key, row);
  }
  if (duplicateIds.length === 0) return 0;

  const now = new Date().toISOString();
  try {
    db.runSync("BEGIN TRANSACTION");
    for (const id of duplicateIds) {
      db.runSync(
        `UPDATE follow_up_tasks
            SET status = 'superseded', lifecycle_status = 'superseded',
                closed_reason = 'duplicate_local_task', closed_at = ?, updated_at = ?
          WHERE id = ?`,
        [now, now, id],
      );
    }
    db.runSync("COMMIT");
    return duplicateIds.length;
  } catch (error) {
    try { db.runSync("ROLLBACK"); } catch {}
    console.error("Error deduplicating local tasks:", error);
    return 0;
  }
}

function isTerminalWorklistRow(task) {
  return TERMINAL_TASK_STATUSES.includes(task?.status) ||
    TERMINAL_TASK_STATUSES.includes(task?.lifecycle_status);
}

function matchesDraftRow(task, draftMap) {
  const values = draftMap.get(String(task?.task_type || "").toUpperCase());
  if (!values) return false;
  return [task?.id, task?.task_key, task?.household_id, task?.subject_id]
    .some((value) => values.has(String(value || "").trim()));
}

function filterWorklistRowsForSyncFallback(rows, filters) {
  const today = filters.today || getLocalCalendarDate();
  const stage = String(filters.stage || "");
  const normalizedSearch = String(filters.search || "").trim().toLowerCase();
  const draftMap = draftIdentityValues(filters.activeDrafts || []);
  const isBaseline = (task) => ["HHQ", "WQ"].includes(String(task?.task_type || "").toUpperCase());
  const protocolDate = (task) => getTaskWorklistDate(task, today);
  const opensOn = (task) => task?.window_start || task?.target_date || "";
  const isFuture = (task) =>
    String(task?.lifecycle_status || task?.status || "").toLowerCase() === "planned" &&
    !isBaseline(task) && Boolean(opensOn(task) && opensOn(task) > today);
  const assignedIds = getAssignedHouseholdIds();
  const allowedHouseholds = assignedIds === null ? null : new Set(assignedIds);
  const matches = (task) => {
    if (allowedHouseholds && !allowedHouseholds.has(String(task?.household_id || ""))) return false;
    if (isTerminalWorklistRow(task)) return false;
    if (filters.status && task?.status !== filters.status) return false;
    if (filters.task_type && task?.task_type !== filters.task_type) return false;
    if (filters.locality_code && task?.assigned_locality_code !== filters.locality_code) return false;
    if (normalizedSearch && normalizedSearch.length >= 3) {
      const found = [task?.id, task?.task_key, task?.task_type, task?.household_id, task?.subject_id,
        task?.subject_name, task?.subject_type, task?.protocol_visit_label,
        task?.assigned_locality_code].some((value) =>
        String(value || "").toLowerCase().startsWith(normalizedSearch));
      if (!found) return false;
    }
    const draft = matchesDraftRow(task, draftMap);
    const actionable = isBaseline(task) ||
      String(task?.lifecycle_status || task?.status || "").toLowerCase() !== "planned" ||
      !opensOn(task) || opensOn(task) <= today;
    if (stage === "future_planned") return isFuture(task);
    if (!actionable) return false;
    if (stage === "draft") return draft;
    if (stage === "outdated") return protocolDate(task) < today;
    if (stage === "current") return protocolDate(task) === today && !draft;
    if (stage === "upcoming") return (protocolDate(task) > today || !protocolDate(task)) && !draft;
    return true;
  };
  return rows.filter(matches).sort((left, right) => {
    if (!stage) {
      const draftOrder = Number(matchesDraftRow(left, draftMap)) - Number(matchesDraftRow(right, draftMap));
      if (draftOrder) return -draftOrder;
    }
    const leftDate = protocolDate(left);
    const rightDate = protocolDate(right);
    return leftDate.localeCompare(rightDate) ||
      String(left?.task_key || left?.id || "").localeCompare(String(right?.task_key || right?.id || ""));
  });
}

function draftIdentityValues(drafts = []) {
  const byForm = new Map();
  for (const draft of drafts || []) {
    const formCode = String(draft?.form_code || "").trim().toUpperCase();
    if (!formCode) continue;
    const values = byForm.get(formCode) || new Set();
    for (const value of [
      draft?.task_id,
      draft?.draft_id,
      draft?.draft_key,
      draft?.subject_id,
      draft?.woman_id,
      draft?.household_id,
    ]) {
      const normalized = String(value || "").trim();
      if (normalized) values.add(normalized);
    }
    byForm.set(formCode, values);
  }
  return byForm;
}

function buildDraftPredicate(drafts = []) {
  const byForm = draftIdentityValues(drafts);
  const clauses = [];
  const params = [];
  for (const [formCode, values] of byForm) {
    if (values.size === 0) continue;
    const valuesJson = JSON.stringify([...values]);
    clauses.push(
      `(UPPER(COALESCE(t.task_type, '')) = ? AND (` +
        "t.id IN (SELECT value FROM json_each(?)) OR " +
        "t.task_key IN (SELECT value FROM json_each(?)) OR " +
        "t.household_id IN (SELECT value FROM json_each(?)) OR " +
        "t.subject_id IN (SELECT value FROM json_each(?))) )",
    );
    params.push(formCode, valuesJson, valuesJson, valuesJson, valuesJson);
  }
  return { sql: clauses.length ? `(${clauses.join(" OR ")})` : "0", params };
}

function buildWorklistWhere(filters = {}) {
  const {
    status,
    task_type: taskType,
    locality_code: localityCode,
    stage,
    search,
    today = getLocalCalendarDate(),
    activeDrafts = [],
  } = filters;
  const params = [];
  const conditions = [
    `COALESCE(t.status, t.lifecycle_status, 'open') NOT IN (${TERMINAL_TASK_STATUSES.map(() => "?").join(",")})`,
    `COALESCE(t.lifecycle_status, t.status, 'open') NOT IN (${TERMINAL_TASK_STATUSES.map(() => "?").join(",")})`,
  ];
  params.push(...TERMINAL_TASK_STATUSES, ...TERMINAL_TASK_STATUSES);
  const scope = householdScopePredicate("t.household_id", getAssignedHouseholdIds());
  conditions.push(scope.sql);
  params.push(...scope.params);

  if (status) {
    conditions.push("t.status = ?");
    params.push(status);
  }
  if (taskType) {
    conditions.push("t.task_type = ?");
    params.push(taskType);
  }
  if (localityCode) {
    conditions.push("t.assigned_locality_code = ?");
    params.push(localityCode);
  }

  const normalizedSearch = String(search || "").trim();
  if (normalizedSearch.length >= 3) {
    const searchColumns = [
      "t.id",
      "t.task_key",
      "t.task_type",
      "t.household_id",
      "t.subject_id",
      "t.subject_name",
      "t.subject_type",
      "t.protocol_visit_label",
      "t.assigned_locality_code",
      "h.household_head_name",
      "h.address",
    ];
    conditions.push(`(${searchColumns.map((column) => `${column} LIKE ? COLLATE NOCASE`).join(" OR ")})`);
    params.push(...searchColumns.map(() => `${normalizedSearch}%`));
  }

  const lifecycle = "LOWER(COALESCE(t.lifecycle_status, t.status, ''))";
  const taskTypeExpr = "UPPER(COALESCE(t.task_type, ''))";
  const opensOn = "COALESCE(NULLIF(t.window_start, ''), NULLIF(t.target_date, ''))";
  const protocolDate = "COALESCE(NULLIF(t.target_date, ''), NULLIF(t.window_start, ''), '')";
  const assignmentDeadline = "COALESCE(NULLIF(t.window_end, ''), NULLIF(t.target_date, ''), NULLIF(t.window_start, ''), '')";
  const assignedHhq = `(${taskTypeExpr} = 'HHQ' AND t.protocol_visit_label = 'baseline' AND t.generation_source IN ('field_worker_household_assignment', 'field_worker_assignment_sync_reconciliation'))`;
  const worklistDate = `CASE WHEN ${assignedHhq} THEN CASE WHEN NULLIF(t.window_start, '') <= ? AND ${assignmentDeadline} >= ? THEN ? ELSE ${assignmentDeadline} END ELSE ${protocolDate} END`;
  const baseline = `${taskTypeExpr} IN ('HHQ', 'WQ')`;
  const actionable = `(${baseline} OR ${lifecycle} <> 'planned' OR ${opensOn} IS NULL OR ${opensOn} = '' OR ${opensOn} <= ?)`;
  const futurePlanned = `(${lifecycle} = 'planned' AND ${taskTypeExpr} NOT IN ('HHQ', 'WQ') AND ${opensOn} > ?)`;
  const draftPredicate = buildDraftPredicate(activeDrafts);
  const hasDrafts = draftPredicate.sql !== "0";

  if (stage === "future_planned") {
    conditions.push(futurePlanned);
    params.push(today);
  } else if (stage === "draft") {
    conditions.push(actionable, draftPredicate.sql);
    params.push(today, ...draftPredicate.params);
  } else {
    conditions.push(actionable);
    params.push(today);
    if (stage === "outdated") {
      conditions.push(`(${worklistDate}) < ?`);
      params.push(today, today, today, today);
    } else if (stage === "current") {
      conditions.push(`(${worklistDate}) = ?`);
      params.push(today, today, today, today);
      if (hasDrafts) {
        conditions.push(`NOT ${draftPredicate.sql}`);
        params.push(...draftPredicate.params);
      }
    } else if (stage === "upcoming") {
      conditions.push(`COALESCE(NULLIF((${worklistDate}), ''), '9999-12-31') > ?`);
      params.push(today, today, today, today);
      if (hasDrafts) {
        conditions.push(`NOT ${draftPredicate.sql}`);
        params.push(...draftPredicate.params);
      }
    }
  }

  return { sql: conditions.join(" AND "), params, draftPredicate };
}

/**
 * Fetches one database-backed worklist page and its exact matching count.
 * The page size is deliberately capped here so every caller gets bounded
 * SQLite -> JS transfer even if a UI forgets to pass a limit.
 */
export async function listTasksPage(filters = {}) {
  const db = getDb();
  withdrawAgeIneligiblePsfTasks(db);
  withdrawScheduledUufTasks(db);
  const requestedLimit = Number(filters.limit);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(WORKLIST_PAGE_SIZE, Math.trunc(requestedLimit)))
    : WORKLIST_PAGE_SIZE;
  const requestedOffset = Number(filters.offset);
  const offset = Number.isFinite(requestedOffset) ? Math.max(0, Math.trunc(requestedOffset)) : 0;

  // The web SQLite shim exposes only the synchronous compatibility API. Keep
  // that path functional while native Expo uses bounded async SQL below.
  if (typeof db.getAllAsync !== "function") {
    const allRows = db.getAllSync("SELECT * FROM follow_up_tasks WHERE 1=1", []) || [];
    const matchingRows = filterWorklistRowsForSyncFallback(allRows, filters);
    const pageRows = matchingRows.slice(offset, offset + limit);
    return {
      tasks: pageRows,
      total: matchingRows.length,
      limit,
      offset,
      hasMore: offset + pageRows.length < matchingRows.length,
    };
  }

  const { sql: whereSql, params: whereParams, draftPredicate } = buildWorklistWhere(filters);
  const normalizedSearch = String(filters.search || "").trim();
  const fromSql = normalizedSearch.length >= 3
    ? "FROM follow_up_tasks t LEFT JOIN households h ON h.household_id = t.household_id"
    : "FROM follow_up_tasks t";
  const countSql = `SELECT COUNT(*) AS total ${fromSql} WHERE ${whereSql}`;
  const countRow = typeof db.getFirstAsync === "function"
    ? await db.getFirstAsync(countSql, whereParams)
    : db.getFirstSync(countSql, whereParams);
  const total = Math.max(0, Number(countRow?.total || 0));

  const orderDraftSql = filters.stage ? "0" : draftPredicate.sql;
  const orderParams = filters.stage ? [] : draftPredicate.params;
  const sql = `SELECT t.* ${fromSql} WHERE ${whereSql}
    ORDER BY CASE WHEN ${orderDraftSql} THEN 0 ELSE 1 END,
             COALESCE(NULLIF(t.target_date, ''), NULLIF(t.window_start, ''), '') ASC,
             COALESCE(t.task_key, t.id, '') ASC
    LIMIT ? OFFSET ?`;
  const params = [...whereParams, ...orderParams, limit, offset];
  const rows = typeof db.getAllAsync === "function"
    ? await db.getAllAsync(sql, params)
    : db.getAllSync(sql, params);
  return { tasks: rows || [], total, limit, offset, hasMore: offset + (rows || []).length < total };
}

/**
 * Returns only the household IDs needed to scope the field-worker HHQ list.
 * Keep this separate from listTasks: worklist callers still need complete task
 * rows, while household search should never synchronously materialize them.
 */
export async function listOpenHhqHouseholdIds() {
  const db = getDb();
  try {
    if (typeof db.getAllAsync !== "function") {
      return [...new Set(
        listTasks({ status: "open", task_type: "HHQ", assignmentScope: true })
          .map((row) => String(row.household_id || "").trim())
          .filter(Boolean),
      )];
    }
    const scope = householdScopePredicate("household_id", getAssignedHouseholdIds(db));
    const rows = await db.getAllAsync(
      `SELECT DISTINCT household_id
         FROM follow_up_tasks
        WHERE status = ?
          AND task_type = ?
          AND household_id IS NOT NULL
          AND ${scope.sql}
        ORDER BY household_id ASC`,
      ["open", "HHQ", ...scope.params],
    );
    return [...new Set((rows || []).map((row) => String(row.household_id || "")).filter(Boolean))];
  } catch (error) {
    console.error("Error listing open HHQ household IDs:", error);
    throw error;
  }
}

export function getTasksByIdentities(identities) {
  const result = [];
  if (!Array.isArray(identities) || identities.length === 0) return result;

  const uniqueIdentities = Array.from(
    new Set(identities.filter((identity) => identity !== null && identity !== undefined && identity !== "")),
  );
  if (uniqueIdentities.length === 0) return result;

  const db = getDb();
  // Each identity is bound twice (task_key IN ... OR id IN ...), so keep the
  // chunk under the 999-variable limit of older SQLite builds.
  const CHUNK_SIZE = 400;

  for (let i = 0; i < uniqueIdentities.length; i += CHUNK_SIZE) {
    const chunk = uniqueIdentities.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    try {
      const rows = db.getAllSync(
        `SELECT * FROM follow_up_tasks WHERE task_key IN (${placeholders}) OR id IN (${placeholders})`,
        [...chunk, ...chunk],
      );
      result.push(...(rows || []));
    } catch (error) {
      console.error("Error fetching tasks by identities:", error);
    }
  }

  return result;
}

export function getTask(id) {
  const db = getDb();
  try {
    const sql = "SELECT * FROM follow_up_tasks WHERE id = ?";
    let task = db.getFirstSync(sql, [id]);
    if (task && ["open", "planned", "pending", "due", "overdue", "urgent", "in_progress", "disabled"].includes(task.status)) {
      const type = String(task.task_type).toUpperCase();
      if (type === "PSF") withdrawAgeIneligiblePsfTasks(db, task);
      if (type === "UF") withdrawScheduledUufTasks(db, task);
      if (type === "PSF" || type === "UF") task = db.getFirstSync(sql, [id]);
    }
    return task || null;
  } catch (error) {
    console.error("Error getting task:", error);
    return null;
  }
}

export function getGeneratedTaskKeys(responseId, completedTaskId, completedTaskKey) {
  if (!responseId) return [];
  return (getDb().getAllSync(
    "SELECT id, task_key FROM follow_up_tasks WHERE source_form_response_id = ? AND UPPER(task_type) != 'UF' AND task_key IS NOT NULL AND (closed_reason IS NULL OR closed_reason != 'form_corrected') ORDER BY task_key",
    [responseId],
  ) || [])
    .filter((task) => task.id !== completedTaskId && task.task_key !== completedTaskKey)
    .map((task) => task.task_key);
}

export function retryHhqTaskPlanErrors() {
  return getDb().runSync(
    `UPDATE form_responses
        SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL,
            server_response_status = NULL, updated_at = ?
      WHERE form_code = 'HHQ' AND sync_status = 'upload_error'
        AND sync_error = 'Generated task keys do not match server workflow'`,
    [new Date().toISOString()],
  ).changes;
}

export function recoverFormResponseTaskKey(response) {
  if (response.task_key) return response.task_key;
  const events = getDb().getAllSync(
    "SELECT payload FROM domain_events_outbox WHERE payload LIKE ?",
    [`%${response.id}%`],
  );
  for (const row of events || []) {
    try {
      const event = JSON.parse(row.payload);
      if ((event.form_response_id === response.id || event.source_response_id === response.id) && event.task_key) {
        return event.task_key;
      }
    } catch {
      // Older outbox entries may not contain a valid event envelope.
    }
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const submissions = JSON.parse(window.localStorage.getItem("dynamic_questionnaire_submissions_v1") || "[]");
      return submissions.find((row) => row.id === response.id || row.submission_id === response.id)?.task_key || null;
    } catch {
      return null;
    }
  }
  return null;
}

export function retryMissingHhqResponses() {
  return getDb().runSync(
    `UPDATE form_responses
        SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL,
            server_response_status = NULL, updated_at = ?
      WHERE form_code = 'WQ' AND sync_status = 'upload_error'
        AND sync_error = 'BWQ is waiting for its household baseline to sync; sync the BHQ first and retry'`,
    [new Date().toISOString()],
  ).changes;
}

export function clearSyncedTaskCache() {
  const db = getDb();
  try {
    db.runSync(
      `DELETE FROM task_attempts
       WHERE task_id IN (
         SELECT id FROM follow_up_tasks
         WHERE sync_status IN ('synced', 'confirmed')
       )`,
    );
    db.runSync("DELETE FROM follow_up_tasks WHERE sync_status IN ('synced', 'confirmed')");
  } catch (error) {
    console.error("Error clearing synced task cache:", error);
    throw error;
  }
}

export function saveTask(task) {
  const db = getDb();
  const now = new Date().toISOString();
  task = protectWomanTask(db, task, now);

  const {
    id,
    task_key,
    household_id,
    subject_type,
    subject_id,
    woman_id,
    pregnancy_id,
    child_id,
    subject_name,
    task_type,
    protocol_visit_label,
    default_expected_mode,
    target_date,
    window_start,
    window_end,
    status = "open",
    lifecycle_status = task.lifecycle_status || status,
    failed_attempt_count = 0,
    max_failed_attempts,
    requires_final_close_reason = false,
    closed_reason,
    closed_at,
    form_availability = "available",
    disabled_reason,
    assigned_locality_code,
    rules_version,
    generation_source,
    source_event_id,
    source_form_response_id,
    pff_pef_snapshot_json,
    pff_last_visit_date,
    sync_status = task.sync_status || "local",
    server_commit_sequence,
    created_at = now,
  } = task;

  try {
    db.runSync(
      `INSERT OR REPLACE INTO follow_up_tasks
       (id, task_key, household_id, subject_type, subject_id, woman_id, pregnancy_id, child_id,
        subject_name, task_type,
        protocol_visit_label, default_expected_mode, target_date, window_start, window_end, status,
        lifecycle_status, failed_attempt_count, max_failed_attempts, requires_final_close_reason,
        closed_reason, closed_at,
        form_availability, disabled_reason, assigned_locality_code, rules_version,
        generation_source, source_event_id, source_form_response_id, pff_pef_snapshot_json,
        pff_last_visit_date,
        sync_status, server_commit_sequence,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        task_key,
        household_id,
        subject_type,
        subject_id,
        woman_id,
        pregnancy_id,
        child_id,
        subject_name,
        task_type,
        protocol_visit_label,
        default_expected_mode ?? null,
        target_date,
        window_start,
        window_end,
        status,
        lifecycle_status,
        failed_attempt_count,
        max_failed_attempts,
        requires_final_close_reason ? 1 : 0,
        closed_reason,
        closed_at,
        form_availability,
        disabled_reason,
        assigned_locality_code,
        rules_version,
        generation_source,
        source_event_id,
        source_form_response_id,
        pff_pef_snapshot_json,
        pff_last_visit_date,
        sync_status,
        server_commit_sequence,
        created_at,
        now,
      ],
    );
    removePsfStoppedTaskDrafts(db, [task]);
    return { ...task, created_at, updated_at: now };
  } catch (error) {
    console.error("Error saving task:", error);
    throw error;
  }
}

const batchTaskColumns = `id, task_key, household_id, subject_type, subject_id, woman_id, pregnancy_id, child_id,
        subject_name, task_type,
        protocol_visit_label, default_expected_mode, target_date, window_start, window_end, status,
        lifecycle_status, failed_attempt_count, max_failed_attempts, requires_final_close_reason,
        closed_reason, closed_at,
        form_availability, disabled_reason, assigned_locality_code, rules_version,
        generation_source, source_event_id, source_form_response_id, pff_pef_snapshot_json,
        pff_last_visit_date,
        sync_status, server_commit_sequence,
        created_at, updated_at`.split(",").map(column => column.trim());
const batchTaskInsert = `INSERT OR REPLACE INTO follow_up_tasks
  (${batchTaskColumns.join(", ")}) VALUES (${batchTaskColumns.map(() => "?").join(", ")})`;

export function saveTaskBatch(tasks, existingTasks = []) {
  // The worklist has already loaded these rows synchronously for reconciliation.
  const previous = new Map(existingTasks.map(row => [row.id, row]));
  const writtenKeys = new Set();
  const evidence = {
    exclusions: new Map(), pregnancies: new Map(), ages: new Map(), stops: new Map(), deceased: new Map(),
  };
  const db = getDb();
  const now = new Date().toISOString();

  try {
    db.runSync("BEGIN TRANSACTION");
    for (let task of tasks) {
      task = protectWomanTask(db, task, now, evidence);
      const {
        id,
        task_key,
        household_id,
        subject_type,
        subject_id,
        woman_id,
        pregnancy_id,
        child_id,
        subject_name,
        task_type,
        protocol_visit_label,
        default_expected_mode,
        target_date,
        window_start,
        window_end,
        status = "open",
        lifecycle_status = task.lifecycle_status || status,
        failed_attempt_count = 0,
        max_failed_attempts,
        requires_final_close_reason = false,
        closed_reason,
        closed_at,
        form_availability = "available",
        disabled_reason,
        assigned_locality_code,
        rules_version,
        generation_source,
        source_event_id,
        source_form_response_id,
        pff_pef_snapshot_json,
        pff_last_visit_date,
        sync_status = task.sync_status || "local",
        server_commit_sequence,
        created_at = now,
      } = task;

      const values = [
        id,
        task_key,
        household_id,
        subject_type,
        subject_id,
        woman_id,
        pregnancy_id,
        child_id,
        subject_name,
        task_type,
        protocol_visit_label,
        default_expected_mode ?? null,
        target_date,
        window_start,
        window_end,
        status,
        lifecycle_status,
        failed_attempt_count,
        max_failed_attempts,
        requires_final_close_reason ? 1 : 0,
        closed_reason,
        closed_at,
        form_availability,
        disabled_reason,
        assigned_locality_code,
        rules_version,
        generation_source,
        source_event_id,
        source_form_response_id,
        pff_pef_snapshot_json,
        pff_last_visit_date,
        sync_status,
        server_commit_sequence,
        created_at,
        now,
      ];
      const prior = previous.get(id);
      // Always apply local stop/exclusion rules above. Ignore only the local
      // write timestamp and an absent creation timestamp on repeat pulls.
      if (prior && !writtenKeys.has(task_key) && batchTaskColumns.every((column, index) =>
        column === "updated_at" || (column === "created_at" && task.created_at === undefined) ||
        (prior[column] ?? null) === (values[index] ?? null)
      )) continue;
      previous.delete(id);
      if (task_key != null) writtenKeys.add(task_key);
      db.runSync(batchTaskInsert, values);
    }
    removePsfStoppedTaskDrafts(db, tasks);
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving task batch:", error);
    throw error;
  }
}

export function saveEligibleWoman(woman) {
  const db = getDb();
  const now = new Date().toISOString();
  const deceased = getDeceasedWoman(db, woman.woman_id);
  if (deceased) woman = { ...woman, tracking_status: "terminated", current_eligibility_status: "deceased" };
  const row = {
    woman_id: woman.woman_id,
    household_member_id: woman.household_member_id,
    household_id: woman.household_id,
    site_id: woman.site_id ?? null,
    locality_code: woman.locality_code || null,
    eligibility_start_date: woman.eligibility_start_date || null,
    wq_status: woman.wq_status || "pending",
    tracking_status: woman.tracking_status || "not_tracked",
    current_eligibility_status: woman.current_eligibility_status || "eligible",
    eligibility_basis: woman.eligibility_basis || null,
    sync_status: woman.sync_status || "local",
    created_at: woman.created_at || now,
    updated_at: woman.updated_at || now,
  };

  try {
    db.runSync(
      `INSERT OR REPLACE INTO eligible_women
       (woman_id, household_member_id, household_id, site_id, locality_code,
        eligibility_start_date, wq_status, tracking_status, current_eligibility_status,
        eligibility_basis, sync_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.woman_id,
        row.household_member_id,
        row.household_id,
        row.site_id,
        row.locality_code,
        row.eligibility_start_date,
        row.wq_status,
        row.tracking_status,
        row.current_eligibility_status,
        row.eligibility_basis,
        row.sync_status,
        row.created_at,
        row.updated_at,
      ],
    );
    return row;
  } catch (error) {
    console.error("Error saving eligible woman:", error);
    throw error;
  }
}

export function applyLocalNegativePefOutcome({ womanId, restoreAfterEnrollment = false, resumeDate = null } = {}) {
  if (!womanId) return { restoredPsfTasks: 0, hasPsfTasks: false, hasActionablePsfTasks: false, detectedDate: null };
  const db = getDb();
  if (getDeceasedWoman(db, womanId)) return { restoredPsfTasks: 0, hasPsfTasks: false, hasActionablePsfTasks: false, detectedDate: null };
  const now = new Date().toISOString();
  try {
    const pregnancy = db.getFirstSync(
      `SELECT detected_date
         FROM pregnancies
        WHERE woman_id = ? AND pregnancy_status = 'active'
        LIMIT 1`,
      [womanId],
    );
    const existingPsf = db.getFirstSync(
      `SELECT id
         FROM follow_up_tasks
        WHERE subject_id = ? AND UPPER(task_type) = 'PSF'
        LIMIT 1`,
      [womanId],
    );
    db.runSync("BEGIN TRANSACTION");
    const restored = !isLocalPsfAgeEligible(db, womanId) ? { changes: 0 } : db.runSync(
      `UPDATE follow_up_tasks
          SET status = 'planned', lifecycle_status = 'planned',
              closed_reason = NULL, closed_at = NULL, updated_at = ?
        WHERE subject_id = ? AND UPPER(task_type) = 'PSF'
          AND ((status = 'cancelled' AND closed_reason = 'pregnancy_detected'
              AND (? = 0 OR window_end IS NULL OR window_end >= ?))
            OR (? = 1 AND status IN ('cancelled', 'superseded')
              AND closed_reason = 'pregnancy_enrolled'
              AND (window_end IS NULL OR window_end >= ?)))`,
      [now, womanId, restoreAfterEnrollment ? 1 : 0, resumeDate, restoreAfterEnrollment ? 1 : 0, resumeDate],
    );
    const actionablePsf = db.getFirstSync(
      `SELECT id FROM follow_up_tasks
        WHERE subject_id = ? AND UPPER(task_type) = 'PSF'
          AND status IN ('open', 'planned', 'pending', 'due', 'overdue', 'in_progress')
        LIMIT 1`,
      [womanId],
    );
    db.runSync(
      `UPDATE pregnancies
          SET pregnancy_status = 'closed', updated_at = ?
        WHERE woman_id = ? AND pregnancy_status = 'active'`,
      [now, womanId],
    );
    db.runSync(
      `UPDATE eligible_women
          SET tracking_status = 'not_pregnant', sync_status = 'local', updated_at = ?
        WHERE woman_id = ? OR household_member_id = ?`,
      [now, womanId, womanId],
    );
    db.runSync("COMMIT");
    return {
      restoredPsfTasks: Number(restored?.changes || 0),
      hasPsfTasks: Boolean(existingPsf),
      hasActionablePsfTasks: Boolean(actionablePsf),
      detectedDate: pregnancy?.detected_date || null,
    };
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error applying local Negative PEF outcome:", error);
    throw error;
  }
}

export function saveEligibleWomenBatch(women = []) {
  if (!Array.isArray(women) || women.length === 0) return;
  const db = getDb();

  try {
    db.runSync("BEGIN TRANSACTION");
    for (const woman of women) {
      saveEligibleWoman(woman);
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving eligible women batch:", error);
    throw error;
  }
}

export function savePregnancy(pregnancy) {
  const db = getDb();
  const now = new Date().toISOString();
  if (getDeceasedWoman(db, pregnancy.woman_id) && (!pregnancy.pregnancy_status || ["active", "enrolled", "detected"].includes(pregnancy.pregnancy_status))) {
    pregnancy = { ...pregnancy, pregnancy_status: "closed" };
  }
  const row = {
    pregnancy_id: pregnancy.pregnancy_id,
    woman_id: pregnancy.woman_id,
    household_member_id: pregnancy.household_member_id || pregnancy.woman_id,
    household_id: pregnancy.household_id,
    site_id: pregnancy.site_id ?? null,
    locality_code: pregnancy.locality_code || null,
    pregnancy_sequence: pregnancy.pregnancy_sequence || 1,
    pregnancy_status: pregnancy.pregnancy_status || "active",
    detected_date: pregnancy.detected_date || null,
    enrollment_date: pregnancy.enrollment_date || null,
    usg_available: pregnancy.usg_available ? 1 : 0,
    source_form_response_id: pregnancy.source_form_response_id || null,
    source_event_id: pregnancy.source_event_id || null,
    sync_status: pregnancy.sync_status || "local",
    created_at: pregnancy.created_at || now,
    updated_at: pregnancy.updated_at || now,
  };

  try {
    db.runSync(
      `INSERT OR REPLACE INTO pregnancies
       (pregnancy_id, woman_id, household_member_id, household_id, site_id, locality_code,
        pregnancy_sequence, pregnancy_status, detected_date, enrollment_date, usg_available,
        source_form_response_id, source_event_id, sync_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.pregnancy_id,
        row.woman_id,
        row.household_member_id,
        row.household_id,
        row.site_id,
        row.locality_code,
        row.pregnancy_sequence,
        row.pregnancy_status,
        row.detected_date,
        row.enrollment_date,
        row.usg_available,
        row.source_form_response_id,
        row.source_event_id,
        row.sync_status,
        row.created_at,
        row.updated_at,
      ],
    );
    return row;
  } catch (error) {
    console.error("Error saving pregnancy:", error);
    throw error;
  }
}

export function savePregnancyBatch(pregnancies = []) {
  if (!Array.isArray(pregnancies) || pregnancies.length === 0) return;
  const db = getDb();

  try {
    db.runSync("BEGIN TRANSACTION");
    for (const pregnancy of pregnancies) {
      savePregnancy(pregnancy);
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving pregnancy batch:", error);
    throw error;
  }
}

export function completeTask(taskId, formCode, formVersion, answersJson, deviceId, userId = null) {
  const now = new Date().toISOString();
  return saveFormResponse({
    id: `${taskId}-${now}`,
    task_id: taskId,
    form_code: formCode,
    form_version: formVersion,
    answers_json: answersJson,
    submitted_at: now,
    sync_status: "pending",
    device_id: deviceId,
    user_id: userId,
    created_at: now,
  });
}

export function saveFormResponse(response) {
  response = { ...response,
    answers_json: stripHouseholdGpsMetadata(response.answers_json),
    json_payload: stripHouseholdGpsMetadata(response.json_payload),
  };
  const db = getDb();
  const now = new Date().toISOString();
  const responseId = response.id || response.submission_id || `${response.form_code}-${now}`;
  const submittedAt = response.submitted_at || now;
  const answersJson =
    typeof response.answers_json === "string"
      ? response.answers_json
      : JSON.stringify(response.answers_json || response.json_payload || {});

  try {
    db.runSync("BEGIN TRANSACTION");

    db.runSync(
      `INSERT INTO form_responses
       (id, task_id, task_key, form_code, form_version, household_id, site_id, locality_code,
        subject_type, subject_id, answers_json, submitted_at, sync_status, sync_error,
        sync_error_at, server_response_status, device_id, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        responseId,
        response.task_id || null,
        response.task_key || null,
        response.form_code,
        response.form_version,
        response.household_id || null,
        response.site_id ?? null,
        response.locality_code || null,
        response.subject_type || null,
        response.subject_id || null,
        answersJson,
        submittedAt,
        response.sync_status || "pending",
        response.sync_error || null,
        response.sync_error_at || null,
        response.server_response_status || null,
        response.device_id || "unknown",
        response.user_id || null,
        response.created_at || now,
        response.updated_at || now,
      ],
    );

    if (response.task_id) {
      db.runSync(
        `UPDATE follow_up_tasks
            SET status = 'completed', lifecycle_status = 'completed',
                updated_at = ?
          WHERE id = ? OR task_key = ?`,
        [now, response.task_id, response.task_key || response.task_id],
      );
    }

    applyLocalPsfStop(db, response, now);
    db.runSync("COMMIT");
    return { ...response, id: responseId, submitted_at: submittedAt, created_at: response.created_at || now };
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving form response:", error);
    throw error;
  }
}

export function getFormResponseById(id) {
  if (!id) return null;
  const db = getDb();
  try {
    const row = db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [id]);
    if (!row) return null;
    let answers = {};
    try {
      answers = typeof row.answers_json === "string" ? JSON.parse(row.answers_json) : row.answers_json || {};
    } catch {
      answers = {};
    }
    return { ...row, answers_json: answers };
  } catch (error) {
    console.error("Error loading form response:", error);
    return null;
  }
}

const WQ_VISITOR_EXCLUDED_LOCAL_STATUS = "wq_visitor_excluded";
const WQ_VISITOR_CORRECTION_DRAFT_PREFIX = `${WQ_VISITOR_EXCLUDED_LOCAL_STATUS}:draft:`;
const WQ_VISITOR_CORRECTION_WINDOW_MS = 10 * 60 * 1000;

function isWqVisitorCorrectionSource(row) {
  const status = String(row?.server_response_status || "");
  return (
    String(row?.form_code || "").toUpperCase() === "WQ" &&
    row?.sync_status === "pending" &&
    (status === WQ_VISITOR_EXCLUDED_LOCAL_STATUS ||
      status.startsWith(WQ_VISITOR_CORRECTION_DRAFT_PREFIX))
  );
}

function isWqVisitorCorrectionWindowOpen(row, nowMs = Date.now()) {
  const submittedAt = new Date(row?.submitted_at || "").getTime();
  return (
    isWqVisitorCorrectionSource(row) &&
    Number.isFinite(submittedAt) &&
    Number(nowMs) - submittedAt < WQ_VISITOR_CORRECTION_WINDOW_MS
  );
}

export function linkWqVisitorCorrectionDraft(responseId, draftId) {
  if (!responseId || !draftId) {
    throw new Error("The excluded response and correction draft are required.");
  }
  const db = getDb();
  const row = getFormResponseById(responseId);
  if (!isWqVisitorCorrectionWindowOpen(row)) {
    throw new Error("The 10-minute correction period has expired.");
  }
  db.runSync(
    `UPDATE form_responses
       SET server_response_status = ?, updated_at = ?
     WHERE id = ? AND sync_status = 'pending'`,
    [`${WQ_VISITOR_CORRECTION_DRAFT_PREFIX}${draftId}`, new Date().toISOString(), responseId],
  );
}

export function discardExpiredWqVisitorCorrectionDrafts(nowMs = Date.now()) {
  const db = getDb();
  const rows = db.getAllSync(
    `SELECT id, submitted_at, server_response_status
       FROM form_responses
      WHERE form_code = 'WQ'
        AND sync_status = 'pending'
        AND server_response_status LIKE ?`,
    [`${WQ_VISITOR_CORRECTION_DRAFT_PREFIX}%`],
  );
  const expired = (rows || []).filter((row) => {
    const submittedAt = new Date(row?.submitted_at || "").getTime();
    return !Number.isFinite(submittedAt) || Number(nowMs) - submittedAt >= WQ_VISITOR_CORRECTION_WINDOW_MS;
  });
  if (expired.length === 0) return 0;

  let transactionStarted = false;
  try {
    db.runSync("BEGIN TRANSACTION");
    transactionStarted = true;
    const updatedAt = new Date(Number(nowMs)).toISOString();
    for (const row of expired) {
      const draftId = String(row.server_response_status).slice(
        WQ_VISITOR_CORRECTION_DRAFT_PREFIX.length,
      );
      if (draftId) {
        db.runSync(
          `UPDATE questionnaire_drafts
              SET draft_status = 'discarded', updated_at = ?
            WHERE draft_id = ? AND draft_status = 'active'`,
          [updatedAt, draftId],
        );
      }
      db.runSync(
        `UPDATE form_responses
            SET server_response_status = ?, updated_at = ?
          WHERE id = ? AND sync_status = 'pending'`,
        [WQ_VISITOR_EXCLUDED_LOCAL_STATUS, updatedAt, row.id],
      );
    }
    db.runSync("COMMIT");
    return expired.length;
  } catch (error) {
    if (transactionStarted) db.runSync("ROLLBACK");
    console.error("Error discarding expired WQ visitor correction drafts:", error);
    throw error;
  }
}

export function supersedePendingWqVisitorResponse(responseId, replacementId) {
  const db = getDb();
  const now = new Date().toISOString();
  const row = getFormResponseById(responseId);
  if (
    !row ||
    String(row.form_code || "").toUpperCase() !== "WQ" ||
    row.sync_status !== "pending" ||
    !isWqVisitorCorrectionSource(row)
  ) {
    throw new Error("This excluded form is no longer available for mobile correction.");
  }
  const submittedAt = new Date(row.submitted_at || "").getTime();
  if (!Number.isFinite(submittedAt) || Date.now() - submittedAt >= WQ_VISITOR_CORRECTION_WINDOW_MS) {
    throw new Error("The 10-minute correction period has expired.");
  }
  db.runSync(
    `UPDATE form_responses
       SET sync_status = 'superseded', server_response_status = ?, updated_at = ?
     WHERE id = ? AND sync_status = 'pending'`,
    [`superseded_by:${replacementId}`, now, responseId],
  );
  return row;
}

export function applyLocalWqVisitorExclusion({ taskId, subjectId } = {}) {
  if (!subjectId) return;
  const db = getDb();
  const now = new Date().toISOString();
  try {
    db.runSync("BEGIN TRANSACTION");
    db.runSync(
      `UPDATE eligible_women
          SET wq_status = 'excluded', tracking_status = 'not_tracked',
              current_eligibility_status = 'excluded', sync_status = 'local', updated_at = ?
        WHERE woman_id = ? OR household_member_id = ?`,
      [now, subjectId, subjectId],
    );
    db.runSync(
      `UPDATE follow_up_tasks
          SET status = 'superseded', lifecycle_status = 'superseded',
              closed_reason = 'wq_visitor_excluded', closed_at = ?, updated_at = ?
        WHERE subject_id = ?
          AND task_type IN ('WQ', 'PSF', 'PEF')
          AND (? IS NULL OR id <> ?)
          AND status NOT IN ('completed', 'missed', 'cancelled', 'superseded', 'closed', 'closed_final_reason')`,
      [now, now, subjectId, taskId || null, taskId || null],
    );
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error applying local WQ visitor exclusion:", error);
    throw error;
  }
}

export function restoreLocalWqVisitorEligibility({ subjectId, pregnantNow = false } = {}) {
  if (!subjectId) return;
  const db = getDb();
  const now = new Date().toISOString();
  try {
    db.runSync("BEGIN TRANSACTION");
    db.runSync(
      `UPDATE eligible_women
          SET wq_status = 'completed', tracking_status = ?,
              current_eligibility_status = 'eligible', sync_status = 'local', updated_at = ?
        WHERE woman_id = ? OR household_member_id = ?`,
      [pregnantNow ? "enrolled" : "not_pregnant", now, subjectId, subjectId],
    );
    db.runSync(
      `UPDATE follow_up_tasks
          SET status = 'planned', lifecycle_status = 'planned',
              closed_reason = NULL, closed_at = NULL, updated_at = ?
        WHERE subject_id = ? AND closed_reason = 'wq_visitor_excluded'`,
      [now, subjectId],
    );
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error restoring local WQ visitor eligibility:", error);
    throw error;
  }
}

function normalizePulledFormResponse(response) {
  response = { ...response,
    answers_json: stripHouseholdGpsMetadata(response.answers_json),
    json_payload: stripHouseholdGpsMetadata(response.json_payload),
  };
  const now = new Date().toISOString();
  const responseId = response.id || response.response_id || response.form_response_id || response.submission_id;
  const answersJson =
    typeof response.answers_json === "string"
      ? response.answers_json
      : JSON.stringify(response.answers_json || response.json_payload || {});

  return {
    id: responseId,
    task_id: response.task_id || null,
    task_key: response.task_key || null,
    form_code: response.form_code,
    form_version: response.form_version || "",
    household_id: response.household_id || null,
    site_id: response.site_id ?? null,
    locality_code: response.locality_code || null,
    subject_type: response.subject_type || null,
    subject_id: response.subject_id || null,
    answers_json: answersJson,
    submitted_at: response.submitted_at || response.created_offline_at || response.synced_at || response.created_at || now,
    sync_status: response.sync_status || "synced",
    sync_error: response.sync_error || null,
    sync_error_at: response.sync_error_at || null,
    server_response_status: response.server_response_status || null,
    device_id: response.device_id || "server",
    user_id: response.user_id || response.submitted_by_user_id || null,
    created_at: response.created_at || response.synced_at || now,
    updated_at: response.updated_at || response.synced_at || response.created_at || now,
  };
}

export function saveSyncedFormResponsesBatch(responses = []) {
  if (!Array.isArray(responses) || responses.length === 0) return 0;
  const db = getDb();
  let saved = 0;

  try {
    db.runSync("BEGIN TRANSACTION");
    for (const response of responses) {
      const row = normalizePulledFormResponse(response || {});
      if (!row.id || !row.form_code) continue;

      db.runSync(
        `INSERT INTO form_responses
         (id, task_id, task_key, form_code, form_version, household_id, site_id, locality_code,
          subject_type, subject_id, answers_json, submitted_at, sync_status, sync_error,
          sync_error_at, server_response_status, device_id, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          task_id = excluded.task_id,
          task_key = COALESCE(form_responses.task_key, excluded.task_key),
          form_code = excluded.form_code,
          form_version = excluded.form_version,
          household_id = excluded.household_id,
          site_id = excluded.site_id,
          locality_code = excluded.locality_code,
          subject_type = excluded.subject_type,
          subject_id = excluded.subject_id,
          answers_json = excluded.answers_json,
          submitted_at = excluded.submitted_at,
          sync_status = excluded.sync_status,
          sync_error = excluded.sync_error,
          sync_error_at = excluded.sync_error_at,
          server_response_status = excluded.server_response_status,
          device_id = excluded.device_id,
          user_id = excluded.user_id,
          updated_at = excluded.updated_at`,
        [
          row.id,
          row.task_id,
          row.task_key,
          row.form_code,
          row.form_version,
          row.household_id,
          row.site_id,
          row.locality_code,
          row.subject_type,
          row.subject_id,
          row.answers_json,
          row.submitted_at,
          row.sync_status,
          row.sync_error,
          row.sync_error_at,
          row.server_response_status,
          row.device_id,
          row.user_id,
          row.created_at,
          row.updated_at,
        ],
      );
      saved += 1;
    }
    db.runSync("COMMIT");
    return saved;
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving synced form responses:", error);
    throw error;
  }
}

export function saveDomainEvent(event, createdAt) {
  const db = getDb();
  try {
    db.runSync(
      `INSERT OR REPLACE INTO domain_events_outbox
       (id, event_type, payload, created_at, sync_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        event.event_id,
        event.event_type,
        JSON.stringify(event),
        createdAt || event.recorded_at || new Date().toISOString(),
        "pending",
        new Date().toISOString(),
      ],
    );
  } catch (error) {
    console.error("Error saving domain event:", error);
    throw error;
  }
}

export function saveAttempt(attempt) {
  const db = getDb();
  const {
    id,
    task_id,
    attempt_number,
    outcome,
    notes,
    attempted_at = new Date().toISOString(),
  } = attempt;

  try {
    db.runSync(
      `INSERT INTO task_attempts
       (id, task_id, attempt_number, outcome, notes, attempted_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, task_id, attempt_number, outcome, notes, attempted_at],
    );
  } catch (error) {
    console.error("Error saving attempt:", error);
    throw error;
  }
}

export function saveTaskAttempt(attempt, taskState) {
  const db = getDb();
  const attemptedAt = attempt.attempted_at || new Date().toISOString();

  try {
    db.runSync("BEGIN TRANSACTION");
    db.runSync(
      `INSERT INTO task_attempts
       (id, task_id, attempt_number, outcome, notes, attempted_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        attempt.id,
        attempt.task_id,
        attempt.attempt_number,
        attempt.outcome,
        attempt.notes,
        attemptedAt,
      ],
    );
    const taskUpdate = db.runSync(
      `UPDATE follow_up_tasks
       SET failed_attempt_count = ?, lifecycle_status = ?, updated_at = ?
       WHERE id = ?`,
      [
        taskState.failed_attempt_count,
        taskState.lifecycle_status,
        attemptedAt,
        attempt.task_id,
      ],
    );
    if (taskUpdate.changes !== 1) {
      throw new Error(`Task ${attempt.task_id} was not found while saving attempt`);
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error saving task attempt:", error);
    throw error;
  }
}

export function saveTaskClosure(taskId, taskState) {
  const db = getDb();
  const updatedAt = taskState.closed_at || new Date().toISOString();

  try {
    const result = db.runSync(
      `UPDATE follow_up_tasks
       SET status = ?, lifecycle_status = ?, closed_reason = ?, closed_at = ?,
           sync_status = ?, updated_at = ?
       WHERE id = ?`,
      [
        taskState.status,
        taskState.lifecycle_status,
        taskState.closed_reason,
        taskState.closed_at,
        taskState.sync_status,
        updatedAt,
        taskId,
      ],
    );
    if (result.changes !== 1) {
      throw new Error(`Task ${taskId} was not found while saving final close reason`);
    }
  } catch (error) {
    console.error("Error saving task closure:", error);
    throw error;
  }
}

const FORM_RESPONSE_DISPLAY_COLUMNS = [
  "id",
  "task_id",
  "form_code",
  "form_version",
  "household_id",
  "site_id",
  "locality_code",
  "subject_type",
  "subject_id",
  "submitted_at",
  "sync_status",
  "sync_error",
  "sync_error_at",
  "server_response_status",
  "device_id",
  "user_id",
  "created_at",
  "updated_at",
];
const FORM_RESPONSE_DISPLAY_SELECT = FORM_RESPONSE_DISPLAY_COLUMNS.join(", ");
const FORM_RESPONSE_BATCH_SIZE = 100;

/**
 * Return the pending response count without materializing answers_json rows.
 * Native Expo SQLite uses the async API; the web shim only has the sync
 * compatibility surface, so keep that fallback intentionally small.
 */
export async function countPendingResponses() {
  const db = getDb();
  try {
    const sql = "SELECT COUNT(*) AS total FROM form_responses WHERE sync_status = 'pending'";
    const row = typeof db.getFirstAsync === "function"
      ? await db.getFirstAsync(sql, [])
      : db.getFirstSync(sql, []);
    if (row && row.total !== undefined && row.total !== null) {
      return Math.max(0, Number(row.total || 0));
    }
    // The browser compatibility shim predates aggregate queries. Its
    // fallback remains bounded in practice (browser storage already holds
    // deserialized rows), while native SQLite uses COUNT(*) above.
    return (db.getAllSync(
      "SELECT * FROM form_responses WHERE sync_status = 'pending' ORDER BY CASE WHEN UPPER(form_code)='UF' THEN 1 ELSE 0 END, created_at ASC",
      [],
    ) || []).length;
  } catch (error) {
    console.error("Error counting pending responses:", error);
    throw error;
  }
}

/**
 * Read one bounded upload batch. answers_json is required by buildPushRecords
 * and is therefore intentionally selected here, but never in history/list
 * reads. Rows remain ordered by their stable local creation order.
 */
export async function getPendingResponseBatch(limit = FORM_RESPONSE_BATCH_SIZE) {
  const db = getDb();
  const boundedLimit = Math.max(1, Math.min(FORM_RESPONSE_BATCH_SIZE, Math.trunc(Number(limit) || FORM_RESPONSE_BATCH_SIZE)));
  const sql = `SELECT * FROM form_responses
    WHERE sync_status = 'pending'
    ORDER BY CASE WHEN UPPER(form_code)='UF' THEN 1 ELSE 0 END, created_at ASC, id ASC
    LIMIT ?`;
  try {
    const rows = typeof db.getAllAsync === "function"
      ? await db.getAllAsync(sql, [boundedLimit])
      : db.getAllSync(sql, [boundedLimit]);
    return (rows || []).slice(0, boundedLimit);
  } catch (error) {
    console.error("Error getting pending response batch:", error);
    throw error;
  }
}

/**
 * Legacy synchronous accessor retained for callers outside the sync hot path.
 * New upload/status screens should use countPendingResponses/getPendingResponseBatch.
 */
export function getPendingResponses() {
  const db = getDb();
  try {
    const responses = db.getAllSync(
      "SELECT * FROM form_responses WHERE sync_status = 'pending' ORDER BY CASE WHEN UPPER(form_code)='UF' THEN 1 ELSE 0 END, created_at ASC",
      [],
    );
    return responses || [];
  } catch (error) {
    console.error("Error getting pending responses:", error);
    throw error;
  }
}

/**
 * Read complete form-response metadata for history filters and HHQ grouping.
 * This intentionally excludes answers_json, which can be substantially larger
 * than the display model. No LIMIT is applied: the caller owns incremental
 * presentation, while this method preserves complete filter/group semantics.
 */
export async function listFormResponseSummaries(filters = {}) {
  const db = getDb();
  const { sync_status: syncStatus } = filters;
  const params = [];
  let sql = `SELECT ${FORM_RESPONSE_DISPLAY_SELECT} FROM form_responses WHERE 1=1`;

  if (syncStatus) {
    sql += " AND sync_status = ?";
    params.push(syncStatus);
  }

  sql += " ORDER BY submitted_at DESC, created_at DESC, id DESC";

  try {
    return typeof db.getAllAsync === "function"
      ? (await db.getAllAsync(sql, params)) || []
      : db.getAllSync(sql, params) || [];
  } catch (error) {
    console.error("Error listing form response summaries:", error);
    throw error;
  }
}

export function listFormResponses(filters = {}) {
  const db = getDb();
  const { sync_status, form_code, household_id, subject_id } = filters;
  const params = [];
  let sql = "SELECT * FROM form_responses WHERE 1=1";

  if (sync_status) {
    sql += " AND sync_status = ?";
    params.push(sync_status);
  }
  if (form_code) { sql += " AND UPPER(form_code) = UPPER(?)"; params.push(form_code); }
  if (household_id) { sql += " AND household_id = ?"; params.push(household_id); }
  if (subject_id) { sql += " AND subject_id = ?"; params.push(subject_id); }

  sql += " ORDER BY submitted_at DESC, created_at DESC";

  try {
    return db.getAllSync(sql, params) || [];
  } catch (error) {
    console.error("Error listing form responses:", error);
    return [];
  }
}

function discardLinkedWqVisitorCorrectionDraft(db, responseId, updatedAt) {
  const row = db.getFirstSync(
    "SELECT server_response_status FROM form_responses WHERE id = ?",
    [responseId],
  );
  const status = String(row?.server_response_status || "");
  if (!status.startsWith(WQ_VISITOR_CORRECTION_DRAFT_PREFIX)) return;
  const draftId = status.slice(WQ_VISITOR_CORRECTION_DRAFT_PREFIX.length);
  if (!draftId) return;
  db.runSync(
    `UPDATE questionnaire_drafts
        SET draft_status = 'discarded', updated_at = ?
      WHERE draft_id = ? AND draft_status = 'active'`,
    [updatedAt, draftId],
  );
}

export function markResponseSynced(id) {
  const db = getDb();
  const now = new Date().toISOString();
  let transactionStarted = false;
  try {
    db.runSync("BEGIN TRANSACTION");
    transactionStarted = true;
    discardLinkedWqVisitorCorrectionDraft(db, id, now);
    db.runSync(
      "UPDATE form_responses SET sync_status = 'synced', sync_error = NULL, sync_error_at = NULL WHERE id = ?",
      [id],
    );
    db.runSync("COMMIT");
  } catch (error) {
    if (transactionStarted) db.runSync("ROLLBACK");
    console.error("Error marking response synced:", error);
    throw error;
  }
}

export function retryAttachmentUploadErrors() {
  // This prefix is emitted only by attachment upload failures. Server
  // duplicate/rejection classifications must remain in Upload Errors.
  return getDb().runSync(
    `UPDATE form_responses SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL
      WHERE sync_status = 'upload_error' AND sync_error LIKE 'Could not upload %'`,
  );
}

export function markResponseUploadError(id, message) {
  const db = getDb();
  const now = new Date().toISOString();
  try {
    db.runSync(
      "UPDATE form_responses SET sync_status = 'upload_error', sync_error = ?, sync_error_at = ? WHERE id = ?",
      [message || "Upload failed", now, id],
    );
  } catch (error) {
    console.error("Error marking response upload error:", error);
    throw error;
  }
}

export function markResponsesSyncedBatch(ids = []) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const db = getDb();

  try {
    db.runSync("BEGIN TRANSACTION");
    const now = new Date().toISOString();
    for (const id of ids) {
      discardLinkedWqVisitorCorrectionDraft(db, id, now);
      db.runSync(
        "UPDATE form_responses SET sync_status = 'synced', sync_error = NULL, sync_error_at = NULL WHERE id = ?",
        [id],
      );
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error marking responses synced batch:", error);
    throw error;
  }
}

export function markResponsesUploadErrorBatch(items = []) {
  if (!Array.isArray(items) || items.length === 0) return;
  const db = getDb();
  const now = new Date().toISOString();

  try {
    db.runSync("BEGIN TRANSACTION");
    for (const item of items) {
      db.runSync(
        "UPDATE form_responses SET sync_status = 'upload_error', sync_error = ?, sync_error_at = ? WHERE id = ?",
        [item?.message || "Upload failed", now, item?.id],
      );
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error marking responses upload error batch:", error);
    throw error;
  }
}

export function listTasksForSubject({ householdId, subjectId, taskType } = {}) {
  const db = getDb();
  const clauses = ["1=1"];
  const params = [];
  if (householdId) { clauses.push("household_id = ?"); params.push(householdId); }
  if (subjectId) { clauses.push("subject_id = ?"); params.push(subjectId); }
  if (taskType) { clauses.push("UPPER(task_type) = UPPER(?)"); params.push(taskType); }
  try {
    return db.getAllSync(
      `SELECT * FROM follow_up_tasks WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`,
      params,
    ) || [];
  } catch (error) {
    console.error("Error listing tasks for subject:", error);
    return [];
  }
}

export function markTaskUploadConflict(taskId) {
  if (!taskId) return;
  const db = getDb();
  try {
    db.runSync(
      `UPDATE follow_up_tasks
       SET status = 'completed', lifecycle_status = 'completed', updated_at = ?
       WHERE id = ? OR task_key = ?`,
      [new Date().toISOString(), taskId, taskId],
    );
  } catch (error) {
    console.error("Error closing duplicate task:", error);
    throw error;
  }
}

export function markPefUploadConflict({ taskId, householdId, subjectId } = {}) {
  const db = getDb();
  const now = new Date().toISOString();
  try {
    db.runSync("BEGIN TRANSACTION");
    if (taskId) {
      db.runSync(
        `UPDATE follow_up_tasks
         SET status = 'completed', lifecycle_status = 'completed', updated_at = ?
         WHERE id = ? OR task_key = ?`,
        [now, taskId, taskId],
      );
    }
    if (householdId && subjectId) {
      db.runSync(
        `UPDATE follow_up_tasks
         SET status = 'superseded', lifecycle_status = 'superseded',
             closed_reason = 'duplicate_pef_on_server', closed_at = ?, updated_at = ?
         WHERE household_id = ? AND subject_id = ? AND UPPER(task_type) = 'PSF'
           AND status NOT IN ('completed', 'missed', 'cancelled', 'superseded', 'closed', 'closed_final_reason')`,
        [now, now, householdId, subjectId],
      );
    }
    db.runSync("COMMIT");
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error closing duplicate PEF workflow:", error);
    throw error;
  }
}

export function reconcileAuthoritativeHouseholdTasks({ authoritativeTaskKeysByHousehold } = {}) {
  if (!(authoritativeTaskKeysByHousehold instanceof Map) || authoritativeTaskKeysByHousehold.size === 0) {
    return 0;
  }

  const db = getDb();
  const now = new Date().toISOString();
  let superseded = 0;
  try {
    db.runSync("BEGIN TRANSACTION");
    for (const [householdId, taskKeys] of authoritativeTaskKeysByHousehold.entries()) {
      if (!householdId) continue;
      const authoritativeKeys = taskKeys instanceof Set ? taskKeys : new Set(taskKeys || []);
      const localTasks = db.getAllSync(
        `SELECT id, task_key, status, lifecycle_status, sync_status
           FROM follow_up_tasks
          WHERE household_id = ?`,
        [householdId],
      ) || [];

      for (const task of localTasks) {
        const syncStatus = String(task?.sync_status || "local").toLowerCase();
        const status = String(task?.status || task?.lifecycle_status || "open").toLowerCase();
        const lifecycleStatus = String(task?.lifecycle_status || status).toLowerCase();
        const isProvisional = ["local", "pending"].includes(syncStatus);
        const isTerminal = [
          "completed", "missed", "cancelled", "superseded", "closed", "closed_final_reason",
        ].includes(status) || [
          "completed", "missed", "cancelled", "superseded", "closed", "closed_final_reason",
        ].includes(lifecycleStatus);
        if (!isProvisional || isTerminal || authoritativeKeys.has(String(task?.task_key || ""))) {
          continue;
        }

        const result = db.runSync(
          `UPDATE follow_up_tasks
              SET status = 'superseded', lifecycle_status = 'superseded',
                  closed_reason = 'server_workflow_reconciled', closed_at = ?, updated_at = ?
            WHERE id = ?`,
          [now, now, task.id],
        );
        superseded += Number(result?.changes || 0);
      }
    }
    db.runSync("COMMIT");
    return superseded;
  } catch (error) {
    db.runSync("ROLLBACK");
    console.error("Error reconciling authoritative household tasks:", error);
    throw error;
  }
}

export function supersedeLocalPsfTasksForWoman({ householdId, subjectId, reason = "pregnancy_enrolled" } = {}) {
  if (!householdId || !subjectId) return 0;
  const db = getDb();
  const now = new Date().toISOString();
  try {
    const result = db.runSync(
      `UPDATE follow_up_tasks
       SET status = 'superseded', lifecycle_status = 'superseded',
           closed_reason = ?, closed_at = ?, updated_at = ?
       WHERE household_id = ? AND subject_id = ? AND UPPER(task_type) = 'PSF'
         AND status NOT IN ('completed', 'missed', 'cancelled', 'superseded', 'closed', 'closed_final_reason')`,
      [reason, now, now, householdId, subjectId],
    );
    return Number(result?.changes || 0);
  } catch (error) {
    console.error("Error superseding local PSF tasks:", error);
    throw error;
  }
}

export function cancelLocalPsfTasksForPregnancyDetection({ householdId, womanId } = {}) {
  if (!householdId || !womanId) return 0;
  const now = new Date().toISOString();
  const result = getDb().runSync(
    `UPDATE follow_up_tasks
       SET status = 'cancelled', lifecycle_status = 'cancelled',
           closed_reason = 'pregnancy_detected', closed_at = ?, updated_at = ?
     WHERE household_id = ? AND subject_id = ? AND UPPER(task_type) = 'PSF'
       AND status NOT IN ('completed', 'missed', 'cancelled', 'superseded', 'closed', 'closed_final_reason')`,
    [now, now, householdId, womanId],
  );
  return Number(result?.changes || 0);
}

export function retainPffLastVisitDate({ pregnancyId, currentTaskId, visitDate } = {}) {
  if (!pregnancyId || !/^\d{4}-\d{2}-\d{2}$/.test(String(visitDate || ""))) return 0;
  const db = getDb();
  const result = db.runSync(
    `UPDATE follow_up_tasks
     SET pff_last_visit_date = ?, updated_at = ?
     WHERE UPPER(task_type) = 'PFF' AND subject_id = ?
       AND (? IS NULL OR id <> ?)
       AND status NOT IN ('completed', 'missed', 'cancelled', 'superseded', 'closed', 'closed_final_reason')`,
    [visitDate, new Date().toISOString(), pregnancyId, currentTaskId || null, currentTaskId || null],
  );
  return Number(result?.changes || 0);
}

export function closeLocalPffWorkflow({
  pregnancyId,
  womanId,
  currentTaskId,
  closeAllWomanTasks = false,
  reason = "pregnancy_outcome_reported",
} = {}) {
  if (!pregnancyId || !womanId) return 0;
  const db = getDb();
  const now = new Date().toISOString();
  const terminalStatuses = "'completed','missed','cancelled','superseded','closed','closed_final_reason'";
  try {
    const pffResult = db.runSync(
      `UPDATE follow_up_tasks
       SET status = 'superseded', lifecycle_status = 'superseded',
           closed_reason = ?, closed_at = ?, updated_at = ?
       WHERE pregnancy_id = ? AND UPPER(task_type) = 'PFF'
         AND (? IS NULL OR id <> ?)
         AND status NOT IN (${terminalStatuses})`,
      [reason, now, now, pregnancyId, currentTaskId || null, currentTaskId || null],
    );
    let changes = Number(pffResult?.changes || 0);
    if (closeAllWomanTasks) {
      const womanResult = db.runSync(
        `UPDATE follow_up_tasks
         SET status = 'cancelled', lifecycle_status = 'cancelled',
             closed_reason = ?, closed_at = ?, updated_at = ?
         WHERE woman_id = ? AND (? IS NULL OR id <> ?)
           AND status NOT IN (${terminalStatuses})`,
        [reason, now, now, womanId, currentTaskId || null, currentTaskId || null],
      );
      changes += Number(womanResult?.changes || 0);
    }
    return changes;
  } catch (error) {
    console.error("Error closing local PFF workflow:", error);
    throw error;
  }
}

export function getTaskAttempts(taskId) {
  const db = getDb();
  try {
    const attempts = db.getAllSync(
      "SELECT * FROM task_attempts WHERE task_id = ? ORDER BY attempted_at DESC",
      [taskId],
    );
    return attempts || [];
  } catch (error) {
    console.error("Error getting task attempts:", error);
    return [];
  }
}
