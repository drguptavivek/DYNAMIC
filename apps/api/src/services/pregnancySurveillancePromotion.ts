import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import type { FormAnswers } from "./promotionEventBridge";
import { and, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { randomUUID } from "crypto";
import { pregnancyDetected } from "@dynamic/event-core";
import { writeTasksFromDescriptors } from "./taskWriter";
import { buildDetectedPregnancyId, nextPregnancySequence } from "@dynamic/shared-domain";
import { calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";

type FormResponseRow = typeof schema.formResponses.$inferSelect;

function integerOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

function textOrNull(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

export function buildPregnancySurveillanceRecord(
  response: FormResponseRow,
  answers: FormAnswers,
  now = new Date(),
) {
  const conflict = getPsfAnswerConflict(answers);
  if (conflict) throw new Error(conflict);
  const tracking = calculatePsfTrackingDisposition(answers);
  return {
    form_response_id: response.form_response_id,
    woman_id: textOrNull(response.subject_id ?? answers.psf_woman_id),
    household_id: textOrNull(response.household_id ?? answers.psf_household_id),
    site_id: response.site_id,
    locality_code: response.locality_code,
    interview_date: textOrNull(answers.psf_interview_date),
    woman_line_number: textOrNull(answers.psf_woman_line_number),
    woman_name: textOrNull(answers.psf_woman_name),
    husband_name: textOrNull(answers.psf_husband_name),
    displayed_address: textOrNull(answers.psf_current_address),
    address_status: integerOrNull(answers.psf_same_address_status),
    reported_new_address: textOrNull(answers.psf_new_address),
    marital_status: integerOrNull(answers.psf_current_marital_status),
    sterilization_status: integerOrNull(answers.psf_sterilization_status),
    hysterectomy_status: integerOrNull(answers.psf_hysterectomy_status),
    pregnancy_status: integerOrNull(answers.psf_pregnant_now),
    lmp_response_json: answers.psf_last_menstrual_period ?? null,
    tracking_disposition: tracking.disposition,
    stop_reason: tracking.stopReason ?? null,
    pregnancy_detected: integerOrNull(answers.psf_pregnancy_detected),
    created_at: response.created_at ?? now,
    updated_at: now,
  };
}

export async function promotePregnancySurveillance(response: FormResponseRow, answers: FormAnswers): Promise<void> {
  const now = new Date();
  const values = buildPregnancySurveillanceRecord(response, answers, now);
  const {
    form_response_id: _formResponseId,
    created_at: _createdAt,
    ...updateValues
  } = values;

  await getDb()
    .insert(schema.pregnancySurveillanceRecords)
    .values(values)
    .onConflictDoUpdate({
      target: schema.pregnancySurveillanceRecords.form_response_id,
      set: updateValues,
    });

  const womanId = values.woman_id;
  const householdId = values.household_id;
  const pregnantNow = values.pregnancy_status === 1;

  // A positive PSF pregnancy report starts the separate PEF pathway and ends
  // only the outstanding PSF series. Completed PSF responses remain history.
  if (pregnantNow && values.tracking_disposition !== "stopped" && womanId && householdId) {
    const [woman] = await getDb()
      .select()
      .from(schema.eligibleWomen)
      .where(eq(schema.eligibleWomen.woman_id, womanId))
      .limit(1);
    const priorPregnancies = await getDb()
      .select()
      .from(schema.pregnancies)
      .where(eq(schema.pregnancies.woman_id, womanId));
    const existingPregnancy = priorPregnancies.find((pregnancy) => pregnancy.pregnancy_status === "active");
    const detectedDate = values.interview_date || (response.created_offline_at ?? now).toISOString().slice(0, 10);
    let pregnancyId = existingPregnancy?.pregnancy_id;
    if (!pregnancyId) {
      pregnancyId = buildDetectedPregnancyId(womanId, response.form_response_id);
      await getDb().insert(schema.pregnancies).values({
        pregnancy_id: pregnancyId,
        woman_id: womanId,
        household_member_id: woman?.household_member_id || womanId,
        household_id: householdId,
        site_id: response.site_id,
        locality_code: response.locality_code,
        pregnancy_sequence: nextPregnancySequence(priorPregnancies.map((pregnancy) => pregnancy.pregnancy_sequence)),
        pregnancy_status: "active",
        detected_date: detectedDate,
        detection_source: "psf",
        source_event_id: response.form_response_id,
        created_at: now,
        updated_at: now,
      });
    }
    const detectedEvent = pregnancyDetected.buildEvent({
      event_id: randomUUID(),
      site_id: response.site_id,
      locality_code: response.locality_code,
      household_id: householdId,
      woman_id: womanId,
      detected_date: detectedDate,
      recorded_at: (response.created_offline_at ?? now).toISOString(),
      task_id: response.task_id,
      form_response_id: response.form_response_id,
      device_id: response.device_id || undefined,
    });
    await getDb().insert(schema.domainEvents).values({
      event_id: detectedEvent.event_id,
      event_type: detectedEvent.event_type,
      site_id: response.site_id,
      locality_code: response.locality_code,
      household_id: householdId,
      subject_type: "woman",
      subject_id: womanId,
      task_id: response.task_id,
      form_response_id: response.form_response_id,
      event_datetime: response.created_offline_at ?? now,
      created_offline_at: response.created_offline_at,
      device_id: response.device_id,
      sync_status: "synced",
      apply_status: "applied",
      created_at: now,
    });
    await writeTasksFromDescriptors(pregnancyDetected.planWorkflow({ event: detectedEvent }).map((task) =>
      task.task_type === "PEF" ? { ...task, pregnancy_id: pregnancyId } : task,
    ));
    await getDb()
      .update(schema.followUpTasks)
      .set({ status: "cancelled", closed_at: now, closed_reason: "pregnancy_detected", updated_at: now })
      .where(
        and(
          eq(schema.followUpTasks.woman_id, womanId),
          eq(schema.followUpTasks.task_type, "PSF"),
          inArray(schema.followUpTasks.status, ["planned", "pending", "due", "overdue"]),
        ),
      );
  } else if (womanId && householdId && values.tracking_disposition === "stopped") {
    // A permanent stop condition removes the woman from the pregnancy
    // surveillance pathway. Keep the WQ/HRF history intact, but close every
    // outstanding pregnancy-related task (including a future PEF) and mark
    // the eligibility projection as no longer eligible for tracking.
    await getDb()
      .update(schema.eligibleWomen)
      .set({
        tracking_status: "not_tracked",
        current_eligibility_status: "not_eligible",
        updated_at: now,
      })
      .where(eq(schema.eligibleWomen.woman_id, womanId));

    const pregnancies = await getDb().select({ pregnancy_id: schema.pregnancies.pregnancy_id })
      .from(schema.pregnancies)
      .where(and(eq(schema.pregnancies.woman_id, womanId), eq(schema.pregnancies.household_id, householdId)));
    const pregnancyIds = pregnancies.map(pregnancy => pregnancy.pregnancy_id);
    const cancelledTasks = await getDb()
      .update(schema.followUpTasks)
      .set({ status: "cancelled", closed_at: now, closed_reason: `psf_tracking_stopped:${values.stop_reason}`, updated_at: now })
      .where(
        and(
          eq(schema.followUpTasks.household_id, householdId),
          response.task_id ? ne(schema.followUpTasks.task_id, response.task_id) : undefined,
          or(
            eq(schema.followUpTasks.woman_id, womanId),
            eq(schema.followUpTasks.subject_id, womanId),
            inArray(schema.followUpTasks.pregnancy_id, pregnancyIds),
            inArray(schema.followUpTasks.subject_id, pregnancyIds),
          ),
          isNull(schema.followUpTasks.child_id),
          or(isNull(schema.followUpTasks.subject_type), notInArray(schema.followUpTasks.subject_type, ["child", "household"])),
          inArray(schema.followUpTasks.task_type, ["PSF", "PEF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF"]),
          inArray(schema.followUpTasks.status, ["open", "planned", "pending", "due", "urgent", "overdue", "in_progress", "disabled"]),
          isNull(schema.followUpTasks.completed_at),
        ),
      ).returning({ task_id: schema.followUpTasks.task_id });
    if (cancelledTasks.length) {
      await getDb().delete(schema.questionnaireDrafts).where(and(
        eq(schema.questionnaireDrafts.household_id, householdId),
        eq(schema.questionnaireDrafts.site_id, response.site_id),
        inArray(schema.questionnaireDrafts.task_id, cancelledTasks.map(task => task.task_id)),
        eq(schema.questionnaireDrafts.draft_status, "active"),
        isNull(schema.questionnaireDrafts.submitted_form_response_id),
      ));
    }
  }
}
