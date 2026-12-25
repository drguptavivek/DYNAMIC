import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { getDb, runWithDb } from "../lib/dbContext";
import { getEffectiveFormAnswers, getEffectiveFormAnswersForResponses } from "./effectiveFormAnswers";
import { getClinicalCorrectionDefinition, clinicalCorrectionLockedFields, validateClinicalCorrectionAnswers, planClinicalProjectionCorrection } from "./clinicalFormCorrectionValidation";
import { previewMemberWorkflowCorrection, applyMemberWorkflowCorrection } from "./memberWorkflowCorrection";
import { readDashboardAttachmentImage } from "../lib/dashboardAttachmentImage";
import { planClinicalCorrectionWorkflow } from "./clinicalCorrectionWorkflow";
import { writeTasksFromDescriptors } from "./taskWriter";
import { buildPregnancySurveillanceRecord } from "./pregnancySurveillancePromotion";
import { pffVisitNumber, belongsToCorrectionMember, correctionPregnancy } from "./clinicalCorrectionLineage";
import { draftWithdrawalsSchema, planCorrectionDraftWithdrawals, archiveCorrectionDrafts } from "./correctionDraftWithdrawal";

export class ClinicalFormCorrectionError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const inputSchema = z.object({ form_response_id: z.string().min(1).max(200), answers: z.record(z.unknown()),
  reason: z.string().trim().min(1).max(1000), draft_withdrawals: draftWithdrawalsSchema, preview_token: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type Row = Record<string, any>;
function parse(body: unknown) {
  const result = inputSchema.safeParse(body);
  if (!result.success || JSON.stringify(result.data.answers).length > 500000) throw new ClinicalFormCorrectionError(400, "INVALID_CORRECTION", "Provide the saved form, corrected answers and a verification reason of 1–1000 characters");
  return result.data;
}
async function withMemberForms<T>(memberId: string, actorId: string, work: (context: Awaited<ReturnType<typeof loadContext>>) => Promise<T>) {
  return getDb().transaction(async tx => runWithDb(tx as unknown as typeof db, async () => work(await loadContext(memberId, actorId))));
}
async function loadContext(memberId: string, actorId: string) {
  const database = getDb();
  const [actor] = await database.select().from(schema.users).where(eq(schema.users.user_id, actorId)).for("share");
  if (!actor?.active || !["central_admin", "site_data_manager", "site_research_scientist"].includes(actor.role)) throw new ClinicalFormCorrectionError(403, "FORBIDDEN", "Current user cannot correct saved questionnaires");
  if (actor.role !== "central_admin" && actor.staff_id) {
    const [profile] = await database.select().from(schema.dataAccessProfiles).where(eq(schema.dataAccessProfiles.staff_id, actor.staff_id)).for("share");
    if (profile && (!profile.can_access_pii || !profile.can_access_raw_crfs)) throw new ClinicalFormCorrectionError(403, "FORBIDDEN", "PII and raw questionnaire access are required");
  }
  const [known] = await database.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id, memberId));
  if (!known) throw new ClinicalFormCorrectionError(404, "MEMBER_NOT_FOUND", "Member not found");
  // Match the existing BHQ/member correction lock order and the ingest pathway lock.
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`form-opportunity|HHQ|${known.household_id}`},0))`);
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`woman-pathway|${known.household_id}|${memberId}`},0))`);
  const [household] = await database.select().from(schema.households).where(eq(schema.households.household_id, known.household_id)).for("update");
  const [member] = await database.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id, memberId)).for("update");
  if (!household || !member || member.household_id !== household.household_id || member.site_id !== household.site_id || member.locality_code !== household.locality_code) throw new ClinicalFormCorrectionError(409, "CONTEXT_CHANGED", "Member household context needs review");
  const areas = await database.select().from(schema.userAreaAssignments).where(eq(schema.userAreaAssignments.user_id, actorId)).for("share");
  if (actor.role !== "central_admin" && (actor.site_id !== household.site_id || !areas.some(area => area.site_id === household.site_id && area.locality_code === household.locality_code && area.role === actor.role && (!area.active_from || area.active_from <= today()) && (!area.active_to || area.active_to >= today())))) throw new ClinicalFormCorrectionError(403, "OUT_OF_SCOPE", "Questionnaire is outside the user's assigned site and villages");
  const [woman] = await database.select().from(schema.eligibleWomen).where(eq(schema.eligibleWomen.household_member_id, memberId)).for("update");
  const personIds = [...new Set([memberId, woman?.woman_id || memberId])];
  const householdPregnancies = await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.household_id, household.household_id)).for("update");
  const pregnancies = householdPregnancies.filter(row => row.household_member_id === memberId || personIds.includes(row.woman_id));
  const members = await database.select().from(schema.householdMembers).where(eq(schema.householdMembers.household_id, household.household_id)).for("update");
  const women = await database.select().from(schema.eligibleWomen).where(eq(schema.eligibleWomen.household_id, household.household_id)).for("update");
  const children = await database.select().from(schema.children).where(eq(schema.children.household_id, household.household_id)).for("update");
  const ownChildren = children.filter(child => child.site_id === household.site_id && personIds.includes(child.woman_id) && pregnancies.some(pregnancy => pregnancy.pregnancy_id === child.pregnancy_id));
  const outcomes = pregnancies.length ? await database.select().from(schema.pregnancyOutcomes).where(inArray(schema.pregnancyOutcomes.pregnancy_id, pregnancies.map(row => row.pregnancy_id))).for("update") : [];
  const tasks = await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.household_id, household.household_id)).for("update");
  const responses = await database.select().from(schema.formResponses).where(eq(schema.formResponses.household_id, household.household_id)).for("share");
  const events = responses.length ? await database.select().from(schema.domainEvents).where(and(eq(schema.domainEvents.household_id, household.household_id), inArray(schema.domainEvents.form_response_id, responses.map(form => form.form_response_id)))) : [];
  const forms = responses.filter(response => belongsToCorrectionMember(response, { household, personIds, pregnancies, children: ownChildren, tasks, events }));
  const drafts = await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.household_id, household.household_id)).for("update");
  const corrections = await database.select().from(schema.adminCorrectionEvents).where(or(
    and(eq(schema.adminCorrectionEvents.subject_type, "member"), eq(schema.adminCorrectionEvents.subject_id, memberId)),
    forms.length ? and(eq(schema.adminCorrectionEvents.subject_type, "form_response"), inArray(schema.adminCorrectionEvents.subject_id, forms.map(form => form.form_response_id))) : undefined,
  ));
  return { actor, household, member, woman, members, women, pregnancies, householdPregnancies, children: ownChildren, outcomes, tasks, responses, forms, drafts, corrections, areas, events };
}
type Context = Awaited<ReturnType<typeof loadContext>>;
function sourceForm(context: Context, responseId: string) {
  const source = context.forms.find(form => form.form_response_id === responseId);
  if (!source) throw new ClinicalFormCorrectionError(404, "FORM_NOT_FOUND", "No accepted questionnaire belongs to this member and household");
  return source;
}
export async function listMemberFilledForms(memberId: string, actorId: string) {
  return withMemberForms(memberId, actorId, async context => context.forms
    .sort((a, b) => (b.created_offline_at ?? b.created_at ?? new Date(0)).getTime() -
      (a.created_offline_at ?? a.created_at ?? new Date(0)).getTime() || a.form_response_id.localeCompare(b.form_response_id))
    .map(source => ({
      form_response_id: source.form_response_id, form_code: source.form_code, form_version: source.form_version,
      submitted_at: source.created_offline_at ?? source.synced_at ?? source.created_at,
      ...(source.form_code === "PFF" ? {
        visit_number: pffVisitNumber(source, context.tasks),
        pregnancy_id: correctionPregnancy(source, (source.answers_json ?? {}) as Row, context.pregnancies,
          context.children, context.tasks, context.events)?.pregnancy_id ?? null,
      } : {}),
    })));
}
export async function getClinicalFormCorrectionContext(memberId: string, responseId: string, actorId: string) {
  return withMemberForms(memberId, actorId, async context => {
    const source = sourceForm(context, responseId);
    const attachments = await getDb().select().from(schema.formAttachments).where(and(eq(schema.formAttachments.form_response_id, responseId), eq(schema.formAttachments.household_id, context.household.household_id), eq(schema.formAttachments.form_code, source.form_code)));
    const answers = await getEffectiveFormAnswers(source);
    return { form_response_id: source.form_response_id, form_code: source.form_code, household_id: source.household_id, form_version: source.form_version,
      definition_note: "Correction controls use the currently published questionnaire with this submission's recorded answers. Additional legacy fields remain read only.",
      definition: getClinicalCorrectionDefinition(source.form_code, answers), answers, locked_fields: clinicalCorrectionLockedFields(source.form_code, answers),
      attachments: attachments.filter(image => image.uploaded_by_user_id === source.submitted_by_user_id).map(image => ({ attachment_id: image.attachment_id, question_name: image.question_name, display_name: image.display_name,
        download_path: `/members/${encodeURIComponent(memberId)}/forms/${encodeURIComponent(responseId)}/attachments/${encodeURIComponent(image.attachment_id)}` })) };
  });
}
export async function readClinicalCorrectionImage(memberId: string, responseId: string, attachmentId: string, actorId: string) {
  return withMemberForms(memberId, actorId, async context => {
    const source = sourceForm(context, responseId);
    const [image] = await getDb().select().from(schema.formAttachments).where(and(eq(schema.formAttachments.attachment_id, attachmentId), eq(schema.formAttachments.form_response_id, responseId), eq(schema.formAttachments.household_id, context.household.household_id), eq(schema.formAttachments.form_code, source.form_code)));
    if (!image || image.uploaded_by_user_id !== source.submitted_by_user_id) throw new ClinicalFormCorrectionError(404, "IMAGE_NOT_FOUND", "Image not found for this questionnaire");
    return readDashboardAttachmentImage(image.relative_path, image.mime_type);
  });
}
function questionLabels(definition: Row, labels = new Map<string, string>()) {
  if (definition.name) labels.set(definition.name, typeof definition.title === "string" ? definition.title : definition.title?.default || definition.name);
  for (const key of ["pages", "elements", "templateElements", "items"]) for (const child of definition[key] || []) questionLabels(child, labels);
  return labels;
}
async function plan(context: Context, responseId: string, input: ReturnType<typeof parse>) {
  const source = sourceForm(context, responseId);
  if (input.form_response_id !== source.form_response_id) throw new ClinicalFormCorrectionError(409, "STALE_FORM", "Reload the selected saved questionnaire");
  const before = await getEffectiveFormAnswers(source), definition = getClinicalCorrectionDefinition(source.form_code, before);
  let answers: Row;
  try { answers = validateClinicalCorrectionAnswers(source.form_code, definition, before, input.answers); }
  catch (error) { throw new ClinicalFormCorrectionError(400, "INVALID_CORRECTION", error instanceof Error ? error.message : "Invalid corrected answer"); }
  const changedKeys = Object.keys({ ...before, ...answers }).filter(key => !same(before[key], answers[key]));
  const labels = questionLabels(definition);
  const changes = changedKeys.map(field => ({ field, label: labels.get(field) || field, old_value: before[field] ?? null, new_value: answers[field] ?? null }));
  const pregnancy = correctionPregnancy(source, before, context.pregnancies, context.children, context.tasks, context.events);
  const effective = await getEffectiveFormAnswersForResponses(context.responses);
  const schedule = planClinicalCorrectionWorkflow({ ...context, drafts: [], source, before, after: answers, pregnancy,
    effectiveResponses: context.responses.map(response => ({ ...response, answers_json: effective.get(response.form_response_id) ?? response.answers_json })), today: today() });
  const projection = planClinicalProjectionCorrection(source.form_code, before, answers, pregnancy, schedule.handledFields);
  const warnings = [...projection.reviewWarnings, ...schedule.warnings];
  if (!changes.length) warnings.push("No answers have changed.");
  let workflow: Awaited<ReturnType<typeof previewMemberWorkflowCorrection>> | undefined;
  if (source.form_code === "WQ" && changedKeys.includes("wq_pregnant") && !schedule.handledFields.includes("wq_pregnant")) {
    const latest = context.forms.filter(form => form.form_code === "WQ").sort((a, b) => (b.created_offline_at ?? b.synced_at ?? b.created_at ?? new Date(0)).getTime() - (a.created_offline_at ?? a.synced_at ?? a.created_at ?? new Date(0)).getTime() || b.form_response_id.localeCompare(a.form_response_id))[0];
    if (latest?.form_response_id !== source.form_response_id) warnings.push("Pregnancy routing can only be corrected on the latest accepted BWQ. Later interview history is preserved.");
    else {
      workflow = await previewMemberWorkflowCorrection(context.member.household_member_id, context.actor.user_id, { changes: { wq_pregnant: Number(answers.wq_pregnant) }, reason: input.reason, draft_withdrawals: input.draft_withdrawals });
      warnings.push(...workflow.warnings);
    }
  }
  const draftPlan = planCorrectionDraftWithdrawals(context.drafts, schedule.withdrawn, workflow ? [] : input.draft_withdrawals);
  warnings.push(...draftPlan.warnings);
  const ordered = Object.fromEntries(Object.entries(context).map(([key, value]) => [key, Array.isArray(value) ? [...value].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : value]));
  const preview_token = createHash("sha256").update(JSON.stringify({ context: ordered, responseId, definition, answers, reason: input.reason, draft_withdrawals: input.draft_withdrawals, workflow, projection, schedule })).digest("hex");
  return { before, answers, changedKeys, projection, workflow, schedule, pregnancy, reviewedDrafts: draftPlan.reviewedDrafts, drafts_to_withdraw: [...workflow?.drafts_to_withdraw || [], ...draftPlan.drafts_to_withdraw], preview_token, changes, warnings, can_apply: !warnings.length,
    tasks_to_create: [...workflow?.tasks_to_create || [], ...schedule.descriptors.map(task => ({ form_code: task.form_code, target_date: task.target_date })), ...schedule.restored.map(item => ({ form_code: item.descriptor.form_code, target_date: item.descriptor.target_date }))],
    tasks_to_withdraw: [...workflow?.tasks_to_withdraw || [], ...schedule.withdrawn.map(task => ({ task_id: task.task_id, form_code: task.form_code ?? task.task_type }))] };
}
export async function previewClinicalFormCorrection(memberId: string, responseId: string, actorId: string, body: unknown) {
  const input = parse(body);
  return withMemberForms(memberId, actorId, async context => {
    const { before, answers, changedKeys, projection, workflow, schedule, pregnancy, reviewedDrafts, ...preview } = await plan(context, responseId, input);
    return preview;
  });
}
export async function applyClinicalFormCorrection(memberId: string, responseId: string, actorId: string, body: unknown) {
  const input = parse(body);
  if (!input.preview_token) throw new ClinicalFormCorrectionError(400, "PREVIEW_REQUIRED", "Preview the corrected questionnaire before saving");
  return withMemberForms(memberId, actorId, async context => {
    const source = sourceForm(context, responseId), preview = await plan(context, responseId, input);
    if (preview.preview_token !== input.preview_token) throw new ClinicalFormCorrectionError(409, "STALE_PREVIEW", "Form, permissions or tasks changed. Reload and preview again");
    if (!preview.can_apply) throw new ClinicalFormCorrectionError(409, "CORRECTION_REQUIRES_REVIEW", preview.warnings.join(" "));
    if (preview.workflow) await applyMemberWorkflowCorrection(memberId, actorId, { changes: { wq_pregnant: Number(preview.answers.wq_pregnant) }, reason: input.reason, draft_withdrawals: input.draft_withdrawals, preview_token: preview.workflow.preview_token });
    const now = new Date(), ids: string[] = [], eventId = randomUUID();
    await archiveCorrectionDrafts(preview.reviewedDrafts, { actorId, reason: input.reason, eventId, now });
    const existing = await getDb().select({ at: schema.adminCorrectionEvents.corrected_at }).from(schema.adminCorrectionEvents).where(or(eq(schema.adminCorrectionEvents.subject_id, responseId), preview.pregnancy ? eq(schema.adminCorrectionEvents.subject_id, preview.pregnancy.pregnancy_id) : undefined));
    const correctedAt = new Date(Math.max(Date.now(), ...existing.map(event => event.at.getTime() + 1)));
    if (!context.woman && Object.keys(preview.schedule.womanPatch).length) {
      await getDb().insert(schema.eligibleWomen).values({ woman_id: context.member.household_member_id, household_member_id: context.member.household_member_id,
        household_id: context.household.household_id, site_id: context.household.site_id, locality_code: context.household.locality_code,
        wq_status: "completed", current_eligibility_status: "eligible", eligibility_start_date: context.household.baseline_completed_date,
        ...preview.schedule.womanPatch, sync_status: "synced", created_at: now, updated_at: now });
    }
    if (preview.schedule.newPregnancy) {
      const pregnancy = preview.schedule.newPregnancy;
      await getDb().insert(schema.pregnancies).values({ ...pregnancy, pregnancy_id: pregnancy.pregnancy_id, woman_id: pregnancy.woman_id,
        household_member_id: context.member.household_member_id, household_id: context.household.household_id,
        site_id: context.household.site_id, locality_code: context.household.locality_code,
        pregnancy_sequence: pregnancy.pregnancy_sequence, sync_status: "synced", created_at: now, updated_at: now });
    }
    if (preview.pregnancy && Object.keys(preview.schedule.pregnancyPatch).length) await getDb().update(schema.pregnancies).set({ ...preview.schedule.pregnancyPatch, updated_at: now }).where(eq(schema.pregnancies.pregnancy_id, preview.pregnancy.pregnancy_id));
    if (context.woman && Object.keys(preview.schedule.womanPatch).length) await getDb().update(schema.eligibleWomen).set({ ...preview.schedule.womanPatch, updated_at: now }).where(eq(schema.eligibleWomen.woman_id, context.woman.woman_id));
    for (const child of preview.schedule.newChildren || []) await getDb().insert(schema.children).values({ ...child, child_id: child.child_id, birth_id: randomUUID(),
      pregnancy_id: child.pregnancy_id, woman_id: child.woman_id, household_id: context.household.household_id, site_id: context.household.site_id,
      birth_rank: child.birth_rank, created_at: now, updated_at: now });
    for (const item of preview.schedule.childPatches || []) await getDb().update(schema.children).set({ ...item.patch, updated_at: now }).where(eq(schema.children.child_id, item.child_id));
    if (preview.schedule.outcomePatch) await getDb().update(schema.pregnancyOutcomes).set(preview.schedule.outcomePatch.patch).where(eq(schema.pregnancyOutcomes.pregnancy_outcome_id, preview.schedule.outcomePatch.pregnancy_outcome_id));
    for (const item of preview.schedule.memberPatches || []) await getDb().update(schema.householdMembers).set({ ...item.patch, updated_at: now }).where(eq(schema.householdMembers.household_member_id, item.member.household_member_id));
    for (const item of preview.schedule.womanPatches || []) {
      const existing = context.women.find(woman => woman.woman_id === item.womanId);
      if (existing) await getDb().update(schema.eligibleWomen).set({ ...item.patch, updated_at: now }).where(eq(schema.eligibleWomen.woman_id, item.womanId));
      else if (item.patch.current_eligibility_status === "eligible") await getDb().insert(schema.eligibleWomen).values({ woman_id: item.womanId, household_member_id: item.womanId,
        household_id: context.household.household_id, site_id: context.household.site_id, locality_code: context.household.locality_code,
        ...item.patch, wq_status: "pending", sync_status: "synced", created_at: now, updated_at: now });
    }
    if (source.form_code === "PSF") {
      const values = buildPregnancySurveillanceRecord(source, preview.answers, now);
      const { form_response_id, created_at, ...patch } = values;
      await getDb().insert(schema.pregnancySurveillanceRecords).values(values).onConflictDoUpdate({ target: schema.pregnancySurveillanceRecords.form_response_id, set: patch });
    }
    for (const task of preview.schedule.withdrawn) await getDb().update(schema.followUpTasks).set({ status: "superseded", closed_at: now, closed_reason: "clinical_form_correction", superseded_by_event_id: eventId, updated_at: now }).where(eq(schema.followUpTasks.task_id, task.task_id));
    for (const item of [...preview.schedule.restored, ...preview.schedule.taskUpdates]) {
      if (item.descriptor.task_type === "UF") continue;
      const { descriptor, task } = item;
      await getDb().update(schema.followUpTasks).set({ anchor_date: descriptor.anchor_date ?? null, window_start: descriptor.window_start ?? null,
        target_date: descriptor.target_date, deadline_date: descriptor.deadline_date ?? null, status: "planned", action_state: descriptor.action_state,
        closed_at: null, closed_reason: null, superseded_by_event_id: null, source_event_id: eventId, updated_at: now }).where(eq(schema.followUpTasks.task_id, task.task_id));
    }
    await writeTasksFromDescriptors(preview.schedule.descriptors.map(descriptor => ({ ...descriptor, source_event_id: eventId })));
    for (const field of preview.changedKeys) {
      const id = randomUUID(); ids.push(id);
      const values = { old_value: JSON.stringify(preview.before[field] ?? null), new_value: JSON.stringify(preview.answers[field] ?? null) };
      await getDb().insert(schema.adminCorrections).values({ id, entity_type: "form_response", entity_id: responseId, field, ...values, reason: input.reason, corrected_by: actorId, corrected_at: correctedAt });
      await getDb().insert(schema.adminCorrectionEvents).values({ correction_event_id: id, site_id: source.site_id, subject_type: "form_response", subject_id: responseId, field_name: field, ...values, reason_code: "clinical_form_correction", reason_text: input.reason, source_reference: `form_responses:${responseId}`, corrected_by_user_id: actorId, corrected_at: correctedAt, created_at: now });
    }
    const typedChanges: { subjectType: string; subjectId: string; previous: Row; patch: Row }[] = [];
    if (preview.pregnancy) typedChanges.push({ subjectType: "pregnancy", subjectId: preview.pregnancy.pregnancy_id, previous: preview.pregnancy, patch: preview.schedule.pregnancyPatch });
    if (context.woman) typedChanges.push({ subjectType: "eligible_woman", subjectId: context.woman.woman_id, previous: context.woman, patch: preview.schedule.womanPatch });
    for (const item of preview.schedule.childPatches || []) typedChanges.push({ subjectType: "child", subjectId: item.child_id, previous: context.children.find(child => child.child_id === item.child_id) || {}, patch: item.patch });
    if (preview.schedule.outcomePatch) typedChanges.push({ subjectType: "pregnancy_outcome", subjectId: preview.schedule.outcomePatch.pregnancy_outcome_id, previous: context.outcomes.find(row => row.pregnancy_outcome_id === preview.schedule.outcomePatch!.pregnancy_outcome_id) || {}, patch: preview.schedule.outcomePatch.patch });
    for (const item of preview.schedule.memberPatches || []) typedChanges.push({ subjectType: "member", subjectId: item.member.household_member_id, previous: item.member, patch: item.patch });
    for (const item of preview.schedule.womanPatches || []) typedChanges.push({ subjectType: "eligible_woman", subjectId: item.womanId, previous: context.women.find(woman => woman.woman_id === item.womanId) || {}, patch: item.patch });
    for (const { subjectType, subjectId, previous, patch } of typedChanges) {
      for (const [field, value] of Object.entries(patch)) {
        if (same((previous as Row)[field], value)) continue;
        const id = randomUUID(); ids.push(id);
        const values = { old_value: JSON.stringify((previous as Row)[field] ?? null), new_value: JSON.stringify(value ?? null) };
        await getDb().insert(schema.adminCorrections).values({ id, entity_type: subjectType, entity_id: subjectId, field, ...values, reason: input.reason, corrected_by: actorId, corrected_at: correctedAt });
        await getDb().insert(schema.adminCorrectionEvents).values({ correction_event_id: id, site_id: source.site_id, subject_type: subjectType, subject_id: subjectId, field_name: field, ...values,
          reason_code: "clinical_form_correction", reason_text: input.reason, source_reference: `form_responses:${responseId}`, corrected_by_user_id: actorId, corrected_at: correctedAt, created_at: now });
      }
    }
    await getDb().insert(schema.domainEvents).values({ event_id: eventId, event_type: "clinical_form_corrected", site_id: source.site_id, locality_code: source.locality_code, household_id: source.household_id, subject_type: source.subject_type, subject_id: source.subject_id, form_response_id: responseId, event_datetime: now, sync_status: "synced", apply_status: "applied", created_at: now });
    return { correction_ids: ids, created_tasks: preview.tasks_to_create.length, withdrawn_tasks: preview.tasks_to_withdraw.length,
      message: `${source.form_code === "WQ" ? "BWQ" : source.form_code} corrections saved. Original submitted answers and completed work are preserved.` };
  });
}
