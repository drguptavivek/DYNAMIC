import { and, eq, inArray, or } from "drizzle-orm";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import { applyBhqAnswerCorrections, getEffectiveBhqAnswersForResponses, type BhqAnswerSource } from "./effectiveBhqAnswers";

export type FormAnswerSource = BhqAnswerSource;
type Correction = Pick<typeof schema.adminCorrectionEvents.$inferSelect,
  "correction_event_id" | "subject_type" | "subject_id" | "field_name" | "new_value" | "reason_code" | "source_reference" | "corrected_at">;
const prefixes: Record<string, string> = Object.fromEntries(
  ["WQ", "HRF", "PEF", "PFF", "UF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"].map(code => [code, `${code.toLowerCase()}_`]),
);

/** Effective administrative values; the finalized response remains immutable. */
export function applyFormAnswerCorrections(source: FormAnswerSource, corrections: readonly Correction[]): Record<string, any> {
  if (source.form_code === "HHQ") return applyBhqAnswerCorrections(source, corrections);
  const answers = applyBhqAnswerCorrections(source, []), prefix = prefixes[source.form_code];
  if (!prefix) return answers;
  const reference = `form_responses:${source.form_response_id}`;
  const ordered = [...corrections].sort((a, b) => new Date(a.corrected_at).getTime() - new Date(b.corrected_at).getTime() || a.correction_event_id.localeCompare(b.correction_event_id));
  for (const correction of ordered) {
    if (correction.source_reference !== reference) continue;
    if (correction.subject_type === "form_response" && correction.subject_id === source.form_response_id &&
      correction.reason_code === "clinical_form_correction" && (correction.field_name.startsWith(prefix) || source.form_code === "BAF" && correction.field_name === "baf") && /^[a-z][a-z0-9_]*$/.test(correction.field_name)) {
      answers[correction.field_name] = correction.new_value === null ? null : JSON.parse(correction.new_value);
    } else if (source.form_code === "WQ" && correction.subject_type === "member" &&
      correction.reason_code === "member_workflow_correction" && correction.field_name === "wq_pregnant" && correction.new_value !== null) {
      const value = Number(correction.new_value);
      if ([1, 2, 98].includes(value)) answers.wq_pregnant = value;
    }
  }
  return answers;
}

export async function getEffectiveFormAnswersForResponses(sources: readonly FormAnswerSource[]): Promise<Map<string, Record<string, any>>> {
  const values = await getEffectiveBhqAnswersForResponses(sources);
  const clinical = sources.filter(source => prefixes[source.form_code]);
  if (!clinical.length) return values;
  const responseIds = clinical.map(source => source.form_response_id);
  const bwqReferences = clinical.filter(source => source.form_code === "WQ").map(source => `form_responses:${source.form_response_id}`);
  const corrections = await getDb().select().from(schema.adminCorrectionEvents).where(or(
    and(eq(schema.adminCorrectionEvents.subject_type, "form_response"), inArray(schema.adminCorrectionEvents.subject_id, responseIds),
      eq(schema.adminCorrectionEvents.reason_code, "clinical_form_correction")),
    bwqReferences.length ? and(eq(schema.adminCorrectionEvents.subject_type, "member"),
      inArray(schema.adminCorrectionEvents.source_reference, bwqReferences), eq(schema.adminCorrectionEvents.reason_code, "member_workflow_correction"),
      eq(schema.adminCorrectionEvents.field_name, "wq_pregnant")) : undefined,
  ));
  for (const source of clinical) values.set(source.form_response_id, applyFormAnswerCorrections(source, corrections));
  return values;
}

export async function getEffectiveFormAnswers(source: FormAnswerSource): Promise<Record<string, any>> {
  return (await getEffectiveFormAnswersForResponses([source])).get(source.form_response_id) ?? applyFormAnswerCorrections(source, []);
}
