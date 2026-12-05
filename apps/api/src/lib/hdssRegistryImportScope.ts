import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import type { JwtPayload } from "./jwt";

export class HdssImportScopeError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

/** Re-read the account and grants, including inside the import transaction. */
export async function getHdssImportVillages(user: JwtPayload, siteId: number, database: Pick<typeof db, "select"> = db) {
  const [actor] = await database.select().from(schema.users).where(eq(schema.users.user_id, user.sub));
  if (!actor?.active || actor.role !== user.role ||
    !["central_admin", "site_data_manager", "site_research_scientist"].includes(actor.role) ||
    (actor.role !== "central_admin" && (actor.site_id !== siteId || actor.site_id !== user.site_id))) {
    throw new HdssImportScopeError(403, "FORBIDDEN", "HDSS uploads are restricted to your current allotted site");
  }
  const [site] = await database.select().from(schema.studySites).where(eq(schema.studySites.site_id, siteId));
  if (!site) throw new HdssImportScopeError(400, "INVALID_SITE", "Select an existing study site");
  const localities = await database.select().from(schema.studyLocalities).where(eq(schema.studyLocalities.site_id, siteId));
  if (actor.role === "central_admin") return new Set(localities.map(row => row.locality_code));
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const assignments = await database.select().from(schema.userAreaAssignments).where(and(
    eq(schema.userAreaAssignments.user_id, actor.user_id), eq(schema.userAreaAssignments.site_id, siteId),
    eq(schema.userAreaAssignments.role, actor.role),
  ));
  const permitted = new Set(assignments.filter(row => (!row.active_from || row.active_from <= today) &&
    (!row.active_to || row.active_to >= today)).map(row => row.locality_code));
  return new Set(localities.filter(row => permitted.has(row.locality_code)).map(row => row.locality_code));
}
