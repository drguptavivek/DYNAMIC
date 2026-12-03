import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";

type Row = Record<string, any>;
export const draftWithdrawalsSchema = z.array(z.object({ draft_id: z.string().min(1).max(200), review_token: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(200).optional();
export type DraftWithdrawalReview = NonNullable<z.infer<typeof draftWithdrawalsSchema>>[number];
function stable(value: any): any {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
export function correctionDraftReviewToken(draft: Row): string {
  return createHash("sha256").update(JSON.stringify(stable(draft))).digest("hex");
}
export function planCorrectionDraftWithdrawals(drafts: Row[], withdrawnTasks: Row[], reviews: DraftWithdrawalReview[] = []) {
  const warnings: string[] = [], reviewedDrafts: Row[] = [];
  const affected = drafts.filter(draft => draft.draft_status === "active" && withdrawnTasks.some(task =>
    draft.task_id && draft.task_id === task.task_id || draft.task_key && draft.task_key === task.task_key));
  const drafts_to_withdraw = affected.map(draft => ({ draft_id: draft.draft_id, form_code: draft.form_code,
    task_id: draft.task_id ?? null, user_id: draft.user_id, updated_at: draft.server_updated_at ?? draft.client_updated_at }));
  for (const draft of affected) {
    const tasks = withdrawnTasks.filter(task => draft.task_id && draft.task_id === task.task_id || draft.task_key && draft.task_key === task.task_key);
    const task = tasks[0];
    if (tasks.length !== 1 || !draft.user_id || draft.submitted_form_response_id || draft.household_id !== task.household_id ||
      draft.site_id !== task.site_id || draft.locality_code !== task.locality_code || draft.form_code !== (task.form_code ?? task.task_type) ||
      draft.subject_id && ![task.subject_id, task.woman_id, task.pregnancy_id].filter(Boolean).includes(draft.subject_id) ||
      draft.task_id && draft.task_id !== task.task_id || draft.task_key && draft.task_key !== task.task_key) {
      warnings.push(`Draft ${draft.draft_id} has conflicting task or person identity. Review its linkage before correcting the pathway.`);
      continue;
    }
    const selected = reviews.filter(review => review.draft_id === draft.draft_id);
    if (selected.length === 1 && selected[0].review_token === correctionDraftReviewToken(draft)) reviewedDrafts.push(draft);
    else warnings.push(`An active saved draft exists on work that would be withdrawn. Review draft ${draft.draft_id} and confirm its withdrawal before saving this correction.`);
  }
  if (reviews.some(review => !affected.some(draft => draft.draft_id === review.draft_id)) || new Set(reviews.map(review => review.draft_id)).size !== reviews.length) {
    warnings.push("The reviewed draft selection no longer matches the affected tasks. Preview and review the current drafts again.");
  }
  return { drafts_to_withdraw, warnings, reviewedDrafts };
}
export async function archiveCorrectionDrafts(drafts: Row[], context: { actorId: string; reason: string; eventId: string; now: Date }) {
  for (const draft of drafts) {
    const now = new Date(Math.max(context.now.getTime(), ...[draft.client_updated_at, draft.server_updated_at].map(value => new Date(value ?? 0).getTime() + 1)));
    const id = randomUUID();
    const completion = { ...(draft.completion_state || {}), admin_workflow_withdrawal: { correction_event_id: id, event_id: context.eventId, actor_id: context.actorId, reason: context.reason, withdrawn_at: now.toISOString() } };
    await getDb().update(schema.questionnaireDrafts).set({ draft_status: "superseded", client_updated_at: now, server_updated_at: now, completion_state: completion })
      .where(eq(schema.questionnaireDrafts.draft_id, draft.draft_id));
    await getDb().insert(schema.adminCorrections).values({ id, entity_type: "questionnaire_draft", entity_id: draft.draft_id,
      field: "draft_status", old_value: "active", new_value: "superseded", reason: context.reason, corrected_by: context.actorId, corrected_at: now });
    await getDb().insert(schema.adminCorrectionEvents).values({ correction_event_id: id, site_id: draft.site_id,
      subject_type: "questionnaire_draft", subject_id: draft.draft_id, field_name: "draft_status", old_value: "active", new_value: "superseded",
      reason_code: "correction_draft_withdrawal", reason_text: context.reason, source_reference: `domain_events:${context.eventId}`,
      corrected_by_user_id: context.actorId, corrected_at: now, created_at: now });
  }
}
