import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { ConditionRunner } from "survey-core";
import { z } from "zod";
import { db, schema } from "../db";
import { getDb, runWithDb } from "../lib/dbContext";
import { getPreparedFormJson } from "../lib/formCatalog";
import { getEffectiveBhqAnswers } from "./effectiveBhqAnswers";
import { buildHhqHouseholdPromotionValues, buildHhqMemberPromotionValues } from "./hhqPromotion";
import { applyMemberWorkflowCorrection, previewMemberWorkflowCorrection } from "./memberWorkflowCorrection";
import { planBhqCorrectionWorkflow } from "./bhqCorrectionWorkflow";
import { writeTasksFromDescriptors } from "./taskWriter";
import { archiveCorrectionDrafts, draftWithdrawalsSchema, planCorrectionDraftWithdrawals, type DraftWithdrawalReview } from "./correctionDraftWithdrawal";

export class BhqFormCorrectionError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
type Answers = Record<string, any>;
type Question = Record<string, any>;
const inputSchema = z.object({ form_response_id: z.string().min(1).max(200), answers: z.record(z.unknown()),
  reason: z.string().trim().min(1).max(1000), preview_token: z.string().regex(/^[a-f0-9]{64}$/).optional(), draft_withdrawals: draftWithdrawalsSchema }).strict();
const rosterName = "hhq_household_members";
const identityNames = ["hhq_site_id", "hhq_locality_code", "hhq_structure_map_id", "hhq_household_number", "hhq_household_id", "hhq_visit_no",
  "member_line_number", "member_individual_id", "member_registry_individual_id", "member_registry_uid", "member_registry_status", "member_registry_name", "member_registry_age_years", "member_registry_sex", "member_registry_domicile"];
const derivedNames = ["hhq_total_household_members", "hhq_total_eligible_women", "member_woman_questionnaire_eligible", "hhq_dwelling_other_specify"];
const lifecycleNames = ["hhq_interview_date", "hhq_competent_respondent_available", "hhq_consent_study_provide_pis_explain_study_adult_member", "hhq_result_interview"];
export const bhqCorrectionLockedFields = [...identityNames, ...derivedNames];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const blank = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
const label = (question: Question) => typeof question.title === "string" ? question.title : question.title?.default || question.name;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function invalid(message: string): never { throw new BhqFormCorrectionError(400, "INVALID_BHQ_CORRECTION", message); }
function elements(definition: Question): Question[] { return definition.pages?.flatMap((page: Question) => page.elements || []) || definition.elements || []; }
function flatten(definition: Question): Question[] {
  return elements(definition).flatMap((question: Question) => [question, ...flatten({ elements: question.elements || [] }),
    ...flatten({ elements: question.templateElements || [] })]);
}
export function getBhqCorrectionDefinition() {
  const prepared = getPreparedFormJson("HHQ");
  if (!prepared) throw new BhqFormCorrectionError(503, "FORM_UNAVAILABLE", "BHQ definition is unavailable");
  const definition = clone(prepared);
  for (const question of flatten(definition)) {
    if (question.name === "hhq_language_questionnaire") {
      question.visible = true; question.readOnly = false; delete question.visibleIf;
    }
    // A verified coordinate correction edits both values, rather than capturing a new GPS fix.
    if (["hhq_gps_latitude", "hhq_gps_longitude"].includes(question.name)) {
      question.readOnly = false; question.inputType = "number";
    }
  }
  return definition;
}
export function parseBhqFormCorrection(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) invalid("Provide the saved BHQ, corrected answers and a verification reason of 1–1000 characters");
  if (JSON.stringify(parsed.data.answers).length > 500000) invalid("The corrected BHQ exceeds the permitted size");
  return parsed.data;
}
function condition(expression: unknown, answers: Answers, row?: Answers) {
  if (typeof expression !== "string" || !expression) return true;
  return new ConditionRunner(expression).runValues({ ...answers, ...row, panel: row || {} });
}
function checkValue(question: Question, value: any, answers: Answers, row?: Answers) {
  const title = label(question);
  if (blank(value)) {
    if (question.isRequired && condition(question.visibleIf, answers, row)) invalid(`${title}: enter an answer`);
    return;
  }
  if (question.type === "paneldynamic") {
    if (!Array.isArray(value) || value.length > Math.min(question.maxPanelCount || 200,200)) invalid(`${title}: invalid repeated entries`);
    for (const entry of value) if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid(`${title}: invalid repeated entry`);
    return;
  }
  if (question.type === "multipletext") {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${title}: enter the recorded numeric values`);
    for (const key of Object.keys(value)) if (!question.items?.some((item: Question) => item.name === key)) invalid(`${title}: unsupported value`);
    for (const item of question.items || []) checkValue({ ...item, type: "text" }, value[item.name], answers, row);
    return;
  }
  if (Array.isArray(question.choices)) {
    const choices = question.choices.map((choice: any) => typeof choice === "object" ? choice.value : choice);
    if (question.type !== "checkbox" && !["string","number","boolean"].includes(typeof value)) invalid(`${title}: choose one listed option`);
    const values = question.type === "checkbox" ? value : [value];
    const years = question.allowYearsOverrideSpecialCodes === true && question.renderAs === "years_with_special_codes" && ["string","number"].includes(typeof value) && /^\d{1,2}$/.test(String(value)) && Number(value) <= 30;
    if (!Array.isArray(values) || values.some((selected: any) => !["string","number","boolean"].includes(typeof selected) || (!years && !choices.some((choice: any) => String(choice) === String(selected))))) invalid(`${title}: choose a listed option`);
    if (question.type === "checkbox" && new Set(values.map(String)).size !== values.length) invalid(`${title}: duplicate selections are not permitted`);
    if (question.name === "hhq_observation_only" && values.includes("C") && values.length > 1) invalid(`${title}: None cannot be combined with other options`);
  } else if (question.type === "text" || question.type === "comment") {
    if (!["string", "number"].includes(typeof value) || String(value).length > (question.maxLength || 10000)) invalid(`${title}: invalid text value`);
    if (question.inputType === "number" && (!Number.isFinite(Number(value)) || (question.name === "member_age_years" && (!Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 120)))) invalid(`${title}: enter a valid number`);
    if (question.inputType === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)) invalid(`${title}: enter a valid date`);
  }
  for (const validator of question.validators || []) {
    if (validator.type === "regex" && !new RegExp(validator.regex).test(String(value))) invalid(`${title}: ${typeof validator.text === "string" ? validator.text : validator.text?.default || "invalid format"}`);
    if (validator.type === "numeric" && (!Number.isFinite(Number(value)) || (validator.minValue !== undefined && Number(value) < validator.minValue) || (validator.maxValue !== undefined && Number(value) > validator.maxValue))) invalid(`${title}: value is outside the permitted range`);
    if (validator.type === "expression" && condition(question.visibleIf, answers, row) && !condition(validator.expression, answers, row)) invalid(`${title}: ${typeof validator.text === "string" ? validator.text : validator.text?.default || "invalid answer"}`);
  }
}
function rosterId(row: Answers, index: number, householdId: string) { return String(row.member_individual_id || `${householdId}-${String(row.member_line_number || index + 1).padStart(2, "0")}`); }
export function validateBhqCorrectionAnswers(definition: Question, original: Answers, submitted: Answers, householdId: string) {
  const next = clone(submitted), fields = new Map(flatten(definition).map(question => [question.name, question]));
  const oldRows = Array.isArray(original[rosterName]) ? original[rosterName] : [], rows = next[rosterName];
  if (!Array.isArray(rows) || rows.length !== oldRows.length) invalid("Keep the existing household members. Adding or removing a person requires a separate verified roster workflow");
  for (const name of identityNames) if (name in original && !same(next[name], original[name])) invalid(`${name}: recorded identity must remain unchanged`);
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index], oldRow = oldRows[index];
    if (!row || typeof row !== "object" || Array.isArray(row) || rosterId(row, index, householdId) !== rosterId(oldRow, index, householdId)) invalid("Keep the original roster order and each member's recorded ID");
    for (const name of identityNames) if (!same(row[name], oldRow[name])) invalid(`${name}: recorded member identity must remain unchanged`);
    for (const name of Object.keys({ ...oldRow, ...row })) {
      if (derivedNames.includes(name) || same(oldRow[name], row[name])) continue;
      const question = fields.get(name);
      if (!question || question.readOnly || question.type === "html" || identityNames.includes(name)) invalid(`${name}: this recorded source value is read-only`);
      checkValue(question, row[name], next, row);
    }
    for (const question of fields.values()) if (question.name.startsWith("member_") && question.isRequired && condition(question.visibleIf, next, row) && !condition(question.visibleIf, original, oldRow) && blank(row[question.name])) invalid(`Member ${index + 1}, ${label(question)}: an answer is required by the corrected selection`);
    if ((!same(row.member_residence_duration,oldRow.member_residence_duration)||!same(row.member_living_since_birth,oldRow.member_living_since_birth)) && Number(row.member_living_since_birth)===95 && Object.values(row.member_residence_duration||{}).some(value=>!blank(value))) invalid(`Member ${index+1}: choose either Living since birth or residence years/months, not both`);
    if (Object.prototype.hasOwnProperty.call(row, "member_woman_questionnaire_eligible")) row.member_woman_questionnaire_eligible = Number(row.member_sex) === 2 && Number(row.member_age_years) >= 18 && Number(row.member_age_years) <= 49 && !blank(row.member_marital_status) && Number(row.member_marital_status) !== 7 ? 1 : 2;
  }
  for (const name of Object.keys({ ...original, ...next })) {
    if (derivedNames.includes(name) || same(original[name], next[name])) continue;
    const question = fields.get(name);
    if (!question || question.readOnly || question.type === "html" || identityNames.includes(name)) invalid(`${name}: this recorded source value is read-only`);
    checkValue(question, next[name], next);
    if (question.type === "paneldynamic" && name !== rosterName) for (const row of next[name] || []) {
      for (const key of Object.keys(row)) {
        const child = question.templateElements?.find((item: Question) => item.name === key);
        if (!child) invalid(`${name}: unsupported repeated value`);
        checkValue(child,row[key],next,row);
      }
      for (const child of question.templateElements || []) if (child.isRequired && blank(row[child.name])) invalid(`${label(child)}: enter an answer`);
    }
  }
  for (const question of fields.values()) {
    if (!question.isRequired || !question.name.startsWith("hhq_") || question.type === "html") continue;
    if (condition(question.visibleIf, next) && !condition(question.visibleIf, original) && blank(next[question.name])) invalid(`${label(question)}: an answer is required by the corrected selection`);
  }
  if (["hhq_gps_latitude", "hhq_gps_longitude"].some(name => !same(original[name], next[name]))) {
    if (blank(next.hhq_gps_latitude) || blank(next.hhq_gps_longitude) || !Number.isFinite(Number(next.hhq_gps_latitude)) || !Number.isFinite(Number(next.hhq_gps_longitude)) || Math.abs(Number(next.hhq_gps_latitude)) > 90 || Math.abs(Number(next.hhq_gps_longitude)) > 180) invalid("Enter both valid household GPS coordinates");
  }
  // The prepared repeat panel supersedes the old single-number field, including when cleared.
  if (!same(original.hhq_contact_mobile_numbers,next.hhq_contact_mobile_numbers)) next.hhq_contact_mobile = (next.hhq_contact_mobile_numbers || []).map((row:Answers)=>String(row.mobile_number ?? row.number ?? "").trim()).filter(Boolean).join(", ");
  if (Object.prototype.hasOwnProperty.call(next, "hhq_total_household_members")) next.hhq_total_household_members = rows.length;
  if (Object.prototype.hasOwnProperty.call(next, "hhq_total_eligible_women")) next.hhq_total_eligible_women = rows.filter((row: Answers) => Number(row.member_sex) === 2 && Number(row.member_age_years) >= 18 && Number(row.member_age_years) <= 49 && !blank(row.member_marital_status) && Number(row.member_marital_status) !== 7).length;
  if (Object.prototype.hasOwnProperty.call(original, "hhq_dwelling_other_specify")) next.hhq_dwelling_other_specify = next.hhq_competent_respondent_other_specify || original.hhq_dwelling_other_specify;
  return next;
}

export function validateBhqDraftCorrectionAnswers(original: Answers, submitted: Answers, householdId: string) {
  const definition = getBhqCorrectionDefinition();
  // A draft is incomplete recovery state, not a final-submission validation gate.
  for (const question of flatten(definition)) question.isRequired = false;
  const next = validateBhqCorrectionAnswers(definition,
    {...original, [rosterName]: original[rosterName] || []},
    {...submitted, [rosterName]: submitted[rosterName] || []}, householdId);
  if (!same(original.hhq_language_questionnaire, next.hhq_language_questionnaire) &&
    ![1,2,3,4,5,7].includes(Number(next.hhq_language_questionnaire))) invalid("Choose a supported questionnaire language");
  if (!(rosterName in original) && !(rosterName in submitted)) delete next[rosterName];
  return next;
}

type Context = { actor: typeof schema.users.$inferSelect; household: typeof schema.households.$inferSelect; members: (typeof schema.householdMembers.$inferSelect)[];
  source: typeof schema.formResponses.$inferSelect; answers: Answers; definition: Question; snapshot: unknown;
  tasks: (typeof schema.followUpTasks.$inferSelect)[]; responses: (typeof schema.formResponses.$inferSelect)[];
  drafts: (typeof schema.questionnaireDrafts.$inferSelect)[]; pregnancies: (typeof schema.pregnancies.$inferSelect)[] };
async function withBhq<T>(memberId: string, actorId: string, work: (context: Context) => Promise<T>) {
  return getDb().transaction(async tx => runWithDb(tx as unknown as typeof db, async () => {
    const [actor] = await tx.select().from(schema.users).where(eq(schema.users.user_id, actorId)).for("share");
    if (!actor?.active || !["central_admin", "site_data_manager", "site_research_scientist"].includes(actor.role)) throw new BhqFormCorrectionError(403, "FORBIDDEN", "Current user cannot correct a saved BHQ");
    if (actor.role !== "central_admin" && actor.staff_id) {
      const [profile] = await tx.select().from(schema.dataAccessProfiles).where(eq(schema.dataAccessProfiles.staff_id, actor.staff_id)).for("share");
      if (profile && (!profile.can_access_pii || !profile.can_access_raw_crfs)) throw new BhqFormCorrectionError(403, "FORBIDDEN", "PII and raw questionnaire access are required");
    }
    const [known] = await tx.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id, memberId));
    if (!known) throw new BhqFormCorrectionError(404, "MEMBER_NOT_FOUND", "Member not found");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`form-opportunity|HHQ|${known.household_id}`},0))`);
    const knownMembers = await tx.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_id,known.household_id));
    for (const entry of knownMembers.sort((a,b)=>a.household_member_id.localeCompare(b.household_member_id))) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`woman-pathway|${known.household_id}|${entry.household_member_id}`},0))`);
    const [household] = await tx.select().from(schema.households).where(eq(schema.households.household_id, known.household_id)).for("update");
    if (!household) throw new BhqFormCorrectionError(404, "HOUSEHOLD_NOT_FOUND", "Household not found");
    if(known.site_id!==household.site_id || known.locality_code!==household.locality_code) throw new BhqFormCorrectionError(409,"MEMBER_CONTEXT_CHANGED","Member household context needs review");
    const assignments = await tx.select().from(schema.userAreaAssignments).where(eq(schema.userAreaAssignments.user_id, actorId)).for("share");
    if (actor.role !== "central_admin" && (actor.site_id !== household.site_id || !assignments.some(area => area.site_id === household.site_id && area.locality_code === household.locality_code && area.role === actor.role && (!area.active_from || area.active_from <= today()) && (!area.active_to || area.active_to >= today())))) throw new BhqFormCorrectionError(403, "OUT_OF_SCOPE", "BHQ is outside the user's assigned site and villages");
    const responses = await tx.select().from(schema.formResponses).where(eq(schema.formResponses.household_id, household.household_id)).for("share");
    const source = responses.filter(response => response.form_code === "HHQ" && (response.response_status ?? "primary") === "primary")
      .sort((a, b) => (b.created_offline_at ?? b.synced_at ?? b.created_at ?? new Date(0)).getTime() - (a.created_offline_at ?? a.synced_at ?? a.created_at ?? new Date(0)).getTime() || b.form_response_id.localeCompare(a.form_response_id))[0];
    if (!source || source.site_id !== household.site_id || source.locality_code !== household.locality_code) throw new BhqFormCorrectionError(404, "BHQ_NOT_FOUND", "No accepted filled BHQ is available for this household");
    const members = (await tx.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_id, household.household_id)).for("update")).sort((a, b) => a.household_member_id.localeCompare(b.household_member_id));
    const tasks = await tx.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.household_id, household.household_id));
    const drafts = await tx.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.household_id, household.household_id)).for("update");
    const pregnancies = await tx.select().from(schema.pregnancies).where(eq(schema.pregnancies.household_id, household.household_id));
    const corrections = await tx.select().from(schema.adminCorrectionEvents).where(or(and(eq(schema.adminCorrectionEvents.subject_type, "form_response"), eq(schema.adminCorrectionEvents.subject_id, source.form_response_id)),and(eq(schema.adminCorrectionEvents.subject_type,"member"),inArray(schema.adminCorrectionEvents.subject_id,members.map(member=>member.household_member_id)))));
    const answers = await getEffectiveBhqAnswers(source), definition = getBhqCorrectionDefinition();
    return work({ actor, household, members, source, answers, definition, tasks, responses, drafts, pregnancies,
      snapshot: { actor, assignments:assignments.sort((a,b)=>a.assignment_id.localeCompare(b.assignment_id)), household, members, responses:responses.sort((a,b)=>a.form_response_id.localeCompare(b.form_response_id)), tasks: tasks.sort((a, b) => a.task_id.localeCompare(b.task_id)), drafts: drafts.sort((a, b) => a.draft_id.localeCompare(b.draft_id)), pregnancies: pregnancies.sort((a, b) => a.pregnancy_id.localeCompare(b.pregnancy_id)), corrections: corrections.sort((a, b) => a.correction_event_id.localeCompare(b.correction_event_id)), definition } });
  }));
}
export async function getBhqFormCorrectionContext(memberId: string, actorId: string) {
  return withBhq(memberId, actorId, async context => ({ form_response_id: context.source.form_response_id, household_id: context.household.household_id,
    form_version: context.source.form_version, definition: context.definition, answers: context.answers, locked_fields: [...identityNames, ...derivedNames] }));
}
async function plan(context: Context, input: ReturnType<typeof parseBhqFormCorrection>) {
  if (input.form_response_id !== context.source.form_response_id) throw new BhqFormCorrectionError(409, "STALE_BHQ", "The saved BHQ changed. Reload the form before correcting it");
  const answers = validateBhqCorrectionAnswers(context.definition, context.answers, input.answers, context.household.household_id);
  const fields = new Map(flatten(context.definition).map(question => [question.name, question]));
  const changedKeys = Object.keys({ ...context.answers, ...answers }).filter(key => !same(context.answers[key], answers[key]));
  const changes: {field: string; label: string; old_value: unknown; new_value: unknown}[] = [];
  for (const key of changedKeys) {
    if (key === rosterName) {
      answers[rosterName].forEach((row: Answers, index: number) => {
        const before = context.answers[rosterName][index];
        for (const name of Object.keys({ ...before, ...row })) if (!same(before[name], row[name])) changes.push({ field: `${key}[${index}].${name}`, label: `Member ${index + 1}: ${label(fields.get(name) || {name})}`, old_value: before[name] ?? null, new_value: row[name] ?? null });
      });
    } else changes.push({ field: key, label: label(fields.get(key) || {name:key}), old_value: context.answers[key] ?? null, new_value: answers[key] ?? null });
  }
  const warnings: string[] = [];
  if (!changedKeys.length) warnings.push("No answers have changed.");
  const workflow = planBhqCorrectionWorkflow({...context, drafts:[], before:context.answers, after:answers});
  warnings.push(...workflow.warnings);
  if (changedKeys.includes(rosterName) || changedKeys.includes("hhq_household_head_name")) {
    const heads=answers[rosterName].filter((row:Answers)=>Number(row.member_relationship_to_head)===1);
    const originalHeads=context.answers[rosterName].filter((row:Answers)=>Number(row.member_relationship_to_head)===1);
    const headChanged=!same(heads.map((row:Answers)=>row.member_name),originalHeads.map((row:Answers)=>row.member_name));
    if ((headChanged || changedKeys.includes("hhq_household_head_name")) && (heads.length!==1 || String(heads[0].member_name||"").trim().toLowerCase()!==String(answers.hhq_household_head_name||"").trim().toLowerCase())) warnings.push("The corrected household head name and the member marked as Head must agree. Review both fields before saving.");
  }
  const memberPlans: { member_id: string; changes: Record<string, number>; draft_withdrawals: DraftWithdrawalReview[]; preview: Awaited<ReturnType<typeof previewMemberWorkflowCorrection>> }[] = [];
  for (let index = 0; index < answers[rosterName].length; index++) {
    const row = answers[rosterName][index], before = context.answers[rosterName][index], memberId = rosterId(before, index, context.household.household_id);
    const member = context.members.find(entry => entry.household_member_id === memberId);
    if (!member) { if (!same(row, before)) warnings.push(`Member ${index + 1} has no matching current registry record. Review its identity before correcting it.`); continue; }
    const changes: Record<string, number> = {};
    for (const [answer, field] of [["member_sex", "sex"], ["member_age_years", "reported_age_years"], ["member_marital_status", "marital_status"]]) {
      if (!same(row[answer], before[answer])) {
        if (blank(row[answer])) invalid(`${answer}: a workflow value cannot be cleared`);
        if (Number(row[answer]) !== (member as Answers)[field]) changes[field] = Number(row[answer]);
      }
    }
    if (Object.keys(changes).length) {
      const initial = await previewMemberWorkflowCorrection(memberId, context.actor.user_id, { changes, reason: input.reason });
      const draft_withdrawals = (input.draft_withdrawals || []).filter(review => initial.drafts_to_withdraw.some(draft => draft.draft_id === review.draft_id));
      const preview = draft_withdrawals.length ? await previewMemberWorkflowCorrection(memberId, context.actor.user_id, { changes, reason: input.reason, draft_withdrawals }) : initial;
      memberPlans.push({ member_id: memberId, changes, draft_withdrawals, preview });
      warnings.push(...preview.warnings.map(warning => `${member.name || memberId}: ${warning}`));
    }
  }
  const tasks_to_withdraw = [...new Map([...memberPlans.flatMap(item => item.preview.tasks_to_withdraw),...workflow.withdrawn.map(task=>({task_id:task.task_id,form_code:task.form_code??task.task_type}))].map(task=>[task.task_id,task])).values()];
  const draftPlan = planCorrectionDraftWithdrawals(context.drafts, context.tasks.filter(task=>tasks_to_withdraw.some(item=>item.task_id===task.task_id)), input.draft_withdrawals);
  warnings.push(...draftPlan.warnings);
  const preview_token = createHash("sha256").update(JSON.stringify({snapshot:context.snapshot,answers,reason:input.reason,draft_withdrawals:input.draft_withdrawals,memberPlans})).digest("hex");
  return { answers, changedKeys, memberPlans, workflow, reviewedDrafts:draftPlan.reviewedDrafts, drafts_to_withdraw:draftPlan.drafts_to_withdraw, preview_token, changes, warnings, can_apply: !warnings.length,
    tasks_to_create: [...memberPlans.flatMap(item => item.preview.tasks_to_create).filter(task=>!workflow.changed || task.form_code!=="WQ"), ...[...workflow.descriptors,...workflow.restored.map(item=>item.descriptor)].map(task=>({form_code:task.form_code,target_date:task.target_date}))],
    tasks_to_withdraw };
}
export async function previewBhqFormCorrection(memberId: string, actorId: string, body: unknown) {
  const input = parseBhqFormCorrection(body);
  return withBhq(memberId, actorId, async context => {
    const { answers, changedKeys, memberPlans, workflow, reviewedDrafts, ...preview } = await plan(context, input); return preview;
  });
}
export async function applyBhqFormCorrection(memberId: string, actorId: string, body: unknown) {
  const input = parseBhqFormCorrection(body);
  if (!input.preview_token) throw new BhqFormCorrectionError(400, "PREVIEW_REQUIRED", "Preview the corrected BHQ before saving");
  return withBhq(memberId, actorId, async context => {
    const preview = await plan(context, input);
    if (preview.preview_token !== input.preview_token) throw new BhqFormCorrectionError(409, "STALE_PREVIEW", "BHQ data or tasks changed. Reload and preview the corrections again");
    if (!preview.can_apply) throw new BhqFormCorrectionError(409, "CORRECTION_REQUIRES_REVIEW", preview.warnings.join(" "));
    const now = new Date(), correctionIds: string[] = [];
    for (const item of preview.memberPlans) {
      // A prior member's correction updates the household timestamp; refresh only the locked member fingerprint.
      const current = await previewMemberWorkflowCorrection(item.member_id, actorId, {changes:item.changes,reason:input.reason,draft_withdrawals:item.draft_withdrawals});
      if (!current.can_apply || !same(current.tasks_to_create,item.preview.tasks_to_create) || !same(current.tasks_to_withdraw,item.preview.tasks_to_withdraw)) throw new BhqFormCorrectionError(409,"STALE_PREVIEW","BHQ task impact changed. Preview the corrections again");
      await applyMemberWorkflowCorrection(item.member_id, actorId, {changes:item.changes,reason:input.reason,draft_withdrawals:item.draft_withdrawals,preview_token:current.preview_token});
    }
    const householdValues = buildHhqHouseholdPromotionValues(context.household.household_id, preview.answers, now);
    const householdFields: Record<string, keyof typeof householdValues> = { hhq_household_head_name:"household_head_name",hhq_household_address:"address",hhq_residence_area_type:"residence_area_type",hhq_contact_mobile:"contact_mobile",hhq_contact_mobile_numbers:"contact_mobile",hhq_language_questionnaire:"language_questionnaire" };
    const householdPatch: Record<string, any> = {...preview.workflow.householdPatch,updated_at:now};
    for (const key of preview.changedKeys) if (householdFields[key]) householdPatch[householdFields[key]] = householdValues[householdFields[key]] ?? null;
    if (preview.changedKeys.includes("hhq_religion_head_household")) householdPatch.religion_head = preview.answers.hhq_religion_head_household ?? null;
    if (preview.changedKeys.includes("hhq_head_household_belong_schedule_cast_scheduled_tribe_other")) householdPatch.caste_category = preview.answers.hhq_head_household_belong_schedule_cast_scheduled_tribe_other ?? null;
    if (preview.changedKeys.some(key => key.startsWith("hhq_") && ![rosterName,...Object.keys(householdFields)].includes(key))) householdPatch.household_characteristics = {...(context.household.household_characteristics as Answers || {}),...Object.fromEntries(preview.changedKeys.filter(key=>!lifecycleNames.includes(key)&&key!==rosterName).map(key=>[key,preview.answers[key]]))};
    await getDb().update(schema.households).set(householdPatch).where(eq(schema.households.household_id, context.household.household_id));
    const workflowEventId = randomUUID();
    const workflow = planBhqCorrectionWorkflow({...context,drafts:[],before:context.answers,after:preview.answers,tasks:await getDb().select().from(schema.followUpTasks).where(eq(schema.followUpTasks.household_id,context.household.household_id))});
    if(workflow.warnings.length) throw new BhqFormCorrectionError(409,"CORRECTION_REQUIRES_REVIEW",workflow.warnings.join(" "));
    for(const task of workflow.withdrawn) await getDb().update(schema.followUpTasks).set({status:"superseded",closed_at:now,closed_reason:"bhq_form_correction",superseded_by_event_id:workflowEventId,updated_at:now}).where(eq(schema.followUpTasks.task_id,task.task_id));
    for(const {task,descriptor} of workflow.restored) await getDb().update(schema.followUpTasks).set({status:"planned",action_state:descriptor.action_state,closed_at:null,closed_reason:null,superseded_by_event_id:null,source_event_id:workflowEventId,updated_at:now}).where(eq(schema.followUpTasks.task_id,task.task_id));
    await writeTasksFromDescriptors(workflow.descriptors.map(task=>({...task,source_event_id:workflowEventId})));
    const projectedMemberFields: Record<string,string> = {member_name:"name",member_relationship_to_head:"relationship_to_head",member_last_residence_place:"last_residence_place",member_birth_registration_status:"birth_registration_status",member_ever_attended_school:"ever_attended_school",member_highest_grade_completed:"highest_grade_completed"};
    for (let index=0;index<preview.answers[rosterName].length;index++) {
      const row=preview.answers[rosterName][index], before=context.answers[rosterName][index], memberId=rosterId(before,index,context.household.household_id);
      if (!context.members.some(member=>member.household_member_id===memberId)) continue;
      const values=buildHhqMemberPromotionValues(householdValues,row,index,preview.workflow.householdPatch.baseline_completed_date || context.household.baseline_completed_date || context.source.created_offline_at?.toISOString().slice(0,10) || today(),now),patch:Record<string,any>={};
      if(preview.changedKeys.includes("hhq_interview_date")){
        patch.reported_age_as_of_date=preview.answers.hhq_interview_date;
        const current=context.members.find(member=>member.household_member_id===memberId);
        if(current?.date_of_birth_precision==="inferred_from_age"){patch.date_of_birth=values.date_of_birth;patch.dob_inference_rule_version=values.dob_inference_rule_version;}
      }
      for (const [answer,field] of Object.entries(projectedMemberFields)) if(!same(before[answer],row[answer])) patch[field]=(values as Answers)[field]??null;
      if(!same(before.member_residence_duration,row.member_residence_duration)||!same(before.member_living_since_birth,row.member_living_since_birth)){patch.residence_months=values.residence_months??null;patch.residence_years=values.residence_years??null;}
      if(Object.keys(patch).length) await getDb().update(schema.householdMembers).set({...patch,updated_at:now}).where(eq(schema.householdMembers.household_member_id,memberId));
    }
    const latest = await getDb().select({at:schema.adminCorrectionEvents.corrected_at}).from(schema.adminCorrectionEvents).where(or(eq(schema.adminCorrectionEvents.subject_id,context.source.form_response_id),inArray(schema.adminCorrectionEvents.subject_id,context.members.map(member=>member.household_member_id))));
    const correctedAt = new Date(Math.max(Date.now(),...latest.map(event=>event.at.getTime()+1)));
    for(const key of preview.changedKeys){const id=randomUUID();correctionIds.push(id);
      await getDb().insert(schema.adminCorrections).values({id,entity_type:"form_response",entity_id:context.source.form_response_id,field:key,old_value:JSON.stringify(context.answers[key]??null),new_value:JSON.stringify(preview.answers[key]??null),reason:input.reason,corrected_by:actorId,corrected_at:now});
      await getDb().insert(schema.adminCorrectionEvents).values({correction_event_id:id,site_id:context.household.site_id,subject_type:"form_response",subject_id:context.source.form_response_id,field_name:key,old_value:JSON.stringify(context.answers[key]??null),new_value:JSON.stringify(preview.answers[key]??null),reason_code:"bhq_form_correction",reason_text:input.reason,source_reference:`form_responses:${context.source.form_response_id}`,corrected_by_user_id:actorId,corrected_at:correctedAt,created_at:now});
    }
    await getDb().insert(schema.domainEvents).values({event_id:workflowEventId,event_type:"bhq_form_corrected",site_id:context.household.site_id,locality_code:context.household.locality_code,household_id:context.household.household_id,subject_type:"household",subject_id:context.household.household_id,form_response_id:context.source.form_response_id,event_datetime:now,sync_status:"synced",apply_status:"applied",created_at:now});
    const memberDrafts = new Set(preview.memberPlans.flatMap(item=>item.preview.drafts_to_withdraw.map(draft=>draft.draft_id)));
    await archiveCorrectionDrafts(preview.reviewedDrafts.filter(draft=>!memberDrafts.has(draft.draft_id)),{actorId,reason:input.reason,eventId:workflowEventId,now});
    return {correction_ids:correctionIds,created_tasks:preview.tasks_to_create.length,withdrawn_tasks:preview.tasks_to_withdraw.length,message:"BHQ corrections saved. Original submitted answers and completed work are preserved. The assigned worker receives current member details and tasks on sync."};
  });
}
