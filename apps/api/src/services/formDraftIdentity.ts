type DraftIdentity = Record<string, any>;

const text = (value: unknown) => String(value ?? "");
const personType = (code: string, value: unknown) => code === "WQ" && ["woman", "person"].includes(text(value)) ? "person" : text(value);

export function isStoredDraftRecoveryIdentity(existing: DraftIdentity | undefined, incoming: DraftIdentity): boolean {
  return !!existing && existing.draft_id === incoming.draft_id && existing.user_id === incoming.user_id &&
    existing.form_code === incoming.form_code && text(existing.form_version) === text(incoming.form_version) &&
    !!existing.subject_id && existing.subject_id === incoming.subject_id &&
    personType(incoming.form_code, existing.subject_type) === personType(incoming.form_code, incoming.subject_type) &&
    (!incoming.household_id || incoming.household_id === existing.household_id) &&
    (!incoming.site_id || Number(incoming.site_id) === Number(existing.site_id)) &&
    (!incoming.locality_code || text(incoming.locality_code) === text(existing.locality_code));
}

export function assertDraftTaskIdentity(draft: DraftIdentity, task: DraftIdentity) {
  const code = text(draft.form_code);
  if (text(task.form_code || task.task_type) !== code ||
      draft.subject_id && text(draft.subject_id) !== text(task.subject_id) ||
      draft.subject_type && task.subject_type && personType(code, draft.subject_type) !== personType(code, task.subject_type) ||
      draft.household_id && text(draft.household_id) !== text(task.household_id) ||
      draft.site_id && Number(draft.site_id) !== Number(task.site_id) ||
      draft.locality_code && text(draft.locality_code) !== text(task.locality_code) ||
      draft.task_key && text(draft.task_key) !== text(task.task_key)) {
    throw new Error("Draft task belongs to a different workflow context");
  }
}

/** A local task UUID can change on Pull; participant and protocol opportunity cannot. */
export function canRebindDraftTask(existing: DraftIdentity, incoming: DraftIdentity, task?: DraftIdentity, oldTask?: DraftIdentity, finalizedResponseId?: string): boolean {
  const code = text(incoming.form_code);
  const alreadyFinalized = finalizedResponseId && existing.draft_status === "submitted" && existing.submitted_form_response_id === finalizedResponseId;
  if (!task || !alreadyFinalized && (existing.draft_status !== "active" || existing.submitted_form_response_id) ||
      existing.user_id !== incoming.user_id || existing.form_code !== code ||
      text(existing.form_version) !== text(incoming.form_version) ||
      !existing.subject_id || existing.subject_id !== incoming.subject_id ||
      personType(code, existing.subject_type) !== personType(code, incoming.subject_type) ||
      !existing.household_id || existing.household_id !== incoming.household_id ||
      Number(existing.site_id) !== Number(incoming.site_id) || text(existing.locality_code) !== text(incoming.locality_code)) return false;
  try { assertDraftTaskIdentity(incoming, task); } catch { return false; }
  if (existing.task_id === incoming.task_id) return true;
  if (task.task_key && (existing.task_id === task.task_key || oldTask?.task_key === task.task_key)) return true;
  // Older BWQ backups lack task_key. Baseline is a single opportunity per exact woman;
  // never reuse this fallback for revisits, pregnancy episodes or scheduled rounds.
  return code === "WQ" && !oldTask && /^local-task-/.test(text(existing.task_id)) &&
    task.protocol_visit_label === "baseline" && task.generation_source !== "wq_revisit" &&
    text(task.task_key).split("|").slice(0, 5).join("|") ===
      [incoming.household_id, "person", incoming.subject_id, "WQ", "baseline"].join("|");
}

export function isFinalizedDraftResponse(draft: DraftIdentity, task: DraftIdentity, response: DraftIdentity): boolean {
  try { assertDraftTaskIdentity(draft, task); } catch { return false; }
  if (!draft.subject_id || !response.form_response_id || !["primary", "accepted"].includes(response.response_status || "primary") ||
      response.submitted_by_user_id !== draft.user_id || response.form_code !== draft.form_code ||
      text(response.form_version) !== text(draft.form_version) || response.household_id !== draft.household_id ||
      Number(response.site_id) !== Number(draft.site_id) || text(response.locality_code) !== text(draft.locality_code) ||
      ![task.task_id, task.task_key].filter(Boolean).includes(response.task_id)) return false;
  if (response.subject_id === draft.subject_id) return true;
  return draft.form_code === "PEF" && response.subject_type === "pregnancy" &&
    response.answers_json?.pef_woman_hh_member_id === draft.subject_id;
}

/** Only the separately authorized UF entry can migrate a legacy UF draft's task context. */
export function canMigrateLegacyUfDraft(existing: DraftIdentity, incoming: DraftIdentity, context?: DraftIdentity, task?: DraftIdentity, oldTask?: DraftIdentity): boolean {
  if (!context || existing.form_code !== "UF" || incoming.form_code !== "UF" || existing.draft_status !== "active" ||
      existing.submitted_form_response_id || existing.completion_state?.admin_workflow_withdrawal || !existing.task_id ||
      !isStoredDraftRecoveryIdentity(existing, incoming) || existing.subject_type !== "pregnancy" || incoming.subject_type !== "pregnancy" ||
      existing.household_id !== incoming.household_id || Number(existing.site_id) !== Number(incoming.site_id) || text(existing.locality_code) !== text(incoming.locality_code) ||
      context.submitted_by_user_id !== incoming.user_id || context.context_pregnancy_id !== incoming.subject_id || context.household_id !== incoming.household_id ||
      Number(context.site_id) !== Number(incoming.site_id) || text(context.locality_code) !== text(incoming.locality_code)) return false;
  const localLegacyTask = /^local-task-/.test(text(existing.task_id));
  const knownLegacyTask = oldTask?.task_type === "UF" && oldTask.subject_type === "pregnancy" && oldTask.subject_id === existing.subject_id &&
    oldTask.protocol_visit_label === "UF-pregnancy-enrolled" && oldTask.household_id === existing.household_id &&
    Number(oldTask.site_id) === Number(existing.site_id) && text(oldTask.locality_code) === text(existing.locality_code);
  if (oldTask && !knownLegacyTask || !localLegacyTask && !knownLegacyTask) return false;
  if (!incoming.task_id) return context.entry === "contextual" && (incoming.json_payload?.uf_upload_only === true ||
    Object.prototype.hasOwnProperty.call(incoming.json_payload || {}, "uf_ultrasound_reports"));
  if (context.entry !== "legacy" || !task?.task_key || task.task_type !== "UF" || task.protocol_visit_label !== "UF-pregnancy-enrolled" ||
      knownLegacyTask && oldTask!.task_key !== task.task_key) return false;
  try { assertDraftTaskIdentity(incoming, task); } catch { return false; }
  return incoming.task_key === task.task_key || !!knownLegacyTask && oldTask!.task_key === task.task_key;
}
