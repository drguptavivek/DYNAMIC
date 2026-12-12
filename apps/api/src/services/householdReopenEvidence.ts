import { and, eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";

/** A stored UI flag alone cannot authorize a new baseline opportunity. */
export async function householdReopenEvidence(household: typeof schema.households.$inferSelect) {
  const marker = (household.household_characteristics as Record<string, any> | null)?.admin_bhq_reopen;
  if (!marker?.correction_event_id || !Array.isArray(marker.source_response_ids) || !marker.task_id || !marker.task_key) return null;
  const [audit] = await getDb().select().from(schema.adminCorrectionEvents).where(and(
    eq(schema.adminCorrectionEvents.correction_event_id, marker.correction_event_id), eq(schema.adminCorrectionEvents.subject_type, "household"),
    eq(schema.adminCorrectionEvents.subject_id, household.household_id), eq(schema.adminCorrectionEvents.reason_code, "household_enrollment_reopened"),
    eq(schema.adminCorrectionEvents.site_id, household.site_id),
  )).limit(1);
  if (!audit || audit.source_reference !== `follow_up_tasks:${marker.task_id}`) return null;
  try { if (!isDeepStrictEqual(JSON.parse(audit.new_value || "null"), marker)) return null; } catch { return null; }
  return marker;
}
