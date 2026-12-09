const copy = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const object = value => value && typeof value === "object" && !Array.isArray(value);
const locales = { 1: "hi", 2: "kn", 3: "mr", 4: "ta", 5: "te", 6: "ur", 7: "default" };
const safePath = path => Array.isArray(path) && path.length > 0 && path.length <= 12 && path.every(part =>
  typeof part === "number" ? Number.isInteger(part) && part >= 0 : typeof part === "string" && !["__proto__", "prototype", "constructor"].includes(part));

function createBhqDraftChanges(before, after) {
  const changes = [];
  function visit(left, right, path) {
    if (same(left, right)) return;
    if ((object(left) && object(right)) || (Array.isArray(left) && Array.isArray(right) && left.length === right.length)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) visit(left[key], right[key], [...path, Array.isArray(left) ? Number(key) : key]);
    } else {
      if (!safePath(path)) throw new Error("Invalid BHQ draft correction path");
      const change = { path, before: copy(left), after: copy(right) };
      if (path[0] !== "hhq_household_members") {
        const contexts = path.flatMap((part, position) => {
          if (typeof part !== "number") return [];
          const arrayPath = path.slice(0, position), rows = valueAt(before, arrayPath), row = rows?.[part];
          const identity = object(row) ? Object.fromEntries(Object.entries(row).filter(([key, value]) =>
            /(^id$|_id$|_line_number$|^s_no$|_sequence$|^pregnancy_.*(?:group|birth)_index$)/.test(key) && value !== null && value !== undefined && value !== "")) : {};
          return [{ path: arrayPath, index: part, length: rows.length, ...(Object.keys(identity).length ? { identity } : { row: copy(row), after_row: copy(valueAt(after, arrayPath)?.[part]) }) }];
        });
        if (contexts.length) change.array_contexts = contexts;
      }
      if (path[0] === "hhq_household_members") {
        if (path.length < 3 || typeof path[1] !== "number") throw new Error("Keep the existing BHQ draft roster when correcting answers");
        const row = before.hhq_household_members[path[1]], nextRow = after.hhq_household_members[path[1]];
        const identity = Object.fromEntries(["member_individual_id", "member_line_number", "member_registry_uid", "member_registry_individual_id"].filter(key => row[key] !== undefined && row[key] !== null && row[key] !== "").map(key => [key, row[key]]));
        if (!Object.keys(identity).length) throw new Error("BHQ draft member identity must be established before correction");
        change.member_identity = identity;
        if (!identity.member_individual_id && !identity.member_registry_uid && !identity.member_registry_individual_id) change.member_names = [row.member_name ?? null, nextRow.member_name ?? null];
      }
      changes.push(change);
    }
  }
  visit(before || {}, after || {}, []);
  return changes;
}

function valueAt(value, path) { return path.reduce((current, part) => current?.[part], value); }
function setAt(value, path, next) {
  let target = value;
  for (let index = 0; index < path.length - 1; index++) {
    const key = path[index];
    if (!object(target[key]) && !Array.isArray(target[key])) target[key] = typeof path[index + 1] === "number" ? [] : {};
    target = target[key];
  }
  target[path[path.length - 1]] = copy(next);
}

/** Apply only the administrator's changed fields; keep unrelated newer field work. */
function mergeBhqDraftCorrections(localDraft, serverDraft) {
  const sourceTime = serverDraft.completion_state?.bhq_admin_source_updated_at;
  const sameDeviceSource = localDraft?.device_id && localDraft.device_id === serverDraft.completion_state?.bhq_admin_source_device_id;
  // Legacy-compatible server timestamps are promoted; compare same-device work to its actual uploaded time.
  const compareTime = sameDeviceSource && typeof sourceTime === "string" && Number.isFinite(Date.parse(sourceTime)) ? sourceTime : serverDraft.updated_at;
  const newest = localDraft && String(localDraft.updated_at) >= String(compareTime) ? localDraft : serverDraft;
  const result = copy(newest);
  if (localDraft && (localDraft.form_code !== serverDraft.form_code || localDraft.user_id !== serverDraft.user_id)) throw new Error("Draft correction identity does not match");
  for (const field of ["form_version", "task_id", "subject_type", "subject_id", "household_id"]) if (localDraft?.[field] && serverDraft[field] && localDraft[field] !== serverDraft[field]) throw new Error("Draft correction belongs to another interview");
  if (localDraft && (localDraft.draft_status !== "active" || localDraft.submitted_form_response_id)) return copy(localDraft);
  if (serverDraft.draft_status !== "active" || serverDraft.submitted_form_response_id) return copy(serverDraft);
  const history = serverDraft.completion_state?.bhq_admin_corrections || [];
  if (!Array.isArray(history)) throw new Error("Invalid BHQ draft correction history");
  if (!history.length) return result;
  const revisions = history.map(entry => entry?.revision);
  if (revisions.some(revision => typeof revision !== "string" || !revision) || new Set(revisions).size !== revisions.length) throw new Error("Invalid BHQ draft correction revisions");
  const acknowledged = localDraft?.completion_state?.bhq_admin_revision;
  if (acknowledged && !revisions.includes(acknowledged)) throw new Error("BHQ draft correction history changed. Contact the site data manager before continuing.");
  const pending = history.slice(acknowledged ? revisions.indexOf(acknowledged) + 1 : 0);
  result.completion_state = { ...(result.completion_state || {}), bhq_admin_corrections: copy(history), bhq_admin_revision: revisions[revisions.length - 1] };
  result.json_payload = result.json_payload || {};
  const conflicts = [...copy(serverDraft.completion_state?.bhq_admin_conflicts || []), ...copy(localDraft?.completion_state?.bhq_admin_conflicts || [])];
  for (const correction of pending) {
    if (!Array.isArray(correction.changes) || correction.changes.length > 5000) throw new Error("Invalid BHQ draft correction changes");
    const previousLocale = result.completion_state.locale;
    const checkedRows = new Set();
    for (const change of correction.changes) {
      if (newest === localDraft) for (const context of change.array_contexts || []) {
        if (!safePath(context.path) || !Number.isInteger(context.index) || context.index < 0) throw new Error("Invalid draft repeated-row correction");
        const key = JSON.stringify([context.path, context.index]);
        if (checkedRows.has(key)) continue;
        const rows = valueAt(result.json_payload, context.path), row = rows?.[context.index];
        const matches = context.identity ? object(row) && Object.entries(context.identity).every(([name, value]) => same(row[name], value)) : same(row, context.row) || same(row, context.after_row);
        if (!Array.isArray(rows) || rows.length !== context.length || !matches) throw new Error("Draft repeated rows changed. Contact the site data manager before applying corrections.");
        checkedRows.add(key);
      }
      if (!safePath(change.path)) throw new Error("Invalid BHQ draft correction path");
      if (newest === localDraft && change.path[0] === "hhq_household_members") {
        const row = result.json_payload.hhq_household_members?.[change.path[1]];
        if (!change.member_identity || !row || Object.entries(change.member_identity).some(([key, value]) => !same(row[key], value)) || (change.member_names && !change.member_names.some(name => same(row.member_name, name)))) throw new Error("BHQ draft roster changed. Contact the site data manager before applying corrections.");
      }
      const current = valueAt(result.json_payload, change.path);
      if (newest === localDraft) {
        if (!same(current, change.before) && !same(current, change.after)) conflicts.push({ revision: correction.revision, path: copy(change.path), local_value: copy(current), corrected_value: copy(change.after) });
        setAt(result.json_payload, change.path, change.after);
      }
      if (change.path.length === 1 && ["hhq_language_questionnaire", "wq_language_questionnaire"].includes(change.path[0])) {
        const locale = locales[Number(newest === localDraft ? change.after : result.json_payload[change.path[0]])];
        if (!locale) throw new Error("Invalid corrected questionnaire language");
        result.completion_state.locale = locale;
      }
    }
    if (correction.locale) {
      const nextLocale = correction.locale.after;
      if (!["default", "hi", "kn", "mr", "ta", "te"].includes(nextLocale)) throw new Error("Invalid corrected questionnaire language");
      if (newest === localDraft && previousLocale && previousLocale !== correction.locale.before && previousLocale !== nextLocale) {
        conflicts.push({ revision: correction.revision, path: ["$locale"], local_value: previousLocale, corrected_value: nextLocale });
      }
      result.completion_state.locale = nextLocale;
      const languageField = { HHQ: "hhq_language_questionnaire", WQ: "wq_language_questionnaire" }[serverDraft.form_code];
      if (languageField) result.json_payload[languageField] = Number(Object.keys(locales).find(code => locales[code] === nextLocale));
    }
  }
  // Keep every displaced answer available for review rather than silently losing it.
  result.completion_state.bhq_admin_conflicts = conflicts.filter((entry, index) => conflicts.findIndex(other => same(other, entry)) === index);
  return result;
}

module.exports = { createBhqDraftChanges, mergeBhqDraftCorrections };
