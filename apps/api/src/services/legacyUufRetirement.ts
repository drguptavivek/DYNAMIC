import { and, eq, sql } from "drizzle-orm";
import { schema } from "../db";

const tasks = schema.followUpTasks;
function activeDraft() {
  return sql`exists (select 1 from questionnaire_drafts d where d.task_id=${tasks.task_id}
    and d.form_code='UF' and d.draft_status='active' and d.subject_id=${tasks.subject_id}
    and (d.household_id is null or d.household_id=${tasks.household_id})
    and d.site_id=${tasks.site_id} and d.locality_code=${tasks.locality_code})`;
}
function unfinishedLegacyUuf() {
  return and(eq(tasks.task_type, "UF"), sql`${tasks.completed_at} is null`,
    sql`${tasks.status} in ('open','planned','pending','due','urgent','overdue','disabled')`,
    sql`not exists (select 1 from form_responses f where f.task_id=${tasks.task_id}
      and coalesce(f.response_status,'primary')='primary')`);
}
export function resumableLegacyUufDraftCondition() {
  return and(unfinishedLegacyUuf(), activeDraft());
}
export function unusedLegacyUufCondition() {
  return and(unfinishedLegacyUuf(), sql`not (${activeDraft()})`);
}
