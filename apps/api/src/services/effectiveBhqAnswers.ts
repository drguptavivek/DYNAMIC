import { and, eq, inArray, or } from "drizzle-orm";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";

export type BhqAnswerSource = {
  form_response_id: string;
  form_code: string;
  household_id?: string | null;
  answers_json: unknown;
  prefill_snapshot_json?: unknown;
};
type Correction = Pick<typeof schema.adminCorrectionEvents.$inferSelect,
  "correction_event_id" | "subject_type" | "subject_id" | "field_name" | "new_value" | "reason_code" | "source_reference" | "corrected_at">;

function object(value: unknown): Record<string, any> {
  if (typeof value === "string") value = JSON.parse(value);
  return value && typeof value === "object" && !Array.isArray(value) ? JSON.parse(JSON.stringify(value)) : {};
}

function memberId(source: BhqAnswerSource, member: Record<string, any>): string | undefined {
  if (typeof member.member_individual_id === "string" && member.member_individual_id &&
    (!source.household_id || member.member_individual_id.startsWith(`${source.household_id}-`))) return member.member_individual_id;
  const line = String(member.member_line_number ?? "");
  return source.household_id && /^\d+$/.test(line) ? `${source.household_id}-${line.padStart(2, "0")}` : undefined;
}

const memberFields: Record<string, string> = {
  sex: "member_sex", reported_age_years: "member_age_years", marital_status: "member_marital_status",
};

/** Administrative view only: never replace immutable finalized evidence on devices. */
export function applyBhqAnswerCorrections(source: BhqAnswerSource, corrections: readonly Correction[]): Record<string, any> {
  const answers = { ...object(source.prefill_snapshot_json), ...object(source.answers_json) };
  if (source.form_code !== "HHQ") return answers;
  let rosterChanged = false;
  const ordered = [...corrections].sort((a, b) => new Date(a.corrected_at).getTime() - new Date(b.corrected_at).getTime() || a.correction_event_id.localeCompare(b.correction_event_id));
  for (const correction of ordered) {
    if (correction.subject_type === "form_response" && correction.subject_id === source.form_response_id &&
      correction.reason_code === "bhq_form_correction" && correction.source_reference === `form_responses:${source.form_response_id}` &&
      /^hhq_[a-z0-9_]+$/.test(correction.field_name)) {
      answers[correction.field_name] = correction.new_value === null ? null : JSON.parse(correction.new_value);
      if (correction.field_name === "hhq_household_members") rosterChanged = true;
    } else if (correction.subject_type === "member" && correction.reason_code === "member_workflow_correction" && memberFields[correction.field_name]) {
      const rows = answers.hhq_household_members;
      const member = Array.isArray(rows) ? rows.find(row => row && memberId(source, row) === correction.subject_id) : undefined;
      if (member && correction.new_value !== null) {
        const value = Number(correction.new_value);
        if (Number.isFinite(value)) { member[memberFields[correction.field_name]] = value; rosterChanged = true; }
      }
    }
  }
  if (rosterChanged && Array.isArray(answers.hhq_household_members)) {
    for (const member of answers.hhq_household_members) {
      if (!member || typeof member !== "object" || Array.isArray(member)) continue;
      const age = Number(member.member_age_years), marital = Number(member.member_marital_status);
      member.member_woman_questionnaire_eligible = Number(member.member_sex) === 2 && age >= 18 && age <= 49 && marital > 0 && marital !== 7 ? 1 : 2;
    }
    answers.hhq_total_household_members = answers.hhq_household_members.length;
    answers.hhq_total_eligible_women = answers.hhq_household_members.filter((member: Record<string, any>) => member?.member_woman_questionnaire_eligible === 1).length;
  }
  if (answers.hhq_contact_mobile_numbers === undefined && typeof answers.hhq_contact_mobile === "string") {
    answers.hhq_contact_mobile_numbers = answers.hhq_contact_mobile.split(/[,;]/).map((value: string) => value.trim()).filter(Boolean).map((mobile_number: string) => ({ mobile_number }));
  }
  return answers;
}

export async function getEffectiveBhqAnswersForResponses(sources: readonly BhqAnswerSource[]): Promise<Map<string, Record<string, any>>> {
  const bhq = sources.filter(source => source.form_code === "HHQ");
  const values = new Map<string, Record<string, any>>();
  if (!bhq.length) return values;
  const memberIds = [...new Set(bhq.flatMap(source => {
    const rows = applyBhqAnswerCorrections(source, []).hhq_household_members;
    return Array.isArray(rows) ? rows.flatMap(row => row && memberId(source, row) ? [memberId(source, row)!] : []) : [];
  }))];
  const responseCondition = and(eq(schema.adminCorrectionEvents.subject_type, "form_response"),
    inArray(schema.adminCorrectionEvents.subject_id, bhq.map(source => source.form_response_id)),
    eq(schema.adminCorrectionEvents.reason_code, "bhq_form_correction"));
  const memberCondition = memberIds.length ? and(eq(schema.adminCorrectionEvents.subject_type, "member"),
    inArray(schema.adminCorrectionEvents.subject_id, memberIds), eq(schema.adminCorrectionEvents.reason_code, "member_workflow_correction"),
    inArray(schema.adminCorrectionEvents.field_name, Object.keys(memberFields))) : undefined;
  const corrections = await getDb().select().from(schema.adminCorrectionEvents).where(or(responseCondition, memberCondition));
  for (const source of bhq) values.set(source.form_response_id, applyBhqAnswerCorrections(source, corrections));
  return values;
}

export async function getEffectiveBhqAnswers(source: BhqAnswerSource): Promise<Record<string, any>> {
  if (source.form_code !== "HHQ") return applyBhqAnswerCorrections(source, []);
  return (await getEffectiveBhqAnswersForResponses([source])).get(source.form_response_id)!;
}
