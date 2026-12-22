import { hasSavedPostSubmitEdit } from "./postSubmitEditUsage.js";
import { POST_SUBMIT_FORM_CODES, projectFormPostSubmitState } from "./formPostSubmitProjection.js";
import { preparePostSubmitAttachments } from "./formPostSubmitAttachments.js";
import { isWqVisitorAnswers } from "./wqVisitorExclusion.js";
import { getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
import { draftMatchesPsfStoppedTask, isPsfStoppedTask } from "../tasks/psfTrackingStop.js";

const tables = { follow_up_tasks: "id", eligible_women: "woman_id", pregnancies: "pregnancy_id", domain_events_outbox: "id" };
const clone = value => JSON.parse(JSON.stringify(value));
const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const decoded = value => typeof value === "string" ? JSON.parse(value) : value || {};
const meaningful = row => row && Object.fromEntries(Object.entries(row).filter(([key]) => !["updated_at", "created_at"].includes(key)));
const same = (left, right) => canonical(meaningful(left)) === canonical(meaningful(right));
const terminal = new Set(["completed", "completed_on_time", "completed_late", "missed", "cancelled", "superseded", "closed", "closed_final_reason"]);

function storageFor(db) {
  const web = !!db.state;
  const run = (sql, params = []) => db.runSync(sql, params.map(value => typeof value === "boolean" ? (value ? 1 : 0) : value ?? null));
  if (!web) {
    run("CREATE TABLE IF NOT EXISTS form_post_submit_baselines (response_id TEXT PRIMARY KEY, baseline_json TEXT NOT NULL)");
    run("CREATE TABLE IF NOT EXISTS form_response_revisions (response_id TEXT NOT NULL, revision INTEGER NOT NULL, original_response_json TEXT NOT NULL, original_projection_json TEXT NOT NULL, corrected_answers_json TEXT NOT NULL, edited_by TEXT NOT NULL, edited_at TEXT NOT NULL, PRIMARY KEY(response_id, revision))");
  }
  const rows = (table, householdId) => {
    if (web) {
      const values = table === "household_members" ? decoded(globalThis.window?.localStorage?.getItem("dynamic_household_members_v4") || "[]") : table === "form_attachments" ? decoded(globalThis.window?.localStorage?.getItem("dynamic_form_attachments_v1") || "[]") : db.state[table] || [];
      return clone(values.filter(row => table === "domain_events_outbox" ? decoded(row.payload).household_id === householdId : row.household_id === householdId));
    }
    return db.getAllSync(table === "domain_events_outbox"
      ? "SELECT * FROM domain_events_outbox WHERE json_extract(payload, '$.household_id') = ?"
      : `SELECT * FROM ${table} WHERE household_id = ?`, [householdId]) || [];
  };
  const allAttachments = () => web ? decoded(globalThis.window?.localStorage?.getItem("dynamic_form_attachments_v1") || "[]")
    : db.getAllSync("SELECT * FROM form_attachments", []) || [];
  const write = (table, key, row) => {
    if (web) {
      if (table === "form_attachments") {
        const values = allAttachments();
        globalThis.window.localStorage.setItem("dynamic_form_attachments_v1", JSON.stringify([...values.filter(value => value[key] !== row[key]), row]));
      } else db.state[table] = [...(db.state[table] || []).filter(value => value[key] !== row[key]), clone(row)];
      return;
    }
    const columns = new Set((db.getAllSync(`PRAGMA table_info(${table})`, []) || []).map(column => column.name));
    const names = Object.keys(row).filter(name => columns.has(name));
    if (!names.includes(key)) throw new Error("The offline correction storage is unavailable.");
    const mutable = names.filter(name => name !== key);
    run(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")}) ON CONFLICT(${key}) DO UPDATE SET ${mutable.map(name => `${name}=excluded.${name}`).join(",")}`, names.map(name => row[name]));
  };
  const baseline = id => {
    const value = web ? (db.state.form_post_submit_baselines || []).find(row => row.response_id === id)
      : db.getFirstSync("SELECT baseline_json FROM form_post_submit_baselines WHERE response_id = ?", [id]);
    return value ? decoded(value.baseline_json) : null;
  };
  return {
    rows, allAttachments, write,
    removeStoppedDrafts: tasks => {
      const stopped = tasks.filter(isPsfStoppedTask);
      if (!stopped.length) return;
      const keep = draft => !stopped.some(task => draftMatchesPsfStoppedTask(draft, task));
      if (web) {
        db.state.questionnaire_drafts = (db.state.questionnaire_drafts || []).filter(keep);
        const storage = globalThis.window?.localStorage;
        if (storage) storage.setItem("dynamic_questionnaire_drafts_v1",
          JSON.stringify(decoded(storage.getItem("dynamic_questionnaire_drafts_v1") || "[]").filter(keep)));
      } else {
        for (const draft of db.getAllSync("SELECT * FROM questionnaire_drafts WHERE draft_status = 'active'", [])) {
          if (!keep(draft)) run("DELETE FROM questionnaire_drafts WHERE draft_id = ?", [draft.draft_id]);
        }
      }
    },
    state: householdId => ({ ...Object.fromEntries(Object.keys(tables).map(table => [table, rows(table, householdId)])),
      household_members: (web || db.getFirstSync("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'household_members'")) ? rows("household_members", householdId) : [],
      form_responses: rows("form_responses", householdId).filter(row => row.form_code === "WQ").map(row => ({ subject_id: row.subject_id, form_code: row.form_code, submitted_at: row.submitted_at, server_response_status: row.server_response_status,
        answers_json: { wq_age_last_birthday: decoded(row.answers_json).wq_age_last_birthday } })),
    }),
    baseline,
    putBaseline: (id, value) => {
      const row = { response_id: id, baseline_json: JSON.stringify(value) };
      if (web) db.state.form_post_submit_baselines = [...(db.state.form_post_submit_baselines || []).filter(item => item.response_id !== id), row];
      else write("form_post_submit_baselines", "response_id", row);
    },
    response: id => {
      const row = web ? (db.state.form_responses || []).find(row => row.id === id) : db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [id]);
      return row ? { ...row, answers_json: decoded(row.answers_json) } : null;
    },
    revision: (row, projection, payload, userId, timestamp) => {
      const values = { response_id: row.id, original_response_json: JSON.stringify(row), original_projection_json: JSON.stringify(projection),
        corrected_answers_json: JSON.stringify(payload), edited_by: userId, edited_at: timestamp };
      if (web) {
        const previous = db.state.form_response_revisions || [];
        db.state.form_response_revisions = [...previous, { ...values, revision: previous.filter(value => value.response_id === row.id).length + 1 }];
      } else {
        const revision = db.getFirstSync("SELECT COALESCE(MAX(revision),0)+1 AS revision FROM form_response_revisions WHERE response_id = ?", [row.id]).revision;
        run("INSERT INTO form_response_revisions (response_id,revision,original_response_json,original_projection_json,corrected_answers_json,edited_by,edited_at) VALUES (?,?,?,?,?,?,?)", [row.id, revision, values.original_response_json, values.original_projection_json, values.corrected_answers_json, userId, timestamp]);
      }
    },
    begin: () => web ? { state: clone(db.state), attachments: globalThis.window?.localStorage?.getItem("dynamic_form_attachments_v1"), history: globalThis.window?.localStorage?.getItem("dynamic_questionnaire_submissions_v1"), drafts: globalThis.window?.localStorage?.getItem("dynamic_questionnaire_drafts_v1") }
      : (run("BEGIN IMMEDIATE"), null),
    commit: response => {
      if (!web) return run("COMMIT");
      const storage = globalThis.window?.localStorage;
      const history = decoded(storage?.getItem("dynamic_questionnaire_submissions_v1") || "[]");
      if (response && history.some(row => (row.id || row.submission_id) === response.id)) storage.setItem("dynamic_questionnaire_submissions_v1",
        JSON.stringify(history.map(row => (row.id || row.submission_id) === response.id
          ? { ...row, answers_json: decoded(response.answers_json), json_payload: decoded(response.answers_json), updated_at: response.updated_at } : row)));
      db.persist();
    },
    rollback: mark => {
      if (web) {
        db.state = mark.state;
        if (mark.attachments !== undefined && mark.attachments !== null) globalThis.window.localStorage.setItem("dynamic_form_attachments_v1", mark.attachments);
        else globalThis.window?.localStorage?.removeItem("dynamic_form_attachments_v1");
        if (mark.history !== undefined && mark.history !== null) globalThis.window.localStorage.setItem("dynamic_questionnaire_submissions_v1", mark.history);
        else globalThis.window?.localStorage?.removeItem("dynamic_questionnaire_submissions_v1");
        if (mark.drafts !== undefined && mark.drafts !== null) globalThis.window.localStorage.setItem("dynamic_questionnaire_drafts_v1", mark.drafts);
        else globalThis.window?.localStorage?.removeItem("dynamic_questionnaire_drafts_v1");
        db.persist();
      } else run("ROLLBACK");
    },
  };
}

export function createFormPostSubmitRepository({ db, getEligibility, activeUserId, now = Date.now,
  project = projectFormPostSubmitState, prepareAttachments = preparePostSubmitAttachments }) {
  const store = storageFor(db);
  const assertSource = (responseId, userId) => {
    const response = store.response(responseId);
    if (!response || !POST_SUBMIT_FORM_CODES.includes(response.form_code) || response.sync_status !== "pending" ||
      !userId || response.user_id !== userId || activeUserId() !== userId) throw new Error("Only your own form waiting for upload can be edited.");
    if (hasSavedPostSubmitEdit(db, response.id, response.form_code)) throw new Error("This form has already been edited. Ask the data manager or scientist to correct it.");
    return response;
  };
  const read = response => ({ projection: store.state(response.household_id),
    responses: store.rows("form_responses", response.household_id), drafts: store.rows("questionnaire_drafts", response.household_id),
    attachments: store.allAttachments().filter(row => row.form_response_id === response.id) });
  const stamp = (response, state, baseline, payload) => canonical({ response, state, baseline, payload });
  const windowFor = async (row, userId) => {
    const value = await getEligibility(row, { userId });
    if (!value?.eligible) throw new Error("This form's editing period has ended. Ask the data manager or scientist to correct it.");
    return value;
  };
  const changed = (before, after) => {
    const result = [];
    for (const [table, key] of Object.entries(tables)) {
      const left = new Map((before[table] || []).map(row => [row[key], row]));
      const right = new Map((after[table] || []).map(row => [row[key], row]));
      for (const id of new Set([...left.keys(), ...right.keys()])) if (!same(left.get(id), right.get(id))) result.push({ table, key, id, before: left.get(id), after: right.get(id) });
    }
    return result;
  };
  const compactBaseline = baseline => {
    const changes = changed(baseline.before, baseline.after);
    const select = side => Object.fromEntries(Object.keys(tables).map(table => [table,
      changes.filter(change => change.table === table && change[side]).map(change => change[side])]));
    return { ...baseline, before: select("before"), after: select("after") };
  };
  async function prepare({ responseId, payload, userId }) {
    const response = assertSource(responseId, userId);
    const window = await windowFor(response, userId);
    const baseline = store.baseline(responseId);
    if (!baseline?.before || !baseline?.after || baseline.userId !== userId || baseline.formCode !== response.form_code || baseline.householdId !== response.household_id) {
      throw new Error("This form has no verified local correction history. Ask the data manager or scientist to correct it.");
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("The corrected form answers are missing.");
    payload = clone(payload);
    if (response.form_code === "PSF") {
      const conflict = getPsfAnswerConflict(payload);
      if (conflict) throw new Error(conflict);
    }
    for (const key of new Set([...Object.keys(response.answers_json), ...Object.keys(payload)])) {
      if (/(?:^|_)(?:site_id|locality_code|structure_map_id|household_number|household_id|woman_hh_member_id|pregnancy_id|birth_id|enter_structure_id_woman)$/.test(key) && canonical(payload[key]) !== canonical(response.answers_json[key])) {
        throw new Error("The saved form's site, village and participant identities cannot be changed.");
      }
    }
    const state = read(response);
    const attachmentPlan = prepareAttachments({ response, payload, attachments: state.attachments, taskContext: baseline.taskContext, timestamp: new Date(now()).toISOString() });
    payload = attachmentPlan.payload;
    const existingAttachmentIds = new Set(state.attachments.map(row => row.attachment_id));
    const allAttachments = store.allAttachments();
    for (const attachment of attachmentPlan.attachments) {
      if (!existingAttachmentIds.has(attachment.attachment_id) && allAttachments.some(row => row.attachment_id === attachment.attachment_id)) throw new Error("An image belongs to a different saved form.");
    }
    const warnings = [];
    const owned = changed(baseline.before, baseline.after);
    for (const delta of owned) {
      const current = state.projection[delta.table].find(row => row[delta.key] === delta.id);
      if (!same(current, delta.after)) warnings.push("Related work has changed since this form was submitted. Ask the data manager or scientist to review it.");
      if (delta.table === "domain_events_outbox" && current && !["pending", "superseded"].includes(current.sync_status)) warnings.push("This form has started uploading and can no longer be edited.");
    }
    const descendants = state.projection.follow_up_tasks.filter(task => task.source_form_response_id === response.id && task.id !== response.task_id);
    const ids = new Set(descendants.map(task => task.id)); const keys = new Set(descendants.map(task => task.task_key));
    const affected = row => ids.has(row.task_id) || row.task_key && keys.has(row.task_key);
    if (state.responses.some(row => row.id !== response.id && affected(row)) || state.drafts.some(row => affected(row) && !["submitted", "discarded", "superseded", "deleted"].includes(row.draft_status))) {
      warnings.push("A follow-up form has already been started. Ask the data manager or scientist to correct this form.");
    }
    const before = clone(state.projection);
    for (const delta of owned) {
      before[delta.table] = before[delta.table].filter(row => row[delta.key] !== delta.id);
      if (delta.before) before[delta.table].push(clone(delta.before));
    }
    const corrected = { ...response, answers_json: payload };
    const projected = project({ response: corrected, taskContext: baseline.taskContext, state: before, timestamp: new Date(now()).toISOString() });
    const taskIdentity = row => row.task_key || row.id;
    const currentTasks = new Map(state.projection.follow_up_tasks.map(row => [taskIdentity(row), row]));
    // A schedule key keeps its original local identity even when its creation is replayed.
    projected.follow_up_tasks = projected.follow_up_tasks.map(task => currentTasks.has(taskIdentity(task))
      ? { ...task, id: currentTasks.get(taskIdentity(task)).id, created_at: currentTasks.get(taskIdentity(task)).created_at } : task);
    const tasksToCreate = [], tasksToRestore = [], tasksToWithdraw = [];
    const desiredKeys = new Set(projected.follow_up_tasks.map(taskIdentity));
    for (const task of projected.follow_up_tasks) {
      const current = currentTasks.get(taskIdentity(task));
      if (!current) tasksToCreate.push(task);
      else if (!terminal.has(task.status) && terminal.has(current.status)) {
        const ours = current.closed_reason === "form_corrected" || owned.some(delta => delta.table === "follow_up_tasks" && delta.id === current.id && delta.before && !terminal.has(delta.before.status));
        if (!ours || ["completed", "completed_on_time", "completed_late"].includes(current.status)) warnings.push("Completed or independently closed follow-up work cannot be reopened here.");
        else tasksToRestore.push(task);
      }
    }
    for (const task of state.projection.follow_up_tasks) {
      if (desiredKeys.has(taskIdentity(task)) || task.source_form_response_id !== response.id || task.id === response.task_id) continue;
      if (["completed", "completed_on_time", "completed_late"].includes(task.status)) warnings.push("A completed follow-up task would be affected. Ask the data manager or scientist to review it.");
      else {
        const withdrawn = { ...task, status: "cancelled", lifecycle_status: "cancelled", closed_reason: "form_corrected", closed_at: new Date(now()).toISOString(), sync_status: "pending", updated_at: new Date(now()).toISOString() };
        projected.follow_up_tasks.push(withdrawn);
        if (!terminal.has(task.status)) tasksToWithdraw.push(task);
      }
    }
    for (const delta of changed(state.projection, projected)) {
      if (delta.table === "follow_up_tasks" && delta.before && delta.after && !terminal.has(delta.before.status) && terminal.has(delta.after.status) && !tasksToWithdraw.some(task => task.id === delta.id)) tasksToWithdraw.push(delta.before);
    }
    const previewToken = stamp(response, state, baseline, payload);
    return { response, state, baseline, before, payload, attachmentPlan, projected, window, previewToken,
      plan: { canApply: !warnings.length, warnings: [...new Set(warnings)], tasksToCreate, tasksToRestore, tasksToWithdraw } };
  }
  return {
    captureBefore(response, taskContext) {
      if (!POST_SUBMIT_FORM_CODES.includes(response.form_code)) return null;
      return { userId: response.user_id, formCode: response.form_code, householdId: response.household_id,
        taskContext: clone(taskContext || {}), before: store.state(response.household_id) };
    },
    captureAfter(response, before) {
      if (!before) return false;
      const after = store.state(response.household_id);
      if (response.form_code === "PSF") {
        // PSF stop is atomic with finalization; retain only its downstream pre-stop state for editing.
        const source = after.follow_up_tasks.find(task => task.id === response.task_id || response.task_key && task.task_key === response.task_key);
        if (source) before = { ...before, before: { ...before.before, follow_up_tasks: before.before.follow_up_tasks.map(task =>
          task.id === source.id || source.task_key && task.task_key === source.task_key ? clone(source) : task) } };
      }
      store.putBaseline(response.id, compactBaseline({ ...before, after }));
      if (db.state) db.persist();
      return true;
    },
    async preview(input) {
      const prepared = await prepare(input); return { ...prepared.plan, previewToken: prepared.previewToken };
    },
    async save(input) {
      const prepared = await prepare(input);
      if (!input.previewToken || input.previewToken !== prepared.previewToken) throw new Error("The form or its related work changed. Preview the correction again.");
      if (!prepared.plan.canApply) throw new Error(prepared.plan.warnings.join(" "));
      await windowFor(prepared.response, input.userId);
      const mark = store.begin();
      try {
        const fresh = assertSource(input.responseId, input.userId); const state = read(fresh); const baseline = store.baseline(fresh.id);
        if (now() >= prepared.window.expiresAt || stamp(fresh, state, baseline, prepared.payload) !== prepared.previewToken) throw new Error("The editing period ended or related work changed. Preview again.");
        const timestamp = new Date(now()).toISOString();
        store.revision(fresh, state.projection, prepared.payload, input.userId, timestamp);
        const deltas = changed(state.projection, prepared.projected);
        for (const delta of deltas) {
          if (delta.after) store.write(delta.table, delta.key, { ...delta.after, updated_at: timestamp });
          else if (delta.table === "domain_events_outbox") store.write(delta.table, delta.key, { ...delta.before, sync_status: "superseded", updated_at: timestamp });
          else if (delta.table === "pregnancies") store.write(delta.table, delta.key, { ...delta.before, pregnancy_status: "closed", sync_status: "pending", updated_at: timestamp });
          else throw new Error("This correction requires review of related study records.");
        }
        if (fresh.form_code === "PSF") store.removeStoppedDrafts(deltas.filter(delta => delta.table === "follow_up_tasks" && delta.after &&
          delta.before && !terminal.has(delta.before.status)).map(delta => delta.after));
        for (const attachment of prepared.attachmentPlan.attachments) store.write("form_attachments", "attachment_id", attachment);
        const response = { ...fresh, answers_json: JSON.stringify(prepared.payload), updated_at: timestamp,
          server_response_status: fresh.form_code === "WQ" ? (isWqVisitorAnswers(prepared.payload) ? "wq_visitor_excluded" : null) : fresh.server_response_status };
        store.write("form_responses", "id", response);
        store.putBaseline(fresh.id, compactBaseline({ ...baseline, before: prepared.before, after: store.state(fresh.household_id) }));
        store.commit(response);
        return { ...prepared.plan, response: { ...response, answers_json: prepared.payload } };
      } catch (error) { store.rollback(mark); throw error; }
    },
  };
}

async function repository() {
  const [schema, clock, auth] = await Promise.all([import("../tasks/taskSchema.js"), import("./bhqEditWindow.js"), import("../auth/authStore.js")]);
  return createFormPostSubmitRepository({ db: schema.getDb(), getEligibility: clock.getFormEditWindowEligibility,
    activeUserId: () => auth.getUser()?.user_id || auth.getUser()?.id });
}
export async function captureFormPostSubmitBefore(response, taskContext) { return (await repository()).captureBefore(response, taskContext); }
export async function captureFormPostSubmitAfter(response, before) { return (await repository()).captureAfter(response, before); }
export async function previewFormPostSubmitCorrection(input) { return (await repository()).preview(input); }
export async function saveFormPostSubmitCorrection(input) { return (await repository()).save(input); }
