import { revisionQuery, sameScope, sameRevisions, startSnapshot, resumeSnapshot } from "../lib/syncEntitySnapshot";
import { ownedEnrolledPefs, buildPregnantWomen, assertContextualUufAllowed, assertUploadedUufReferences, assertLegacyUfContext,assertLegacyUfUploadReferences,hasUnresolvedTaskReference } from "../services/contextualUuf";
import { pefContextSourceSql, buildPefUltrasoundContext } from "../services/pffUltrasoundContext";
import { resumableLegacyUufDraftCondition, unusedLegacyUufCondition } from "../services/legacyUufRetirement";
import { DashboardImageError, readDashboardAttachmentImage } from "../lib/dashboardAttachmentImage";
import { Router, Request, Response } from "express";
import { eq, and, gt, inArray, count, lte, or, sql } from "drizzle-orm";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import multer from "multer";
import { db, schema } from "../db";
import { JwtPayload, optionalAuth, requireAuth } from "../middleware/auth";
import { sendError, sendSuccess } from "../lib/errors";
import { processFormResponse } from "../services/eventProcessor";
import { resolveTaskWomanId, isWomanTerminated, withGeneratedTaskKeys } from "../services/taskWriter";
import { isWomanPsfAgeEligible } from "../services/psfAgeEligibility";
import { getEffectiveFormVersionManifest } from "../lib/formLanguage";
import { buildSyncClockMetadata } from "../lib/syncClock";
import { appendAreaScopeCondition, canAccessLocation, getCurrentFieldWorkerHouseholdAssignments } from "../lib/areaScope";
import { runWithDb } from "../lib/dbContext";
import { getDataAccessProfile, requireDataAccess } from "../lib/dataAccess";
import { buildFormAttachmentLocation, isSupportedImageBuffer } from "../lib/formAttachmentStorage";
import { ensureAssignedPendingHhqTasks } from "../lib/assignedHhqTasks";
import { canResumePsfAfterNeverPregnantPff } from "../lib/psfResumeEligibility";
import { requireSyncedHouseholdBaseline } from "../lib/syncDependencies";
import { stripHouseholdGpsMetadata } from "../../../../shared/householdGpsStorage.cjs";
import {bhqDraftLockKey,mergeBhqDraftBackup} from "../services/bhqDraftCorrection";
import { getEffectiveFormAnswers } from "../services/effectiveFormAnswers";
import { assertDraftTaskIdentity, canRebindDraftTask, canMigrateLegacyUfDraft, isFinalizedDraftResponse, isStoredDraftRecoveryIdentity } from "../services/formDraftIdentity";

const router = Router();
const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    callback(null, file.mimetype.startsWith("image/"));
  },
});
const UF_ULTRASOUND_REPORTS_FIELD = "uf_ultrasound_reports";
const PEF_ULTRASOUND_REPORTS_FIELD = "pef_ultrasound_reports";
const PEF_ANC_CARD_IMAGE_FIELD = "pef_anc_card_image";
const PFF_FIRST_ULTRASOUND_IMAGE_FIELD = "pff_first_ultrasound_report_image";
const PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD = "pff_additional_ultrasound_reports";
const PFF_ANC_CARD_IMAGE_FIELD = "pff_anc_card_image";
const TERMINAL_TASK_STATUSES = new Set([
  "completed",
  "missed",
  "cancelled",
  "superseded",
  "closed",
  "closed_final_reason",
]);
const UPLOAD_ERROR_RESPONSE_STATUSES = new Set([
  "duplicate",
  "held_for_review",
  "invalid_rejected",
]);
const DUPLICATE_EVENT_TYPES: Record<string, string> = {
  HHQ: "household_baseline_confirmed",
  WQ: "wq_completed",
  PEF: "pregnancy_enrolled",
  PFF: "pregnancy_followup_completed",
  POF: "pregnancy_outcome_recorded",
  BAF: "birth_assessment_completed",
  CDF: "child_death_recorded",
  VA: "verbal_autopsy_completed",
};

type SyncClassification = {
  id: string;
  status: string;
  error?: string;
  household_id?: string | null;
  subject_id?: string | null;
};

function buildSubmissionLockKey(data: any): string {
  const formCode = String(data?.form_code || "").toUpperCase();
  const householdId = String(data?.household_id || "unknown-household");
  const subjectId = String(data?.subject_id || householdId || "unknown-subject");

  // WQ, PEF, and PSF all decide the same woman's pregnancy pathway. Lock the
  // pathway rather than an individual task so two devices cannot promote
  // contradictory branches concurrently. HHQ is one baseline opportunity per
  // household. Repeated follow-up forms remain serialized by deterministic
  // task key.
  if (formCode === "HHQ") return `form-opportunity|HHQ|${householdId}`;
  if (["WQ", "PEF", "PSF"].includes(formCode)) {
    return `woman-pathway|${householdId}|${subjectId}`;
  }
  return `task-opportunity|${data?.task_key || data?.task_id || `${householdId}|${subjectId}|${formCode}`}`;
}

function isDirectContextualPef(data: any): boolean {
  return String(data?.form_code || "").toUpperCase() === "PEF" &&
    String(data?.task_key || "").includes("|PEF|direct-pregnancy-detected|");
}

function isPregnantWqAnswer(answers: unknown): boolean {
  const parsed = parseAnswersJson(answers);
  return ["wq_pregnant", "bwq_pregnant", "wq_currently_pregnant", "wq_pregnant_now", "wq_pregnancy_status"]
    .some((key) => parsed[key] === 1 || parsed[key] === "1" || parsed[key] === true);
}

interface PageToken {
  snapshot?: string;
  since: string;
  sync_cursor?: string;
  offset: number;
}

const decodePageToken = (token: string): PageToken => {
  try {
    return JSON.parse(Buffer.from(token, "base64").toString("utf-8"));
  } catch {
    throw new Error("Invalid page token");
  }
};

const encodePageToken = (token: PageToken): string => {
  return Buffer.from(JSON.stringify(token)).toString("base64");
};

const parseSyncCursorDate = (cursor: string): Date | null => {
  const parsed = new Date(cursor);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const isIsoCalendarDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
};

const parseAnswersJson = (answersJson: unknown): Record<string, unknown> => {
  if (typeof answersJson === "string") {
    return JSON.parse(answersJson);
  }
  if (answersJson && typeof answersJson === "object") {
    return answersJson as Record<string, unknown>;
  }
  return {};
};

const parseHouseholdScope = (
  householdId: unknown,
): { site_id?: number; locality_code?: string; household_id?: string } => {
  if (typeof householdId !== "string") return {};
  const [siteId, localityCode] = householdId.split("-");
  const parsedSiteId = Number.parseInt(siteId, 10);
  return {
    site_id: Number.isFinite(parsedSiteId) ? parsedSiteId : undefined,
    locality_code: localityCode || undefined,
    household_id: householdId,
  };
};

const resolveRecordScope = (data: any): { site_id: number; locality_code: string; household_id?: string } => {
  const answers = parseAnswersJson(data.answers_json);
  const householdScope = parseHouseholdScope(data.household_id ?? answers.household_id);
  const site_id =
    typeof data.site_id === "number"
      ? data.site_id
      : typeof answers.site_id === "number"
        ? answers.site_id
        : householdScope.site_id;
  const locality_code = data.locality_code ?? answers.locality_code ?? householdScope.locality_code;

  if (site_id === undefined || !locality_code) {
    throw new Error("Missing site_id/locality_code for synced record");
  }

  const household_id =
    typeof data.household_id === "string"
      ? data.household_id
      : typeof answers.household_id === "string"
        ? answers.household_id
        : householdScope.household_id;

  return { site_id, locality_code: String(locality_code), household_id };
};

const buildDraftContextKey = (userId: string, draft: any): string =>
  [
    userId,
    draft.form_code,
    draft.form_version || "none",
    draft.task_id || "none",
    draft.subject_type || "none",
    draft.subject_id || draft.household_id || "none",
  ].join("|");

const describeDraftSyncError = (error: unknown): string => {
  const candidate = error as {
    message?: unknown;
    cause?: { message?: unknown; detail?: unknown; hint?: unknown; code?: unknown; constraint?: unknown };
  } | null;
  const cause = candidate?.cause;
  const details = [
    cause?.message,
    cause?.detail,
    cause?.hint,
    cause?.constraint ? `constraint=${cause.constraint}` : null,
    cause?.code ? `code=${cause.code}` : null,
  ]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join("; ");
  return details || (typeof candidate?.message === "string" ? candidate.message : "Invalid draft");
};

const mapDraftForExpo = (draft: typeof schema.questionnaireDrafts.$inferSelect) => ({
  draft_id: draft.draft_id,
  form_code: draft.form_code,
  form_version: draft.form_version,
  task_id: draft.task_id,
  subject_type: draft.subject_type,
  subject_id: draft.subject_id,
  household_id: draft.household_id,
  site_id: draft.site_id,
  locality_code: draft.locality_code,
  user_id: draft.user_id,
  device_id: draft.device_id,
  json_payload: stripHouseholdGpsMetadata(draft.json_payload),
  completion_state: stripHouseholdGpsMetadata(draft.completion_state),
  draft_status: draft.draft_status,
  created_at: draft.client_created_at,
  updated_at: draft.client_updated_at,
});

const buildLocationConditions = (
  table: { site_id: any; locality_code: any },
  siteId: number | undefined,
  localityCodes: string[],
) => {
  return [
    ...(siteId !== undefined ? [eq(table.site_id, siteId)] : []),
    ...(localityCodes.length > 0 ? [inArray(table.locality_code, localityCodes)] : []),
  ];
};

const toExpoTaskStatus = (status: string | null): string => {
  if (!status) return "open";
  if (
    ["completed_on_time", "completed_late", "missed", "cancelled", "superseded"].includes(status)
  ) {
    return "completed";
  }
  if (["closed", "not_reachable_closed"].includes(status)) {
    return "closed";
  }
  return "open";
};

const mapTaskForExpo = (task: typeof schema.followUpTasks.$inferSelect, childId?: string) => ({
  ...task,
  child_id: childId ?? task.child_id,
  id: task.task_id,
  task_key: task.task_key,
  window_end: task.deadline_date,
  assigned_locality_code: task.locality_code,
  lifecycle_status: task.status,
  status: toExpoTaskStatus(task.status),
});

const toExpoFormResponseSyncStatus = (status: string | null): "synced" | "upload_error" => {
  if (["duplicate", "held_for_review", "invalid_rejected"].includes(status || "")) {
    return "upload_error";
  }
  return "synced";
};

const mapFormResponseForExpo = (response: typeof schema.formResponses.$inferSelect) => {
  const syncStatus = toExpoFormResponseSyncStatus(response.response_status);
  return {
    id: response.form_response_id,
    task_id: response.task_id,
    form_code: response.form_code,
    form_version: response.form_version,
    household_id: response.household_id,
    site_id: response.site_id,
    locality_code: response.locality_code,
    subject_type: response.subject_type,
    subject_id: response.subject_id,
    answers_json: stripHouseholdGpsMetadata(response.answers_json),
    submitted_at: response.created_offline_at ?? response.created_at ?? response.synced_at,
    sync_status: syncStatus,
    sync_error:
      syncStatus === "upload_error"
        ? `Server classified this form as ${response.response_status || "upload_error"}`
        : null,
    sync_error_at: syncStatus === "upload_error" ? response.synced_at ?? response.created_at : null,
    device_id: response.device_id,
    user_id: response.submitted_by_user_id,
    created_at: response.created_at,
    updated_at: response.synced_at ?? response.created_at,
    server_response_status: response.response_status || "primary",
  };
};

const rejectUnauthorizedDevice = (res: Response, device: typeof schema.devices.$inferSelect | undefined) => {
  if (!device) {
    sendError(res, 403, "UNREGISTERED_DEVICE", "Device must be registered before sync");
    return true;
  }
  if (!device.authorized) {
    sendError(res, 403, "DEVICE_DEAUTHORIZED", "This device has been deauthorized by an administrator");
    return true;
  }
  return false;
};

async function resolveSyncPushUser(
  req: Request,
  submittedUserId: unknown,
): Promise<JwtPayload | null> {
  if (req.user) {
    if (submittedUserId !== undefined && submittedUserId !== req.user.sub) {
      return null;
    }
    return req.user;
  }
  if (typeof submittedUserId !== "string" || !submittedUserId.trim()) {
    return null;
  }

  const [user] = await db
    .select({
      user_id: schema.users.user_id,
      username: schema.users.username,
      role: schema.users.role,
      site_id: schema.users.site_id,
      active: schema.users.active,
    })
    .from(schema.users)
    .where(eq(schema.users.user_id, submittedUserId))
    .limit(1);

  if (!user || !user.active) {
    return null;
  }

  return {
    sub: user.user_id,
    username: user.username,
    role: user.role as JwtPayload["role"],
    site_id: user.site_id,
    type: "access",
  };
}

/**
 * GET /api/v1/sync/time
 * Return backend time and measured device/server delta for sync drift checks.
 */
router.get("/time", async (req: Request, res: Response) => {
  const deviceTimeUtc = req.query.device_time_utc;
  sendSuccess(res, {
    clock: buildSyncClockMetadata(typeof deviceTimeUtc === "string" ? deviceTimeUtc : undefined),
  });
});

const gzipSyncPage = promisify(gzip);

// Native Android HTTP clients negotiate and decode gzip automatically.
export async function sendSyncPage(req: Request, res: Response, data: unknown) {
  res.vary?.("Accept-Encoding");
  if (!req.get("Accept-Encoding") || req.acceptsEncodings("gzip", "identity") !== "gzip") {
    return sendSuccess(res, data);
  }
  const json = JSON.stringify({ data, meta: {} });
  if (json.length < 2048) {
    res.type("json").send(json);
    return;
  }
  const compressed = await gzipSyncPage(json, { level: 1 });
  res.set("Content-Encoding", "gzip").type("json").send(compressed);
}

/**
 * GET /api/v1/sync/drafts
 * Restore active mutable drafts for the authenticated user. Drafts are not evidence.
 */
router.get(
  "/drafts",
  requireAuth,
  requireDataAccess("can_access_raw_crfs"),
  async (req: Request, res: Response) => {
    try {
      const deviceId = String(req.query.device_id || "");
      if (!deviceId) {
        sendError(res, 400, "MISSING_DEVICE_ID", "Device ID is required for sync");
        return;
      }
      const [device] = deviceId
        ? await db.select().from(schema.devices).where(eq(schema.devices.device_id, deviceId)).limit(1)
        : [];
      if (rejectUnauthorizedDevice(res, device)) return;
      if (device.user_id !== req.user!.sub) {
        sendError(res, 403, "DEVICE_USER_MISMATCH", "Device is not registered to this user");
        return;
      }
      const rows = await db
        .select()
        .from(schema.questionnaireDrafts)
        .where(
          and(
            eq(schema.questionnaireDrafts.user_id, req.user!.sub),
            or(eq(schema.questionnaireDrafts.draft_status, "active"), and(eq(schema.questionnaireDrafts.draft_status, "superseded"), sql`${schema.questionnaireDrafts.completion_state}->'admin_workflow_withdrawal' is not null`)),
          ),
        );
      const scopedDrafts = [];
      // Resolve explicit assignments once per authenticated download. Leave the
      // legacy locality-only and non-field-worker checks to canAccessLocation.
      const assigned = req.user!.role === "field_worker" && rows.length
        ? new Map((await getCurrentFieldWorkerHouseholdAssignments(req.user!.sub))
            .map(row => [row.household_id, row]))
        : null;
      for (const draft of rows) {
        const location = draft.household_id && assigned?.get(draft.household_id);
        const allowed = assigned?.size && draft.household_id
          ? location && location.site_id === draft.site_id && location.locality_code === draft.locality_code
          : await canAccessLocation(req.user!, draft.site_id, draft.locality_code, draft.household_id);
        if (allowed) {
          scopedDrafts.push(mapDraftForExpo(draft));
        }
      }
      await sendSyncPage(req, res, { drafts: scopedDrafts });
    } catch (error) {
      console.error("Draft pull error:", error);
      sendError(res, 500, "DRAFT_PULL_ERROR", "Error pulling questionnaire drafts");
    }
  },
);

/**
 * POST /api/v1/sync/drafts
 * Back up mutable drafts without processing them as submitted form responses.
 */
router.post(
  "/drafts",
  requireAuth,
  requireDataAccess("can_access_raw_crfs"),
  async (req: Request, res: Response) => {
    try {
      const deviceId = String(req.body?.device_id || "");
      const drafts = Array.isArray(req.body?.drafts) ? req.body.drafts : null;
      if (!deviceId || !drafts) {
        return sendError(res, 400, "INVALID_DRAFT_SYNC", "Missing device_id or drafts");
      }

      const [device] = await db
        .select()
        .from(schema.devices)
        .where(eq(schema.devices.device_id, deviceId))
        .limit(1);
      if (rejectUnauthorizedDevice(res, device)) {
        return;
      }
      if (device.user_id !== req.user!.sub) {
        return sendError(res, 403, "DEVICE_USER_MISMATCH", "Device is not registered to this user");
      }

      let synced = 0;
      const acknowledgedDraftIds: string[] = [];
      const errors: { id: string; error: string }[] = [];
      const finalizedDrafts: Record<string, unknown>[] = [];
      for (const incomingDraft of drafts) {
        const draft = {
          ...incomingDraft,
          json_payload: stripHouseholdGpsMetadata(incomingDraft?.json_payload),
          completion_state: stripHouseholdGpsMetadata(incomingDraft?.completion_state),
        };
        if (draft.completion_state && typeof draft.completion_state === "object") {
          draft.completion_state = { ...draft.completion_state };
          delete draft.completion_state.admin_workflow_withdrawal;
        }
        const draftId = String(draft?.draft_id || "");
        try {
          if (!draftId || !draft?.form_code || draft?.user_id !== req.user!.sub) {
            throw new Error("Invalid draft identity");
          }
          // Task-created drafts (especially PSF/PEF) may not repeat the
          // household scope in their answer payload. Resolve it from the
          // task context so a valid draft can be synced after a user saves
          // before completing the form.
          let scopeSource = {
            ...draft,
            answers_json: draft.json_payload,
          };
          let trustedRecoveryDraft: typeof schema.questionnaireDrafts.$inferSelect | undefined;
          let ufMigrationContext: Record<string, unknown> | undefined;
          if (draft.task_id) {
            let [task] = await db
              .select()
              .from(schema.followUpTasks)
              .where(eq(schema.followUpTasks.task_id, String(draft.task_id)))
              .limit(1);
            if (!task && draft.task_key) [task] = await db.select().from(schema.followUpTasks)
              .where(eq(schema.followUpTasks.task_key, String(draft.task_key))).limit(1);
            if (!task || !draft.household_id || !draft.site_id || !draft.locality_code) {
              const [saved] = await db.select().from(schema.questionnaireDrafts)
                .where(eq(schema.questionnaireDrafts.draft_id, draftId)).limit(1);
              if (saved && !isStoredDraftRecoveryIdentity(saved, draft)) throw new Error("Draft identity belongs to a different workflow context");
              trustedRecoveryDraft = saved;
              if (saved) scopeSource = { ...scopeSource, household_id: draft.household_id || saved.household_id,
                site_id: draft.site_id || saved.site_id, locality_code: draft.locality_code || saved.locality_code };
              // A submitted server backup retains the exact completed opportunity even
              // after Pull removes its old local task UUID from this device's cache.
              if (!task && /^local-task-/.test(String(draft.task_id)) && saved?.draft_status === "submitted" && saved.submitted_form_response_id && saved.task_id) {
                [task] = await db.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, saved.task_id)).limit(1);
              }
            }
            if (String(draft.form_code).toUpperCase() === "UF" && task && (task.task_type !== "UF" || task.subject_id !== draft.subject_id || (draft.household_id && task.household_id !== draft.household_id))) throw new Error("UUF draft task identity mismatch");
            if (task) {
              assertDraftTaskIdentity(draft, task);
              draft.task_id = task.task_id;
              // Task scope is authoritative. A task draft can be saved before
              // the form payload contains household_id, and the same
              // household may legitimately be assigned to multiple users.
              scopeSource = { ...scopeSource, ...task };
            }
          } else if (String(draft.form_code).toUpperCase() === "UF" && (!draft.household_id || !draft.site_id || !draft.locality_code)) {
            const [saved] = await db.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id, draftId)).limit(1);
            if (saved && !isStoredDraftRecoveryIdentity(saved, draft)) throw new Error("Draft identity belongs to a different workflow context");
            trustedRecoveryDraft = saved;
            if (saved) scopeSource = { ...scopeSource, household_id: draft.household_id || saved.household_id,
              site_id: draft.site_id || saved.site_id, locality_code: draft.locality_code || saved.locality_code };
          }
          if (String(draft.form_code).toUpperCase() === "UF") {
            if (draft.subject_type !== "pregnancy" || !draft.subject_id) throw new Error("UUF draft pregnancy identity mismatch");
            if(draft.task_id){const context=await assertLegacyUfContext(req.user!,draft.subject_id,scopeSource.household_id,draft.task_key);ufMigrationContext={...context,entry:"legacy"};if(draft.json_payload?.uf_pregnancy_id&&![draft.subject_id,context.answers_json?.pef_pregnancy_id].includes(draft.json_payload.uf_pregnancy_id)){
              if (!trustedRecoveryDraft) {
                const [saved] = await db.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id, draftId)).limit(1);
                if (isStoredDraftRecoveryIdentity(saved, draft)) trustedRecoveryDraft = saved;
              }
              const unchangedClinicalAnswer = trustedRecoveryDraft && draft.json_payload.uf_upload_only !== true &&
                !Object.prototype.hasOwnProperty.call(draft.json_payload,"uf_ultrasound_reports") &&
                draft.json_payload.uf_pregnancy_id === (trustedRecoveryDraft.json_payload as Record<string, unknown>)?.uf_pregnancy_id;
              if (!unchangedClinicalAnswer) throw new Error("Legacy UF draft pregnancy mismatch");
            }}
            else {
              if(draft.json_payload?.uf_pregnancy_id&&draft.json_payload.uf_pregnancy_id!==draft.subject_id)throw new Error("UUF draft pregnancy identity mismatch");
              let completedUufId: string | undefined;
              if (draft.draft_status !== "active" && draft.submitted_form_response_id) {
                const submitted = await db.select().from(schema.formResponses).where(and(
                  or(eq(schema.formResponses.form_response_id, String(draft.submitted_form_response_id)), eq(schema.formResponses.response_id, String(draft.submitted_form_response_id))),
                  eq(schema.formResponses.form_code, "UF"), eq(schema.formResponses.submitted_by_user_id, req.user!.sub),
                  eq(schema.formResponses.household_id, scopeSource.household_id || ""), eq(schema.formResponses.subject_id, draft.subject_id),
                  or(eq(schema.formResponses.response_status, "primary"), eq(schema.formResponses.response_status, "accepted"), sql`${schema.formResponses.response_status} is null`),
                )).limit(1);
                const ownFinal = submitted.find(response => response.form_code === "UF" && response.submitted_by_user_id === req.user!.sub &&
                  [response.form_response_id,response.response_id].includes(draft.submitted_form_response_id) &&
                  response.household_id === scopeSource.household_id && response.subject_type === "pregnancy" && response.subject_id === draft.subject_id &&
                  response.form_version === draft.form_version && Number(response.site_id) === Number(scopeSource.site_id) && String(response.locality_code) === String(scopeSource.locality_code) &&
                  ["primary","accepted"].includes(response.response_status || "primary"));
                completedUufId = ownFinal?.form_response_id;
              }
              const context=await assertContextualUufAllowed(req.user!, draft.subject_id, scopeSource.household_id, undefined, completedUufId);
              ufMigrationContext={...context,entry:"contextual"};
            }
          }
          const scope = resolveRecordScope(scopeSource);
          if (!(await canAccessLocation(req.user!, scope.site_id, scope.locality_code, scope.household_id))) {
            throw new Error("Draft is outside the user's assigned area scope");
          }

          const clientCreatedAt = new Date(draft.created_at);
          const clientUpdatedAt = new Date(draft.updated_at);
          if (Number.isNaN(clientCreatedAt.getTime()) || Number.isNaN(clientUpdatedAt.getTime())) {
            throw new Error("Invalid draft timestamp");
          }
          const contextKey = buildDraftContextKey(req.user!.sub, draft);
          const persist = async (store:typeof db) => {
          if (draft.task_id) await store.execute(sql`select task_id from follow_up_tasks where task_id = ${String(draft.task_id)} for update`);
          const [currentTask] = draft.task_id ? await store.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, String(draft.task_id))).limit(1) : [];
          const matchingQuery = store
            .select()
            .from(schema.questionnaireDrafts)
            .where(
              or(
                eq(schema.questionnaireDrafts.draft_id, draftId),
                eq(schema.questionnaireDrafts.context_key, contextKey),
              ),
            );
          const matchingDrafts = await matchingQuery.for("update");
          const existingByContext = matchingDrafts.find((row) => row.context_key === contextKey);
          const existingById = matchingDrafts.find((row) => row.draft_id === draftId);
          const completedResponses = currentTask && (currentTask.status === "completed" || currentTask.completed_at)
            ? await store.select().from(schema.formResponses).where(and(
              or(eq(schema.formResponses.task_id, currentTask.task_id), currentTask.task_key ? eq(schema.formResponses.task_id, currentTask.task_key) : sql`false`),
              eq(schema.formResponses.form_code, String(draft.form_code)),
              eq(schema.formResponses.form_version, String(draft.form_version || "")),
              eq(schema.formResponses.submitted_by_user_id, req.user!.sub),
              eq(schema.formResponses.household_id, scope.household_id || ""),
              eq(schema.formResponses.site_id, scope.site_id), eq(schema.formResponses.locality_code, scope.locality_code),
              or(eq(schema.formResponses.response_status, "primary"), eq(schema.formResponses.response_status, "accepted"), sql`${schema.formResponses.response_status} is null`),
            )).limit(1) : [];
          const finalized = completedResponses.find(response => isFinalizedDraftResponse({ ...draft, ...scope }, currentTask!, response));
          const finalizedResponseId = finalized?.response_id || finalized?.form_response_id;
          let reboundDraft = false;
          if (existingById && (existingById.user_id !== req.user!.sub || existingById.context_key !== contextKey)) {
            const [oldTask] = existingById.task_id && existingById.task_id !== draft.task_id
              ? await store.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, existingById.task_id)).limit(1) : [];
            if (!canRebindDraftTask(existingById, { ...draft, ...scope }, currentTask, oldTask, finalizedResponseId) &&
                !canMigrateLegacyUfDraft(existingById, { ...draft, ...scope }, ufMigrationContext, currentTask, oldTask)) {
              throw new Error("Draft identity belongs to a different workflow context");
            }
            reboundDraft = true;
          }

          if (finalized) {
            // Keep recovery answers for review; accepted evidence closes the opportunity.
            const terminal = { draft_status: "submitted", submitted_form_response_id: finalizedResponseId!, server_updated_at: new Date() };
            for (const saved of matchingDrafts) if (saved.user_id === req.user!.sub &&
              (saved.draft_id === draftId || saved.context_key === contextKey) && saved.draft_status === "active") {
              await store.update(schema.questionnaireDrafts).set(terminal).where(eq(schema.questionnaireDrafts.draft_id, saved.draft_id));
            }
            if (!existingById && !existingByContext) await store.insert(schema.questionnaireDrafts).values({
              draft_id: draftId, context_key: contextKey, form_code: String(draft.form_code), form_version: draft.form_version || null,
              task_id: currentTask!.task_id, subject_type: draft.subject_type || null, subject_id: draft.subject_id || null,
              household_id: scope.household_id || null, site_id: scope.site_id, locality_code: scope.locality_code,
              user_id: req.user!.sub, device_id: deviceId, json_payload: draft.json_payload || {}, completion_state: draft.completion_state || {},
              client_created_at: clientCreatedAt, client_updated_at: clientUpdatedAt, ...terminal,
            });
            finalizedDrafts.push({ draft_id: draftId, client_task_id: incomingDraft.task_id || null, task_id: currentTask!.task_id,
              task_key: currentTask!.task_key, user_id: req.user!.sub, form_code: draft.form_code, form_version: draft.form_version || null,
              subject_type: draft.subject_type || null, subject_id: draft.subject_id || null, household_id: scope.household_id || null,
              site_id: scope.site_id, locality_code: scope.locality_code, submitted_form_response_id: finalizedResponseId });
            synced += 1;
            return;
          }

          // A stopped PSF pathway must not be revived by a late offline draft backup.
          if (currentTask?.status === "cancelled" && currentTask.closed_reason?.startsWith("psf_tracking_stopped:")) {
            await store.delete(schema.questionnaireDrafts).where(and(
              eq(schema.questionnaireDrafts.user_id, req.user!.sub),
              eq(schema.questionnaireDrafts.task_id, currentTask.task_id),
              eq(schema.questionnaireDrafts.draft_status, "active"),
              sql`${schema.questionnaireDrafts.submitted_form_response_id} is null`,
            ));
            synced += 1;
            return;
          }

          // A previous client version could create a second draft_id for the
          // same workflow context. Keep the context-key row as canonical and
          // retire the stale draft-id row before updating it; otherwise the
          // unique context_key constraint rejects every retry.
          if (existingByContext && existingById && existingByContext.draft_id !== existingById.draft_id) {
            await store
              .update(schema.questionnaireDrafts)
              .set({ draft_status: "superseded", server_updated_at: new Date() })
              .where(eq(schema.questionnaireDrafts.draft_id, existingById.draft_id));
          }

          const existing = existingByContext || (reboundDraft && existingById
            ? { ...existingById, task_id: draft.task_id, subject_type: draft.subject_type }
            : existingById);
          // An admin-reviewed withdrawal is authoritative even when an offline client has a later clock.
          if (existing?.draft_status === "superseded" && (existing.completion_state as Record<string, unknown>)?.admin_workflow_withdrawal) {
            synced += 1;
            return;
          }
          const withdrawnTask = currentTask && ["superseded", "cancelled", "closed"].includes(currentTask.status || "") &&
            ["member_workflow_correction", "bhq_form_correction", "clinical_form_correction"].includes(currentTask.closed_reason || "");
          if (existing && !withdrawnTask && !(existing.completion_state as any)?.bhq_admin_corrections?.length && draft.draft_status === "active" && existing.client_updated_at >= clientUpdatedAt) {
            return;
          }
          const corrected = mergeBhqDraftBackup({...draft,device_id:deviceId},existing);

          const values = {
            draft_id: existing?.draft_id || draftId,
            context_key: contextKey,
            form_code: String(draft.form_code),
            form_version: draft.form_version ? String(draft.form_version) : null,
            task_id: draft.task_id ? String(draft.task_id) : null,
            subject_type: draft.subject_type ? String(draft.subject_type) : null,
            subject_id: draft.subject_id ? String(draft.subject_id) : null,
            household_id: scope.household_id || null,
            site_id: scope.site_id,
            locality_code: scope.locality_code,
            user_id: req.user!.sub,
            device_id: deviceId,
            json_payload: corrected.json_payload || {},
            completion_state: withdrawnTask ? { ...(corrected.completion_state || {}), admin_workflow_withdrawal: {
              correction_event_id: currentTask.superseded_by_event_id || currentTask.task_id,
              event_id: currentTask.superseded_by_event_id, withdrawn_at: (currentTask.closed_at || new Date()).toISOString(),
            } } : corrected.completion_state || {},
            draft_status: withdrawnTask ? "superseded" : draft.draft_status === "active" ? "active" : String(draft.draft_status || "active"),
            submitted_form_response_id: draft.submitted_form_response_id || null,
            client_created_at: existing?.client_created_at || clientCreatedAt,
            client_updated_at: new Date(corrected.updated_at),
            server_updated_at: new Date(),
          };
          if (existing) {
            await store
              .update(schema.questionnaireDrafts)
              .set(values)
              .where(eq(schema.questionnaireDrafts.draft_id, existing.draft_id));
          } else {
            await store.insert(schema.questionnaireDrafts).values(values);
          }
          synced += 1;
          };
          await db.transaction(async tx => {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`draft-id|${draftId}`},0))`);
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bhqDraftLockKey(contextKey)},0))`);
            if (scope.household_id) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`form-opportunity|HHQ|${scope.household_id}`},0))`);
            await persist(tx as unknown as typeof db);
          });
          acknowledgedDraftIds.push(draftId);
        } catch (error) {
          const message = describeDraftSyncError(error);
          console.error("Draft sync rejected", {
            draft_id: draftId || "unknown",
            user_id: req.user!.sub,
            task_id: draft?.task_id || null,
            household_id: draft?.household_id || null,
            site_id: draft?.site_id || null,
            locality_code: draft?.locality_code || null,
            error: message,
            error_code: (error as { cause?: { code?: string } } | null)?.cause?.code || null,
          });
          errors.push({ id: draftId || "unknown", error: message });
        }
      }
      sendSuccess(res, { synced, errors, acknowledged_draft_ids: acknowledgedDraftIds, finalized_drafts: finalizedDrafts });
    } catch (error) {
      console.error("Draft push error:", error);
      sendError(res, 500, "DRAFT_PUSH_ERROR", "Error syncing questionnaire drafts");
    }
  },
);

async function membersForHouseholds(user: JwtPayload, householdIds: string[]) {
  if (!householdIds.length) return [];
  const conditions = [inArray(schema.householdMembers.household_id, householdIds)];
  await appendAreaScopeCondition(user, schema.householdMembers, conditions);
  return db.select().from(schema.householdMembers).where(and(...conditions));
}

/**
 * GET /api/v1/sync/pull
 * Pull data for offline sync
 */
router.get(
  "/pull",
  requireAuth,
  requireDataAccess("can_access_raw_crfs"),
  async (req: Request, res: Response) => {
  try {
    const {
      site_id: siteIdStr,
      locality_codes: localityCodesStr,
      since,
      form_response_since: formResponseSince,
      page_size: pageSizeStr,
      page_token: pageTokenStr,
      include_members: includeMembersStr,
      client_time_utc: clientTimeUtc,
      device_id: deviceId,
    } = req.query;

    if (!deviceId) {
      sendError(res, 400, "MISSING_DEVICE_ID", "Device ID is required for sync");
      return;
    }

    const [pullDevice] = deviceId
      ? await db.select().from(schema.devices).where(eq(schema.devices.device_id, String(deviceId))).limit(1)
      : [];
    if (rejectUnauthorizedDevice(res, pullDevice)) return;
    if (pullDevice.user_id !== req.user!.sub) {
      sendError(res, 403, "DEVICE_USER_MISMATCH", "Device is not registered to this user");
      return;
    }

    const siteId = siteIdStr ? parseInt(siteIdStr as string, 10) : undefined;
    let localityCodes: string[] = [];
    if (localityCodesStr) {
      localityCodes = (localityCodesStr as string).split(",").map((c) => c.trim());
    }

    const membersByHouseholdPage = includeMembersStr === "household_page";
    const pageSize = Math.min(membersByHouseholdPage ? 500 : 1000, Math.max(1, parseInt(pageSizeStr as string, 10) || 500));
    const paginateMembers = !membersByHouseholdPage && includeMembersStr !== "false";
    let snapshotToken: string | undefined;
    let offset = 0;
    const initialSyncCursor = new Date().toISOString();
    let syncCursor = initialSyncCursor;
    let sinceCursor = since ? (since as string) : new Date(0).toISOString();

    if (pageTokenStr) {
      try {
        const decoded = decodePageToken(pageTokenStr as string);
        sinceCursor = decoded.since;
        syncCursor = decoded.sync_cursor || initialSyncCursor;
        offset = decoded.offset;
        snapshotToken = decoded.snapshot;
      } catch {
        return sendError(res, 400, "INVALID_PAGE_TOKEN", "Invalid page token");
      }
    }

    const sinceDate = parseSyncCursorDate(sinceCursor);
    if (!sinceDate) {
      return sendError(res, 400, "INVALID_SYNC_CURSOR", "Invalid sync cursor");
    }
    // Explicit household assignment is the authoritative field-worker
    // worklist scope. Refresh that scoped snapshot on every pull so a device
    // cannot miss a newly assigned household because its old incremental
    // cursor is newer than the assignment/related task watermark.
    const entitySinceDate = req.user!.role === "field_worker" ? new Date(0) : sinceDate;
    const formResponseSinceDate = parseSyncCursorDate(
      typeof formResponseSince === "string" ? formResponseSince : sinceCursor,
    );
    if (!formResponseSinceDate) {
      return sendError(res, 400, "INVALID_FORM_RESPONSE_SYNC_CURSOR", "Invalid form response sync cursor");
    }
    const syncCursorDate = parseSyncCursorDate(syncCursor);
    if (!syncCursorDate) {
      return sendError(res, 400, "INVALID_SYNC_CURSOR", "Invalid sync cursor");
    }

    // Resolve assignments once within this authenticated request. The next
    // page reads fresh assignments, including any revocations.
    const assignedHouseholdIds = req.user!.role === "field_worker"
      ? (await getCurrentFieldWorkerHouseholdAssignments(req.user!.sub))
          .map((assignment) => assignment.household_id)
      : null;

    async function scopePage(table: Parameters<typeof appendAreaScopeCondition>[1], conditions: any[]) {
      if (assignedHouseholdIds && table.household_id) {
        conditions.push(assignedHouseholdIds.length ? inArray(table.household_id, assignedHouseholdIds) : sql`false`);
      } else {
        await appendAreaScopeCondition(req.user!, table, conditions);
      }
    }

    // Assignment rows and initial HHQ tasks can drift after operational data
    // cleanup or older releases. Repair only missing baseline work in the
    // signed-in field worker's explicit household scope before pulling tasks.
    if (offset === 0 && req.user!.role === "field_worker") {
      await ensureAssignedPendingHhqTasks(req.user!.sub, syncCursorDate);
    }

    // Query tasks
    const tasksConditions: any[] = [
      gt(schema.followUpTasks.updated_at, entitySinceDate),
      lte(schema.followUpTasks.updated_at, syncCursorDate),
    ];
    if (localityCodes.length > 0) {
      tasksConditions.push(inArray(schema.followUpTasks.locality_code, localityCodes));
    } else if (siteId !== undefined) {
      tasksConditions.push(eq(schema.followUpTasks.site_id, siteId));
    }
    if (offset === 0) {
      const repairConditions = tasksConditions.slice(2);
      await scopePage(schema.followUpTasks, repairConditions);

      // These repairs cover the full scope, independent of the requested page.
      // Keep backed-up legacy drafts resumable even on a freshly registered device.
      await db.update(schema.followUpTasks).set({ status: "in_progress", updated_at: syncCursorDate })
        .where(and(...repairConditions, resumableLegacyUufDraftCondition()));
      // Retire unused scheduled opportunities; started work and its answers stay accessible.
      await db.update(schema.followUpTasks).set({ status: "cancelled", closed_reason: "uuf_contextual_entry", closed_at: syncCursorDate, updated_at: syncCursorDate })
        .where(and(...repairConditions, unusedLegacyUufCondition()));
    }

    const snapshotRequested = assignedHouseholdIds !== null && membersByHouseholdPage &&
      siteId === undefined && !localityCodes.length && typeof req.query.entity_snapshot === "string";
    async function readRevisions() {
      const rows = await db.execute<{ household_id: string; revision: string }>(
        revisionQuery(assignedHouseholdIds!, req.user!.sub, syncCursorDate!));
      return new Map(rows.rows.map(row => [row.household_id, row.revision]));
    }

    let pull: ReturnType<typeof resumeSnapshot>;
    if (snapshotRequested) {
      const owner = JSON.stringify([req.user!.sub, deviceId]);
      pull = pageTokenStr
        ? resumeSnapshot(snapshotToken || "", owner, syncCursor, pageSize, assignedHouseholdIds)
        : startSnapshot(owner, syncCursor, pageSize, await readRevisions(),
            String(req.query.entity_snapshot), sinceCursor);
      if (!pull || !sameScope(pull.snapshot.revisions, assignedHouseholdIds)) {
        return sendError(res, 409, "STALE_SYNC_PAGE", "The assignment or sync page changed. Please sync again.");
      }
    }
    // This subset was checked against fresh user assignments on every page.
    // Review metadata below remains independent and always uses the full scope.
    async function scopeEntities(table: Parameters<typeof appendAreaScopeCondition>[1], conditions: any[]) {
      if (pull && table.household_id) {
        const ids = pull.snapshot.changed;
        conditions.push(ids.length ? inArray(table.household_id, ids) : sql`false`);
      } else {
        await scopePage(table, conditions);
      }
    }
    await scopeEntities(schema.followUpTasks, tasksConditions);
    // Query each entity
    const householdConditions: any[] = [
      gt(schema.households.updated_at, entitySinceDate),
      lte(schema.households.updated_at, syncCursorDate),
      ...buildLocationConditions(schema.households, siteId, localityCodes),
    ];
    await scopeEntities(schema.households, householdConditions);

    const noEntities = pull?.snapshot.changed.length === 0;
    const totalHouseholds = pull?.snapshot.totalHouseholds ?? (noEntities ? 0 : (await db
      .select({ count: count() })
      .from(schema.households)
      .where(and(...householdConditions)))[0]?.count || 0);
    if (pull) pull.snapshot.totalHouseholds = totalHouseholds;
    const totalHouseholdBatches = Math.ceil(totalHouseholds / pageSize);

    const householdsData = pull && offset >= totalHouseholds ? [] : await db
      .select()
      .from(schema.households)
      .where(and(...householdConditions))
      .orderBy(schema.households.household_id)
      .limit(pageSize + 1)
      .offset(offset);

    // Enrich pulled households with the admin-managed locality type (urban or
    // rural) so devices can preselect residence-area answers from master data.
    const localityPairs = [
      ...new Set(
        householdsData.map((household) => `${household.site_id}|${household.locality_code}`),
      ),
    ];
    const localityNameByKey = new Map<string, string>();
    const localityTypeByKey = new Map<string, string | null>();
    if (localityPairs.length > 0) {
      const localityRows = await db
        .select({
          site_id: schema.studyLocalities.site_id,
          locality_code: schema.studyLocalities.locality_code,
          locality_name: schema.studyLocalities.locality_name,
          locality_type: schema.studyLocalities.locality_type,
        })
        .from(schema.studyLocalities)
        .where(
          or(
            ...localityPairs.map((pair) => {
              const separator = pair.indexOf("|");
              return and(
                eq(schema.studyLocalities.site_id, Number(pair.slice(0, separator))),
                eq(schema.studyLocalities.locality_code, pair.slice(separator + 1)),
              )!;
            }),
          ),
        );
      for (const row of localityRows) {
        localityTypeByKey.set(`${row.site_id}|${row.locality_code}`, row.locality_type ?? null);
        localityNameByKey.set(`${row.site_id}|${row.locality_code}`, row.locality_name);
      }
    }
    const householdsResult = householdsData.slice(0, pageSize).map((household) => ({
      ...household,
      locality_name:
        localityNameByKey.get(`${household.site_id}|${household.locality_code}`) ??
        household.locality_code,
      locality_type:
        localityTypeByKey.get(`${household.site_id}|${household.locality_code}`) ?? null,
    }));
    const hasMoreHouseholds = householdsData.length > pageSize;

    // Inline complete rosters for the returned households only, excluding the lookahead row.
    let householdMembers: (typeof schema.householdMembers.$inferSelect)[] = [];
    if (membersByHouseholdPage) {
      householdMembers = await membersForHouseholds(req.user!, householdsResult.map(row => row.household_id));
    } else if (paginateMembers) {
      const memberConditions: any[] = [
        gt(schema.householdMembers.updated_at, entitySinceDate),
        lte(schema.householdMembers.updated_at, syncCursorDate),
        ...buildLocationConditions(schema.householdMembers, siteId, localityCodes),
      ];
      await scopeEntities(schema.householdMembers, memberConditions);
      householdMembers = await db
          .select()
          .from(schema.householdMembers)
          .where(and(...memberConditions))
          .orderBy(schema.householdMembers.household_id, schema.householdMembers.member_number)
          .limit(pageSize)
          .offset(offset);
    }

    // Query eligible women
    const womenConditions: any[] = [
      gt(schema.eligibleWomen.updated_at, entitySinceDate),
      lte(schema.eligibleWomen.updated_at, syncCursorDate),
      ...buildLocationConditions(schema.eligibleWomen, siteId, localityCodes),
    ];
    await scopeEntities(schema.eligibleWomen, womenConditions);

    const eligibleWomenData = noEntities ? [] : await db
      .select()
      .from(schema.eligibleWomen)
      .where(and(...womenConditions))
      .orderBy(schema.eligibleWomen.woman_id)
      .limit(pageSize)
      .offset(offset);

    // Query pregnancies
    const pregnanciesConditions: any[] = [
      gt(schema.pregnancies.updated_at, entitySinceDate),
      lte(schema.pregnancies.updated_at, syncCursorDate),
      ...buildLocationConditions(schema.pregnancies, siteId, localityCodes),
    ];
    await scopeEntities(schema.pregnancies, pregnanciesConditions);

    const pregnanciesData = noEntities ? [] : await db
      .select()
      .from(schema.pregnancies)
      .where(and(...pregnanciesConditions))
      .orderBy(schema.pregnancies.pregnancy_id)
      .limit(pageSize)
      .offset(offset);

    // Query children. Children do not carry locality_code, so locality scope is
    // applied through households instead of materializing a large household_id IN list.
    const childrenBaseConditions: any[] = [
      gt(schema.children.updated_at, entitySinceDate),
      lte(schema.children.updated_at, syncCursorDate),
    ];
    if (localityCodes.length > 0) {
      childrenBaseConditions.push(inArray(schema.households.locality_code, localityCodes));
    } else if (siteId !== undefined) {
      childrenBaseConditions.push(eq(schema.children.site_id, siteId));
    }
    await scopeEntities(schema.households, childrenBaseConditions);

    const childrenData = noEntities ? [] : await db
      .select({
        child_id: schema.children.child_id,
        birth_id: schema.children.birth_id,
        pregnancy_id: schema.children.pregnancy_id,
        woman_id: schema.children.woman_id,
        household_id: schema.children.household_id,
        site_id: schema.children.site_id,
        birth_rank: schema.children.birth_rank,
        birth_date: schema.children.birth_date,
        birth_status: schema.children.birth_status,
        live_birth_status: schema.children.live_birth_status,
        current_vital_status: schema.children.current_vital_status,
        death_date: schema.children.death_date,
        gestational_age_at_birth: schema.children.gestational_age_at_birth,
        sex: schema.children.sex,
        birth_weight_grams: schema.children.birth_weight_grams,
        source_event_id: schema.children.source_event_id,
        sync_status: schema.children.sync_status,
        created_at: schema.children.created_at,
        updated_at: schema.children.updated_at,
      })
      .from(schema.children)
      .innerJoin(schema.households, eq(schema.children.household_id, schema.households.household_id))
      .where(and(...childrenBaseConditions))
      .orderBy(schema.children.child_id)
      .limit(pageSize)
      .offset(offset);

    const tasksData = noEntities ? [] : await db
      .select()
      .from(schema.followUpTasks)
      .where(and(...tasksConditions))
      .orderBy(schema.followUpTasks.task_id)
      .limit(pageSize)
      .offset(offset);
    const bafPregnancyIds = [...new Set(tasksData
      .filter((task) => task.task_type === "BAF" && task.pregnancy_id && /^BAF-birth-\d+$/.test(task.protocol_visit_label || ""))
      .map((task) => task.pregnancy_id!))];
    const bafChildren = bafPregnancyIds.length > 0
      ? await db.select({
          child_id: schema.children.child_id,
          pregnancy_id: schema.children.pregnancy_id,
          birth_rank: schema.children.birth_rank,
        }).from(schema.children).where(inArray(schema.children.pregnancy_id, bafPregnancyIds))
      : [];
    const bafChildIds = new Map<string, string | null>();
    for (const child of bafChildren) {
      const key = `${child.pregnancy_id}|${child.birth_rank}`;
      bafChildIds.set(key, bafChildIds.has(key) ? null : child.child_id);
    }

    // Query task attempts
    const taskIds = pull
      ? db.select({ task_id: schema.followUpTasks.task_id }).from(schema.followUpTasks).where(and(...tasksConditions))
      : tasksData.map((t) => t.task_id);
    const taskAttempts =
      !noEntities && (!Array.isArray(taskIds) || taskIds.length > 0)
        ? await db
            .select()
            .from(schema.taskAttempts)
            .where(inArray(schema.taskAttempts.task_id, taskIds))
            .orderBy(schema.taskAttempts.task_id, schema.taskAttempts.attempt_number)
            .limit(pageSize)
            .offset(offset)
        : [];

    // Query finalized form response summaries so a freshly logged-in device can
    // show Uploaded Forms and Upload Errors after Sync Now.
    const formResponseConditions: any[] = [
      or(gt(schema.formResponses.created_at, formResponseSinceDate), gt(schema.formResponses.synced_at, formResponseSinceDate),
        // Backfill pre-assignment submissions and backdated corrections.
        pull?.snapshot.changed.length ? inArray(schema.formResponses.household_id, pull.snapshot.changed) : undefined),
      lte(schema.formResponses.created_at, syncCursorDate),
      or(sql`${schema.formResponses.synced_at} is null`, lte(schema.formResponses.synced_at, syncCursorDate)),
      ...buildLocationConditions(schema.formResponses, siteId, localityCodes),
    ];
    await scopePage(schema.formResponses, formResponseConditions);

    const formResponsesData = offset >= (pull?.snapshot.responsesEnd ?? Infinity) ? [] : await db
      .select()
      .from(schema.formResponses)
      .where(and(...formResponseConditions))
      .orderBy(schema.formResponses.created_at, schema.formResponses.form_response_id)
      .limit(pageSize)
      .offset(offset);

    // Review-only updates refresh independently from questionnaire timestamps.
    const pefConditions:any[]=[lte(schema.formResponses.created_at,syncCursorDate),
      or(sql`${schema.formResponses.synced_at} is null`,lte(schema.formResponses.synced_at,syncCursorDate)),
      ...buildLocationConditions(schema.formResponses,siteId,localityCodes)];
    await scopePage(schema.formResponses,pefConditions);
    const pefContextRows = offset >= (pull?.snapshot.pefEnd ?? Infinity) ? []
      : (await db.execute(pefContextSourceSql(pefConditions,pageSize,offset))).rows;
    const pefUltrasoundContext=await buildPefUltrasoundContext(pefContextRows);
    const pregnantRows = offset >= (pull?.snapshot.pregnantEnd ?? Infinity) ? []
      : await ownedEnrolledPefs(req.user!,pageSize,offset);
    if (pull) {
      if (pregnantRows.length < pageSize) pull.snapshot.pregnantEnd ??= offset + pregnantRows.length;
      if (pefContextRows.length < pageSize) pull.snapshot.pefEnd ??= offset + pefContextRows.length;
      if (formResponsesData.length < pageSize) pull.snapshot.responsesEnd ??= offset + formResponsesData.length;
    }
    const pregnantWomen = await buildPregnantWomen(pregnantRows);
    const formVersions = membersByHouseholdPage && offset > 0
      ? []
      : await getEffectiveFormVersionManifest(req.user?.site_id ?? undefined, req.get("X-Dynamic-UUF") === "1");

    // Determine if there are more pages
    const hasMore =
      pregnantRows.length >= pageSize ||
      pefContextRows.length >= pageSize ||
      hasMoreHouseholds ||
      (paginateMembers && householdMembers.length >= pageSize) ||
      eligibleWomenData.length >= pageSize ||
      pregnanciesData.length >= pageSize ||
      childrenData.length >= pageSize ||
      tasksData.length >= pageSize ||
      taskAttempts.length >= pageSize ||
      formResponsesData.length >= pageSize;

    // OFFSET can miss a row if a concurrent correction shifts the page.
    // Never acknowledge an unstable multi-page snapshot as a future baseline.
    if (pull && !hasMore) {
      if (offset > 0 && !sameRevisions(pull.snapshot.revisions, await readRevisions())) {
        return sendError(res, 409, "STALE_SYNC_PAGE", "Records changed during download. Please sync again.");
      }
      pull.snapshot.complete = true;
    }
    const nextPageToken = hasMore
      ? encodePageToken({
          ...(pull ? { snapshot: pull.token } : {}),
          since: sinceCursor,
          sync_cursor: syncCursor,
          offset: offset + pageSize,
        })
      : undefined;

    await sendSyncPage(req, res, {
      pregnant_women: pregnantWomen,
      pef_ultrasound_context: pefUltrasoundContext,
      ...(pull?.snapshot.complete ? { entity_snapshot: pull.token } : {}),
      assigned_household_ids: assignedHouseholdIds,
      clock: buildSyncClockMetadata(typeof clientTimeUtc === "string" ? clientTimeUtc : undefined),
      sync_cursor: syncCursor,
      next_page_token: nextPageToken,
      total_households: totalHouseholds,
      total_household_batches: totalHouseholdBatches,
      household_batch_number: Math.floor(offset / pageSize) + 1,
      households: householdsResult,
      ...(membersByHouseholdPage ? { members_by_household_page: true } : {}),
      household_members: householdMembers,
      eligible_women: eligibleWomenData,
      pregnancies: pregnanciesData,
      children: childrenData,
      tasks: tasksData.map((task) => {
        const rank = /^BAF-birth-(\d+)$/.exec(task.protocol_visit_label || "");
        const childId = task.task_type === "BAF" && task.pregnancy_id && rank
          ? bafChildIds.get(`${task.pregnancy_id}|${Number(rank[1])}`) ?? undefined
          : undefined;
        return mapTaskForExpo(task, childId);
      }),
      task_attempts: taskAttempts,
      form_responses: formResponsesData.map(mapFormResponseForExpo),
      protocol_config_version: "1.0.0",
      form_versions: formVersions,
    });
  } catch (error) {
    console.error("Sync pull error:", error);
    sendError(res, 500, "SYNC_PULL_ERROR", "Error pulling sync data");
  }
  },
);

/**
 * POST /api/v1/sync/pull/members
 * Pull household members for a bounded household page.
 */
router.post(
  "/pull/members",
  requireAuth,
  requireDataAccess("can_access_raw_crfs"),
  async (req: Request, res: Response) => {
  try {
    const householdIds = Array.isArray(req.body?.household_ids)
      ? req.body.household_ids.map((id: unknown) => String(id)).filter(Boolean)
      : [];

    if (householdIds.length === 0) {
      return sendSuccess(res, { household_members: [] });
    }
    if (householdIds.length > 500) {
      return sendError(
        res,
        400,
        "HOUSEHOLD_BATCH_TOO_LARGE",
        "At most 500 household_ids can be requested at once",
      );
    }

    const householdMembers = await membersForHouseholds(req.user!, householdIds);

    sendSuccess(res, { household_members: householdMembers });
  } catch (error) {
    console.error("Sync pull members error:", error);
    sendError(res, 500, "SYNC_PULL_MEMBERS_ERROR", "Error pulling household members");
  }
  },
);

router.get('/pef-ultrasound-images/:id',requireAuth,requireDataAccess('can_access_raw_crfs'),async(req,res)=>{
 try {
  const [device]=await db.select().from(schema.devices).where(eq(schema.devices.device_id,String(req.query.device_id||''))).limit(1);
  if(rejectUnauthorizedDevice(res,device)) return;
  if(device.user_id!==req.user!.sub) return sendError(res,403,'DEVICE_USER_MISMATCH','Device is not registered to this user');
  const [attachment]=await db.select().from(schema.formAttachments).where(eq(schema.formAttachments.attachment_id,String(req.params.id))).limit(1);
  if(!attachment) return sendError(res,404,'IMAGE_NOT_FOUND','Image not found');
  const conditions:any[]=[eq(schema.formResponses.form_response_id,attachment.form_response_id)];
  await appendAreaScopeCondition(req.user!,schema.formResponses,conditions);
  const context=await buildPefUltrasoundContext((await db.execute(pefContextSourceSql(conditions,1,0))).rows);
  if(!context.some(row=>row.images.some(image=>image.attachment_id===attachment.attachment_id))) return sendError(res,404,'IMAGE_NOT_FOUND','Image not found');
  const image=await readDashboardAttachmentImage(attachment.relative_path,attachment.mime_type);
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type',image.mime);res.setHeader('X-Content-Type-Options','nosniff');res.send(image.bytes);
 } catch(error) {
  if(error instanceof DashboardImageError) return sendError(res,error.status,error.code,'Image unavailable');
  console.error('PEF image read failed',error);sendError(res,500,'IMAGE_READ_ERROR','Image unavailable');
 }
});

/**
 * POST /api/v1/sync/attachments
 * Persist one offline form image before its owning response is pushed.
 */
router.post(
  "/attachments",
  requireAuth,
  requireDataAccess("can_access_raw_crfs"),
  attachmentUpload.single("file"),
  async (req: Request, res: Response) => {
    let writtenPath: string | null = null;
    try {
      const attachmentId = String(req.body?.attachment_id || "");
      const responseId = String(req.body?.form_response_id || "");
      const formCode = String(req.body?.form_code || "").toUpperCase();
      const questionName = String(req.body?.question_name || "");
      const householdId = String(req.body?.household_id || "");
      const womanId = String(req.body?.woman_id || "");
      const deviceId = String(req.body?.device_id || "");
      const displayName = String(req.body?.display_name || "").trim();
      const ultrasoundDate = String(req.body?.ultrasound_date || "").trim();
      const sequence = Number.parseInt(String(req.body?.report_sequence || ""), 10);
      const imageSequence = Number.parseInt(String(req.body?.image_sequence || "1"), 10);
      const isUltrasound = [
        UF_ULTRASOUND_REPORTS_FIELD,
        PEF_ULTRASOUND_REPORTS_FIELD,
        PFF_FIRST_ULTRASOUND_IMAGE_FIELD,
        PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD,
      ].includes(questionName);
      const isAncCard = [PEF_ANC_CARD_IMAGE_FIELD, PFF_ANC_CARD_IMAGE_FIELD].includes(questionName);
      const validFormQuestion =
        (formCode === "UF" && questionName === UF_ULTRASOUND_REPORTS_FIELD) ||
        (formCode === "PEF" && [PEF_ULTRASOUND_REPORTS_FIELD, PEF_ANC_CARD_IMAGE_FIELD].includes(questionName)) ||
        (formCode === "PFF" && [
          PFF_FIRST_ULTRASOUND_IMAGE_FIELD,
          PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD,
          PFF_ANC_CARD_IMAGE_FIELD,
        ].includes(questionName));

      if (
        !attachmentId || !responseId || !validFormQuestion ||
        (!isUltrasound && !isAncCard) || !householdId || !womanId ||
        !deviceId || !displayName || !Number.isInteger(sequence) ||
        !Number.isInteger(imageSequence) ||
        (isUltrasound && (sequence < 1 || sequence > 5 || imageSequence < 1 || imageSequence > 2)) ||
        (isAncCard && (sequence !== 1 || imageSequence !== 1))
      ) {
        return sendError(res, 400, "INVALID_ATTACHMENT_METADATA", "Invalid form attachment metadata");
      }
      if (isUltrasound && ultrasoundDate && !isIsoCalendarDate(ultrasoundDate)) {
        return sendError(res, 400, "INVALID_ULTRASOUND_DATE", "Ultrasound date must use YYYY-MM-DD format");
      }
      if (isAncCard && ultrasoundDate) {
        return sendError(res, 400, "INVALID_ATTACHMENT_METADATA", "ANC card images cannot include an ultrasound date");
      }
      if (!req.file || !req.file.mimetype.startsWith("image/")) {
        return sendError(res, 400, "IMAGE_REQUIRED", "A camera or gallery image is required");
      }
      if (!isSupportedImageBuffer(req.file.buffer, req.file.mimetype)) {
        return sendError(res, 400, "INVALID_IMAGE", "The uploaded file is not a supported image");
      }

      const [device] = await db.select().from(schema.devices)
        .where(eq(schema.devices.device_id, deviceId)).limit(1);
      if (rejectUnauthorizedDevice(res, device)) return;
      if (device.user_id !== req.user!.sub) {
        return sendError(res, 403, "DEVICE_USER_MISMATCH", "Device is not registered to this user");
      }

      const scope = parseHouseholdScope(householdId);
      if (
        scope.site_id === undefined || !scope.locality_code ||
        !(await canAccessLocation(req.user!, scope.site_id, scope.locality_code, householdId))
      ) {
        return sendError(res, 403, "ATTACHMENT_OUT_OF_SCOPE", "Attachment is outside the user's assigned area scope");
      }

      const [woman] = await db.select({ woman_id: schema.eligibleWomen.woman_id })
        .from(schema.eligibleWomen)
        .where(and(
          eq(schema.eligibleWomen.woman_id, womanId),
          eq(schema.eligibleWomen.household_id, householdId),
        )).limit(1);
      // The HHQ member can reach the server before her eligible-woman
      // projection does. Keep the household ownership check, but allow an
      // attachment for that exact female member while projection catches up.
      const [householdMember] = woman ? [] : await db.select({
        household_member_id: schema.householdMembers.household_member_id,
      }).from(schema.householdMembers).where(and(
        eq(schema.householdMembers.household_member_id, womanId),
        eq(schema.householdMembers.household_id, householdId),
        eq(schema.householdMembers.sex, 2),
      )).limit(1);
      if (!woman && !householdMember) {
        return sendError(res, 400, "INVALID_ATTACHMENT_SUBJECT", "Woman does not belong to this household");
      }

      if (formCode === "UF") {
        const legacyId=String(req.body.task_id || ""), legacyKey=String(req.body.task_key || "");
        let legacyTask:typeof schema.followUpTasks.$inferSelect | undefined;
        if (legacyId || legacyKey) {
          [legacyTask]=await db.select().from(schema.followUpTasks).where(legacyId ? eq(schema.followUpTasks.task_id,legacyId) : eq(schema.followUpTasks.task_key,legacyKey)).limit(1);
          if (legacyTask && (legacyTask.task_type!=="UF" || legacyTask.household_id!==householdId || legacyTask.site_id!==scope.site_id || legacyTask.locality_code!==scope.locality_code || (legacyTask.woman_id && legacyTask.woman_id!==womanId) || (legacyKey && legacyTask.task_key!==legacyKey))) throw new Error("Legacy UUF upload task identity mismatch");
          const [knownResponse]=await db.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id,responseId)).limit(1);
          if (knownResponse && (knownResponse.task_id!==(legacyTask?.task_id || null) || knownResponse.submitted_by_user_id!==req.user!.sub)) throw new Error("Legacy UUF response provenance mismatch");
        }
        const uploadPregnancyId=String(req.body.pregnancy_id || legacyTask?.pregnancy_id || legacyTask?.subject_id || "");
        if (!uploadPregnancyId || (legacyTask && uploadPregnancyId!==(legacyTask.pregnancy_id || legacyTask.subject_id))) throw new Error("UUF upload pregnancy identity mismatch");
        if((legacyId||legacyKey)&&!legacyTask){const context=await assertLegacyUfContext(req.user!,uploadPregnancyId,householdId,legacyKey||undefined);if(context.context_woman_id!==womanId)throw new Error("Legacy UF woman mismatch");}
        else await assertContextualUufAllowed(req.user!,uploadPregnancyId,householdId,womanId,responseId,!!legacyTask);
      }
      const sha256 = createHash("sha256").update(req.file.buffer).digest("hex");
      const [existingById] = await db.select().from(schema.formAttachments)
        .where(eq(schema.formAttachments.attachment_id, attachmentId)).limit(1);
      if (existingById) {
        if (
          existingById.sha256 !== sha256 || existingById.form_response_id !== responseId ||
          existingById.household_id !== householdId || existingById.woman_id !== womanId
        ) {
          return sendError(res, 409, "ATTACHMENT_ID_CONFLICT", "Attachment ID already contains different data");
        }
        return sendSuccess(res, { attachment_id: attachmentId, relative_path: existingById.relative_path });
      }

      const [existingSequence] = await db.select().from(schema.formAttachments)
        .where(and(
          eq(schema.formAttachments.form_response_id, responseId),
          eq(schema.formAttachments.question_name, questionName),
          eq(schema.formAttachments.report_sequence, sequence),
          eq(schema.formAttachments.image_sequence, imageSequence),
        )).limit(1);
      if (existingSequence) {
        return sendError(res, 409, "ATTACHMENT_SEQUENCE_CONFLICT", "This report image is already uploaded");
      }

      const location = buildFormAttachmentLocation({
        householdId,
        womanId,
        responseId,
        sequence,
        imageSequence,
        attachmentId,
        mimeType: req.file.mimetype,
        category: isAncCard ? "ANC" : undefined,
      });
      await mkdir(location.directory, { recursive: true });
      const temporaryPath = `${location.absolutePath}.${randomUUID()}.tmp`;
      await writeFile(temporaryPath, req.file.buffer, { flag: "wx" });
      await rename(temporaryPath, location.absolutePath);
      writtenPath = location.absolutePath;

      await db.insert(schema.formAttachments).values({
        attachment_id: attachmentId,
        form_response_id: responseId,
        form_code: formCode,
        question_name: questionName,
        household_id: householdId,
        woman_id: womanId,
        report_sequence: sequence,
        image_sequence: imageSequence,
        ultrasound_date: ultrasoundDate || null,
        display_name: displayName,
        original_file_name: req.file.originalname || null,
        stored_file_name: location.storedFileName,
        relative_path: location.relativePath,
        mime_type: req.file.mimetype,
        file_size: req.file.size,
        sha256,
        uploaded_by_user_id: req.user!.sub,
        device_id: deviceId,
        created_at: new Date(),
      });
      sendSuccess(res, { attachment_id: attachmentId, relative_path: location.relativePath }, 201);
    } catch (error) {
      if (writtenPath) await rm(writtenPath, { force: true }).catch(() => {});
      console.error("Attachment upload error:", error);
      sendError(res, 500, "ATTACHMENT_UPLOAD_ERROR", "Could not store form attachment");
    }
  },
);

/**
 * POST /api/v1/sync/push
 * Push data from device to backend
 */
router.post(
  "/push",
  optionalAuth,
  async (req: Request, res: Response) => {
  try {
    const { device_id: deviceId, records, client_time_utc: clientTimeUtc } = req.body;

    if (!deviceId || !Array.isArray(records)) {
      return sendError(res, 400, "INVALID_REQUEST", "Missing device_id or records");
    }

    const [device] = await db
      .select()
      .from(schema.devices)
      .where(eq(schema.devices.device_id, deviceId))
      .limit(1);

    if (rejectUnauthorizedDevice(res, device)) return;

    // Legacy finalized outboxes may upload without a bearer token. A dashboard-only
    // supervisor device must never use that path to submit under another worker.
    if (!req.user && device.user_id) {
      const [owner] = await db.select({ role: schema.users.role }).from(schema.users)
        .where(eq(schema.users.user_id, device.user_id)).limit(1);
      if (owner?.role === "field_supervisor") {
        return sendError(res, 403, "INSUFFICIENT_PERMISSIONS", "Supervisors cannot upload field data");
      }
    }

    if (req.user && device.user_id !== req.user.sub) {
      return sendError(res, 403, "DEVICE_USER_MISMATCH", "Device is not registered to this user");
    }

    let accepted = 0;
    const acceptedRecords: string[] = [];
    const classifiedRecords: SyncClassification[] = [];
    const duplicates: string[] = [];
    const errors: { id: string; error: string }[] = [];
    let syncLogUserId = req.user?.sub ?? null;

    for (const record of records) {
      try {
        const { type, data: incomingData } = record;
        const data = type === "form_response" && incomingData ? {
          ...incomingData,
          answers_json: stripHouseholdGpsMetadata(incomingData.answers_json),
          prefill_snapshot_json: stripHouseholdGpsMetadata(incomingData.prefill_snapshot_json),
        } : incomingData;
        const recordId = data?.id ?? data?.task_key ?? "unknown";
        const recordUser = await resolveSyncPushUser(req, data?.user_id);
        if (!recordUser) {
          errors.push({
            id: recordId,
            error: req.user
              ? "Submitted user_id does not match authenticated user"
              : "Missing or invalid submitted user_id",
          });
          continue;
        }

        if (recordUser.role === "field_supervisor") {
          return sendError(res, 403, "INSUFFICIENT_PERMISSIONS", "Supervisors cannot upload field data");
        }

        const dataAccessProfile = await getDataAccessProfile(recordUser);
        if (!dataAccessProfile.can_access_raw_crfs) {
          errors.push({ id: recordId, error: "Submitted user does not have raw CRF access" });
          continue;
        }
        syncLogUserId ??= recordUser.sub;

        if (type === "form_response") {
          const {
            id,
            task_id,
            task_key,
            form_code,
            form_version,
            answers_json,
            prefill_snapshot_json,
            submitted_at,
          } = data;

          if (!id) {
            errors.push({ id: "unknown", error: "Missing form_response id" });
            continue;
          }

          // A retry of the exact same immutable response is idempotent. It is
          // not a second completion and must not be moved to Upload Errors
          // merely because the device lost the first HTTP response.
          const existing = await db
            .select()
            .from(schema.formResponses)
            .where(eq(schema.formResponses.response_id, id))
            .limit(1);

          if (existing.length > 0) {
            const existingStatus = existing[0].response_status || "primary";
            if (UPLOAD_ERROR_RESPONSE_STATUSES.has(existingStatus)) {
              classifiedRecords.push({
                id,
                status: existingStatus,
                error:
                  existingStatus === "duplicate"
                    ? "This form has already been submitted on the server"
                    : `Server classified this form as ${existingStatus}`,
                household_id: existing[0].household_id,
                subject_id: existing[0].subject_id,
              });
            } else {
              acceptedRecords.push(id);
            }
            accepted++;
            continue;
          }

          const scope = resolveRecordScope(data);
          if (!(await canAccessLocation(recordUser, scope.site_id, scope.locality_code, scope.household_id))) {
            errors.push({ id, error: "Record is outside the user's assigned area scope" });
            continue;
          }

          const classification = await db.transaction(async (tx) =>
            runWithDb(tx as unknown as typeof db, async () => {
              // PostgreSQL transaction advisory locks make the first valid
              // server commit authoritative even when two devices sync the
              // same woman at the same instant.
              // Pregnancy follow-ups share the woman's pathway lock so death cannot
              // race a stale WQ/PEF/PSF or a different pregnancy task.
              let maternalWomanId: string | null = null;
              const incomingFormCode = String(form_code || "").toUpperCase();
              if (["WQ", "PSF", "PEF", "PFF", "UF", "POF", "BAF", "SBF"].includes(incomingFormCode)) {
                const [knownTask] = (task_id || task_key) ? await tx.select().from(schema.followUpTasks)
                  .where(task_id ? eq(schema.followUpTasks.task_id, task_id) : eq(schema.followUpTasks.task_key, task_key))
                  .limit(1) : [];
                maternalWomanId = await resolveTaskWomanId(knownTask ?? {
                  subject_type: data.subject_type || (["PFF", "UF", "POF", "BAF", "SBF"].includes(incomingFormCode) ? "pregnancy" : "woman"),
                  subject_id: data.subject_id,
                });
                if (maternalWomanId) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`woman-pathway|${knownTask?.household_id || data.household_id}|${maternalWomanId}`}, 0))`);
              }
              const submissionLockKey = buildSubmissionLockKey(data);
              await tx.execute(
                sql`select pg_advisory_xact_lock(hashtextextended(${submissionLockKey}, 0))`,
              );

              // The optimistic check above keeps ordinary retries cheap. This
              // second check is required after the lock for two simultaneous
              // retries of the same immutable response ID.
              const [existingAfterLock] = await tx
                .select()
                .from(schema.formResponses)
                .where(eq(schema.formResponses.response_id, id))
                .limit(1);
              if (existingAfterLock) {
                const existingStatus = existingAfterLock.response_status || "primary";
                return UPLOAD_ERROR_RESPONSE_STATUSES.has(existingStatus)
                  ? {
                      id,
                      status: existingStatus,
                      error:
                        existingStatus === "duplicate"
                          ? "This form has already been submitted on the server"
                          : `Server classified this form as ${existingStatus}`,
                      household_id: existingAfterLock.household_id,
                      subject_id: existingAfterLock.subject_id,
                    }
                  : null;
              }

              let canonicalTask: typeof schema.followUpTasks.$inferSelect | undefined;
              if (task_key) {
                [canonicalTask] = await tx
                  .select()
                  .from(schema.followUpTasks)
                  .where(
                    and(
                      eq(schema.followUpTasks.task_key, task_key),
                      data.household_id
                        ? eq(schema.followUpTasks.household_id, data.household_id)
                        : undefined,
                      data.subject_id && String(form_code).toUpperCase() !== "BAF"
                        ? eq(schema.followUpTasks.subject_id, data.subject_id)
                        : undefined,
                      form_code ? eq(schema.followUpTasks.form_code, form_code) : undefined,
                    ),
                  )
                  .limit(1);
              }
              if (!canonicalTask && task_id) {
                [canonicalTask] = await tx
                  .select()
                  .from(schema.followUpTasks)
                  .where(eq(schema.followUpTasks.task_id, task_id))
                  .limit(1);
              }
              let canonicalTaskId = canonicalTask?.task_id || task_id || null;

              const priorTaskResponses = canonicalTask?.task_id
                ? await tx
                    .select()
                    .from(schema.formResponses)
                    .where(eq(schema.formResponses.task_id, canonicalTask.task_id))
                : [];
              const primaryTaskResponse = priorTaskResponses.find(
                (candidate) => !UPLOAD_ERROR_RESPONSE_STATUSES.has(candidate.response_status || "primary"),
              );

              const formCode = String(form_code || "").toUpperCase();
              const subjectId = data.subject_id ? String(data.subject_id) : null;
              const householdId = data.household_id ? String(data.household_id) : null;
              let legacyOrphanUf=false;
              if(formCode==="UF"&&!canonicalTask&&(task_id||task_key)) {
                if(data.subject_type!=="pregnancy"||!subjectId||!householdId)throw new Error("Legacy UF pregnancy identity mismatch");
                const legacyContext=await assertLegacyUfContext(req.user!,subjectId,householdId,task_key||undefined);
                if(answers_json?.uf_pregnancy_id&&![subjectId,legacyContext.answers_json?.pef_pregnancy_id].includes(answers_json.uf_pregnancy_id))throw new Error("Legacy UF answer pregnancy mismatch");
                if(answers_json?.uf_upload_only===true||Object.prototype.hasOwnProperty.call(answers_json||{},"uf_ultrasound_reports")){
                  const uploaded=await tx.select().from(schema.formAttachments).where(eq(schema.formAttachments.form_response_id,id));
                  assertLegacyUfUploadReferences(task_key||undefined,answers_json,uploaded,{responseId:id,householdId,womanId:legacyContext.context_woman_id,userId:req.user!.sub});
                }
                legacyOrphanUf=true;canonicalTaskId=null;
              }
              const pathwayResponses = householdId && subjectId && ["WQ", "PEF", "PSF"].includes(formCode)
                ? await tx
                    .select()
                    .from(schema.formResponses)
                    .where(
                      and(
                        eq(schema.formResponses.household_id, householdId),
                        eq(schema.formResponses.subject_id, subjectId),
                        inArray(schema.formResponses.form_code, ["WQ", "PEF", "PSF"]),
                      ),
                    )
                : [];
              const acceptedPef = pathwayResponses.find(
                (candidate) =>
                  candidate.form_code === "PEF" &&
                  !UPLOAD_ERROR_RESPONSE_STATUSES.has(candidate.response_status || "primary"),
              );
              const acceptedWq = pathwayResponses.find(
                (candidate) =>
                  candidate.form_code === "WQ" &&
                  !UPLOAD_ERROR_RESPONSE_STATUSES.has(candidate.response_status || "primary") &&
                  !["revisit_needed", "superseded_revisit"].includes(candidate.response_status || ""),
              );
              let psfResumedAfterNeverPregnantPff = false;
              if (acceptedPef && formCode === "PSF" && householdId && subjectId) {
                const womanPregnancies = await tx
                  .select({ pregnancy_id: schema.pregnancies.pregnancy_id, pregnancy_status: schema.pregnancies.pregnancy_status })
                  .from(schema.pregnancies)
                  .where(and(
                    eq(schema.pregnancies.woman_id, subjectId),
                    eq(schema.pregnancies.household_id, householdId),
                  ));
                if (!womanPregnancies.some((pregnancy) => pregnancy.pregnancy_status === "active") && womanPregnancies.length) {
                  const completedPff = await tx
                    .select({ subject_id: schema.formResponses.subject_id, answers_json: schema.formResponses.answers_json, response_status: schema.formResponses.response_status })
                    .from(schema.formResponses)
                    .where(and(
                      eq(schema.formResponses.form_code, "PFF"),
                      eq(schema.formResponses.household_id, householdId),
                      inArray(schema.formResponses.subject_id, womanPregnancies.map((pregnancy) => pregnancy.pregnancy_id)),
                    ));
                  psfResumedAfterNeverPregnantPff = canResumePsfAfterNeverPregnantPff(
                    womanPregnancies,
                    completedPff.filter((candidate) => !UPLOAD_ERROR_RESPONSE_STATUSES.has(candidate.response_status || "primary")),
                  );
                }
              }

              let responseClassification: SyncClassification | null = null;
              let primaryConflictResponse = primaryTaskResponse || null;
              const taskStatus = String(canonicalTask?.status || "").toLowerCase();

              if (await isWomanTerminated(maternalWomanId)) {
                responseClassification = {
                  id, status: "invalid_rejected",
                  error: "Woman is terminated from the study; this task is no longer active",
                  household_id: householdId, subject_id: subjectId,
                };
              } else if (acceptedPef && formCode === "PEF") {
                primaryConflictResponse = acceptedPef;
                responseClassification = {
                  id,
                  status: "duplicate",
                  error: "This PEF has already been submitted on the server for this woman",
                  household_id: householdId,
                  subject_id: subjectId,
                };
              } else if (acceptedPef && (formCode === "WQ" || (formCode === "PSF" && !psfResumedAfterNeverPregnantPff))) {
                primaryConflictResponse = acceptedPef;
                responseClassification = {
                  id,
                  status: "invalid_rejected",
                  error:
                    formCode === "PSF"
                      ? "PSF cannot be submitted because PEF is already completed on the server for this woman"
                      : "BWQ cannot be submitted because this woman's workflow has already advanced to PEF",
                  household_id: householdId,
                  subject_id: subjectId,
                };
              } else if (primaryTaskResponse) {
                responseClassification = {
                  id,
                  status: "duplicate",
                  error: "This form has already been submitted on the server",
                  household_id: householdId,
                  subject_id: subjectId,
                };
              } else if (canonicalTask && TERMINAL_TASK_STATUSES.has(taskStatus) && !(formCode === "UF" && canonicalTask.closed_reason === "uuf_contextual_entry")) {
                responseClassification = {
                  id,
                  status: "invalid_rejected",
                  error: "This task is no longer active because the server workflow has already advanced",
                  household_id: householdId,
                  subject_id: subjectId,
                };
              } else if (hasUnresolvedTaskReference(task_id,task_key,canonicalTask,legacyOrphanUf)) {
                if (formCode === "WQ" && householdId) {
                  await requireSyncedHouseholdBaseline(householdId);
                }
                let validDirectPef = false;
                if (isDirectContextualPef(data) && acceptedWq) {
                  validDirectPef = !isPregnantWqAnswer(await getEffectiveFormAnswers(acceptedWq));
                }
                if (!validDirectPef) {
                  responseClassification = {
                    id,
                    status: "invalid_rejected",
                    error: "This local task is not present in the authoritative server workflow",
                    household_id: householdId,
                    subject_id: subjectId,
                  };
                }
              } else if (
                formCode === "WQ" &&
                acceptedWq &&
                canonicalTask?.generation_source !== "wq_revisit"
              ) {
                primaryConflictResponse = acceptedWq;
                responseClassification = {
                  id,
                  status: "duplicate",
                  error: "This BWQ has already been submitted on the server for this woman",
                  household_id: householdId,
                  subject_id: subjectId,
                };
              }

              if (formCode === "UF" && (task_id || task_key) && !legacyOrphanUf) {
                if (!canonicalTask || canonicalTask.task_type !== "UF" || canonicalTask.household_id !== householdId || canonicalTask.subject_id !== subjectId || canonicalTask.site_id !== scope.site_id || canonicalTask.locality_code !== scope.locality_code) throw new Error("UUF task identity mismatch");
              }
              if(formCode==="UF"&&canonicalTask&&(answers_json?.uf_upload_only===true||Object.prototype.hasOwnProperty.call(answers_json||{},"uf_ultrasound_reports"))){
                const context=await assertLegacyUfContext(req.user!,subjectId!,householdId!,canonicalTask.task_key);
                const uploaded=await tx.select().from(schema.formAttachments).where(eq(schema.formAttachments.form_response_id,id));
                assertUploadedUufReferences(answers_json,uploaded,{responseId:id,householdId:householdId!,womanId:context.context_woman_id,userId:req.user!.sub});
              }
              if (formCode === "UF" && !responseClassification && !canonicalTask && !legacyOrphanUf) {
                if (data.subject_type !== "pregnancy" || !subjectId || (answers_json?.uf_pregnancy_id && answers_json.uf_pregnancy_id !== subjectId)) throw new Error("UUF pregnancy identity mismatch");
                await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`contextual-uuf|${subjectId}`},0))`);
                const context=await assertContextualUufAllowed(req.user!, answers_json?.uf_pregnancy_id || subjectId, householdId || "", undefined, id);
                const uploaded=await tx.select().from(schema.formAttachments).where(eq(schema.formAttachments.form_response_id,id));
                assertUploadedUufReferences(answers_json,uploaded,{responseId:id,householdId:householdId || "",womanId:context.context_woman_id,userId:req.user!.sub});
              }
              await tx.insert(schema.formResponses).values({
                form_response_id: id,
                response_id: id,
                site_id: scope.site_id,
                locality_code: scope.locality_code,
                household_id: data.household_id,
                visit_id: data.visit_id,
                task_id: canonicalTaskId,
                form_code,
                form_version,
                subject_type: data.subject_type,
                subject_id: data.subject_id,
                prefill_snapshot_json,
                answers_json,
                created_offline_at: submitted_at ? new Date(submitted_at) : new Date(),
                device_id: deviceId,
                submitted_by_user_id: recordUser.sub,
                synced_at: new Date(),
                response_status: responseClassification?.status || "primary",
                created_at: new Date(),
              });

              if (responseClassification) {
                const now = new Date();
                if (responseClassification.status === "duplicate" && primaryConflictResponse) {
                  await tx.insert(schema.domainEvents).values({
                    event_id: randomUUID(),
                    event_type: DUPLICATE_EVENT_TYPES[formCode] || "duplicate_form_submission",
                    site_id: scope.site_id,
                    locality_code: scope.locality_code,
                    household_id: householdId,
                    subject_type: data.subject_type || null,
                    subject_id: subjectId,
                    task_id: canonicalTaskId,
                    form_response_id: id,
                    event_datetime: submitted_at ? new Date(submitted_at) : now,
                    created_offline_at: submitted_at ? new Date(submitted_at) : null,
                    device_id: deviceId,
                    sync_status: "synced",
                    apply_status: "held_duplicate",
                    created_at: now,
                  });
                }
                await tx
                  .insert(schema.dataQualityFlags)
                  .values({
                    flag_id: `${responseClassification.status}:${primaryConflictResponse?.form_response_id || canonicalTaskId || "workflow"}:${id}`,
                    site_id: scope.site_id,
                    flag_type:
                      responseClassification.status === "duplicate"
                        ? "duplicate_task_completion"
                        : "workflow_submission_conflict",
                    subject_type: data.subject_type || null,
                    subject_id: subjectId,
                    task_id: canonicalTaskId,
                    primary_response_id: primaryConflictResponse?.form_response_id || null,
                    duplicate_response_id: id,
                    severity: "warning",
                    status: "open",
                    created_at: now,
                  })
                  .onConflictDoNothing();
                return responseClassification;
              }

              if (Object.prototype.hasOwnProperty.call(data, "generated_task_keys")) {
                await withGeneratedTaskKeys(data.generated_task_keys, () => processFormResponse(id), formCode,async key=>{const p=key.split("|");if(p[0]!==householdId)return false;await assertLegacyUfContext(req.user!,p[2],p[0],key);return true;},async key=>{const p=key.split("|");const negativePath=formCode==="WQ"||formCode==="PEF"&&Number(answers_json?.pef_on_spot_upt_result)===2||formCode==="PFF"&&Number(answers_json?.pff_pregnancy_status)===3;return negativePath&&!!maternalWomanId&&p[0]===householdId&&p[2]===maternalWomanId&&!await isWomanPsfAgeEligible(maternalWomanId);});
              } else {
                await processFormResponse(id);
              }
              const [processedResponse] = await tx
                .select({
                  response_status: schema.formResponses.response_status,
                })
                .from(schema.formResponses)
                .where(eq(schema.formResponses.form_response_id, id))
                .limit(1);
              const responseStatus = processedResponse?.response_status || "primary";
              if (responseStatus && responseStatus !== "primary") {
                const handlerClassification = {
                  id,
                  status: responseStatus,
                  error:
                    responseStatus === "duplicate"
                      ? "This form has already been submitted on the server"
                      : `Form response classified as ${responseStatus}`,
                  household_id: householdId,
                  subject_id: subjectId,
                };
                if (UPLOAD_ERROR_RESPONSE_STATUSES.has(responseStatus)) {
                  return handlerClassification;
                }
              }

              if (canonicalTaskId) {
                await tx
                  .update(schema.followUpTasks)
                  .set({ status: "completed" })
                  .where(eq(schema.followUpTasks.task_id, canonicalTaskId));
              }
              return null;
            }),
          );

          if (classification) {
            classifiedRecords.push(classification);
          }

          accepted++;
          acceptedRecords.push(id);
        } else if (type === "task_attempt") {
          const { id, task_id, attempt_number, outcome, notes, attempted_at } = data;

          if (!id) {
            errors.push({ id: "unknown", error: "Missing task_attempt id" });
            continue;
          }

          // Check if already exists
          const existing = await db
            .select()
            .from(schema.taskAttempts)
            .where(eq(schema.taskAttempts.attempt_id, id))
            .limit(1);

          if (existing.length > 0) {
            duplicates.push(id);
            continue;
          }

          const [task] = await db
            .select()
            .from(schema.followUpTasks)
            .where(eq(schema.followUpTasks.task_id, task_id))
            .limit(1);

          if (!task) {
            errors.push({ id, error: "Task not found for attempt" });
            continue;
          }

          if (!(await canAccessLocation(recordUser, task.site_id, task.locality_code, task.household_id))) {
            errors.push({ id, error: "Task attempt is outside the user's assigned area scope" });
            continue;
          }

          await db.transaction(async (tx) =>
            runWithDb(tx as unknown as typeof db, async () => {
              await tx.insert(schema.taskAttempts).values({
                attempt_id: id,
                task_id,
                attempt_number,
                attempted_at: attempted_at ? new Date(attempted_at) : new Date(),
                device_id: deviceId,
                attempted_by_user_id: recordUser.sub,
                outcome,
                notes,
                created_at: new Date(),
              });
            }),
          );

          accepted++;
          acceptedRecords.push(id);
        } else if (type === "domain_event") {
          const { id, event_type } = data;

          if (!id) {
            errors.push({ id: "unknown", error: "Missing domain_event id" });
            continue;
          }

          // Check if already exists
          const existing = await db
            .select()
            .from(schema.domainEvents)
            .where(eq(schema.domainEvents.event_id, id))
            .limit(1);

          if (existing.length > 0) {
            duplicates.push(id);
            continue;
          }

          if (!data.form_response_id || !event_type) {
            errors.push({
              id,
              error: "Domain events must reference finalized evidence and canonical event type",
            });
            continue;
          }

          const alreadyPromoted = await db
            .select()
            .from(schema.domainEvents)
            .where(
              and(
                eq(schema.domainEvents.form_response_id, data.form_response_id),
                eq(schema.domainEvents.event_type, event_type),
              ),
            )
            .limit(1);

          if (alreadyPromoted.length > 0) {
            duplicates.push(id);
            continue;
          }

          errors.push({
            id,
            error: "Domain event does not match a server-promoted canonical event",
          });
        } else if (type === "task") {
          const { task_key, status, updated_at } = data;

          if (!task_key) {
            errors.push({ id: data.id || "unknown", error: "Missing task_key" });
            continue;
          }

          const [task] = await db
            .select()
            .from(schema.followUpTasks)
            .where(eq(schema.followUpTasks.task_key, task_key))
            .limit(1);

          if (!task) {
            errors.push({ id: task_key, error: "Task not found" });
            continue;
          }

          if (!(await canAccessLocation(recordUser, task.site_id, task.locality_code, task.household_id))) {
            errors.push({ id: task_key, error: "Task is outside the user's assigned area scope" });
            continue;
          }

          await db.transaction(async (tx) =>
            runWithDb(tx as unknown as typeof db, async () => {
              await tx
                .update(schema.followUpTasks)
                .set({
                  status,
                  updated_at: updated_at ? new Date(updated_at) : new Date(),
                })
                .where(eq(schema.followUpTasks.task_key, task_key));
            }),
          );

          accepted++;
          acceptedRecords.push(task_key);
        } else {
          errors.push({
            id: data?.id || "unknown",
            error: `Unsupported sync record type: ${type}`,
          });
        }
      } catch (recordError) {
        errors.push({
          id: record.data?.id || "unknown",
          error: recordError instanceof Error ? recordError.message : "Unknown error",
        });
      }
    }

    // Log sync event
    try {
      await db.insert(schema.syncLogs).values({
        sync_log_id: `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        device_id: deviceId,
        user_id: syncLogUserId ?? device.user_id ?? "unknown",
        direction: "push",
        records_sent: accepted + errors.length,
        records_received: accepted,
        conflicts_detected: duplicates.length,
        started_at: new Date(),
        completed_at: new Date(),
        status: errors.length > 0 ? "partial_success" : "success",
      });
    } catch (logError) {
      errors.push({
        id: "sync_log",
        error: logError instanceof Error ? logError.message : "Failed to write sync log",
      });
    }

    sendSuccess(res, {
      clock: buildSyncClockMetadata(clientTimeUtc),
      accepted,
      accepted_records: acceptedRecords,
      classified_records: classifiedRecords,
      duplicates,
      errors,
    });
  } catch (error) {
    console.error("Sync push error:", error);
    sendError(res, 500, "SYNC_PUSH_ERROR", "Error processing sync data");
  }
  },
);

export default router;
