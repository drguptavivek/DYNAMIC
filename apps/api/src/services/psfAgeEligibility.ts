import { and, desc, eq, isNull, or } from "drizzle-orm";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";
import { isPregnancySurveillanceAgeEligible } from "../../../../shared/pregnancySurveillanceRules.cjs";

export function permitsPsfAge(memberAge: unknown, wqAge?: unknown): boolean {
  return isPregnancySurveillanceAgeEligible(memberAge) && isPregnancySurveillanceAgeEligible(wqAge);
}

export async function isWomanPsfAgeEligible(womanId: string): Promise<boolean> {
  const [member] = await getDb().select({ age: schema.householdMembers.reported_age_years })
    .from(schema.householdMembers).where(eq(schema.householdMembers.household_member_id, womanId)).limit(1);
  const [response] = await getDb().select().from(schema.formResponses).where(and(
    eq(schema.formResponses.subject_id, womanId), eq(schema.formResponses.form_code, "WQ"), or(eq(schema.formResponses.response_status, "primary"), isNull(schema.formResponses.response_status))))
    .orderBy(desc(schema.formResponses.created_offline_at), desc(schema.formResponses.form_response_id)).limit(1);
  const answers = response ? await getEffectiveFormAnswers(response) : {};
  return permitsPsfAge(member?.age, answers.wq_age_last_birthday);
}
