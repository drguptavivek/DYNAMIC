import { stripHouseholdGpsMetadata } from "../../../../shared/householdGpsStorage.cjs";
import { mergeBhqDraftCorrections } from "../../../../shared/bhqDraftCorrections.cjs";
/**
 * Persists mutable questionnaire drafts in browser storage or the shared native SQLite database.
 */
import { deriveDraftIndexFields, getDraftHouseholdId, getDraftSubjectId } from "./draftPendingForms.js";
import { draftMatchesPsfStoppedTask } from "../tasks/psfTrackingStop.js";

const DRAFT_STORAGE_KEY = "dynamic_questionnaire_drafts_v1";

function getWebStorage() {
  if (typeof window === "undefined" || !window.localStorage) return null;
  return window.localStorage;
}

function nowIso() {
  return new Date().toISOString();
}

function createDraftId(formCode) {
  const randomId =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${formCode}-draft-${randomId}`;
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value || "") || fallback;
  } catch {
    return fallback;
  }
}

async function isPsfStoppedDraft(draft) {
  if (draft?.draft_status !== "active" || draft.submitted_form_response_id) return false;
  if (!["PSF", "PEF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF"].includes(String(draft.form_code || "").toUpperCase())) return false;
  const storage = getWebStorage();
  const tasks = storage
    ? parseJson(storage.getItem("dynamic_web_sqlite_v2"), {}).follow_up_tasks || []
    : (await getNativeDatabase()).getAllSync(`SELECT id, task_key, household_id, subject_id, woman_id, pregnancy_id, task_type, status, lifecycle_status, closed_reason
        FROM follow_up_tasks WHERE closed_reason LIKE 'psf_tracking_stopped:%'`);
  return tasks.some(task => draftMatchesPsfStoppedTask(draft, task));
}

// Test-only seam: lets tests inject a fake SQLite-like db without touching the
// real (native-only) taskSchema/offlineDatabase import chain. Left unset in
// production, so getNativeDatabase() behaves exactly as before.
let nativeDatabaseOverride = null;

export function __setNativeDatabaseForTests(db) {
  nativeDatabaseOverride = db;
}

// Guards the one-time questionnaire_drafts index-column backfill so it only
// runs once per process (the sync_meta key it writes makes it a no-op across
// process restarts too). Reset alongside the test-only db override so tests
// that swap in a fresh fake db can exercise it again if needed.
let draftIndexBackfillRan = false;

async function getNativeDatabase() {
  if (nativeDatabaseOverride) return nativeDatabaseOverride;
  const { getDb, runQuestionnaireDraftIndexBackfill } = await import("../tasks/taskSchema.js");
  const db = getDb();
  if (!draftIndexBackfillRan) {
    draftIndexBackfillRan = true;
    runQuestionnaireDraftIndexBackfill(db);
  }
  return db;
}

function decodeNativeRow(row) {
  return {
    ...row,
    json_payload: parseJson(row.json_payload, {}),
    completion_state: parseJson(row.completion_state, {}),
  };
}

// Narrowed native-only query helpers. These never load the whole table: every
// caller supplies a WHERE clause (even if it is a literal "1=1"), so the hot
// autosave/worklist paths only decode the rows they actually need.
async function queryRows(whereSql, params = [], orderBySql) {
  const db = await getNativeDatabase();
  const sql = `SELECT * FROM questionnaire_drafts WHERE ${whereSql}${
    orderBySql ? ` ORDER BY ${orderBySql}` : ""
  }`;
  const rows = typeof db.getAllAsync === "function"
    ? await db.getAllAsync(sql, params)
    : db.getAllSync(sql, params);
  return rows.map(decodeNativeRow);
}

async function queryFirstRow(whereSql, params = [], orderBySql) {
  const db = await getNativeDatabase();
  const sql = `SELECT * FROM questionnaire_drafts WHERE ${whereSql}${
    orderBySql ? ` ORDER BY ${orderBySql}` : ""
  }`;
  const row = typeof db.getFirstAsync === "function"
    ? await db.getFirstAsync(sql, params)
    : db.getFirstSync(sql, params);
  return row ? decodeNativeRow(row) : null;
}

// Native save/resume matching only needs identity, lifecycle, timestamps, and
// the denormalized matching columns. Keep this projection separate from
// queryRows(): loading an existing draft by id must not parse its potentially
// large answer payload just to preserve draft_id/created_at, and candidate
// rows must not carry payloads into duplicate matching.
const DRAFT_MATCH_COLUMNS = [
  "draft_id",
  "draft_key",
  "form_code",
  "form_version",
  "task_id",
  "subject_type",
  "subject_id",
  "device_id",
  "user_id",
  "draft_status",
  "created_at",
  "updated_at",
  "household_id",
  "site_id",
  "locality_code",
  "woman_id",
  "structure_map_id",
  "household_number",
  "completion_state",
];

function decodeDraftMatchRow(row) {
  const match = {};
  for (const column of DRAFT_MATCH_COLUMNS) match[column] = row[column];
  // Identity helpers intentionally use denormalized columns first. Leaving
  // this empty makes accidental payload reads visible in tests and prevents
  // a caller from treating a summary as a resumable full draft.
  match.json_payload = {};
  match.completion_state = typeof row.completion_state === "string" &&
    (row.completion_state.includes('"bhq_admin_') || row.completion_state.includes('"admin_workflow_withdrawal"'))
    ? parseJson(row.completion_state, {}) : {};
  return match;
}

async function queryDraftMatchRows(whereSql, params = [], orderBySql) {
  const db = await getNativeDatabase();
  const columnsSql = DRAFT_MATCH_COLUMNS.join(", ");
  const sql = `SELECT ${columnsSql} FROM questionnaire_drafts WHERE ${whereSql}${
    orderBySql ? ` ORDER BY ${orderBySql}` : ""
  }`;
  const rows = typeof db.getAllAsync === "function"
    ? await db.getAllAsync(sql, params)
    : db.getAllSync(sql, params);
  return rows.map(decodeDraftMatchRow);
}

async function queryFirstDraftMatchRow(whereSql, params = [], orderBySql) {
  const db = await getNativeDatabase();
  const columnsSql = DRAFT_MATCH_COLUMNS.join(", ");
  const sql = `SELECT ${columnsSql} FROM questionnaire_drafts WHERE ${whereSql}${
    orderBySql ? ` ORDER BY ${orderBySql}` : ""
  }`;
  const row = typeof db.getFirstAsync === "function"
    ? await db.getFirstAsync(sql, params)
    : db.getFirstSync(sql, params);
  return row ? decodeDraftMatchRow(row) : null;
}

// form_code/form_version/user_id are components of both buildDraftIdentityKey
// and buildDraftHouseholdUserKey (see below), so scoping to
// draft_status='active' AND form_code AND form_version AND user_id is a
// lossless narrowing for every fallback lookup that needs to inspect
// json_payload in JS. Null/'' are folded onto the same bucket ("none") that
// normalizePart() uses for JS key comparisons, so a NULL column still matches
// an unset context field.
function activeScopeWhereSql() {
  // form_code is NOT NULL and always populated, so compare it directly: an
  // expression on the column would stop SQLite using the
  // (draft_status, form_code, ...) index prefix.
  return (
    "draft_status = 'active'" +
    " AND form_code = ?" +
    " AND COALESCE(NULLIF(form_version, ''), 'none') = ?" +
    " AND COALESCE(NULLIF(user_id, ''), 'none') = ?"
  );
}

function activeScopeParams(formCode, formVersion, userId) {
  return [normalizePart(formCode), normalizePart(formVersion), normalizePart(userId)];
}

// Exclude unrelated interviews before SQLite sends answer blobs across the
// native bridge. Keep legacy rows without indexed identity and exact task keys
// for the existing JS identity checks, including conflicts on autosave.
function activeInterviewScope({ formCode, formVersion, userId, householdId, subjectId, payload }, draftKey) {
  const household = String(formCode || "").toUpperCase() === "HHQ";
  const column = household ? "household_id" : "subject_id";
  const id = household ? getPayloadHouseholdId(payload, subjectId, householdId)
    : subjectId || getDraftSubjectId({ json_payload: payload });
  return [
    activeScopeWhereSql() + ` AND (${column} = ? OR ${column} IS NULL OR ${column} = '' OR draft_key = ?)`,
    [...activeScopeParams(formCode, formVersion, userId), normalizePart(id), draftKey],
  ];
}

async function readRows() {
  const storage = getWebStorage();
  if (storage) {
    const rows = parseJson(storage.getItem(DRAFT_STORAGE_KEY), []);
    return Array.isArray(rows) ? rows : [];
  }

  const db = await getNativeDatabase();
  return db.getAllSync("SELECT * FROM questionnaire_drafts").map(decodeNativeRow);
}

async function persistDraft(draft) {
  draft = stripHouseholdGpsMetadata(draft);
  if (await isPsfStoppedDraft(draft)) throw new Error("Pregnancy tracking has stopped for this woman. This task and its draft are no longer available.");
  // Computed fresh on every write so household_id/site_id/woman_id/etc. stay
  // in sync with json_payload, whether persistDraft is called with a
  // brand-new draft (no columns yet) or a decoded existing row (columns
  // already set from a prior write) that only had draft_status/updated_at
  // changed — getDraftHouseholdId()/getDraftSiteId()/etc. prefer an existing
  // column, so recomputing is a no-op in that case.
  const derived = deriveDraftIndexFields(draft);

  const storage = getWebStorage();
  if (storage) {
    const savedRows = parseJson(storage.getItem(DRAFT_STORAGE_KEY), []);
    const rows = Array.isArray(savedRows) ? savedRows : [];
    const enriched = { ...draft, ...derived };
    const index = rows.findIndex((row) => row.draft_id === draft.draft_id);
    if (index >= 0 && draft.draft_status === "active" && rows[index].draft_status !== "active") {
      throw new Error("This draft has already ended. Open its current task instead of saving it again.");
    }
    if (index >= 0) rows[index] = enriched;
    else rows.unshift(enriched);
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rows));
    return;
  }

  const db = await getNativeDatabase();
  if (draft.draft_status === "active") {
    const existing = db.getFirstSync("SELECT draft_status FROM questionnaire_drafts WHERE draft_id = ?", [draft.draft_id]);
    if (existing && existing.draft_status !== "active") {
      throw new Error("This draft has already ended. Open its current task instead of saving it again.");
    }
  }
  db.runSync(
    `INSERT OR REPLACE INTO questionnaire_drafts (
      draft_id, draft_key, form_code, form_version, task_id, subject_type, subject_id,
      device_id, user_id, json_payload, completion_state, draft_status,
      submitted_form_response_id, created_at, updated_at,
      household_id, site_id, locality_code, woman_id, structure_map_id,
      household_number, answer_count, respondent_label
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      draft.draft_id,
      draft.draft_key,
      draft.form_code,
      draft.form_version || null,
      draft.task_id || null,
      draft.subject_type || null,
      draft.subject_id || null,
      draft.device_id,
      draft.user_id,
      JSON.stringify(draft.json_payload || {}),
      JSON.stringify(draft.completion_state || {}),
      draft.draft_status,
      draft.submitted_form_response_id || null,
      draft.created_at,
      draft.updated_at,
      derived.household_id,
      derived.site_id,
      derived.locality_code,
      derived.woman_id,
      derived.structure_map_id,
      derived.household_number,
      derived.answer_count,
      derived.respondent_label,
    ],
  );
}

function normalizePart(value) {
  return value === undefined || value === null || value === "" ? "none" : String(value);
}

export async function removeQuestionnaireDraft(draftId) {
  if (!draftId) return false;

  const storage = getWebStorage();
  if (storage) {
    const rows = await readRows();
    const remaining = rows.filter((row) => row.draft_id !== draftId);
    if (remaining.length === rows.length) return false;
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(remaining));
    return true;
  }

  const db = await getNativeDatabase();
  const result = db.runSync("DELETE FROM questionnaire_drafts WHERE draft_id = ?", [draftId]);
  return Number(result?.changes || 0) > 0;
}

function normalizeHouseholdIdPart(value, width) {
  const text = String(value || "").trim();
  return text && width ? text.padStart(width, "0") : text;
}

// Prefers the questionnaire_drafts.household_id column (columnHouseholdId)
// when present, and only falls back to parsing the payload when it is
// null/undefined — mirrors the same column-first, payload-fallback pattern
// as getDraftHouseholdId() in draftPendingForms.js.
function getPayloadHouseholdId(payload, subjectId, columnHouseholdId) {
  if (columnHouseholdId) return columnHouseholdId;
  if (payload?.hhq_household_id) return payload.hhq_household_id;
  const siteId = normalizeHouseholdIdPart(payload?.hhq_site_id);
  const localityCode = normalizeHouseholdIdPart(payload?.hhq_locality_code, 2);
  const rawStructureNumber = String(payload?.hhq_structure_map_id || "").trim().toUpperCase();
  if (rawStructureNumber && !/^[A-Z0-9]{1,6}$/.test(rawStructureNumber)) return subjectId;
  const structureNumber = /^\d+$/.test(rawStructureNumber) && rawStructureNumber.length < 4
    ? rawStructureNumber.padStart(4, "0")
    : rawStructureNumber;
  const householdNumber = normalizeHouseholdIdPart(payload?.hhq_household_number, 2);
  if (siteId && localityCode && structureNumber && householdNumber) {
    return [siteId, localityCode, structureNumber, householdNumber].join("-");
  }
  return subjectId;
}

function buildDraftIdentityKey({
  formCode,
  formVersion,
  subjectId,
  deviceId,
  userId,
  payload,
  householdId: columnHouseholdId,
}) {
  const householdId = String(formCode || "").toUpperCase() === "HHQ"
    ? getPayloadHouseholdId(payload, subjectId, columnHouseholdId)
    : subjectId || getDraftSubjectId({ json_payload: payload });
  return [
    formCode,
    formVersion,
    householdId,
    deviceId,
    userId,
  ].map(normalizePart).join("|");
}

function buildDraftHouseholdUserKey({
  formCode,
  formVersion,
  subjectId,
  userId,
  payload,
  householdId: columnHouseholdId,
}) {
  const householdId = String(formCode || "").toUpperCase() === "HHQ"
    ? getPayloadHouseholdId(payload, subjectId, columnHouseholdId)
    : subjectId || getDraftSubjectId({ json_payload: payload });
  return [
    formCode,
    formVersion,
    householdId,
    userId,
  ].map(normalizePart).join("|");
}

function getDraftIdentityKey(draft) {
  return buildDraftIdentityKey({
    formCode: draft?.form_code,
    formVersion: draft?.form_version,
    subjectId: draft?.subject_id,
    deviceId: draft?.device_id,
    userId: draft?.user_id,
    payload: draft?.json_payload || {},
    householdId: draft?.household_id,
  });
}

function getDraftHouseholdUserKey(draft) {
  return buildDraftHouseholdUserKey({
    formCode: draft?.form_code,
    formVersion: draft?.form_version,
    subjectId: draft?.subject_id,
    userId: draft?.user_id,
    payload: draft?.json_payload || {},
    householdId: draft?.household_id,
  });
}

function sortNewestFirst(rows) {
  return [...rows].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}

function isWqVisitorCorrectionDraft(draft) {
  return (
    String(draft?.form_code || "").toUpperCase() === "WQ" &&
    (String(draft?.draft_key || "").includes("|wq-correction:") ||
      Boolean(draft?.completion_state?.correctionResponseId))
  );
}

function isAdminWithdrawnDraft(draft) {
  const withdrawal = draft?.completion_state?.admin_workflow_withdrawal;
  return draft?.draft_status === "superseded" && typeof withdrawal?.correction_event_id === "string" &&
    !!withdrawal.correction_event_id && Number.isFinite(Date.parse(withdrawal.withdrawn_at));
}

function sameWithdrawalContext(local, incoming) {
  return ["user_id", "form_code", "form_version", "subject_type", "subject_id"].every(key => normalizePart(local[key]) === normalizePart(incoming[key])) &&
    getDraftHouseholdId(local) === getDraftHouseholdId(incoming) &&
    (!local.task_id || !incoming.task_id || local.task_id === incoming.task_id) &&
    (local.draft_id === incoming.draft_id || !!local.task_id && local.task_id === incoming.task_id);
}

function dedupeActiveDrafts(rows) {
  const seen = new Set();
  const drafts = [];
  for (const row of sortNewestFirst(rows)) {
    if (row.draft_status !== "active") continue;
    if (isWqVisitorCorrectionDraft(row)) continue;
    const identityKey = getDraftHouseholdUserKey(row);
    if (seen.has(identityKey)) continue;
    seen.add(identityKey);
    drafts.push(row);
  }
  return drafts;
}

async function supersedeDuplicateActiveDrafts(draft, candidateRows) {
  const storage = getWebStorage();
  if (storage) {
    const rows = await readRows();
    const identityKey = getDraftIdentityKey(draft);
    const householdUserKey = getDraftHouseholdUserKey(draft);
    const duplicates = rows.filter(
      (row) =>
        row.draft_status === "active" &&
        row.draft_id !== draft.draft_id &&
        (getDraftIdentityKey(row) === identityKey || getDraftHouseholdUserKey(row) === householdUserKey),
    );
    for (const row of duplicates) {
      await persistDraft({
        ...row,
        draft_status: "superseded",
        updated_at: draft.updated_at,
      });
    }
    return;
  }

  const db = await getNativeDatabase();
  const rows =
    candidateRows ||
    (await queryRows(
      activeScopeWhereSql(),
      activeScopeParams(draft.form_code, draft.form_version, draft.user_id),
    ));
  const identityKey = getDraftIdentityKey(draft);
  const householdUserKey = getDraftHouseholdUserKey(draft);
  const duplicates = rows.filter(
    (row) =>
      row.draft_status === "active" &&
      row.draft_id !== draft.draft_id &&
      (getDraftIdentityKey(row) === identityKey || getDraftHouseholdUserKey(row) === householdUserKey),
  );
  if (duplicates.length === 0) return;

  db.runSync("BEGIN");
  try {
    for (const row of duplicates) {
      db.runSync(
        "UPDATE questionnaire_drafts SET draft_status = ?, updated_at = ? WHERE draft_id = ?",
        ["superseded", draft.updated_at, row.draft_id],
      );
    }
    db.runSync("COMMIT");
  } catch (err) {
    db.runSync("ROLLBACK");
    throw err;
  }
}

export function buildDraftKey({
  formCode,
  formVersion,
  taskId,
  keyTaskId,
  subjectType,
  subjectId,
  deviceId,
  userId,
}) {
  const taskKeyPart = keyTaskId === undefined ? taskId : keyTaskId;
  return [
    formCode,
    formVersion,
    taskKeyPart,
    subjectType,
    subjectId,
    deviceId,
    userId,
  ].map(normalizePart).join("|");
}

export async function getActiveQuestionnaireDraft(context) {
  const preferredDraftId = context?.preferredDraftId || context?.draftId;
  const storage = getWebStorage();

  if (storage) {
    const rows = await readRows();
    const preferredDraft = preferredDraftId
      ? rows.find((row) => row.draft_id === preferredDraftId && row.draft_status === "active" && isQuestionnaireDraftForContext(row, context))
      : null;
    const draftKey = buildDraftKey(context);
    let matches = rows.filter((row) => row.draft_key === draftKey && row.draft_status === "active");

    if (context?.strictDraftKey) {
      const strictMatches = matches.length ? matches : preferredDraft ? [preferredDraft] : [];
      return selectContextDraft(strictMatches, context);
    }

    if (matches.length === 0 && context?.keyTaskId !== undefined) {
      const legacyTaskDraftKey = buildDraftKey({
        ...context,
        keyTaskId: undefined,
      });
      matches = rows.filter(
        (row) => row.draft_key === legacyTaskDraftKey && row.draft_status === "active",
      );
    }

    if (matches.length === 0) {
      const identityKey = buildDraftIdentityKey(context);
      matches = rows.filter(
        (row) => row.draft_status === "active" && getDraftIdentityKey(row) === identityKey,
      );
    }

    if (matches.length === 0) {
      const householdUserKey = buildDraftHouseholdUserKey(context);
      matches = rows.filter(
        (row) => row.draft_status === "active" && getDraftHouseholdUserKey(row) === householdUserKey,
      );
    }

    const sortedMatches = sortNewestFirst(matches.length ? matches : preferredDraft ? [preferredDraft] : []);
    return selectContextDraft(sortedMatches, context);
  }

  const draftKey = buildDraftKey(context);
  let matches = await queryRows(
    "draft_key = ? AND draft_status = 'active'",
    [draftKey],
    "updated_at DESC",
  );

  if (context?.strictDraftKey) {
    const preferredDraft =
      matches.length === 0 && preferredDraftId
        ? await queryFirstRow("draft_id = ? AND draft_status = 'active'", [preferredDraftId])
        : null;
    return selectContextDraft(matches.length ? matches : preferredDraft ? [preferredDraft] : [], context);
  }

  if (matches.length === 0 && context?.keyTaskId !== undefined) {
    const legacyTaskDraftKey = buildDraftKey({
      ...context,
      keyTaskId: undefined,
    });
    matches = await queryRows(
      "draft_key = ? AND draft_status = 'active'",
      [legacyTaskDraftKey],
      "updated_at DESC",
    );
  }

  if (matches.length === 0) {
    const candidates = await queryRows(
      ...activeInterviewScope(context, draftKey),
      "updated_at DESC",
    );
    const identityKey = buildDraftIdentityKey(context);
    matches = candidates.filter((row) => getDraftIdentityKey(row) === identityKey);

    if (matches.length === 0) {
      const householdUserKey = buildDraftHouseholdUserKey(context);
      matches = candidates.filter((row) => getDraftHouseholdUserKey(row) === householdUserKey);
    }
  }

  let preferredDraft = null;
  if (matches.length === 0 && preferredDraftId) {
    preferredDraft = await queryFirstRow("draft_id = ? AND draft_status = 'active'", [preferredDraftId]);
  }

  const sortedMatches = sortNewestFirst(matches.length ? matches : preferredDraft ? [preferredDraft] : []);
  return selectContextDraft(sortedMatches, context);
}

// A preferred ID or stale index must never restore another participant's answers.
export function isQuestionnaireDraftForContext(draft, context) {
  if (!draft || draft.draft_status !== "active" ||
    normalizePart(draft.form_code) !== normalizePart(context?.formCode) ||
    normalizePart(draft.form_version) !== normalizePart(context?.formVersion) ||
    normalizePart(draft.user_id) !== normalizePart(context?.userId)) return false;
  if (String(context?.formCode || "").toUpperCase() === "HHQ") {
    return getDraftHouseholdUserKey(draft) === buildDraftHouseholdUserKey(context);
  }
  const subjectId = String(context?.subjectId || "").trim();
  if (!subjectId) return false;
  const identities = [draft.subject_id || getDraftSubjectId(draft),
    ...(String(context.formCode || "").toUpperCase() === "WQ" ? [getDraftSubjectId(draft),
      getDraftSubjectId({ json_payload: draft.json_payload })] : []),
  ].filter(Boolean).map(String);
  return identities.length > 0 && identities.every((id) => id.trim() === subjectId);
}

function selectContextDraft(drafts, context) {
  return sortNewestFirst(drafts.filter((draft) => isQuestionnaireDraftForContext(draft, context)))[0] || null;
}

export async function getQuestionnaireDraftById(draftId) {
  if (!draftId) return null;

  const storage = getWebStorage();
  if (storage) {
    const rows = await readRows();
    return rows.find((row) => row.draft_id === draftId && row.draft_status === "active") || null;
  }

  return queryFirstRow("draft_id = ? AND draft_status = 'active'", [draftId]);
}

export async function listActiveQuestionnaireDrafts() {
  const storage = getWebStorage();
  if (storage) return dedupeActiveDrafts(await readRows());

  const rows = await queryRows("draft_status = 'active'", [], "updated_at DESC");
  return dedupeActiveDrafts(rows);
}

// Non-payload columns returned by the lightweight summary query below. Kept
// as an explicit list (rather than "SELECT *") so the summary row shape is
// predictable and never accidentally widens to include json_payload.
//
// household_id/site_id/locality_code/woman_id/structure_map_id/
// household_number/answer_count/respondent_label are real, indexed columns
// (see taskSchema.js) that persistDraft() writes on every save and that a
// one-time backfill populates for pre-existing rows, so this query selects
// them directly instead of json_extract-ing the equivalent values out of
// json_payload. The matching helpers in draftPendingForms.js
// (getDraftSiteId/getDraftSubjectId/getDraftHouseholdId/
// getDraftComparableIds/draftMatchesTask) and getPayloadHouseholdId below
// already prefer these columns and only fall back to parsing json_payload
// when a column is null/undefined, so summary rows (whose json_payload is
// intentionally left empty below) match full-decode rows exactly as long as
// the columns are populated -- which the backfill guarantees for native
// rows that predate this migration.
const SUMMARY_NON_PAYLOAD_COLUMNS = [
  "draft_id",
  "draft_key",
  "form_code",
  "form_version",
  "task_id",
  "subject_type",
  "subject_id",
  "device_id",
  "user_id",
  "completion_state",
  "draft_status",
  "submitted_form_response_id",
  "created_at",
  "updated_at",
  "household_id",
  "site_id",
  "locality_code",
  "woman_id",
  "structure_map_id",
  "household_number",
  "answer_count",
  "respondent_label",
];

function buildActiveDraftSummarySql() {
  const columnsSql = SUMMARY_NON_PAYLOAD_COLUMNS.join(", ");
  return (
    `SELECT ${columnsSql} FROM questionnaire_drafts` +
    " WHERE draft_status = 'active' ORDER BY updated_at DESC"
  );
}

function decodeSummaryRow(row) {
  const summary = {};
  for (const column of SUMMARY_NON_PAYLOAD_COLUMNS) {
    summary[column] = row[column];
  }
  // The summary path exists precisely to avoid decoding json_payload, so it
  // is left empty here; every matching helper reads the columns above
  // instead. Callers that need the full answer payload (e.g. resuming a
  // draft for editing) should use listActiveQuestionnaireDrafts() or
  // getActiveQuestionnaireDraft() instead.
  summary.json_payload = {};
  summary.completion_state = parseJson(summary.completion_state, {});
  return summary;
}

// Set once the summary query has failed (e.g. an unexpected schema variant
// missing one of the index columns), so every subsequent call falls back
// straight to the full decode path instead of retrying and re-throwing.
let summaryQueryUnsupported = false;

async function queryActiveDraftSummaryRows() {
  const db = await getNativeDatabase();
  const sql = buildActiveDraftSummarySql();
  const rows = typeof db.getAllAsync === "function"
    ? await db.getAllAsync(sql, [])
    : db.getAllSync(sql, []);
  return rows.map(decodeSummaryRow);
}

// Lightweight variant of listActiveQuestionnaireDrafts() for callers that
// only need to match drafts against tasks (worklist enrichment, resolving a
// task's active draft id) rather than read full answer payloads. On native,
// this selects the dedicated index columns instead of decoding every row's
// full json_payload, so it avoids JSON.parse-ing potentially large answer
// blobs on every worklist load / task open. Falls back to
// listActiveQuestionnaireDrafts() if the summary query is unsupported (e.g.
// an unmigrated schema variant) or on the web storage path, where there is
// no payload-decoding cost to avoid.
export async function listActiveQuestionnaireDraftSummaries() {
  const storage = getWebStorage();
  if (storage) return listActiveQuestionnaireDrafts();

  if (summaryQueryUnsupported) return listActiveQuestionnaireDrafts();

  try {
    const rows = await queryActiveDraftSummaryRows();
    return dedupeActiveDrafts(rows);
  } catch (err) {
    summaryQueryUnsupported = true;
    console.warn(
      "listActiveQuestionnaireDraftSummaries: summary column query failed, falling back to full draft decode",
      err,
    );
    return listActiveQuestionnaireDrafts();
  }
}

// Keep receipts outside the draft. INSERT OR REPLACE on autosave changes rowid
// even if the tablet's clock repeats a timestamp. Lifecycle updates can also
// happen in place, so include their fields and any newly resolved task key.
const backupVersionSql = `d.rowid || ':' || d.updated_at || ':' || d.draft_status ||
  ':' || coalesce(d.submitted_form_response_id, '') || ':' || coalesce(d.task_id, '') ||
  ':' || coalesce((SELECT task_key FROM follow_up_tasks WHERE id = d.task_id), '')`;

function receiptPrefix(userId, deviceId) {
  return "draft_backup_v1:" + JSON.stringify([userId, deviceId]) + ":";
}

export async function listQuestionnaireDraftsForSync(userId, deviceId) {
  const storage = getWebStorage();
  if (storage) {
    const rows = await readRows();
    return rows.filter(
      (row) => (!userId || row.user_id === userId) && !isWqVisitorCorrectionDraft(row) && !isAdminWithdrawnDraft(row),
    );
  }

  if (userId && deviceId) {
    const db = await getNativeDatabase();
    const sql = `SELECT d.*, ${backupVersionSql} AS backup_version
      FROM questionnaire_drafts d
      WHERE d.user_id = ? AND NOT EXISTS (
        SELECT 1 FROM sync_meta receipt WHERE receipt.key = ? || d.draft_id
          AND receipt.value = ${backupVersionSql}
      )`;
    const params = [userId, receiptPrefix(userId, deviceId)];
    const pending = db.getAllAsync ? await db.getAllAsync(sql, params) : db.getAllSync(sql, params);
    return pending.map(decodeNativeRow).filter(row => !isWqVisitorCorrectionDraft(row) && !isAdminWithdrawnDraft(row));
  }
  const rows = !userId
    ? await queryRows("1=1", [])
    : await queryRows("user_id = ?", [userId]);
  return rows.filter((row) => !isWqVisitorCorrectionDraft(row) && !isAdminWithdrawnDraft(row));
}

export async function recordDraftBackups(batch, result, userId, deviceId) {
  if (!userId || !deviceId || getWebStorage() || !Array.isArray(result.errors)) return;
  const rejected = new Set(result.errors.map(item => item?.id));
  const confirmed = Array.isArray(result.acknowledged_draft_ids)
    ? new Set(result.acknowledged_draft_ids)
    : null;
  // Older servers only report a count. Never guess which rows succeeded.
  if (!confirmed && (result.synced + rejected.size !== batch.length ||
    [...rejected].some(id => !batch.some(row => row.draft_id === id)))) return;
  const accepted = batch.filter(row => row.user_id === userId && row.backup_version &&
    !rejected.has(row.draft_id) && (!confirmed || confirmed.has(row.draft_id)));
  if (!accepted.length) return;
  const db = await getNativeDatabase();
  const prefix = receiptPrefix(userId, deviceId);
  db.runSync(`INSERT OR REPLACE INTO sync_meta (key, value) VALUES ${accepted.map(() => "(?, ?)").join(", ")}`,
    accepted.flatMap(row => [prefix + row.draft_id, row.backup_version]));
}

// A rejected identity by itself cannot prove that the worker's answers are
// redundant. Require identical answers for the same accepted task and worker.
export async function removeConfirmedDraftCopy(draft, userId) {
  if (!userId || !draft?.backup_version || draft.user_id !== userId || getWebStorage() ||
      !["submitted", "active"].includes(draft.draft_status) || !draft.task_id) return false;
  const db = await getNativeDatabase();
  const result = db.runSync(`DELETE FROM questionnaire_drafts WHERE draft_id IN (
    SELECT d.draft_id FROM questionnaire_drafts d
    JOIN form_responses r ON (r.id = d.submitted_form_response_id OR
        (d.draft_status = 'active' AND d.submitted_form_response_id IS NULL))
      AND r.user_id = d.user_id AND r.form_code = d.form_code
      AND r.form_version = d.form_version AND r.household_id = d.household_id
      AND r.subject_id = d.subject_id AND r.subject_type = d.subject_type
      AND r.task_id = d.task_id AND r.answers_json = d.json_payload
    WHERE d.draft_id = ? AND d.user_id = ?
      AND r.sync_status = 'synced' AND r.server_response_status IN ('primary', 'accepted')
      AND ${backupVersionSql} = ?
  )`, [draft.draft_id, userId, draft.backup_version]);
  return result.changes === 1;
}

export function toDraftSyncRecord(draft, task = null) {
  draft = stripHouseholdGpsMetadata(draft);
  // Legacy PFF drafts can have a pregnancy ID as subject and no household
  // column. The local task retains the household even before server sync.
  const householdId = getDraftHouseholdId({ ...draft, household_id: task?.household_id || draft.household_id }) || null;
  const [siteId, localityCode] = String(householdId || "").split("-");
  const jsonPayload = { ...(draft.json_payload || {}) };
  // Resumed clinical UF can carry old free text; upload-only lineage comes from its context.
  if (draft.form_code === "UF" && (jsonPayload.uf_upload_only || jsonPayload.uf_ultrasound_reports)) {
    const pregnancyId = task?.pregnancy_id || (draft.subject_type === "pregnancy" && draft.subject_id);
    if (pregnancyId) jsonPayload.uf_pregnancy_id = pregnancyId;
  }
  for (const reportsField of ["uf_ultrasound_reports", "pef_ultrasound_reports", "pff_first_ultrasound_report_image", "pff_additional_ultrasound_reports"]) {
    const reports = jsonPayload[reportsField];
    if (!reports?.reports) continue;
    jsonPayload[reportsField] = {
      report_count: Number(reports.report_count) || 0,
      reports: reports.reports.map((report, index) => ({
        report_id: report.report_id || report.attachment_id || null,
        report_sequence: index + 1,
        ultrasound_date: report.ultrasound_date || null,
        images: (Array.isArray(report.images) ? report.images : [report]).map((image, imageIndex) => ({
          attachment_id: image.attachment_id,
          image_sequence: imageIndex + 1,
          original_name: image.original_name || null,
          mime_type: image.mime_type || null,
          file_size: Number.isFinite(Number(image.file_size)) ? Number(image.file_size) : null,
        })),
      })),
    };
  }
  for (const imageField of [
    "pef_anc_card_image",
    "pff_first_ultrasound_report_image",
    "pff_anc_card_image",
  ]) {
    const image = jsonPayload[imageField];
    if (!image || typeof image !== "object" || Array.isArray(image.reports)) continue;
    jsonPayload[imageField] = {
      attachment_id: image.attachment_id || null,
      original_name: image.original_name || null,
      mime_type: image.mime_type || null,
      file_size: Number.isFinite(Number(image.file_size))
        ? Number(image.file_size)
        : null,
    };
  }
  return {
    draft_id: draft.draft_id,
    form_code: draft.form_code,
    form_version: draft.form_version,
    task_id: draft.task_id,
    task_key: task?.task_key || null,
    subject_type: draft.subject_type,
    subject_id: draft.subject_id,
    household_id: householdId,
    site_id: Number.parseInt(siteId || draft.site_id || task?.site_id, 10),
    locality_code: localityCode || draft.locality_code || task?.locality_code,
    user_id: draft.user_id,
    device_id: draft.device_id,
    json_payload: jsonPayload,
    completion_state: draft.completion_state || {},
    draft_status: draft.draft_status,
    submitted_form_response_id: draft.submitted_form_response_id || null,
    created_at: draft.created_at,
    updated_at: draft.updated_at,
  };
}

export async function mergeServerQuestionnaireDrafts(drafts, context = {}) {
  if (!Array.isArray(drafts)) return 0;
  const storage = getWebStorage();
  const rows = storage ? await readRows() : null;
  if (storage) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (await isPsfStoppedDraft(rows[i])) rows.splice(i, 1);
    }
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rows));
  }
  let merged = 0;

  for (const incoming of drafts) {
    if (!incoming?.draft_id) continue;
    if (context.userId && incoming.user_id !== context.userId) continue;
    if (await isPsfStoppedDraft(incoming)) {
      const existing = storage ? rows.find(row => row.draft_id === incoming.draft_id)
        : await queryFirstRow("draft_id = ?", [incoming.draft_id]);
      if (existing && await isPsfStoppedDraft(existing)) await removeQuestionnaireDraft(existing.draft_id);
      continue;
    }
    if (isAdminWithdrawnDraft(incoming)) {
      if (!context.userId || incoming.user_id !== context.userId) continue;
      const candidates = storage ? rows : [await queryFirstRow("draft_id = ?", [incoming.draft_id]),
        ...(incoming.task_id ? await queryRows("user_id = ? AND form_code = ? AND task_id = ?", [incoming.user_id, incoming.form_code, incoming.task_id]) : [])].filter(Boolean);
      const sameId = candidates.find(row => row.draft_id === incoming.draft_id);
      if (sameId && !sameWithdrawalContext(sameId,incoming)) continue;
      const matches = [...new Map(candidates.filter(row => sameWithdrawalContext(row,incoming)).map(row => [row.draft_id,row])).values()];
      for (const existing of matches.length ? matches : [null]) {
        if (existing?.draft_status === "submitted" || existing?.submitted_form_response_id) continue;
        const archived = { ...(existing || incoming), draft_status: "superseded", draft_key: existing?.draft_key || buildDraftKey({
          formCode: incoming.form_code, formVersion: incoming.form_version, taskId: incoming.task_id,
          subjectType: incoming.subject_type, subjectId: incoming.subject_id, deviceId: context.deviceId || incoming.device_id, userId: incoming.user_id }),
          json_payload: existing?.json_payload || incoming.json_payload || {},
          completion_state: { ...(existing?.completion_state || incoming.completion_state || {}), admin_workflow_withdrawal: incoming.completion_state.admin_workflow_withdrawal },
          updated_at: incoming.updated_at };
        await persistDraft(archived);
        if (storage) {
          const index = rows.findIndex(row => row.draft_id === archived.draft_id);
          if (index >= 0) rows[index] = archived; else rows.push(archived);
        }
      }
      continue;
    }
    if (incoming.draft_status !== "active") continue;
    const taskArchives = storage ? rows : incoming.task_id ? await queryRows("user_id = ? AND form_code = ? AND task_id = ?", [incoming.user_id, incoming.form_code, incoming.task_id]) : [];
    if (taskArchives.some(row => isAdminWithdrawnDraft(row) && sameWithdrawalContext(row,incoming))) continue;

    const incomingComparable = {
      ...incoming,
      json_payload: incoming.json_payload || {},
    };
    const incomingHouseholdUserKey = getDraftHouseholdUserKey(incomingComparable);

    let existing;
    if (storage) {
      existing = rows.find(
        (row) =>
          row.draft_id === incoming.draft_id ||
          (row.draft_status === "active" && getDraftHouseholdUserKey(row) === incomingHouseholdUserKey),
      );
    } else {
      existing = await queryFirstRow("draft_id = ?", [incoming.draft_id]);
      if (!existing) {
        const candidates = await queryRows(
          activeScopeWhereSql(),
          activeScopeParams(incoming.form_code, incoming.form_version, incoming.user_id),
        );
        existing =
          candidates.find((row) => getDraftHouseholdUserKey(row) === incomingHouseholdUserKey) || null;
      }
    }
    const corrections = incoming.completion_state?.bhq_admin_corrections?.length;
    if (isAdminWithdrawnDraft(existing)) continue;
    if (existing && (existing.draft_status !== "active" || existing.submitted_form_response_id)) continue;
    const hasPendingCorrections = corrections && existing?.completion_state?.bhq_admin_revision !== incoming.completion_state.bhq_admin_corrections[incoming.completion_state.bhq_admin_corrections.length - 1]?.revision;
    if (existing && String(existing.updated_at) >= String(incoming.updated_at) && !hasPendingCorrections) continue;
    const corrected = corrections ? mergeBhqDraftCorrections(existing || null, incoming) : incoming;

    const draft = {
      draft_id: existing?.draft_id || incoming.draft_id,
      draft_key: buildDraftKey({
        formCode: incoming.form_code,
        formVersion: incoming.form_version,
        taskId: incoming.task_id,
        subjectType: incoming.subject_type,
        subjectId: incoming.subject_id,
        deviceId: context.deviceId || incoming.device_id,
        userId: incoming.user_id,
      }),
      form_code: incoming.form_code,
      form_version: incoming.form_version || null,
      task_id: incoming.task_id || null,
      subject_type: incoming.subject_type || null,
      subject_id: incoming.subject_id || null,
      device_id: context.deviceId || incoming.device_id,
      user_id: incoming.user_id,
      json_payload: corrected.json_payload || {},
      completion_state: corrected.completion_state || {},
      draft_status: "active",
      submitted_form_response_id: null,
      created_at: incoming.created_at,
      updated_at: corrected.updated_at,
    };
    await persistDraft(draft);
    await supersedeDuplicateActiveDrafts(draft);
    merged += 1;
  }
  return merged;
}

export async function saveQuestionnaireDraft({
  draftId,
  formCode,
  formVersion,
  payload = {},
  completionState = {},
  taskId,
  keyTaskId,
  subjectType,
  subjectId,
  householdId,
  strictDraftKey = false,
  deviceId = "unknown",
  userId = "unknown",
}) {
  const storage = getWebStorage();
  const timestamp = nowIso();
  const draftKey = buildDraftKey({
    formCode,
    formVersion,
    taskId,
    keyTaskId,
    subjectType,
    subjectId,
    deviceId,
    userId,
  });
  const draftIdentityKey = buildDraftIdentityKey({
    formCode,
    formVersion,
    subjectId,
    deviceId,
    userId,
    payload,
    householdId,
  });
  const draftHouseholdUserKey = buildDraftHouseholdUserKey({
    formCode,
    formVersion,
    subjectId,
    userId,
    payload,
    householdId,
  });

  let existing = null;
  let candidateRows = null;

  if (storage) {
    const rows = await readRows();
    const newestRows = sortNewestFirst(rows);
    const activeRows = newestRows.filter((row) => row.draft_status === "active");
    existing =
      newestRows.find((row) => row.draft_id === draftId) ||
      activeRows.find((row) => row.draft_key === draftKey) ||
      (!strictDraftKey && activeRows.find((row) => getDraftIdentityKey(row) === draftIdentityKey)) ||
      (!strictDraftKey && activeRows.find((row) => getDraftHouseholdUserKey(row) === draftHouseholdUserKey)) ||
      null;
  } else {
    // At most two SELECTs total: an optional direct draft_id lookup, plus one
    // narrowed active-scope candidate query that is reused below both to find
    // the "existing" draft (draft_key / identity-key / household-key match)
    // and, unchanged, as the duplicate set for supersedeDuplicateActiveDrafts.
    const byId = draftId ? await queryFirstDraftMatchRow("draft_id = ?", [draftId]) : null;
    candidateRows = await queryDraftMatchRows(
      ...activeInterviewScope({ formCode, formVersion, userId, householdId, subjectId, payload }, draftKey),
      "updated_at DESC",
    );
    existing =
      byId ||
      candidateRows.find((row) => row.draft_key === draftKey) ||
      (!strictDraftKey && candidateRows.find((row) => getDraftIdentityKey(row) === draftIdentityKey)) ||
      (!strictDraftKey && candidateRows.find((row) => getDraftHouseholdUserKey(row) === draftHouseholdUserKey)) ||
      null;
  }

  if (existing && !isQuestionnaireDraftForContext({ ...existing, draft_status: "active" }, {
    formCode, formVersion, subjectId, userId, payload, householdId,
  })) {
    throw new Error("This draft belongs to a different participant. Open the correct task before saving.");
  }
  if (isAdminWithdrawnDraft(existing)) throw new Error("This draft was withdrawn by a verified administrator correction. Sync and open a current assigned task.");

  const draft = {
    draft_id: existing?.draft_id || draftId || createDraftId(formCode),
    draft_key: draftKey,
    form_code: formCode,
    form_version: formVersion,
    task_id: taskId || null,
    subject_type: subjectType || null,
    subject_id: subjectId || null,
    household_id: householdId || null,
    device_id: deviceId,
    user_id: userId,
    json_payload: stripHouseholdGpsMetadata(payload || {}),
    completion_state: stripHouseholdGpsMetadata({ ...(completionState || {}), ...Object.fromEntries(Object.entries(existing?.completion_state || {}).filter(([key]) => key.startsWith("bhq_admin_"))) }),
    draft_status: "active",
    created_at: existing?.created_at || timestamp,
    updated_at: timestamp,
  };

  if (String(formCode || "").toUpperCase() === "WQ" && !isQuestionnaireDraftForContext(draft, {
    formCode, formVersion, subjectId, userId,
  })) {
    throw new Error("The woman's ID in these answers does not match the selected task.");
  }

  await persistDraft(draft);
  if (!strictDraftKey) {
    await supersedeDuplicateActiveDrafts(draft, candidateRows);
  }
  return draft;
}

/** Apply exact server finalization proof without replacing any local recovery answers. */
export async function reconcileFinalizedQuestionnaireDrafts(acknowledgements, { userId } = {}) {
  if (!userId || !Array.isArray(acknowledgements) || !acknowledgements.length) return 0;
  const storage = getWebStorage();
  const db = storage ? null : await getNativeDatabase();
  let finalized = 0;
  for (const proof of acknowledgements) {
    if (!proof?.draft_id || !proof.submitted_form_response_id || String(proof.user_id) !== String(userId)) continue;
    const storedRows = storage ? parseJson(storage.getItem(DRAFT_STORAGE_KEY), []) : null;
    const rows = storage ? (Array.isArray(storedRows) ? storedRows : []) : null;
    const draft = storage ? rows.find(row => row.draft_id === proof.draft_id)
      : decodeNativeRow(db.getFirstSync("SELECT * FROM questionnaire_drafts WHERE draft_id = ?", [proof.draft_id]) || {});
    const subjectType = (code, value) => code === "WQ" && ["woman", "person"].includes(value) ? "person" : value;
    const same = (left, right) => String(left ?? "") === String(right ?? "");
    const householdId = draft && getDraftHouseholdId(draft);
    const [siteId, localityCode] = String(householdId || "").split("-");
    if (!draft || draft.draft_status !== "active" || draft.submitted_form_response_id ||
        !same(draft.user_id, userId) || !same(draft.form_code, proof.form_code) ||
        !same(draft.form_version, proof.form_version) || !draft.subject_id || !same(draft.subject_id, proof.subject_id) ||
        !same(subjectType(draft.form_code, draft.subject_type), subjectType(proof.form_code, proof.subject_type)) ||
        !householdId || !same(householdId, proof.household_id) || !same(siteId || draft.site_id, proof.site_id) ||
        !same(localityCode || draft.locality_code, proof.locality_code) ||
        (draft.task_id
          ? ![proof.client_task_id, proof.task_id].some(taskId => same(draft.task_id, taskId))
          : Boolean(proof.client_task_id || proof.task_id))) continue;
    const updatedAt = nowIso();
    if (storage) {
      storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(rows.map(row => row.draft_id === draft.draft_id
        ? { ...row, draft_status: "submitted", submitted_form_response_id: proof.submitted_form_response_id, updated_at: updatedAt }
        : row)));
    } else {
      // Change lifecycle only: an autosave that finished before this proof keeps every answer/page.
      db.runSync("UPDATE questionnaire_drafts SET draft_status = ?, submitted_form_response_id = ?, updated_at = ? WHERE draft_id = ? AND draft_status = ?",
        ["submitted", proof.submitted_form_response_id, updatedAt, draft.draft_id, "active"]);
    }
    finalized += 1;
  }
  return finalized;
}

export async function markQuestionnaireDraftSubmitted({ draftId, submittedFormResponseId }) {
  const storage = getWebStorage();
  if (storage) {
    const rows = await readRows();
    const index = rows.findIndex((row) => row.draft_id === draftId);
    if (index < 0) return null;
    const updated = {
      ...rows[index],
      draft_status: "submitted",
      submitted_form_response_id: submittedFormResponseId,
      updated_at: nowIso(),
    };
    await persistDraft(updated);
    return updated;
  }

  const existing = await queryFirstRow("draft_id = ?", [draftId]);
  if (!existing) return null;
  const updated = {
    ...existing,
    draft_status: "submitted",
    submitted_form_response_id: submittedFormResponseId,
    updated_at: nowIso(),
  };
  await persistDraft(updated);
  return updated;
}
