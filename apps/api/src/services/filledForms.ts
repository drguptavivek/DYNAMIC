import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { getDb, runWithDb } from "../lib/dbContext";
import { BhqFormCorrectionError } from "./bhqFormCorrection";
import { correctionActorScope } from "./bhqDraftCorrection";
import { pffVisitNumber, belongsToCorrectionMember, correctionPregnancy, submittedCorrectionCodes } from "./clinicalCorrectionLineage";

const codes = ["HHQ", ...submittedCorrectionCodes];
const filters = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  per_page: z.coerce.number().int().min(1).max(50).default(20),
  form_code: z.string().optional().refine(value => !value || codes.includes(value)),
  search: z.string().trim().max(200).default(""),
});

export async function listFilledForms(actorId: string, query: unknown) {
  const parsed = filters.safeParse(query);
  if (!parsed.success) throw new BhqFormCorrectionError(400, "INVALID_FILTER", "Invalid form filter or page");
  const { page, per_page, form_code, search } = parsed.data;
  return getDb().transaction(async tx => runWithDb(tx as unknown as typeof db, async () => {
    const { actor, areas } = await correctionActorScope(actorId);
    const f = schema.formResponses, m = schema.householdMembers;
    const term = "%" + search.replace(/[\\%_]/g, "\\$&") + "%";
    // Use independent sets so searching does not rescan the roster for every response.
    const p = schema.pregnancies;
    const individual = /^\d+-\d+-[a-z0-9]+-\d+-\d+$/i.test(search);
    const byPregnancy = sql`(${f.site_id}, ${f.locality_code}, ${f.household_id}, ${f.subject_id}) in (
      select ${p.site_id}, ${p.locality_code}, ${p.household_id}, ${p.pregnancy_id} from ${p}
      where lower(${p.household_member_id}) = lower(${search}) or lower(${p.woman_id}) = lower(${search}))`;
    const byParticipant = sql`(${f.site_id}, ${f.locality_code}, ${f.household_id}, ${f.subject_id}) in (
      select ${m.site_id}, ${m.locality_code}, ${m.household_id}, ${m.household_member_id} from ${m} where ${ilike(m.name, term)}
      union all
      select ${p.site_id}, ${p.locality_code}, ${p.household_id}, ${p.pregnancy_id} from ${p}
      join ${m} on ${p.household_member_id} = ${m.household_member_id} and ${p.household_id} = ${m.household_id}
      where ${ilike(m.name, term)})`;
    const byHouseholdName = sql`(${f.site_id}, ${f.locality_code}, ${f.household_id}) in (
      select ${m.site_id}, ${m.locality_code}, ${m.household_id} from ${m} where ${ilike(m.name, term)})`;
    const byName = sql`case when ${f.form_code} in ('PEF', 'PFF') then ${byParticipant} else ${byHouseholdName} end`;
    const where = and(
      actor.role === "central_admin" ? undefined : or(...areas.map(area =>
        and(eq(f.site_id, area.site_id), eq(f.locality_code, area.locality_code)))) ?? sql`false`,
      or(eq(f.response_status, "primary"), isNull(f.response_status)),
      form_code ? eq(f.form_code, form_code) : inArray(f.form_code, codes),
      !search ? undefined : individual
        ? or(ilike(f.subject_id, search), byPregnancy)
        : or(ilike(f.household_id, term), ilike(f.subject_id, term), ilike(f.form_response_id, term), byName),
    );
    const [{ total }] = await tx.select({ total: count() }).from(f).where(where);
    const meta = { page, per_page, total };
    const rows = await tx.select().from(f).where(where)
      .orderBy(desc(f.created_offline_at), desc(f.form_response_id)).limit(per_page).offset((page - 1) * per_page);
    if (!rows.length) return { data: [], meta };

    // Load lineage once per page. Never use a household-only match for a clinical form.
    const ids = [...new Set(rows.flatMap(row => row.household_id ? [row.household_id] : []))];
    const members = await tx.select().from(m).where(inArray(m.household_id, ids)).orderBy(m.member_number);
    const women = await tx.select().from(schema.eligibleWomen).where(inArray(schema.eligibleWomen.household_id, ids));
    const pregnancies = await tx.select().from(schema.pregnancies).where(inArray(schema.pregnancies.household_id, ids));
    const children = await tx.select().from(schema.children).where(inArray(schema.children.household_id, ids));
    const events = await tx.select().from(schema.domainEvents).where(inArray(schema.domainEvents.household_id, ids));
    // A PEF may have visits outside the current page or date/search filter.
    const pefIds = rows.flatMap(row => row.form_code === "PEF" && row.household_id ? [row.household_id] : []);
    const followUps = pefIds.length ? await tx.select().from(f).where(and(inArray(f.household_id, pefIds),
      eq(f.form_code, "PFF"), or(eq(f.response_status, "primary"), isNull(f.response_status))))
      .orderBy(f.created_offline_at, f.form_response_id) : [];
    const tasks = await tx.select().from(schema.followUpTasks).where(inArray(schema.followUpTasks.task_id,
      [...rows, ...followUps].flatMap(row => row.task_id ? [row.task_id] : [])));

    const resolve = (source: typeof f.$inferSelect) => {
      const { household_id, site_id, locality_code, form_response_id, form_code } = source;
      const household = { household_id, site_id, locality_code };
      const candidates = members.filter(member => member.household_id === household_id &&
        member.site_id === site_id && member.locality_code === locality_code);
      const matches = candidates.flatMap(member => {
        if (form_code === "HHQ") return [{ member, pregnancy: undefined as typeof pregnancies[number] | undefined }];
        const id = member.household_member_id;
        const woman = women.find(w => w.household_member_id === id && w.household_id === household_id);
        const personIds = [id, woman?.woman_id ?? id];
        const own = pregnancies.filter(p => p.household_id === household_id && p.site_id === site_id &&
          p.locality_code === locality_code && (p.household_member_id === id || personIds.includes(p.woman_id)));
        const kids = children.filter(c => c.household_id === household_id && c.site_id === site_id &&
          personIds.includes(c.woman_id) && own.some(p => p.pregnancy_id === c.pregnancy_id));
        if (!belongsToCorrectionMember(source, { household, personIds, pregnancies: own, children: kids, tasks, events })) return [];
        const pregnancy = ["PEF", "PFF"].includes(form_code) ? correctionPregnancy(source, (source.answers_json ?? {}) as Record<string, unknown>, own, kids, tasks, events) : undefined;
        return [{ member, pregnancy }];
      });
      const shared = form_code === "HHQ" || form_code === "HRF";
      const match = shared || matches.length === 1 ? matches[0] : undefined;
      return { ...household, form_response_id, form_code, submitted_at: source.created_offline_at ?? source.synced_at ?? source.created_at,
        household_member_id: match?.member.household_member_id ?? null, member_name: shared ? null : match?.member.name ?? null,
        pregnancy_id: match?.pregnancy?.pregnancy_id,
        visit_number: form_code === "PFF" ? pffVisitNumber(source, tasks) : null,
        enrollment_date: match?.pregnancy?.enrollment_date ?? null };
    };
    const visits = followUps.map(resolve);
    const data = rows.map(source => {
      const { pregnancy_id, ...row } = resolve(source);
      if (row.form_code !== "PEF" || !pregnancy_id || !row.household_member_id) return row;
      const pffs = visits.filter(v => v.household_member_id === row.household_member_id &&
        v.household_id === row.household_id && v.pregnancy_id === pregnancy_id)
        .map(({ form_response_id, visit_number, submitted_at }) => ({ form_response_id, visit_number, submitted_at }))
        .sort((a,b) => (a.visit_number ?? Infinity) - (b.visit_number ?? Infinity));
      return { ...row, pffs };
    });
    return { data, meta };
  }));
}
