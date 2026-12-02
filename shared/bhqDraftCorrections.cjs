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
  const newest = localDraft && String(localDraft.updated_at) >= String(serverDraft.updated_at) ? localDraft : serverDraft;
  const result = copy(newest);
  if (serverDraft.form_code !== "HHQ") return result;
  if (localDraft && (localDraft.form_code !== "HHQ" || localDraft.user_id !== serverDraft.user_id)) throw new Error("BHQ draft correction identity does not match");
  for (const field of ["form_version", "task_id", "subject_type", "subject_id", "household_id"]) if (localDraft?.[field] && serverDraft[field] && localDraft[field] !== serverDraft[field]) throw new Error("BHQ draft correction belongs to another interview");
  if (localDraft && localDraft.draft_status !== "active") return copy(localDraft);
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
    for (const change of correction.changes) {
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
      if (change.path.length === 1 && change.path[0] === "hhq_language_questionnaire") {
        const locale = locales[Number(newest === localDraft ? change.after : result.json_payload.hhq_language_questionnaire)];
        if (!locale) throw new Error("Invalid corrected BHQ questionnaire language");
        result.completion_state.locale = locale;
      }
    }
  }
  // Keep every displaced answer available for review rather than silently losing it.
  result.completion_state.bhq_admin_conflicts = conflicts.filter((entry, index) => conflicts.findIndex(other => same(other, entry)) === index);
  return result;
}

module.exports = { createBhqDraftChanges, mergeBhqDraftCorrections };
