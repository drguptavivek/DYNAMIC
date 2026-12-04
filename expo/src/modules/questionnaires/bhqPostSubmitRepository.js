import { hasSavedPostSubmitEdit } from "./postSubmitEditUsage.js";
import { planBhqPostSubmitCorrection } from "./bhqPostSubmitCorrection.js";

const householdFields = ["locality_name", "structure_number", "household_number", "address", "household_head_name",
  "consent_status", "interview_date", "result_interview", "language_questionnaire", "mobile_number"];
const memberFields = ["individual_id", "household_id", "line_number", "member_name", "relationship_to_head", "sex",
  "last_residence_place", "residence_months", "residence_years", "age_years", "marital_status",
  "woman_questionnaire_eligible", "birth_registration_status", "ever_attended_school", "highest_grade_completed",
  "registry_individual_id", "registry_uid", "registry_status", "sync_status", "updated_at"];
const canonical = (value) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const answers = (value) => typeof value === "string" ? JSON.parse(value) : value;

export function createBhqPostSubmitRepository({ db, buildProjection, saveTask, saveEligibleWoman, getEligibility,
  activeUserId, now = Date.now }) {
  const all = (sql, params = []) => db.getAllSync(sql, params) || [];
  const run = (sql, params = []) => db.runSync(sql, params.map(value => value ?? null));
  const source = (responseId, userId) => {
    const row = db.getFirstSync("SELECT * FROM form_responses WHERE id = ?", [responseId]);
    if (!row || row.form_code !== "HHQ" || row.sync_status !== "pending" || !userId ||
      row.user_id !== userId || activeUserId() !== userId) {
      throw new Error("Only your own pending BHQ submission can be edited before upload.");
    }
    if (hasSavedPostSubmitEdit(db, row.id, row.form_code)) throw new Error("This form has already been edited. Ask the data manager or scientist to correct it.");
    return { ...row, answers_json: answers(row.answers_json) };
  };
  const readState = (row) => {
    const householdId = row.household_id;
    return {
      existingTasks: all("SELECT * FROM follow_up_tasks WHERE household_id = ? ORDER BY id", [householdId]),
      existingWomen: all("SELECT * FROM eligible_women WHERE household_id = ? ORDER BY woman_id", [householdId]),
      descendantResponses: all("SELECT * FROM form_responses WHERE household_id = ? ORDER BY id", [householdId]),
      descendantDrafts: all("SELECT * FROM questionnaire_drafts WHERE household_id = ? ORDER BY draft_id", [householdId]),
      household: db.getFirstSync("SELECT * FROM households WHERE household_id = ?", [householdId]),
      members: all("SELECT * FROM household_members WHERE household_id = ? ORDER BY individual_id", [householdId]),
      event: db.getFirstSync("SELECT * FROM domain_events_outbox WHERE id = ?", [`local-hhq-baseline:${householdId}:${row.id}`]),
    };
  };
  const token = (row, state, payload) => canonical({ row, state, payload });
  const checkWindow = async (row, userId) => {
    const result = await getEligibility(row, { userId });
    if (!result.eligible) throw new Error("This BHQ edit window has closed. Ask the data manager or scientist to correct it.");
    return result;
  };
  const planFor = (row, correctedResponse, projection, state) => planBhqPostSubmitCorrection({
    sourceResponse: row, correctedResponse,
    originalTaskKeys: state.existingTasks.filter(task => task.source_form_response_id === row.id && task.id !== row.task_id)
      .map(task => task.task_key).filter(Boolean),
    nextTasks: projection.tasks, nextEligibleWomen: projection.eligibleWomen, ...state,
  });

  async function prepare({ responseId, payload, userId }) {
    const row = source(responseId, userId);
    await checkWindow(row, userId);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("BHQ answers are missing.");
    payload = JSON.parse(JSON.stringify(payload));
    const correctedResponse = { ...row, answers_json: payload };
    const projection = await buildProjection(correctedResponse);
    if (!projection?.record || projection.record.household_id !== row.household_id ||
      Number(projection.record.site_id) !== Number(row.site_id) ||
      String(projection.record.locality_code) !== String(row.locality_code)) {
      throw new Error("The original BHQ household, site and village cannot be changed.");
    }
    const fresh = source(responseId, userId);
    if (canonical(row) !== canonical(fresh)) throw new Error("This BHQ changed. Reopen it and preview again.");
    const state = readState(fresh);
    if (!state.event || state.event.sync_status !== "pending" ||
      projection.event?.event_id !== state.event.id) {
      throw new Error("This BHQ has started uploading. Ask the data manager or scientist to correct it.");
    }
    const plan = planFor(fresh, correctedResponse, projection, state);
    return { row: fresh, state, plan, projection, correctedResponse,
      previewToken: token(fresh, state, payload) };
  }

  return {
    async preview(input) {
      const prepared = await prepare(input);
      return { ...prepared.plan, previewToken: prepared.previewToken };
    },
    async save(input) {
      const prepared = await prepare(input);
      if (!input.previewToken || input.previewToken !== prepared.previewToken) {
        throw new Error("The BHQ or its tasks changed. Preview the changes again before saving.");
      }
      if (!prepared.plan.canApply) throw new Error(prepared.plan.warnings.join(" "));
      const window = await checkWindow(prepared.row, input.userId);
      const payload = prepared.correctedResponse.answers_json;
      const timestamp = new Date(now()).toISOString();
      run("BEGIN IMMEDIATE");
      try {
        const fresh = source(input.responseId, input.userId);
        const state = readState(fresh);
        if (now() >= window.expiresAt || token(fresh, state, payload) !== prepared.previewToken) {
          throw new Error("The edit window expired or the BHQ changed. Preview again.");
        }
        const { plan, projection } = prepared;
        run(`CREATE TABLE IF NOT EXISTS bhq_response_revisions (
          response_id TEXT NOT NULL, revision INTEGER NOT NULL, original_response_json TEXT NOT NULL,
          original_event_json TEXT NOT NULL,
          corrected_answers_json TEXT NOT NULL, edited_by TEXT NOT NULL, edited_at TEXT NOT NULL,
          PRIMARY KEY(response_id, revision))`);
        const revision = db.getFirstSync("SELECT COALESCE(MAX(revision), 0) + 1 AS revision FROM bhq_response_revisions WHERE response_id = ?", [fresh.id]).revision;
        run("INSERT INTO bhq_response_revisions (response_id, revision, original_response_json, original_event_json, corrected_answers_json, edited_by, edited_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [fresh.id, revision, JSON.stringify(fresh), JSON.stringify(state.event), JSON.stringify(payload), input.userId, timestamp]);
        run("UPDATE domain_events_outbox SET payload = ?, updated_at = ? WHERE id = ? AND sync_status = 'pending'",
          [JSON.stringify(projection.event), timestamp, state.event.id]);
        run("UPDATE form_responses SET answers_json = ?, updated_at = ? WHERE id = ? AND sync_status = 'pending' AND user_id = ?",
          [JSON.stringify(payload), timestamp, fresh.id, input.userId]);
        if (!state.household) throw new Error("The local household record is missing. Ask the data manager to review it.");
        run(`UPDATE households SET ${householdFields.map(field => `${field} = ?`).join(", ")}, sync_status = 'pending', updated_at = ? WHERE household_id = ?`,
          [...householdFields.map(field => projection.record[field]), timestamp, fresh.household_id]);
        const members = projection.record.members || [];
        const ids = new Set();
        const lines = new Set();
        for (const member of members) {
          if (!member.individual_id || member.household_id !== fresh.household_id || ids.has(member.individual_id) || lines.has(member.line_number)) {
            throw new Error("Household members must have unique, unchanged household identities and line numbers.");
          }
          ids.add(member.individual_id);
          lines.add(member.line_number);
          const other = db.getFirstSync("SELECT household_id FROM household_members WHERE individual_id = ?", [member.individual_id]);
          if (other && other.household_id !== fresh.household_id) throw new Error("A member belongs to another household.");
        }
        run("DELETE FROM household_members WHERE household_id = ?", [fresh.household_id]);
        for (const member of members) {
          const values = { ...member, sync_status: "pending", updated_at: timestamp };
          values.woman_questionnaire_eligible = [true, 1, "1"].includes(member.woman_questionnaire_eligible) ? 1 : 0;
          run(`INSERT INTO household_members (${memberFields.join(", ")}) VALUES (${memberFields.map(() => "?").join(", ")})`, memberFields.map(field => values[field]));
        }
        for (const task of plan.tasksToWithdraw) {
          run("UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled', closed_reason = 'bhq_corrected', closed_at = ?, updated_at = ?, sync_status = 'pending' WHERE id = ? AND household_id = ?",
            [timestamp, timestamp, task.id, fresh.household_id]);
        }
        for (const task of plan.tasksToCreate) saveTask(task);
        for (const task of plan.tasksToRestore || []) {
          run("UPDATE follow_up_tasks SET status = 'open', lifecycle_status = 'open', closed_reason = NULL, closed_at = NULL, updated_at = ?, sync_status = 'pending' WHERE id = ? AND household_id = ? AND source_form_response_id = ? AND status = 'cancelled' AND closed_reason = 'bhq_corrected'",
            [timestamp, task.id, fresh.household_id, fresh.id]);
          const woman = plan.womenToUpsert.find(row => row.woman_id === (task.woman_id || task.subject_id));
          if (task.task_type === "WQ" && woman?.current_eligibility_status === "eligible") {
            run("UPDATE eligible_women SET current_eligibility_status = 'eligible', tracking_status = 'not_tracked', updated_at = ?, sync_status = 'pending' WHERE woman_id = ? AND household_id = ? AND current_eligibility_status = 'ineligible' AND tracking_status = 'not_tracked' AND wq_status != 'completed'",
              [timestamp, woman.woman_id, fresh.household_id]);
          }
        }
        const existingWomanIds = new Set(state.existingWomen.map(woman => woman.woman_id));
        for (const woman of plan.womenToUpsert) if (!existingWomanIds.has(woman.woman_id)) saveEligibleWoman(woman);
        for (const womanId of plan.womenToWithdraw) {
          run("UPDATE eligible_women SET current_eligibility_status = 'ineligible', tracking_status = 'not_tracked', updated_at = ?, sync_status = 'pending' WHERE woman_id = ? AND household_id = ?",
            [timestamp, womanId, fresh.household_id]);
        }
        for (const desired of projection.tasks) {
          run("UPDATE follow_up_tasks SET subject_name = ?, updated_at = ? WHERE task_key = ? AND household_id = ? AND source_form_response_id = ? AND status IN ('open','planned','pending','due','urgent','overdue','in_progress','disabled')",
            [desired.subject_name, timestamp, desired.task_key, fresh.household_id, fresh.id]);
        }
        run("COMMIT");
        return { ...plan, response: { ...prepared.correctedResponse, updated_at: timestamp } };
      } catch (error) {
        run("ROLLBACK");
        throw error;
      }
    },
  };
}

async function repository() {
  const [schema, tasks, submission, clock, auth] = await Promise.all([
    import("../tasks/taskSchema.js"), import("../tasks/taskRepository.js"),
    import("./questionnaireSubmissionRepository.js"), import("./bhqEditWindow.js"), import("../auth/authStore.js"),
  ]);
  return createBhqPostSubmitRepository({ db: schema.getDb(), buildProjection: submission.buildBhqEditProjection,
    saveTask: tasks.saveTask, saveEligibleWoman: tasks.saveEligibleWoman,
    getEligibility: clock.getBhqEditWindowEligibility, activeUserId: () => auth.getUser()?.user_id || auth.getUser()?.id });
}
export async function previewBhqPostSubmitCorrection(input) { return (await repository()).preview(input); }
export async function saveBhqPostSubmitCorrection(input) { return (await repository()).save(input); }
