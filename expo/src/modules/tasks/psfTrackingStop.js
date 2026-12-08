const TRACKING_FORMS = new Set(["PSF", "PEF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF"]);
const TERMINAL = new Set(["completed", "completed_on_time", "completed_late", "missed", "cancelled", "superseded", "closed", "closed_final_reason"]);

export function isPsfStoppedTask(task) {
  return String(task?.closed_reason || "").startsWith("psf_tracking_stopped:") &&
    (task.status === "cancelled" || task.lifecycle_status === "cancelled");
}

export function draftMatchesPsfStoppedTask(draft, task) {
  if (!isPsfStoppedTask(task) || draft?.draft_status !== "active" || draft.submitted_form_response_id) return false;
  if (String(draft.form_code || "").toUpperCase() !== String(task.task_type || task.form_code || "").toUpperCase()) return false;
  if (draft.household_id && draft.household_id !== task.household_id) return false;
  if (draft.subject_id && ![task.subject_id, task.woman_id, task.pregnancy_id].includes(draft.subject_id)) return false;
  if (draft.woman_id && task.woman_id && draft.woman_id !== task.woman_id) return false;
  let completion = draft.completion_state || {};
  if (typeof completion === "string") { try { completion = JSON.parse(completion); } catch { completion = {}; } }
  const identities = [draft.task_id, completion.task_context?.id, completion.task_context?.task_key];
  return identities.some(id => id && (id === task.id || id === task.task_key));
}

export function stopPsfTrackingState(state, { womanId, householdId, currentTaskId, stopReason, timestamp }) {
  if (!womanId || !householdId || !stopReason) throw new Error("Woman, household and stopping reason are required");
  const pregnancyIds = new Set((state.pregnancies || []).filter(row => row.woman_id === womanId && row.household_id === householdId).map(row => row.pregnancy_id));
  const cancelledTasks = [];
  const follow_up_tasks = (state.follow_up_tasks || []).map(task => {
    if (task.household_id !== householdId || task.id === currentTaskId ||
        task.child_id || ["child", "household"].includes(task.subject_type) ||
        !TRACKING_FORMS.has(String(task.task_type || task.form_code || "").toUpperCase()) ||
        task.completed_at || TERMINAL.has(task.status) || TERMINAL.has(task.lifecycle_status) ||
        !(task.woman_id === womanId || task.subject_id === womanId || pregnancyIds.has(task.pregnancy_id) || pregnancyIds.has(task.subject_id))) return task;
    const cancelled = { ...task, status: "cancelled", lifecycle_status: "cancelled",
      closed_reason: `psf_tracking_stopped:${stopReason}`, closed_at: timestamp, updated_at: timestamp };
    cancelledTasks.push(cancelled);
    return cancelled;
  });
  return { ...state, follow_up_tasks, cancelledTasks,
    eligible_women: (state.eligible_women || []).map(woman => woman.woman_id === womanId && woman.household_id === householdId
      ? { ...woman, tracking_status: "not_tracked", current_eligibility_status: "not_eligible", updated_at: timestamp } : woman),
  };
}
