import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { getDb, runWithDb } from "../lib/dbContext";

type Row = Record<string, any>;
export class HouseholdReopenError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const inputSchema = z.object({ reason: z.string().trim().min(1).max(1000), preview_token: z.string().regex(/^[a-f0-9]{64}$/).optional(), confirmed: z.boolean().optional() }).strict();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const exclusions = new Set(["household_excluded", "excluded_after_revisits"]);
const fail = (status: number, code: string, message: string): never => { throw new HouseholdReopenError(status, code, message); };
function isExclusionSource(row: Row): boolean {
  if (row.form_code !== "HHQ") return false;
  if (exclusions.has(row.response_status)) return true;
  if ((row.response_status || "primary") !== "primary") return false;
  let answers = row.answers_json;
  if (typeof answers === "string") { try { answers = JSON.parse(answers); } catch { return false; } }
  return !!answers && !Array.isArray(answers) && (Number(answers.hhq_consent_study_provide_pis_explain_study_adult_member) === 2 || Number(answers.hhq_result_interview) === 6);
}
export function planHouseholdReopen(household: Row, responses: Row[], tasks: Row[], drafts: Row[]) {
  const sources = responses.filter(isExclusionSource);
  const warnings: string[] = [];
  if (household.cohort_status !== "excluded" || !["not_enrolled", "excluded"].includes(household.baseline_enrollment_status) || !sources.length) warnings.push("Only a household excluded by a saved BHQ can be reopened here.");
  if (responses.some(row => !isExclusionSource(row) && !["duplicate", "invalid_rejected", "held_for_review", "revisit_needed", "superseded_revisit", ...exclusions].includes(row.response_status || "primary"))) warnings.push("Accepted baseline or downstream work exists. Review that history before reopening enrollment.");
  if (drafts.some(row => row.draft_status === "active")) warnings.push("An active saved draft exists for this household. Review it before reopening enrollment.");
  if (tasks.some(row => ["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"].includes(row.status))) warnings.push("Unfinished work already exists for this household. Review its current allocation before reopening.");
  if (tasks.some(row => (row.form_code || row.task_type) !== "HHQ" && (row.completed_at || ["completed", "completed_on_time", "completed_late"].includes(row.status)))) warnings.push("Completed downstream task history exists. Review it before reopening baseline enrollment.");
  const exclusionClosures = new Set([household.closed_reason, "household_excluded", "excluded_after_revisits", "no_competent_respondent_after_3_visits", "superseded_revisit"]);
  if (tasks.some(row => ["cancelled", "closed", "closed_final_reason", "missed"].includes(row.status) && row.closed_reason && !exclusionClosures.has(row.closed_reason))) warnings.push("An independently closed task exists. Review its closure before reopening baseline enrollment.");
  return { source_response_ids: sources.map(row => row.form_response_id).sort(), warnings, can_reopen: warnings.length === 0 };
}
async function context(householdId: string, actorId: string) {
  const database = getDb();
  const [actor] = await database.select().from(schema.users).where(eq(schema.users.user_id, actorId)).for("share");
  if (!actor?.active || !["central_admin", "site_data_manager", "site_research_scientist"].includes(actor.role)) fail(403, "FORBIDDEN", "Current user cannot reopen household enrollment");
  if (actor.role !== "central_admin" && actor.staff_id) {
    const [profile] = await database.select().from(schema.dataAccessProfiles).where(eq(schema.dataAccessProfiles.staff_id, actor.staff_id)).for("share");
    if (profile && (!profile.can_access_pii || !profile.can_access_raw_crfs)) fail(403, "FORBIDDEN", "PII and raw questionnaire access are required");
  }
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`form-opportunity|HHQ|${householdId}`},0))`);
  const [household] = await database.select().from(schema.households).where(eq(schema.households.household_id, householdId)).for("update");
  if (!household) fail(404, "HOUSEHOLD_NOT_FOUND", "Household not found");
  const areas = await database.select().from(schema.userAreaAssignments).where(eq(schema.userAreaAssignments.user_id, actorId)).for("share");
  if (actor.role !== "central_admin" && (actor.site_id !== household.site_id || !areas.some(area => area.role === actor.role && area.site_id === household.site_id && area.locality_code === household.locality_code && (!area.active_from || area.active_from <= today()) && (!area.active_to || area.active_to >= today())))) fail(403, "OUT_OF_SCOPE", "Household is outside the user's assigned site and villages");
  const responses = await database.select().from(schema.formResponses).where(eq(schema.formResponses.household_id, householdId)).for("update");
  const tasks = await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.household_id, householdId)).for("update");
  const drafts = await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.household_id, householdId)).for("update");
  const allocations = await database.select().from(schema.fieldWorkerHouseholdAssignments).where(eq(schema.fieldWorkerHouseholdAssignments.household_id, householdId)).for("share");
  return { actor, household, responses, tasks, drafts, allocations, areas };
}
function review(value: Awaited<ReturnType<typeof context>>, reason: string) {
  const plan = planHouseholdReopen(value.household, value.responses, value.tasks, value.drafts);
  const preview_token = createHash("sha256").update(JSON.stringify({ ...value, reason })).digest("hex");
  return { household_id: value.household.household_id, household_head_name: value.household.household_head_name, site_id: value.household.site_id, locality_code: value.household.locality_code,
    ...plan, preview_token, assigned_workers: value.allocations.length,
    message: "Reopen baseline enrollment and create one new BHQ task. Original submissions and previous task history remain preserved. Existing worker allocations remain unchanged; the worker receives the new task on Sync." };
}
export async function previewHouseholdReopen(householdId: string, actorId: string, body: unknown) {
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return fail(400, "INVALID_REOPEN", "Provide a reason of 1 to 1000 characters");
  const input = parsed.data;
  return getDb().transaction(tx => runWithDb(tx as unknown as typeof db, async () => review(await context(householdId, actorId), input.reason)));
}
export async function applyHouseholdReopen(householdId: string, actorId: string, body: unknown) {
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success || !parsed.data.confirmed || !parsed.data.preview_token) return fail(400, "CONFIRM_REOPEN", "Preview and explicitly confirm the household reopening first");
  const input = parsed.data;
  return getDb().transaction(tx => runWithDb(tx as unknown as typeof db, async () => {
    const current = await context(householdId, actorId), preview = review(current, input.reason);
    if (preview.preview_token !== input.preview_token) fail(409, "STALE_PREVIEW", "Household data changed. Preview the reopening again");
    if (!preview.can_reopen) fail(409, "REOPEN_REVIEW_REQUIRED", preview.warnings.join(" "));
    const now = new Date(), date = today(), eventId = randomUUID(), taskId = randomUUID();
    const visitLabel = `baseline-reopen-${eventId}`;
    const taskKey = `${householdId}|household|${householdId}|HHQ|${visitLabel}|${date}|v1`;
    const marker = { correction_event_id: eventId, source_response_ids: preview.source_response_ids, task_id: taskId, task_key: taskKey, reopened_at: now.toISOString(), reason: input.reason };
    const patch = { cohort_status: "listed", baseline_enrollment_status: "pending", baseline_completed_date: null, consent_status: "No", result_interview: null, closed_reason: null,
      household_characteristics: { ...(current.household.household_characteristics || {}), admin_bhq_reopen: marker }, updated_at: now };
    await getDb().update(schema.households).set(patch).where(eq(schema.households.household_id, householdId));
    await getDb().update(schema.formResponses).set({ response_status: "superseded_revisit", synced_at: now }).where(and(eq(schema.formResponses.household_id, householdId), inArray(schema.formResponses.form_response_id, preview.source_response_ids)));
    await getDb().insert(schema.followUpTasks).values({ task_id: taskId, task_key: taskKey, household_id: householdId, site_id: current.household.site_id, locality_code: current.household.locality_code,
      subject_type: "household", subject_id: householdId, task_type: "HHQ", form_code: "HHQ", expected_forms: ["HHQ"], protocol_visit_label: visitLabel, generation_source: "admin_household_reopen", source_event_id: eventId,
      anchor_date: date, window_start: date, target_date: date, status: "planned", action_state: "enabled", created_at: now, updated_at: now });
    const audit = { old_value: JSON.stringify({ cohort_status: current.household.cohort_status, baseline_enrollment_status: current.household.baseline_enrollment_status, source_response_ids: preview.source_response_ids }), new_value: JSON.stringify(marker) };
    await getDb().insert(schema.adminCorrections).values({ id: eventId, entity_type: "household", entity_id: householdId, field: "admin_bhq_reopen", ...audit, reason: input.reason, corrected_by: actorId, corrected_at: now });
    await getDb().insert(schema.adminCorrectionEvents).values({ correction_event_id: eventId, site_id: current.household.site_id, subject_type: "household", subject_id: householdId, field_name: "admin_bhq_reopen", ...audit,
      reason_code: "household_enrollment_reopened", reason_text: input.reason, source_reference: `follow_up_tasks:${taskId}`, corrected_by_user_id: actorId, corrected_at: now, created_at: now });
    await getDb().insert(schema.domainEvents).values({ event_id: eventId, event_type: "household_enrollment_reopened", site_id: current.household.site_id, locality_code: current.household.locality_code, household_id: householdId, subject_type: "household", subject_id: householdId, task_id: taskId, event_datetime: now, sync_status: "synced", apply_status: "applied", created_at: now });
    return { household_id: householdId, task_id: taskId, message: "Household reopened. The assigned worker can Sync and fill the new BHQ." };
  }));
}
