type RecordValue = Record<string, any>;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const safePath = (path: unknown): path is (string | number)[] => Array.isArray(path) && path.length > 0 && path.length <= 12 && path.every(part =>
  typeof part === "number" ? Number.isInteger(part) && part >= 0 : typeof part === "string" && !["__proto__", "prototype", "constructor"].includes(part));
const at = (value: any, path: (string | number)[]) => path.reduce((entry, key) => entry?.[key], value);
function set(value: any, path: (string | number)[], next: unknown) {
  let entry = value;
  for (let i = 0; i < path.length - 1; i++) entry = entry[path[i]] ??= typeof path[i + 1] === "number" ? [] : {};
  entry[path[path.length - 1]] = copy(next ?? null);
}
export function newerDraftTimestamp(...timestamps: (string | Date | undefined)[]) {
  const values = timestamps.filter(Boolean).map(value => new Date(value!).getTime());
  if (values.some(value => !Number.isFinite(value))) throw new Error("Invalid draft timestamp");
  return new Date(Math.max(Date.now(), ...values) + 1).toISOString();
}

/** Rebase verified patches on uploaded recovery data, including clients that never echo correction metadata. */
export function mergeCorrectedDraftBackup(incoming: RecordValue, existing?: RecordValue): RecordValue {
  if (!incoming.json_payload || typeof incoming.json_payload !== "object" || Array.isArray(incoming.json_payload) || incoming.completion_state && (typeof incoming.completion_state !== "object" || Array.isArray(incoming.completion_state))) throw new Error("Invalid draft recovery data");
  const local: RecordValue = copy({...incoming, json_payload: incoming.json_payload || {}, completion_state: incoming.completion_state || {}});
  for (const key of Object.keys(local.completion_state)) if (key.startsWith("bhq_admin_")) delete local.completion_state[key];
  if (!existing) return local;
  if (existing.user_id !== local.user_id || existing.form_code !== local.form_code) throw new Error("Draft correction identity does not match");
  for (const key of ["form_version", "task_id", "subject_type", "subject_id", "household_id"]) {
    if (local[key] && existing[key] && local[key] !== existing[key]) throw new Error("Draft correction belongs to another interview");
  }
  if ((existing.draft_status !== "active" || existing.submitted_form_response_id) && local.draft_status === "active") throw new Error("A finalized or discarded draft cannot become active again");
  const state = existing.completion_state || {};
  const history = state.bhq_admin_corrections || [];
  if (!Array.isArray(history) || history.length > 100) throw new Error("Invalid draft correction history");
  if (!history.length) return local;
  if (local.draft_status !== "active") {
    for (const [key,value] of Object.entries(state)) if (key.startsWith("bhq_admin_")) local.completion_state[key]=copy(value);
    return local;
  }
  const rawTime = state.bhq_admin_source_updated_at || existing.updated_at;
  const localIsNewest = String(local.updated_at) >= String(rawTime);
  const result: RecordValue = localIsNewest ? local : copy({...existing});
  result.completion_state = {...result.completion_state};
  const conflicts = copy(state.bhq_admin_conflicts || []);
  const patches = new Map<string, {change: RecordValue; revision: string; priorValues: unknown[]}>();
  let locale: RecordValue | undefined;
  const memberNames = new Map<string, unknown[]>();
  const arrayRows = new Map<string, unknown[]>();
  const revisions = new Set<string>();
  for (const correction of history) {
    if (typeof correction.revision !== "string" || !correction.revision || revisions.has(correction.revision) || !Array.isArray(correction.changes) || correction.changes.length > 5000) throw new Error("Invalid draft correction revision");
    revisions.add(correction.revision);
    for (const change of correction.changes) {
      if (!safePath(change.path)) throw new Error("Invalid draft correction path");
      for (const context of change.array_contexts || []) {
        if (!safePath(context.path) || !Number.isInteger(context.index) || context.index < 0) throw new Error("Invalid draft repeated-row correction");
        const contextKey = JSON.stringify([context.path, context.index]);
        arrayRows.set(contextKey, [...arrayRows.get(contextKey) || [], context.row, context.after_row]);
      }
      const key = JSON.stringify(change.path), previous = patches.get(key);
      if (change.path[0] === "hhq_household_members") {
        const rowKey = JSON.stringify(change.path.slice(0, 2));
        memberNames.set(rowKey, [...memberNames.get(rowKey) || [], ...change.member_names || [], ...(change.path[2] === "member_name" ? [change.before, change.after] : [])]);
      }
      // Later parent replacements supersede earlier child patches; reinsert repeated paths in revision order.
      for (const [olderKey, older] of patches) if (older.change.path.length > change.path.length && change.path.every((part: unknown, index: number) => part === older.change.path[index])) patches.delete(olderKey);
      patches.delete(key);
      patches.set(key, {change, revision: correction.revision, priorValues: [...previous?.priorValues || [], change.before, change.after]});
    }
    if (correction.locale) locale = correction.locale;
  }
  const checkedRows = new Set<string>();
  for (const {change, revision, priorValues} of patches.values()) {
    for (const context of change.array_contexts || []) {
      const key = JSON.stringify([context.path, context.index]);
      if (checkedRows.has(key)) continue;
      const rows = at(result.json_payload, context.path), row = rows?.[context.index];
      const matches = context.identity ? row && typeof row === "object" && Object.entries(context.identity).every(([name,value])=>same(row[name],value)) : (arrayRows.get(key)||[]).some(value=>value!==undefined&&same(row,value));
      if (!Array.isArray(rows) || rows.length !== context.length || !matches) throw new Error("Draft repeated rows changed; review before applying corrections");
      checkedRows.add(key);
    }
    if (change.path[0] === "hhq_household_members") {
      const row = result.json_payload.hhq_household_members?.[change.path[1]];
      if (!row || !change.member_identity || Object.entries(change.member_identity).some(([key, value]) => !same(row[key], value)) || change.member_names && !(memberNames.get(JSON.stringify(change.path.slice(0, 2))) || []).some((name: unknown) => same(row.member_name, name))) throw new Error("Draft roster identity changed; review before applying corrections");
    }
    const current = at(result.json_payload, change.path);
    if (!priorValues.some(value => same(value, current))) conflicts.push({revision, path: copy(change.path), local_value: copy(current ?? null), corrected_value: copy(change.after ?? null)});
    set(result.json_payload, change.path, change.after);
  }
  if (locale) {
    if (!["default", "hi", "kn", "mr", "ta", "te"].includes(locale.after)) throw new Error("Invalid corrected questionnaire language");
    result.completion_state.locale = locale.after;
    const field = local.form_code === "HHQ" ? "hhq_language_questionnaire" : local.form_code === "WQ" ? "wq_language_questionnaire" : null;
    if (field) result.json_payload[field] = ({default:7,hi:1,kn:2,mr:3,ta:4,te:5} as Record<string,number>)[locale.after];
  } else {
    const field = local.form_code === "HHQ" ? "hhq_language_questionnaire" : local.form_code === "WQ" ? "wq_language_questionnaire" : null;
    if (field && patches.has(JSON.stringify([field]))) result.completion_state.locale = ({1:"hi",2:"kn",3:"mr",4:"ta",5:"te",7:"default"} as Record<number,string>)[Number(result.json_payload[field])];
  }
  const lastRevision = history[history.length - 1].revision;
  Object.assign(result.completion_state, {
    bhq_admin_corrections: copy(history), bhq_admin_revision: lastRevision,
    bhq_admin_conflicts: conflicts.filter((entry: unknown, index: number) => conflicts.findIndex((other: unknown) => same(other, entry)) === index),
    bhq_admin_source_updated_at: localIsNewest ? local.updated_at : rawTime,
    bhq_admin_source_device_id: localIsNewest ? local.device_id || existing.device_id : state.bhq_admin_source_device_id || existing.device_id,
  });
  result.updated_at = newerDraftTimestamp(existing.updated_at, local.updated_at);
  return result;
}
