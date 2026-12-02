const actionableStates = new Set(["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]);
const code = (row) => String(row?.form_code || row?.task_type || "").toUpperCase();
const key = (row) => row?.task_key || row?.id || row?.task_id;
const womanId = (row) => row?.woman_id || row?.household_member_id || row?.subject_id;
const isSameHousehold = (row, source) => row?.household_id === source.household_id;

// Plan only: the repository must recheck this against fresh rows inside its save transaction.
export function planBhqPostSubmitCorrection({
  sourceResponse,
  correctedResponse,
  originalTaskKeys = [],
  nextTasks = [],
  nextEligibleWomen = [],
  existingTasks = [],
  existingWomen = [],
  descendantResponses = [],
  descendantDrafts = [],
} = {}) {
  const warnings = [];
  if (code(sourceResponse) !== "HHQ" || !sourceResponse?.id || !sourceResponse.household_id) {
    return { canApply: false, warnings: ["The original BHQ submission is missing."], tasksToCreate: [], tasksToRestore: [], tasksToWithdraw: [], womenToUpsert: [], womenToWithdraw: [], generatedTaskKeys: [] };
  }
  if (correctedResponse) {
    for (const field of ["id", "form_code", "household_id", "site_id", "locality_code", "subject_id", "subject_type", "user_id", "submitted_at"]) {
      if (correctedResponse[field] !== sourceResponse[field]) warnings.push(`The original BHQ ${field} cannot be changed.`);
    }
  }
  if (descendantResponses.some(row => isSameHousehold(row, sourceResponse) && code(row) !== "HHQ")) {
    warnings.push("A follow-up form has already been submitted. This BHQ can only be corrected by the data manager or scientist.");
  }
  if (descendantDrafts.some(row => isSameHousehold(row, sourceResponse) && code(row) !== "HHQ" &&
    !["submitted", "discarded", "superseded", "deleted"].includes(String(row.draft_status || row.status || "active")))) {
    warnings.push("A follow-up form has already been started. This BHQ can only be corrected by the data manager or scientist.");
  }

  const previousKeys = new Set(originalTaskKeys);
  const desiredByKey = new Map();
  for (const task of nextTasks) {
    if (!task.task_key || !isSameHousehold(task, sourceResponse)) {
      warnings.push("A generated task does not belong to the original BHQ household.");
      continue;
    }
    desiredByKey.set(task.task_key, task);
  }
  const householdTasks = existingTasks.filter(row => isSameHousehold(row, sourceResponse));
  const existingByKey = new Map(householdTasks.map(row => [key(row), row]));
  const existingWomenById = new Map(existingWomen.filter(row => isSameHousehold(row, sourceResponse)).map(row => [womanId(row), row]));
  const selfWithdrawn = task => task.status === "cancelled" && task.closed_reason === "bhq_corrected" &&
    task.source_form_response_id === sourceResponse.id && !task.completed_at;
  const tasksToWithdraw = [];
  for (const task of householdTasks) {
    if (!previousKeys.has(key(task)) || desiredByKey.has(key(task))) continue;
    if (selfWithdrawn(task)) continue;
    if (!actionableStates.has(task.status || task.lifecycle_status || "planned") || task.completed_at) {
      warnings.push("A completed or closed follow-up task would be affected. Ask the data manager or scientist to review this correction.");
    } else tasksToWithdraw.push(task);
  }
  // Keeping an existing task means keeping its identity, completion and any later workflow.
  const tasksToCreate = [...desiredByKey.values()].filter(task => !existingByKey.has(task.task_key));
  const tasksToRestore = [];
  for (const desired of desiredByKey.values()) {
    const existing = existingByKey.get(desired.task_key);
    if (!existing) continue;
    if (!selfWithdrawn(existing)) {
      if (["cancelled", "superseded", "closed", "closed_final_reason", "missed"].includes(existing.status)) {
        warnings.push("A required task was closed by another workflow. Ask the data manager or scientist to review this correction.");
      }
      continue;
    }
    const woman = existingWomenById.get(womanId(existing));
    if (code(existing) === "WQ" && woman && (woman.wq_status === "completed" ||
      ![null, undefined, "not_tracked"].includes(woman.tracking_status) ||
      ["deceased", "excluded"].includes(woman.current_eligibility_status))) {
      warnings.push("Later workflow exists for a withdrawn task. Ask the data manager or scientist to review this correction.");
      continue;
    }
    tasksToRestore.push({ ...existing, status: desired.status || "open",
      lifecycle_status: desired.lifecycle_status || desired.status || "open", closed_reason: null, closed_at: null,
      sync_status: "pending" });
  }
  const restoringWomen = new Set(tasksToRestore.filter(task => code(task) === "WQ").map(womanId));
  const womenToUpsert = nextEligibleWomen.map(woman => {
    if (!womanId(woman) || !isSameHousehold(woman, sourceResponse)) {
      warnings.push("An eligible woman does not belong to the original BHQ household.");
      return null;
    }
    const existing = existingWomenById.get(womanId(woman));
    if (existing && restoringWomen.has(womanId(woman)) && existing.current_eligibility_status === "ineligible") {
      return { ...woman, ...existing, current_eligibility_status: "eligible", sync_status: "pending" };
    }
    return existing ? { ...woman, ...existing } : woman;
  }).filter(Boolean);
  const nextWomanIds = new Set(womenToUpsert.map(womanId));
  const womenToWithdraw = [...new Set(tasksToWithdraw.filter(task => code(task) === "WQ")
    .map(womanId).filter(id => id && !nextWomanIds.has(id)))];
  return { canApply: warnings.length === 0, warnings: [...new Set(warnings)], tasksToCreate, tasksToRestore, tasksToWithdraw,
    womenToUpsert, womenToWithdraw, generatedTaskKeys: [...desiredByKey.keys()].sort() };
}
