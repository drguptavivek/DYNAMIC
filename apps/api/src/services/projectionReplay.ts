import { householdReopenEvidence } from "./householdReopenEvidence";
import { getHhqDwellingExclusion } from "../../../../shared/householdDwellingOutcome.cjs";
import {
  promoteFormSubmission,
  reduceHouseholdProjectionEvents,
  reducePregnancyProjectionEvents,
  type DomainEventEnvelope,
} from "@dynamic/event-core";
import { and, eq, inArray } from "drizzle-orm";
import { buildDetectedPregnancyId } from "@dynamic/shared-domain";
import { isWomanTerminated } from "./taskWriter";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import { getEffectiveBhqAnswers } from "./effectiveBhqAnswers";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";
import {
  toHhqProjectionEvent,
  type FormAnswers,
} from "./promotionEventBridge";

export interface ProjectionReplayResult {
  rebuilt: number;
  skipped: number;
}

type DomainEventRow = typeof schema.domainEvents.$inferSelect;
type PregnancyRow = typeof schema.pregnancies.$inferSelect;
type PregnancyPatch = Partial<Pick<PregnancyRow, "enrollment_date" | "pregnancy_status" | "detected_date" | "outcome_recorded_date" | "edd_date">>;
const pregnancyCorrectionFields = ["enrollment_date", "pregnancy_status", "detected_date", "outcome_recorded_date", "edd_date"];

/** Replay typed correction evidence, never mutable response contents or an arbitrary audit field. */
async function pregnancyCorrectionPatch(pregnancy: PregnancyRow, events: DomainEventRow[]): Promise<PregnancyPatch> {
  const corrections = await getDb().select().from(schema.adminCorrectionEvents).where(and(
    eq(schema.adminCorrectionEvents.subject_type, "pregnancy"),
    eq(schema.adminCorrectionEvents.subject_id, pregnancy.pregnancy_id),
    eq(schema.adminCorrectionEvents.reason_code, "clinical_form_correction"),
    inArray(schema.adminCorrectionEvents.field_name, pregnancyCorrectionFields),
  ));
  const patch: PregnancyPatch = {};
  const correctionTimes = new Map<string, number>();
  const acceptedSources = new Map<string, string | null>();
  const ordered = [...corrections].sort((a, b) => new Date(a.corrected_at).getTime() - new Date(b.corrected_at).getTime() || a.correction_event_id.localeCompare(b.correction_event_id));
  for (const correction of ordered) {
    if (correction.site_id !== pregnancy.site_id || !Number.isFinite(new Date(correction.corrected_at).getTime())) continue;
    const match = /^form_responses:(.+)$/.exec(correction.source_reference ?? "");
    if (!match) continue;
    const responseId = match[1];
    if (!acceptedSources.has(responseId)) {
      const [source] = await getDb().select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, responseId)).limit(1);
      let accepted = false;
      if (source && ["WQ", "PSF", "PEF", "PFF", "POF", "UF"].includes(source.form_code) && (source.response_status ?? "primary") === "primary" &&
        source.site_id === pregnancy.site_id && source.locality_code === pregnancy.locality_code && source.household_id === pregnancy.household_id) {
        const answers = source.answers_json as Record<string, unknown> | null;
        const explicitId = answers?.[`${source.form_code.toLowerCase()}_pregnancy_id`];
        const personMatches = source.subject_id !== null && [pregnancy.woman_id, pregnancy.household_member_id].includes(source.subject_id);
        const appliedEvent = events.some(event => event.form_response_id === responseId && (event.apply_status ?? "applied") === "applied");
        accepted = source.subject_type === "pregnancy" && source.subject_id === pregnancy.pregnancy_id ||
          personMatches && (explicitId === pregnancy.pregnancy_id || appliedEvent || ["WQ", "PSF"].includes(source.form_code) &&
            buildDetectedPregnancyId(pregnancy.woman_id, responseId) === pregnancy.pregnancy_id);
        if (!accepted && source.task_id && (personMatches || source.subject_id === pregnancy.pregnancy_id)) {
          const [task] = await getDb().select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, source.task_id)).limit(1);
          accepted = !!task && task.site_id === pregnancy.site_id && task.locality_code === pregnancy.locality_code && task.household_id === pregnancy.household_id &&
            (task.pregnancy_id === pregnancy.pregnancy_id || task.subject_type === "pregnancy" && task.subject_id === pregnancy.pregnancy_id);
        }
        if (explicitId && explicitId !== pregnancy.pregnancy_id) accepted = false;
      }
      acceptedSources.set(responseId, accepted ? source!.form_code : null);
    }
    const sourceForm = acceptedSources.get(responseId);
    const permittedFields: Record<string, string[]> = { WQ: ["detected_date", "pregnancy_status"], PSF: ["detected_date", "pregnancy_status"],
      PEF: ["enrollment_date", "pregnancy_status"], PFF: ["outcome_recorded_date", "pregnancy_status"],
      POF: ["outcome_recorded_date", "pregnancy_status"], UF: ["edd_date"] };
    if (!sourceForm || !permittedFields[sourceForm]?.includes(correction.field_name)) continue;
    let value: unknown;
    try { value = correction.new_value === null ? null : JSON.parse(correction.new_value); } catch { continue; }
    if (correction.field_name === "pregnancy_status") {
      if (["active", "enrolled", "closed"].includes(value as string)) {
        patch.pregnancy_status = value as string;
        correctionTimes.set(correction.field_name, new Date(correction.corrected_at).getTime());
      }
    } else if (["enrollment_date", "detected_date", "outcome_recorded_date", "edd_date"].includes(correction.field_name)) {
      if (value === null || typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value) {
        patch[correction.field_name as "enrollment_date" | "detected_date" | "outcome_recorded_date" | "edd_date"] = value as string | null;
        correctionTimes.set(correction.field_name, new Date(correction.corrected_at).getTime());
      }
    }
  }
  if (!correctionTimes.size) return patch;
  // A later accepted visit can close the corrected pregnancy; historical corrections must not reopen it.
  const firstCorrection = Math.min(...correctionTimes.values());
  const acceptedAt = (event: DomainEventRow) => new Date(event.created_at ?? event.event_datetime).getTime();
  for (const event of [...events].sort((a, b) => acceptedAt(a) - acceptedAt(b) || a.event_id.localeCompare(b.event_id))) {
    if ((event.apply_status ?? "applied") !== "applied" || !event.form_response_id || acceptedAt(event) <= firstCorrection) continue;
    const [source] = await getDb().select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, event.form_response_id)).limit(1);
    if (!source || (source.response_status ?? "primary") !== "primary" || source.site_id !== pregnancy.site_id ||
      source.locality_code !== pregnancy.locality_code || source.household_id !== pregnancy.household_id) continue;
    const answers = await getEffectiveFormAnswers(source);
    let status: string | undefined, outcome: unknown, enrollment: unknown;
    if (event.event_type === "pregnancy_enrolled" && source.form_code === "PEF") {
      status = "enrolled";
      enrollment = answers.pef_enrollment_date;
    }
    else if (event.event_type === "pregnancy_followup_completed" && source.form_code === "PFF") {
      if (Number(answers.pff_pregnancy_status) === 3 || Number(answers.pff_vital_migration_status_woman) === 2) status = "closed";
      else if (Number(answers.pff_pregnancy_status) === 2) outcome = answers.pff_visit_date;
    } else if (event.event_type === "pregnancy_outcome_recorded" && source.form_code === "POF") {
      status = "closed";
      outcome = answers.pof_delivery_date;
    }
    if (status && acceptedAt(event) > (correctionTimes.get("pregnancy_status") ?? firstCorrection)) patch.pregnancy_status = status;
    if (typeof enrollment === "string" && /^\d{4}-\d{2}-\d{2}$/.test(enrollment) && Number.isFinite(Date.parse(enrollment)) &&
      new Date(enrollment).toISOString().slice(0, 10) === enrollment && acceptedAt(event) > (correctionTimes.get("enrollment_date") ?? firstCorrection)) patch.enrollment_date = enrollment;
    if (typeof outcome === "string" && /^\d{4}-\d{2}-\d{2}$/.test(outcome) && Number.isFinite(Date.parse(outcome)) &&
      new Date(outcome).toISOString().slice(0, 10) === outcome && acceptedAt(event) > (correctionTimes.get("outcome_recorded_date") ?? firstCorrection)) patch.outcome_recorded_date = outcome;
  }
  // UF normally updates EDD without emitting a pregnancy domain event. A later
  // accepted scan must therefore supersede an older EDD correction explicitly.
  const eddCorrectionTime = correctionTimes.get("edd_date");
  if (eddCorrectionTime !== undefined) {
    const scans = await getDb().select().from(schema.formResponses).where(and(
      eq(schema.formResponses.form_code, "UF"), eq(schema.formResponses.site_id, pregnancy.site_id),
      eq(schema.formResponses.locality_code, pregnancy.locality_code), eq(schema.formResponses.household_id, pregnancy.household_id),
    ));
    const scanAcceptedAt = (source: typeof schema.formResponses.$inferSelect) => source.created_at == null ? NaN : new Date(source.created_at).getTime();
    const orderedScans = [...scans].sort((a, b) => scanAcceptedAt(a) - scanAcceptedAt(b) || a.form_response_id.localeCompare(b.form_response_id));
    for (const source of orderedScans) {
      const acceptedTime = scanAcceptedAt(source);
      if ((source.response_status ?? "primary") !== "primary" || !Number.isFinite(acceptedTime) || acceptedTime <= eddCorrectionTime) continue;
      const answers = await getEffectiveFormAnswers(source);
      if (Object.prototype.hasOwnProperty.call(answers, "uf_ultrasound_reports")) continue;
      const explicit = answers.uf_pregnancy_id;
      if (explicit && explicit !== pregnancy.pregnancy_id) continue;
      let matches = source.subject_type === "pregnancy" && source.subject_id === pregnancy.pregnancy_id;
      const personMatches = source.subject_id !== null && [pregnancy.woman_id, pregnancy.household_member_id].includes(source.subject_id);
      if (personMatches && explicit === pregnancy.pregnancy_id) matches = true;
      if (!matches && personMatches && source.task_id) {
        const [task] = await getDb().select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, source.task_id)).limit(1);
        matches = !!task && task.site_id === pregnancy.site_id && task.locality_code === pregnancy.locality_code && task.household_id === pregnancy.household_id &&
          (task.pregnancy_id === pregnancy.pregnancy_id || task.subject_type === "pregnancy" && task.subject_id === pregnancy.pregnancy_id);
      }
      const edd = Object.prototype.hasOwnProperty.call(answers, "uf_edd_by_ultrasound") ? answers.uf_edd_by_ultrasound : answers.uf_edd;
      if (matches && typeof edd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(edd) &&
        Number.isFinite(Date.parse(edd)) && new Date(edd).toISOString().slice(0, 10) === edd) patch.edd_date = edd;
    }
  }
  return patch;
}

export async function rebuildHhqHouseholdProjection(householdId: string): Promise<ProjectionReplayResult> {
  const events = await getDb()
    .select()
    .from(schema.domainEvents)
    .where(
      and(
        eq(schema.domainEvents.household_id, householdId),
        eq(schema.domainEvents.event_type, "household_baseline_confirmed"),
      ),
    );

  if (events.length === 0) {
    return { rebuilt: 0, skipped: 1 };
  }

  const [household] = await getDb().select().from(schema.households).where(eq(schema.households.household_id, householdId)).limit(1);
  const reopen = household ? await householdReopenEvidence(household) : null;
  const envelopes: DomainEventEnvelope[] = [];
  const exclusionsByResponse = new Map<string, ReturnType<typeof getHhqDwellingExclusion>>();
  const refusalByResponse = new Map<string, FormAnswers>();
  for (const event of events) {
    if (!event.form_response_id) {
      continue;
    }

    const [response] = await getDb()
      .select()
      .from(schema.formResponses)
      .where(eq(schema.formResponses.form_response_id, event.form_response_id))
      .limit(1);
    if (!response) {
      continue;
    }

    if (reopen?.source_response_ids.includes(response.form_response_id) && response.response_status === "superseded_revisit") continue;
    const effectiveAnswers = await getEffectiveBhqAnswers(response);
    exclusionsByResponse.set(response.form_response_id, getHhqDwellingExclusion(effectiveAnswers));
    if (Number(effectiveAnswers.hhq_consent_study_provide_pis_explain_study_adult_member) === 2 || Number(effectiveAnswers.hhq_result_interview) === 6) {
      refusalByResponse.set(response.form_response_id, effectiveAnswers);
    }
    envelopes.push(toHhqProjectionEvent(event, { ...response, answers_json: effectiveAnswers }));
  }

  const projection = reduceHouseholdProjectionEvents(envelopes);
  if (!projection) {
    return { rebuilt: 0, skipped: 1 };
  }

  const exclusion = exclusionsByResponse.get(projection.source_response_id || "");
  const refusal = refusalByResponse.get(projection.source_response_id || "");
  await getDb()
    .update(schema.households)
    .set({
      site_id: projection.site_id,
      locality_code: projection.locality_code,
      structure_map_id: projection.structure_map_id || undefined,
      household_number: projection.household_number || undefined,
      baseline_enrollment_status: refusal ? "not_enrolled" : projection.enrollment_status,
      ...(projection.enrollment_status === "not_enrolled" || refusal ? { cohort_status: "excluded",
        closed_reason: exclusion?.reason_text ?? exclusion?.reason ?? (refusal ? "consent_refused" : undefined),
        result_interview: exclusion?.outcome ?? (refusal ? refusal.hhq_result_interview : undefined),
        ...(refusal ? { consent_status: "No" } : {}) } : {}),
      baseline_completed_date: projection.baseline_date || undefined,
      updated_at: new Date(),
    })
    .where(eq(schema.households.household_id, projection.household_id));

  return { rebuilt: 1, skipped: 0 };
}

export async function rebuildPregnancyProjection(
  pregnancyId: string,
): Promise<ProjectionReplayResult> {
  const events = await getDb()
    .select()
    .from(schema.domainEvents)
    .where(
      and(
        eq(schema.domainEvents.subject_type, "pregnancy"),
        eq(schema.domainEvents.subject_id, pregnancyId),
        inArray(schema.domainEvents.event_type, ["pregnancy_enrolled", "pregnancy_followup_completed", "pregnancy_outcome_recorded"]),
      ),
    );

  const [pregnancy] = await getDb()
    .select()
    .from(schema.pregnancies)
    .where(eq(schema.pregnancies.pregnancy_id, pregnancyId))
    .limit(1);
  if (!pregnancy) {
    return { rebuilt: 0, skipped: 1 };
  }

  const envelopes: DomainEventEnvelope[] = [];
  for (const event of events) {
    const envelope = await toStoredPregnancyProjectionEvent(event, pregnancy);
    if (envelope) {
      envelopes.push(envelope);
    }
  }

  const projection = reducePregnancyProjectionEvents(envelopes);
  const correctionPatch = await pregnancyCorrectionPatch(pregnancy, events);
  if (!projection && Object.keys(correctionPatch).length === 0) {
    return { rebuilt: 0, skipped: 1 };
  }

  await getDb()
    .update(schema.pregnancies)
    .set({
      ...(projection ? { enrollment_date: projection.enrollment_date || undefined,
        pregnancy_status: projection.pregnancy_status, source_event_id: projection.source_event_id } : {}),
      ...correctionPatch,
      ...(await isWomanTerminated(pregnancy.woman_id) ? { pregnancy_status: "closed" } : {}),
      updated_at: new Date(),
    })
    .where(eq(schema.pregnancies.pregnancy_id, pregnancy.pregnancy_id));

  return { rebuilt: 1, skipped: 0 };
}

export async function rebuildHouseholdProjections(
  householdId: string,
): Promise<ProjectionReplayResult> {
  const householdResult = await rebuildHhqHouseholdProjection(householdId);
  const pregnancies = await getDb()
    .select({ pregnancy_id: schema.pregnancies.pregnancy_id })
    .from(schema.pregnancies)
    .where(eq(schema.pregnancies.household_id, householdId));

  let rebuilt = householdResult.rebuilt;
  let skipped = householdResult.skipped;
  for (const pregnancy of pregnancies) {
    const result = await rebuildPregnancyProjection(pregnancy.pregnancy_id);
    rebuilt += result.rebuilt;
    skipped += result.skipped;
  }

  return { rebuilt, skipped };
}

export async function rebuildAllProjectionRows(): Promise<ProjectionReplayResult> {
  const householdEvents = await getDb()
    .selectDistinct({ household_id: schema.domainEvents.household_id })
    .from(schema.domainEvents)
    .where(eq(schema.domainEvents.event_type, "household_baseline_confirmed"));
  const pregnancyEvents = await getDb()
    .selectDistinct({ pregnancy_id: schema.domainEvents.subject_id })
    .from(schema.domainEvents)
    .where(eq(schema.domainEvents.event_type, "pregnancy_enrolled"));
  const pregnancyCorrections = await getDb().selectDistinct({ pregnancy_id: schema.adminCorrectionEvents.subject_id })
    .from(schema.adminCorrectionEvents).where(and(eq(schema.adminCorrectionEvents.subject_type, "pregnancy"),
      eq(schema.adminCorrectionEvents.reason_code, "clinical_form_correction"),
      inArray(schema.adminCorrectionEvents.field_name, pregnancyCorrectionFields)));

  let rebuilt = 0;
  let skipped = 0;
  for (const event of householdEvents) {
    if (!event.household_id) {
      skipped++;
      continue;
    }
    const result = await rebuildHhqHouseholdProjection(event.household_id);
    rebuilt += result.rebuilt;
    skipped += result.skipped;
  }

  for (const event of new Map([...pregnancyEvents, ...pregnancyCorrections].map(event => [event.pregnancy_id, event])).values()) {
    if (!event.pregnancy_id) {
      skipped++;
      continue;
    }
    const result = await rebuildPregnancyProjection(event.pregnancy_id);
    rebuilt += result.rebuilt;
    skipped += result.skipped;
  }

  return { rebuilt, skipped };
}

async function toStoredPregnancyProjectionEvent(
  event: DomainEventRow,
  pregnancy: typeof schema.pregnancies.$inferSelect,
): Promise<DomainEventEnvelope | null> {
  if (!event.form_response_id) {
    return null;
  }

  const [response] = await getDb()
    .select()
    .from(schema.formResponses)
    .where(eq(schema.formResponses.form_response_id, event.form_response_id))
    .limit(1);
  if (!response) {
    return null;
  }

  const promotion = promoteFormSubmission({
    form_code: response.form_code,
    event_id: event.event_id,
    site_id: pregnancy.site_id,
    locality_code: pregnancy.locality_code,
    household_id: pregnancy.household_id,
    subject_id: response.subject_id,
    answers_json: ((event.apply_status ?? "applied") === "applied" && (response.response_status ?? "primary") === "primary"
      ? await getEffectiveFormAnswers(response) : response.answers_json || {}) as FormAnswers,
    recorded_at: (event.event_datetime ?? event.created_at ?? new Date()).toISOString(),
    task_id: response.task_id,
    form_response_id: response.form_response_id,
    device_id: response.device_id,
    apply_status: (event.apply_status || "applied") as DomainEventEnvelope["apply_status"],
    context: {
      pregnancy_id: pregnancy.pregnancy_id,
      woman_id: pregnancy.woman_id,
      household_member_id: pregnancy.household_member_id,
    },
  });
  return (promotion?.event as DomainEventEnvelope | undefined) ?? null;
}
