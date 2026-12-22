import { Router, Request, Response } from "express";
import { sql, SQL } from "drizzle-orm";
import { db } from "../db";
import { requireAuth } from "../middleware/auth";
import { DashboardImageError, readDashboardAttachmentImage } from "../lib/dashboardAttachmentImage";
import { sendError, sendSuccess } from "../lib/errors";

type ImageManagerKind = "ultrasound" | "anc";
type ImageManagerActor = { sub: string; site_id: number | null; role?: "central_admin" | "site_research_scientist" };
const validId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\x00-\x1f/\\]/.test(value);

export function ufManagerPagination(query: Record<string, unknown>) {
  const parse = (value: unknown, fallback: number, maximum: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > maximum) throw new Error("INVALID_PAGINATION");
    return Number(value);
  };
  const page = parse(query.page, 1, 1000000);
  const page_size = parse(query.page_size, 20, 100);
  const tab = query.tab === undefined ? "pending" : query.tab;
  if (tab !== "pending" && tab !== "marked") throw new Error("INVALID_TAB");
  return { page, page_size, offset: (page - 1) * page_size, tab };
}

export function ufManagerFilters(query: Record<string, unknown>) {
  const text = (key: string, maximum: number) => {
    const value = query[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || value.trim().length > maximum || /[\x00-\x1f]/.test(value)) throw new Error("INVALID_FILTER");
    return value.trim() || undefined;
  };
  const requestedSite = query.site_id;
  if (requestedSite !== undefined && (typeof requestedSite !== "string" || !/^[1-9]\d*$/.test(requestedSite) || !Number.isSafeInteger(Number(requestedSite)))) throw new Error("INVALID_SITE");
  const site_id = requestedSite === undefined ? undefined : Number(requestedSite);
  const q = text("q", 150);
  const locality_code = text("locality_code", 100);
  const form_code = text("form_code", 3);
  if (form_code !== undefined && form_code !== "PEF" && form_code !== "PFF" && form_code !== "UF") throw new Error("INVALID_FORM");
  const date = (key: string) => {
    const value = query[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000") ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) !== value) throw new Error("INVALID_DATE");
    return value;
  };
  const singleDate = date("date"), from = date("date_from"), to = date("date_to");
  if ((singleDate && (from || to)) || Boolean(from) !== Boolean(to) || (from && to && from > to)) throw new Error("INVALID_DATE_RANGE");
  return { q, site_id, locality_code, form_code, date_from: singleDate ?? from, date_to: singleDate ?? to };
}

// Recheck the current database actor and capabilities in every query, not just JWT claims.
export function ufManagerActorSql(actor: ImageManagerActor) {
  return sql`select u.user_id,u.site_id,u.role from users u
    left join data_access_profiles d on d.staff_id=u.staff_id
    where u.user_id=${actor.sub} and u.active is true and u.role=${actor.role ?? 'site_research_scientist'}
      and (u.role='central_admin' or (u.role='site_research_scientist' and u.site_id=${actor.site_id}
        and (d.profile_id is null or (d.can_access_pii is true and d.can_access_raw_crfs is true))))`;
}

// Site scientists follow current village allocations; central admin keeps study-wide access.
function imageManagerVillageSql(alias: "h" | "l") {
  return sql`(actor.role='central_admin' or exists(select 1 from user_area_assignments a
    where a.user_id=actor.user_id and a.role=actor.role and a.site_id=${sql.raw(alias)}.site_id and a.locality_code=${sql.raw(alias)}.locality_code
      and (a.active_from is null or a.active_from<=(now() at time zone 'Asia/Kolkata')::date)
      and (a.active_to is null or a.active_to>=(now() at time zone 'Asia/Kolkata')::date)))`;
}

/** Server-selected image category, belonging to this exact accepted response/person. */
export function ufManagerImagesSql(actor: ImageManagerActor, kind: ImageManagerKind = "ultrasound") {
  const fields = kind === "anc"
    ? sql`((f.form_code='PEF' and a.question_name='pef_anc_card_image') or (f.form_code='PFF' and a.question_name='pff_anc_card_image'))`
    : sql`((f.form_code='PEF' and a.question_name='pef_ultrasound_reports') or
       (f.form_code='PFF' and a.question_name in ('pff_first_ultrasound_report_image','pff_additional_ultrasound_reports')) or
       (f.form_code='UF' and a.question_name='uf_ultrasound_reports'))`;
  return sql`with actor as (${ufManagerActorSql(actor)})
    select f.form_response_id,f.form_code,f.household_id,h.household_head_name head_name,
      m.household_member_id individual_id,m.name woman_name,h.site_id,s.site_name,h.locality_code,h.address,
      a.attachment_id,a.display_name,a.report_sequence,a.image_sequence,a.ultrasound_date,a.relative_path,a.mime_type,
      coalesce(f.created_offline_at,f.synced_at,f.created_at) submitted_at
    from actor join form_responses f on (actor.role='central_admin' or f.site_id=actor.site_id)
    join households h on h.household_id=f.household_id and h.site_id=f.site_id and h.locality_code=f.locality_code
    join study_sites s on s.site_id=h.site_id
    join form_attachments a on a.form_response_id=f.form_response_id and a.household_id=f.household_id
      and a.form_code=f.form_code and a.uploaded_by_user_id=f.submitted_by_user_id
    left join eligible_women w on w.woman_id=a.woman_id and w.household_id=h.household_id
      and w.site_id=h.site_id and w.locality_code=h.locality_code
    join household_members m on m.household_member_id=coalesce(w.household_member_id,a.woman_id)
      and m.household_id=h.household_id and m.site_id=h.site_id and m.locality_code=h.locality_code
    where ${imageManagerVillageSql('h')} and coalesce(f.response_status,'primary')='primary' and
      ${fields}
      and (f.subject_id=m.household_member_id or f.subject_id=w.woman_id or exists (
        select 1 from pregnancies p where p.pregnancy_id=f.subject_id and p.household_id=h.household_id
          and p.site_id=h.site_id and p.locality_code=h.locality_code
          and p.household_member_id=m.household_member_id))`;
}

async function currentImageManager(req: Request, res: Response): Promise<ImageManagerActor | null> {
  const user = req.user;
  if (!user || (user.role !== "central_admin" && user.role !== "site_research_scientist") ||
    (user.role === "site_research_scientist" && (!Number.isSafeInteger(user.site_id) || Number(user.site_id) < 1))) {
    sendError(res, 403, "FORBIDDEN", "Only central admins and site scientists can access uploaded images");
    return null;
  }
  const actor: ImageManagerActor = { sub: user.sub, site_id: user.site_id ?? null, role: user.role };
  const result = await db.execute(ufManagerActorSql(actor));
  if (!result.rows.length) {
    sendError(res, 403, "FORBIDDEN", "Image manager access is unavailable or has changed; please sign in again");
    return null;
  }
  return actor;
}

function routeError(error: unknown, res: Response) {
  if (error instanceof DashboardImageError) {
    sendError(res, error.status, error.code, error.status === 404 ? "Uploaded image is unavailable" : "This upload cannot be displayed as an image");
  } else if (error instanceof Error && error.message.startsWith("INVALID_")) {
    sendError(res, 400, error.message, "Select valid uploaded-image filters");
  } else {
    console.error("Uploaded image manager error:", error);
    sendError(res, 500, "INTERNAL_ERROR", "Could not process uploaded images");
  }
}

export function ufManagerOptionsSql(actor: ImageManagerActor) {
  return sql`with actor as (${ufManagerActorSql(actor)})
    select l.site_id,s.site_name,l.locality_code,l.locality_name from actor
    join study_localities l on (actor.role='central_admin' or l.site_id=actor.site_id)
    join study_sites s on s.site_id=l.site_id
    where ${imageManagerVillageSql('l')}
    order by l.site_id,l.locality_code,l.locality_name`;
}

export function ufManagerListSql(actor: ImageManagerActor, paging: ReturnType<typeof ufManagerPagination>, filters = ufManagerFilters({}), kind: ImageManagerKind = "ultrasound") {
  const reviewColumns = kind === "anc" ? sql`null::text marked_attachment_id,null::timestamptz marked_at` : sql`r.attachment_id marked_attachment_id,r.marked_at`;
  const reviewJoin = kind === "anc" ? sql`` : sql`left join ultrasound_image_reviews r on r.form_response_id=i.form_response_id`;
  const reviewGroup = kind === "anc" ? sql`` : sql`,r.attachment_id,r.marked_at`;
  const reviewFilter = kind === "anc" ? sql`true` : sql`(${paging.tab}='marked')=(marked_attachment_id is not null)`;
  // Count and page share one snapshot; image aggregation avoids a query per response.
  return sql`with images as (${ufManagerImagesSql(actor,kind)}), forms as (
      select i.form_response_id,i.form_code,i.household_id,i.head_name,i.individual_id,i.woman_name,
        i.site_id,i.site_name,i.locality_code,i.address,i.submitted_at,${reviewColumns},
        jsonb_agg(jsonb_build_object('attachment_id',i.attachment_id,'display_name',i.display_name,
          'report_sequence',i.report_sequence,'image_sequence',i.image_sequence,'ultrasound_date',i.ultrasound_date)
          order by i.report_sequence,i.image_sequence,i.attachment_id) images
      from images i ${reviewJoin}
      group by i.form_response_id,i.form_code,i.household_id,i.head_name,i.individual_id,i.woman_name,
        i.site_id,i.site_name,i.locality_code,i.address,i.submitted_at${reviewGroup}
    ), filtered as (select * from forms where ${reviewFilter}
      and (${filters.site_id ?? null}::bigint is null or site_id=${filters.site_id ?? null}::bigint)
      and (${filters.q ?? null}::text is null or position(lower(${filters.q ?? null}::text) in lower(concat_ws(' ',household_id,individual_id,head_name,woman_name,address)))>0)
      and (${filters.locality_code ?? null}::text is null or locality_code=${filters.locality_code ?? null})
      and (${filters.form_code ?? null}::text is null or form_code=${filters.form_code ?? null})
      and (${filters.date_from ?? null}::date is null or submitted_at>=(${filters.date_from ?? null}::date::timestamp at time zone 'Asia/Kolkata'))
      and (${filters.date_to ?? null}::date is null or submitted_at<((${filters.date_to ?? null}::date+1)::timestamp at time zone 'Asia/Kolkata'))),
    page_rows as (select * from filtered order by household_id,individual_id,form_response_id limit ${paging.page_size} offset ${paging.offset})
    select (select count(*)::integer from filtered) total,
      coalesce((select jsonb_agg(to_jsonb(p)-'submitted_at' order by p.household_id,p.individual_id,p.form_response_id) from page_rows p),'[]'::jsonb) rows`;
}

type ReviewExecutor = { execute(query: SQL): Promise<{ rows: Record<string, any>[] }> };
/** Caller supplies a transaction. Advisory lock + primary key make the first selection final. */
export async function markUltrasoundImage(tx: ReviewExecutor, actor: ImageManagerActor, responseId: string, attachmentId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${responseId},0))`);
  // Keep the actor's site, role and active state stable while this transaction writes.
  const current = await tx.execute(sql`${ufManagerActorSql(actor)} for share of u`);
  if (!current.rows.length) return { status: "missing" as const };
  const allowed = await tx.execute(sql`select attachment_id from (${ufManagerImagesSql(actor)}) i
    where i.form_response_id=${responseId} and i.attachment_id=${attachmentId}`);
  if (!allowed.rows.length) return { status: "missing" as const };
  const inserted = await tx.execute(sql`insert into ultrasound_image_reviews(form_response_id,attachment_id,marked_by_user_id)
    values (${responseId},${attachmentId},${actor.sub}) on conflict(form_response_id) do nothing
    returning attachment_id,marked_at`);
  const review = inserted.rows[0] ?? (await tx.execute(sql`select attachment_id,marked_at from ultrasound_image_reviews where form_response_id=${responseId}`)).rows[0];
  if (!review || review.attachment_id !== attachmentId) return { status: "conflict" as const };
  return { status: "marked" as const, marked_at: review.marked_at };
}

export function createImageManagerRouter(kind: ImageManagerKind) {
const router = Router();
router.get("/", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const paging = ufManagerPagination(req.query);
    const filters = ufManagerFilters(req.query);
    const actor = await currentImageManager(req, res);
    if (!actor) return;
    const result = await db.execute(ufManagerListSql(actor, paging, filters, kind));
    const data = result.rows[0] as { total: number; rows: unknown[] } | undefined;
    const total = Number(data?.total ?? 0);
    sendSuccess(res, { rows: data?.rows ?? [], page: paging.page, total, total_pages: Math.max(1, Math.ceil(total / paging.page_size)) });
  } catch (error) { routeError(error, res); }
});

router.get("/options", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const actor = await currentImageManager(req, res);
    if (!actor) return;
    const result = await db.execute(ufManagerOptionsSql(actor));
    const sites = [...new Map(result.rows.map(row => [row.site_id, {site_id: row.site_id, site_name: row.site_name}])).values()];
    sendSuccess(res, { sites, localities: result.rows });
  } catch (error) { routeError(error, res); }
});

router.get("/attachments/:id", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const actor = await currentImageManager(req, res);
    if (!actor) return;
    if (!validId(req.params.id)) { sendError(res, 404, "IMAGE_NOT_FOUND", "Image not found"); return; }
    const result = await db.execute(sql`select i.relative_path,i.mime_type from (${ufManagerImagesSql(actor,kind)}) i where i.attachment_id=${req.params.id}`);
    const row = result.rows[0] as { relative_path: string; mime_type: string } | undefined;
    if (!row) { sendError(res, 404, "IMAGE_NOT_FOUND", "Image not found"); return; }
    const image = await readDashboardAttachmentImage(row.relative_path, row.mime_type);
    res.setHeader("Content-Type", image.mime);
    res.setHeader("Content-Length", image.bytes.length);
    res.send(image.bytes);
  } catch (error) { routeError(error, res); }
});

if (kind === "ultrasound") router.post("/:responseId/mark", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const actor = await currentImageManager(req, res);
    if (!actor) return;
    if (!validId(req.params.responseId) || !validId(req.body?.attachment_id)) {
      sendError(res, 400, "INVALID_REVIEW", "Select a valid ultrasound image"); return;
    }
    const responseId = req.params.responseId;
    const attachmentId = req.body.attachment_id;
    const outcome = await db.transaction(tx => markUltrasoundImage(tx, actor, responseId, attachmentId));
    if (outcome.status === "missing") { sendError(res, 404, "IMAGE_NOT_FOUND", "Image not found for this form"); return; }
    if (outcome.status === "conflict") { sendError(res, 409, "ALREADY_MARKED", "A dating ultrasound image has already been selected for this form; refresh the marked tab"); return; }
    sendSuccess(res, { form_response_id: responseId, marked_attachment_id: attachmentId, marked_at: outcome.marked_at });
  } catch (error) { routeError(error, res); }
});
return router;
}

export const ancImagesRouter = createImageManagerRouter("anc");
export default createImageManagerRouter("ultrasound");
