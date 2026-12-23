import { getHhqDwellingExclusion } from "../../../../shared/householdDwellingOutcome.cjs";
import { stripHouseholdGpsMetadata } from "../../../../shared/householdGpsStorage.cjs";
import { createBhqEditWindow, createFormEditWindow } from "./bhqEditWindow.js";
import { captureFormPostSubmitBefore, captureFormPostSubmitAfter } from "./formPostSubmitRepository.js";
import {
  childDeathRecorded,
  eligibleWomanIdentified,
  generatePregnancySurveillanceTaskDescriptors,
  pregnancyDetected,
  promoteFormSubmission,
} from "@dynamic/event-core";
import { buildChildId, buildDetectedPregnancyId } from "@dynamic/shared-domain";
import {
  buildHouseholdIdFromHhqData,
  extractHouseholdRegistryFields,
  normalizeIdPart,
} from "../households/householdIds.js";
import { normalizeTaskAttemptLimits } from "../worklist/taskWorklist.js";
import { isDeceasedWoman, terminateWomanState } from "../tasks/womanTermination.js";
import { isPsfAgeEligibleInState, calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
import { draftMatchesPsfStoppedTask, stopPsfTrackingState } from "../tasks/psfTrackingStop.js";
import { getLocalCalendarDate } from "../../lib/localDate.js";
import { buildPffPefSnapshot, parsePffTaskSnapshot } from "../../lib/pffPrefillHelpers.js";
import {
  WQ_VISITOR_EXCLUDED_STATUS,
  canCorrectExcludedWqResponse,
  isWqVisitorAnswers,
} from "./wqVisitorExclusion.js";
import { isPefNegativeUptAnswers } from "../../lib/pefPrefillHelpers.js";
import {
  PEF_ANC_CARD_IMAGE_FIELD,
  PEF_ANC_CARD_VISIBLE_FIELD,
  sanitizePefAncCardImage,
  validatePefAncCardImage,
} from "../attachments/pefAncCardImage.js";
import {
  PEF_ULTRASOUND_AVAILABLE_FIELD,
  PEF_ULTRASOUND_REPORTS_FIELD,
  sanitizePefUltrasoundReports,
  validatePefUltrasoundReports,
} from "../attachments/pefUltrasoundReports.js";

const STORAGE_KEY = "dynamic_questionnaire_submissions_v1";
const WEB_SQLITE_STORAGE_KEY = "dynamic_web_sqlite_v2";
const HOUSEHOLD_STORAGE_KEY = "dynamic_households_v4";
const MEMBER_STORAGE_KEY = "dynamic_household_members_v4";
const HHQ_COMPETENT_RESPONDENT_FIELD = "hhq_competent_respondent_available";
const PFF_FIRST_ULTRASOUND_IMAGE_FIELD = "pff_first_ultrasound_report_image";
const PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD = "pff_additional_ultrasound_reports";
const PFF_ANC_CARD_IMAGE_FIELD = "pff_anc_card_image";

function getStorage() {
  if (typeof window === "undefined" || !window.localStorage) return null;
  return window.localStorage;
}

function readStorageArray(storage, key) {
  try {
    const rows = JSON.parse(storage.getItem(key) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function readWebSqliteState(storage) {
  try {
    return {
      sync_meta: {},
      follow_up_tasks: [],
      task_attempts: [],
      form_responses: [],
      eligible_women: [],
      pregnancies: [],
      domain_events_outbox: [],
      ...JSON.parse(storage.getItem(WEB_SQLITE_STORAGE_KEY) || "{}"),
      household_members: readStorageArray(storage, MEMBER_STORAGE_KEY),
    };
  } catch {
    return {
      sync_meta: {},
      follow_up_tasks: [],
      task_attempts: [],
      form_responses: [],
      eligible_women: [],
      pregnancies: [],
      domain_events_outbox: [],
    };
  }
}

function createSubmissionId(formCode, householdId, timestamp) {
  const suffix = householdId || "response";
  return `${formCode}-${suffix}-${timestamp}`;
}

function createLocalUuid(prefix) {
  const uuid =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (char) =>
          (
            Number(char) ^
            (Math.random() * 16) >> (Number(char) / 4)
          ).toString(16),
        );
  return `${prefix}-${uuid}`;
}

function parseHouseholdScope(householdId) {
  if (!householdId) return {};
  const [siteId, localityCode] = String(householdId).split("-");
  const parsedSiteId = Number(siteId);
  return {
    site_id: Number.isFinite(parsedSiteId) ? parsedSiteId : undefined,
    locality_code: localityCode || undefined,
  };
}

function buildQuestionnaireResponse({
  formCode,
  formVersion,
  payload,
  taskId,
  taskContext,
  deviceId,
  userId,
  submittedAt,
}) {
  const householdId =
    formCode === "HHQ"
      ? buildHouseholdIdFromHhqData(payload || "") || taskContext?.household_id || taskContext?.subject_id || ""
      : taskContext?.household_id || taskContext?.subject_id || payload?.household_id || "";
  const householdScope = parseHouseholdScope(householdId);
  const siteId =
    payload?.hhq_site_id !== undefined && payload?.hhq_site_id !== null && payload?.hhq_site_id !== ""
      ? Number(payload.hhq_site_id)
      : householdScope.site_id;
  const localityCode =
    formCode === "HHQ" && payload?.hhq_locality_code
      ? normalizeIdPart(payload.hhq_locality_code, "00", 2)
      : householdScope.locality_code;
  const subjectType = taskContext?.subject_type || (householdId ? "household" : null);
  const subjectId = taskContext?.subject_id || householdId || null;
  const responseId = createSubmissionId(formCode, householdId, submittedAt);

  return {
    id: responseId,
    submission_id: responseId,
    task_id: taskId || taskContext?.id || null,
    task_key: taskContext?.task_key || null,
    form_code: formCode,
    form_version: formVersion,
    household_id: householdId || null,
    site_id: siteId,
    locality_code: localityCode,
    subject_type: subjectType,
    subject_id: subjectId,
    answers_json: payload || {},
    json_payload: payload || {},
    submitted_at: submittedAt,
    sync_status: "pending",
    server_response_status:
      formCode === "WQ" && isWqVisitorAnswers(payload)
        ? WQ_VISITOR_EXCLUDED_STATUS
        : null,
    device_id: deviceId || "unknown",
    user_id: userId || null,
    created_at: submittedAt,
    updated_at: submittedAt,
  };
}

function saveWebFormResponse(response) {
  const storage = getStorage();
  if (!storage) return;
  let state = readWebSqliteState(storage);
  const row = {
    id: response.id,
    task_id: response.task_id,
    task_key: response.task_key || null,
    form_code: response.form_code,
    form_version: response.form_version,
    household_id: response.household_id,
    site_id: response.site_id,
    locality_code: response.locality_code,
    subject_type: response.subject_type,
    subject_id: response.subject_id,
    answers_json: JSON.stringify(response.answers_json || {}),
    submitted_at: response.submitted_at,
    sync_status: response.sync_status,
    sync_error: response.sync_error || null,
    sync_error_at: response.sync_error_at || null,
    server_response_status: response.server_response_status || null,
    device_id: response.device_id,
    user_id: response.user_id || null,
    created_at: response.created_at,
  };
  state.form_responses = [row, ...(state.form_responses || []).filter((item) => item.id !== row.id)];
  if (response.task_id) {
    state.follow_up_tasks = (state.follow_up_tasks || []).map((task) =>
      task.id === response.task_id || task.task_key === (response.task_key || response.task_id)
        ? {
            ...task,
            status: "completed",
            lifecycle_status: "completed",
            updated_at: response.submitted_at,
          }
        : task,
    );
  }
  const tracking = response.form_code === "PSF" ? calculatePsfTrackingDisposition(response.answers_json) : null;
  if (tracking?.disposition === "stopped") {
    const beforeState = storage.getItem(WEB_SQLITE_STORAGE_KEY);
    const beforeDrafts = storage.getItem("dynamic_questionnaire_drafts_v1");
    const stopped = stopPsfTrackingState(state, { womanId: response.subject_id, householdId: response.household_id,
      currentTaskId: response.task_id, stopReason: tracking.stopReason, timestamp: response.submitted_at });
    const { cancelledTasks, ...nextState } = stopped;
    const drafts = readStorageArray(storage, "dynamic_questionnaire_drafts_v1").filter(draft =>
      !cancelledTasks.some(task => draftMatchesPsfStoppedTask(draft, task)));
    try {
      storage.setItem("dynamic_questionnaire_drafts_v1", JSON.stringify(drafts));
      storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(nextState));
    } catch (error) {
      if (beforeDrafts === null) storage.removeItem("dynamic_questionnaire_drafts_v1");
      else storage.setItem("dynamic_questionnaire_drafts_v1", beforeDrafts);
      if (beforeState === null) storage.removeItem(WEB_SQLITE_STORAGE_KEY);
      else storage.setItem(WEB_SQLITE_STORAGE_KEY, beforeState);
      throw error;
    }
    return;
  }
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
}

async function saveCanonicalFormResponse(response) {
  let taskRepository = null;
  try {
    taskRepository = await import("../tasks/taskRepository.js");
  } catch {
    // Node tests do not load the Metro-resolved expo-sqlite module.
  }
  if (typeof taskRepository?.saveFormResponse === "function") {
    await taskRepository.saveFormResponse(response);
    return;
  }
  saveWebFormResponse(response);
}

function mergeById(newRows, existingRows, idKey) {
  const seen = new Set();
  const merged = [];
  for (const row of [...newRows, ...existingRows]) {
    const id = row?.[idKey];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(row);
  }
  return merged;
}

function saveWebPromotedHousehold(record) {
  const storage = getStorage();
  if (!storage) return;
  const { raw_hhq_json: _raw, members = [], ...householdOnly } = record;
  const households = readStorageArray(storage, HOUSEHOLD_STORAGE_KEY);
  storage.setItem(
    HOUSEHOLD_STORAGE_KEY,
    JSON.stringify(
      mergeById(
        [householdOnly],
        households.filter((row) => row.household_id !== record.household_id),
        "household_id",
      ),
    ),
  );

  const currentMembers = readStorageArray(storage, MEMBER_STORAGE_KEY);
  storage.setItem(
    MEMBER_STORAGE_KEY,
    JSON.stringify(
      mergeById(
        members,
        currentMembers.filter((row) => row.household_id !== record.household_id),
        "individual_id",
      ),
    ),
  );
}

function isWqEligible(member) {
  return (
    member.woman_questionnaire_eligible === true ||
    member.woman_questionnaire_eligible === 1 ||
    member.woman_questionnaire_eligible === "1"
  );
}

function toLocalTask(descriptor, { submittedAt, subjectName, localityCode, sourceFormResponseId }) {
  const opensOn = descriptor.window_start || descriptor.target_date || "";
  const planned = !["HHQ", "WQ"].includes(String(descriptor.task_type || "").toUpperCase()) &&
    opensOn > getLocalCalendarDate();
  return normalizeTaskAttemptLimits({
    id: createLocalUuid("local-task"),
    task_key: descriptor.task_key,
    household_id: descriptor.household_id,
    subject_type: descriptor.subject_type,
    subject_id: descriptor.subject_id,
    subject_name: subjectName,
    woman_id: descriptor.woman_id,
    pregnancy_id: descriptor.pregnancy_id,
    child_id: descriptor.child_id,
    task_type: descriptor.task_type,
    form_code: descriptor.form_code,
    protocol_visit_label: descriptor.protocol_visit_label,
    default_expected_mode: descriptor.default_expected_mode,
    target_date: descriptor.target_date,
    window_start: descriptor.window_start,
    window_end: descriptor.deadline_date,
    status: "open",
    lifecycle_status: planned ? "planned" : "open",
    failed_attempt_count: 0,
    max_failed_attempts: descriptor.max_failed_attempts,
    requires_final_close_reason: descriptor.requires_final_close_reason,
    form_availability: descriptor.form_availability || "available",
    disabled_reason: descriptor.disabled_reason || null,
    assigned_locality_code: String(localityCode || ""),
    rules_version: descriptor.rules_version,
    generation_source: descriptor.generation_source,
    source_event_id: descriptor.source_event_id,
    source_form_response_id: sourceFormResponseId || null,
    sync_status: "pending",
    created_at: submittedAt,
    updated_at: submittedAt,
  });
}

function isHhqEarlyStopResponse(response) {
  if (response.form_code !== "HHQ") return false;
  const respondentAvailable = Number(response.answers_json?.[HHQ_COMPETENT_RESPONDENT_FIELD]);
  return respondentAvailable === 2 || respondentAvailable === 3;
}

function buildEligibleWoman({ householdId, household, member, interviewDate, submittedAt }) {
  return {
    woman_id: member.individual_id,
    household_member_id: member.individual_id,
    household_id: householdId,
    site_id: Number(household.site_id),
    locality_code: String(household.locality_code || ""),
    eligibility_start_date: interviewDate,
    wq_status: "pending",
    tracking_status: "not_tracked",
    current_eligibility_status: "eligible",
    eligibility_basis: "baseline_hhq",
    sync_status: "pending",
    created_at: submittedAt,
    updated_at: submittedAt,
  };
}

function buildPregnancyId(response, taskContext) {
  return (
    taskContext?.pregnancy_id ||
    response.answers_json?.pef_pregnancy_id ||
    response.answers_json?.pregnancy_id ||
    buildDetectedPregnancyId(response.subject_id, response.id)
  );
}

function saveWebDomainEvent(event, createdAt) {
  const storage = getStorage();
  if (!storage) return;
  const state = readWebSqliteState(storage);
  const row = {
    id: event.event_id,
    event_type: event.event_type,
    payload: JSON.stringify(event),
    created_at: createdAt,
    sync_status: "pending",
  };
  state.domain_events_outbox = mergeById(
    [row],
    state.domain_events_outbox || [],
    "id",
  );
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
}

async function saveDomainEvent(event, createdAt) {
  let taskRepository = null;
  try {
    taskRepository = await import("../tasks/taskRepository.js");
  } catch {
    // Node tests do not load the Metro-resolved expo-sqlite module.
  }
  if (typeof taskRepository?.saveDomainEvent === "function") {
    taskRepository.saveDomainEvent(event, createdAt);
    return;
  }

  saveWebDomainEvent(event, createdAt);
}

function buildHhqDerivedWorkflow(record, response) {
  const householdId = record.household_id;
  const interviewDate = record.interview_date || response.submitted_at.split("T")[0];
  const eligibleMembers = (record.members || []).filter(isWqEligible);
  return eligibleMembers.map((member) => {
    const event = eligibleWomanIdentified.buildEvent({
      event_id: `hhq:${householdId}:${member.individual_id}`,
      site_id: Number(record.site_id),
      locality_code: normalizeIdPart(record.locality_code, "00", 2),
      household_id: householdId,
      woman_id: member.individual_id,
      eligibility_start_date: interviewDate,
      recorded_at: response.submitted_at,
      task_id: response.task_id,
      form_response_id: response.id,
      device_id: response.device_id,
    });
    const [taskDescriptor] = eligibleWomanIdentified.planWorkflow({ event });
    return {
      eligibleWoman: buildEligibleWoman({
        householdId,
        household: record,
        member,
        interviewDate,
        submittedAt: response.submitted_at,
      }),
      wqTask: toLocalTask(taskDescriptor, {
        submittedAt: response.submitted_at,
        subjectName: member.member_name,
        localityCode: record.locality_code,
        sourceFormResponseId: response.id,
      }),
    };
  });
}

function protectWebTerminatedWomen(state, previousWomen = state.eligible_women || []) {
  return previousWomen.filter(isDeceasedWoman).reduce((protectedState, woman) =>
    terminateWomanState(protectedState, { womanId: woman.woman_id,
      householdId: woman.household_id, timestamp: woman.updated_at }), state);
}

function saveWebHhqDerivedWorkflow(derivedRows) {
  const storage = getStorage();
  if (!storage) return;
  const state = readWebSqliteState(storage);
  const eligibleWomen = derivedRows.map((row) => row.eligibleWoman);
  const wqTasks = derivedRows.map((row) => row.wqTask);
  const previousWomen = state.eligible_women || [];

  state.eligible_women = mergeById(eligibleWomen, state.eligible_women || [], "woman_id");
  state.follow_up_tasks = mergeById(wqTasks, state.follow_up_tasks || [], "task_key");
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(protectWebTerminatedWomen(state, previousWomen)));
}

async function saveHhqDerivedWorkflow(record, response) {
  const derivedRows = buildHhqDerivedWorkflow(record, response);
  if (derivedRows.length === 0) return;

  let taskWorklist = null;
  try {
    taskWorklist = await import("../worklist/taskWorklistRepository.js");
  } catch {
    // Node tests do not load the Metro-resolved expo-sqlite module.
  }
  if (typeof taskWorklist?.saveEligibleWomanWorkflow === "function") {
    taskWorklist.saveEligibleWomanWorkflow(derivedRows);
    return;
  }

  saveWebHhqDerivedWorkflow(derivedRows);
}

function saveWebPefDerivedWorkflow(pregnancy, tasks) {
  const storage = getStorage();
  if (!storage) return;
  const state = readWebSqliteState(storage);
  state.pregnancies = mergeById([pregnancy], state.pregnancies || [], "pregnancy_id");
  tasks = tasks.filter(task => task.task_type !== "PSF" || isPsfAgeEligibleInState(state, task.woman_id || task.subject_id));
  state.follow_up_tasks = mergeById(tasks, state.follow_up_tasks || [], "task_key");
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(protectWebExcludedHouseholdTasks(protectWebTerminatedWomen(state))));
}

function protectWebExcludedHouseholdTasks(state) {
  const excluded = new Map((state.form_responses || []).filter(row => row.server_response_status === "household_excluded")
    .map(row => [row.household_id, row]));
  state.follow_up_tasks = (state.follow_up_tasks || []).map(task => {
    const row = excluded.get(task.household_id);
    if (!row || !["open", "planned", "pending", "due", "overdue", "in_progress", "disabled"].includes(task.status)) return task;
    const answers = typeof row.answers_json === "string" ? JSON.parse(row.answers_json) : row.answers_json;
    return { ...task, status: "cancelled", lifecycle_status: "cancelled",
      closed_reason: getHhqDwellingExclusion(answers)?.reason_text ?? getHhqDwellingExclusion(answers)?.reason, updated_at: row.submitted_at };
  });
  return state;
}

function saveWebTasks(tasks) {
  const storage = getStorage();
  if (!storage || tasks.length === 0) return;
  const state = readWebSqliteState(storage);
  tasks = tasks.filter(task => task.task_type !== "PSF" || isPsfAgeEligibleInState(state, task.woman_id || task.subject_id));
  state.follow_up_tasks = mergeById(tasks, state.follow_up_tasks || [], "task_key");
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(protectWebExcludedHouseholdTasks(protectWebTerminatedWomen(state))));
}

async function saveTasks(tasks) {
  if (tasks.length === 0) return;
  let taskWorklist = null;
  try {
    taskWorklist = await import("../worklist/taskWorklistRepository.js");
  } catch {
    // Node tests do not load the Metro-resolved expo-sqlite module.
  }
  if (typeof taskWorklist?.saveProvisionalTasks === "function") {
    taskWorklist.saveProvisionalTasks(tasks);
    return;
  }

  saveWebTasks(tasks);
}

async function savePefDerivedWorkflow(pregnancy, tasks) {
  let taskWorklist = null;
  try {
    taskWorklist = await import("../worklist/taskWorklistRepository.js");
  } catch {
    // Node tests do not load the Metro-resolved expo-sqlite module.
  }
  if (typeof taskWorklist?.saveProvisionalPregnancyWorkflow === "function") {
    taskWorklist.saveProvisionalPregnancyWorkflow({ pregnancy, tasks });
    return;
  }

  saveWebPefDerivedWorkflow(pregnancy, tasks);
}

function resolvePsfScheduleAnchor(response, taskContext, detectedDate) {
  return (
    detectedDate ||
    taskContext?.anchor_date ||
    response.answers_json?.pef_enrollment_date ||
    response.answers_json?.pff_visit_date ||
    response.submitted_at.split("T")[0]
  );
}

async function applyLocalNegativePefState(response, taskContext, { restoreAfterEnrollment = false } = {}) {
  const womanId = taskContext?.woman_id || response.subject_id;
  try {
    const taskRepository = await import("../tasks/taskRepository.js");
    if (typeof taskRepository.applyLocalNegativePefOutcome === "function") {
      return taskRepository.applyLocalNegativePefOutcome({
        womanId,
        restoreAfterEnrollment,
        resumeDate: response.answers_json?.pff_visit_date || response.submitted_at.slice(0, 10),
      });
    }
  } catch {
    // Node tests and web fallback do not load the native SQLite adapter.
  }

  const storage = getStorage();
  if (!storage) return { restoredPsfTasks: 0, hasPsfTasks: false, hasActionablePsfTasks: false, detectedDate: null };
  const state = readWebSqliteState(storage);
  const now = response.submitted_at;
  if ((state.eligible_women || []).some((woman) => woman.woman_id === womanId && isDeceasedWoman(woman))) {
    return { restoredPsfTasks: 0, hasPsfTasks: false, hasActionablePsfTasks: false, detectedDate: null };
  }
  const activePregnancy = (state.pregnancies || []).find(
    (pregnancy) => pregnancy.woman_id === womanId && pregnancy.pregnancy_status === "active",
  );
  let restoredPsfTasks = 0;
  const hasPsfTasks = (state.follow_up_tasks || []).some(
    (task) => task.subject_id === womanId && String(task.task_type || "").toUpperCase() === "PSF",
  );
  state.follow_up_tasks = (state.follow_up_tasks || []).map((task) => {
    if (
      isPsfAgeEligibleInState(state, womanId) && task.subject_id === womanId &&
      String(task.task_type || "").toUpperCase() === "PSF" &&
      ((task.status === "cancelled" && task.closed_reason === "pregnancy_detected" &&
        (!restoreAfterEnrollment || !task.window_end || task.window_end >= (response.answers_json?.pff_visit_date || now.slice(0, 10)))) ||
        (restoreAfterEnrollment && ["cancelled", "superseded"].includes(task.status) &&
          task.closed_reason === "pregnancy_enrolled" &&
          (!task.window_end || task.window_end >= (response.answers_json?.pff_visit_date || now.slice(0, 10)))))
    ) {
      restoredPsfTasks += 1;
      return {
        ...task,
        status: "planned",
        lifecycle_status: "planned",
        closed_reason: null,
        closed_at: null,
        updated_at: now,
      };
    }
    return task;
  });
  state.pregnancies = (state.pregnancies || []).map((pregnancy) =>
    pregnancy.woman_id === womanId && pregnancy.pregnancy_status === "active"
      ? { ...pregnancy, pregnancy_status: "closed", updated_at: now }
      : pregnancy,
  );
  state.eligible_women = (state.eligible_women || []).map((woman) =>
    woman.woman_id === womanId || woman.household_member_id === womanId
      ? { ...woman, tracking_status: "not_pregnant", sync_status: "pending", updated_at: now }
      : woman,
  );
  storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
  return {
    restoredPsfTasks,
    hasPsfTasks,
    hasActionablePsfTasks: (state.follow_up_tasks || []).some(
      (task) => task.subject_id === womanId && String(task.task_type || "").toUpperCase() === "PSF" &&
        ["open", "planned", "pending", "due", "overdue", "in_progress"].includes(task.status),
    ),
    detectedDate: activePregnancy?.detected_date || null,
  };
}

export function getHhqGeneratedTaskKeys(response) {
  if (typeof response.answers_json === "string") {
    response = { ...response, answers_json: JSON.parse(response.answers_json) };
  }
  if (response.form_code !== "HHQ" || !response.household_id || response.server_response_status === "duplicate" || isHhqEarlyStopResponse(response) || getHhqDwellingExclusion(response.answers_json)) return [];
  const record = extractHouseholdRegistryFields(response.answers_json || {});
  const promotion = buildHhqPromotion(response, record);
  return [...new Set([
    ...(promotion?.task_descriptors || []).map((task) => task.task_key),
    ...buildHhqDerivedWorkflow(record, response).map(({ wqTask }) => wqTask.task_key),
  ])].sort();
}

export function buildBhqEditProjection(response) {
  const record = extractHouseholdRegistryFields(response.answers_json || {});
  if (response.form_code !== "HHQ" || record.household_id !== response.household_id ||
      isHhqEarlyStopResponse(response) || getHhqDwellingExclusion(response.answers_json)) {
    throw new Error("This BHQ outcome requires data-manager review before correction.");
  }
  const promotion = buildHhqPromotion(response, record);
  const derived = buildHhqDerivedWorkflow(record, response);
  return {
    record,
    event: promotion?.event,
    tasks: [
      ...(promotion?.task_descriptors || []).map(descriptor => toLocalTask(descriptor, {
        submittedAt: response.submitted_at, localityCode: record.locality_code,
        sourceFormResponseId: response.id,
      })),
      ...derived.map(row => row.wqTask),
    ],
    eligibleWomen: derived.map(row => row.eligibleWoman),
  };
}

function buildHhqPromotion(response, record) {
  return promoteFormSubmission({
    form_code: response.form_code,
    event_id: `local-hhq-baseline:${record.household_id}:${response.id}`,
    site_id: Number(record.site_id),
    locality_code: normalizeIdPart(record.locality_code, "00", 2),
    household_id: record.household_id,
    answers_json: response.answers_json,
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    form_response_id: response.id,
    device_id: response.device_id,
    context: {
      household_number: String(record.household_number || ""),
      structure_map_id: String(record.structure_map_id || record.structure_number || ""),
    },
  });
}

async function promoteHhqLocally(response) {
  if (response.form_code !== "HHQ" || !response.household_id) return;
  if (response.server_response_status === "duplicate") return;
  const exclusion = getHhqDwellingExclusion(response.answers_json);
  if (exclusion) {
    const [siteId, localityCode, structureNumber, householdNumber] = response.household_id.split("-");
    const record = { ...extractHouseholdRegistryFields(response.answers_json || {}),
      household_id: response.household_id, site_id: Number(siteId), locality_code: localityCode,
      structure_number: structureNumber, household_number: householdNumber,
      result_interview: exclusion.outcome, consent_status: "No", members: [],
      baseline_enrollment_status: "not_enrolled", cohort_status: "excluded", closed_reason: exclusion.reason_text ?? exclusion.reason,
      sync_status: "pending", updated_at: response.submitted_at };
    let taskRepository = null;
    try { taskRepository = await import("../tasks/taskRepository.js"); } catch { /* Node tests use web storage. */ }
    if (taskRepository?.excludeLocalHousehold) {
      taskRepository.excludeLocalHousehold({ householdId: response.household_id, currentTaskId: response.task_id,
        reason: exclusion.reason_text ?? exclusion.reason, timestamp: response.submitted_at });
      const householdRepository = await import("../households/householdRepository.js");
      await householdRepository.saveHousehold(record);
    } else {
      saveWebPromotedHousehold(record);
      const storage = getStorage();
      const state = readWebSqliteState(storage);
      state.follow_up_tasks = (state.follow_up_tasks || []).map(task =>
        task.household_id === response.household_id && task.id !== response.task_id &&
        ["open", "planned", "pending", "due", "overdue", "in_progress", "disabled"].includes(task.status)
          ? { ...task, status: "cancelled", lifecycle_status: "cancelled", closed_reason: exclusion.reason_text ?? exclusion.reason,
            sync_status: "pending", updated_at: response.submitted_at } : task);
      storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
    }
    await saveDomainEvent(buildHhqPromotion(response, record).event, response.submitted_at);
    return;
  }
  if (isHhqEarlyStopResponse(response)) return;
  const sourceFields = {
    sync_status: "pending",
    source_form_response_id: response.id,
    source_form_code: response.form_code,
    source_submitted_at: response.submitted_at,
    source_sync_status: response.sync_status,
    promoted_at: response.submitted_at,
  };
  const record = extractHouseholdRegistryFields(response.answers_json || {});
  const promotedRecord = {
    ...record,
    ...sourceFields,
    members: (record.members || []).map((member) => ({
      ...member,
      ...sourceFields,
    })),
  };
  const promotion = buildHhqPromotion(response, promotedRecord);
  if (!promotion) return;
  const hrfTasks = promotion.task_descriptors.map((descriptor) =>
    toLocalTask(descriptor, {
      submittedAt: response.submitted_at,
      localityCode: promotedRecord.locality_code,
      sourceFormResponseId: response.id,
    }),
  );

  await saveDomainEvent(promotion.event, response.submitted_at);

  let householdRepository = null;
  try {
    householdRepository = await import("../households/householdRepository.js");
  } catch {
    // Node tests do not load React Native/SQLite modules directly.
  }
  if (typeof householdRepository?.saveHousehold === "function") {
    await householdRepository.saveHousehold(promotedRecord);
    await saveHhqDerivedWorkflow(promotedRecord, response);
    await saveTasks(hrfTasks);
    return;
  }
  saveWebPromotedHousehold(promotedRecord);
  await saveHhqDerivedWorkflow(promotedRecord, response);
  await saveTasks(hrfTasks);
}

async function promotePefLocally(response, taskContext) {
  if (response.form_code !== "PEF" || !response.household_id || !response.subject_id) return;
  if (isPefNegativeUptAnswers(response.answers_json)) {
    const localState = await applyLocalNegativePefState(response, taskContext);
    if (!localState?.hasPsfTasks) {
      const anchorDate = resolvePsfScheduleAnchor(
        response,
        taskContext,
        localState?.detectedDate,
      );
      const tasks = generatePregnancySurveillanceTaskDescriptors({
        household_id: response.household_id,
        woman_id: taskContext?.woman_id || response.subject_id,
        eligibility_date: anchorDate,
        source_event_id: response.id,
      }).map((descriptor) =>
        toLocalTask(descriptor, {
          submittedAt: response.submitted_at,
          localityCode: response.locality_code,
          sourceFormResponseId: response.id,
        }),
      );
      await saveTasks(tasks);
    }
    return;
  }
  const pregnancyId = buildPregnancyId(response, taskContext);
  const promotion = promoteFormSubmission({
    form_code: response.form_code,
    event_id: `local-pregnancy-enrolled:${pregnancyId}:${response.id}`,
    site_id: Number(response.site_id),
    locality_code: String(response.locality_code || ""),
    household_id: response.household_id,
    subject_id: response.subject_id,
    answers_json: response.answers_json,
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    task_key: taskContext?.task_key,
    form_response_id: response.id,
    device_id: response.device_id,
    context: {
      pregnancy_id: pregnancyId,
      woman_id: taskContext?.woman_id || response.subject_id,
      household_member_id: response.subject_id,
    },
  });
  if (!promotion) return;
  const projection = promotion.projection || {};
  const pregnancy = {
    ...projection,
    pregnancy_sequence: taskContext?.pregnancy_sequence || 1,
    source_form_response_id: response.id,
    source_sync_status: response.sync_status,
    sync_status: "pending",
    created_at: response.submitted_at,
    updated_at: response.submitted_at,
  };
  const pffSnapshot = buildPffPefSnapshot({
    ...(response.answers_json || {}),
    pef_pregnancy_id: response.answers_json?.pef_pregnancy_id || pregnancyId,
    pef_woman_hh_member_id: response.answers_json?.pef_woman_hh_member_id
      || taskContext?.woman_id || response.subject_id,
  });
  const tasks = promotion.task_descriptors.map((descriptor) => {
    const task = toLocalTask(descriptor, {
      submittedAt: response.submitted_at,
      localityCode: response.locality_code,
      sourceFormResponseId: response.id,
    });
    return String(descriptor.task_type || "").toUpperCase() === "PFF"
      ? { ...task, pff_pef_snapshot_json: JSON.stringify(pffSnapshot) }
      : task;
  });

  await saveDomainEvent(promotion.event, response.submitted_at);
  await savePefDerivedWorkflow(pregnancy, tasks);
}

async function promotePffLocally(response, taskContext) {
  if (response.form_code !== "PFF" || !response.household_id || !response.subject_id) return;
  let womanId = taskContext?.woman_id || taskContext?.household_member_id
    || parsePffTaskSnapshot(taskContext).pef_woman_hh_member_id;
  if (!womanId) {
    let repository;
    try { repository = await import("../tasks/taskRepository.js"); } catch { /* Node/browser fallback. */ }
    const pregnancyId = taskContext?.pregnancy_id || response.subject_id;
    const storage = getStorage();
    womanId = repository?.getLocalPregnancyWomanId?.(pregnancyId) ||
      (storage && readWebSqliteState(storage).pregnancies.find((row) => row.pregnancy_id === pregnancyId)?.woman_id);
  }
  if (!womanId && Number(response.answers_json?.pff_vital_migration_status_woman) === 2) {
    throw new Error("Cannot terminate study tracking: PFF woman identity is missing");
  }
  if (!womanId) return;
  const promotion = promoteFormSubmission({
    form_code: "PFF",
    event_id: `local-pregnancy-followup:${response.subject_id}:${response.id}`,
    site_id: Number(response.site_id),
    locality_code: String(response.locality_code || ""),
    household_id: response.household_id,
    subject_id: response.subject_id,
    answers_json: response.answers_json,
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    task_key: taskContext?.task_key,
    form_response_id: response.id,
    device_id: response.device_id,
    context: {
      pregnancy_id: taskContext?.pregnancy_id || response.subject_id,
      woman_id: womanId,
    },
  });
  if (!promotion) return;
  await saveDomainEvent(promotion.event, response.submitted_at);
  if (promotion.event.payload?.vital_status === "deceased") {
    let taskRepository;
    try {
      taskRepository = await import("../tasks/taskRepository.js");
    } catch {
      // Plain Node tests use the same persisted browser state without native SQLite.
    }
    const context = { womanId, pregnancyId: taskContext?.pregnancy_id || response.subject_id,
      householdId: response.household_id, timestamp: response.submitted_at };
    if (typeof taskRepository?.terminateLocalWoman === "function") {
      taskRepository.terminateLocalWoman(context);
    } else {
      const storage = getStorage();
      if (!storage) throw new Error("Cannot persist woman termination without local storage");
      storage.setItem(WEB_SQLITE_STORAGE_KEY,
        JSON.stringify(terminateWomanState(readWebSqliteState(storage), context)));
    }
    return;
  }
  const visitDate = String(response.answers_json?.pff_visit_date || "");
  await saveTasks(promotion.task_descriptors.map((descriptor) => {
    const task = toLocalTask(descriptor, {
      submittedAt: response.submitted_at,
      subjectName: taskContext?.subject_name,
      localityCode: response.locality_code,
      sourceFormResponseId: response.id,
    });
    return String(descriptor.task_type || "").toUpperCase() === "PFF"
      ? {
          ...task,
          pff_pef_snapshot_json: taskContext?.pff_pef_snapshot_json || null,
          pff_last_visit_date: visitDate,
        }
      : task;
  }));

  const pregnancyId = taskContext?.pregnancy_id || response.subject_id;
  try {
    const taskRepository = await import("../tasks/taskRepository.js");
    taskRepository.retainPffLastVisitDate?.({
      pregnancyId,
      currentTaskId: response.task_id,
      visitDate,
    });
  } catch {
    const storage = getStorage();
    if (storage) {
      const state = readWebSqliteState(storage);
      state.follow_up_tasks = (state.follow_up_tasks || []).map((task) =>
        String(task.task_type || "").toUpperCase() === "PFF" &&
        task.subject_id === pregnancyId && task.id !== response.task_id
          ? { ...task, pff_last_visit_date: visitDate }
          : task,
      );
      storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
    }
  }

  const pregnancyStatus = Number(response.answers_json?.pff_pregnancy_status);
  const vitalStatus = Number(response.answers_json?.pff_vital_migration_status_woman);
  if (pregnancyStatus === 2 || pregnancyStatus === 3 || vitalStatus === 2) {
    try {
      const taskRepository = await import("../tasks/taskRepository.js");
      taskRepository.closeLocalPffWorkflow?.({
        pregnancyId: taskContext?.pregnancy_id || response.subject_id,
        womanId,
        currentTaskId: response.task_id,
        closeAllWomanTasks: vitalStatus === 2,
        reason: vitalStatus === 2
          ? "woman_reported_dead"
          : pregnancyStatus === 3
            ? "never_pregnant"
            : "pregnancy_outcome_reported",
      });
    } catch (error) {
      console.warn("Could not close local PFF workflow:", error);
    }
  }
  if (pregnancyStatus === 3 && vitalStatus !== 2) {
    const surveillanceContext = { ...taskContext, woman_id: womanId };
    const localState = await applyLocalNegativePefState(
      response,
      surveillanceContext,
      { restoreAfterEnrollment: true },
    );
    if (!localState?.hasActionablePsfTasks) {
      const anchorDate = localState?.hasPsfTasks
        ? String(response.answers_json?.pff_visit_date || response.submitted_at.slice(0, 10))
        : resolvePsfScheduleAnchor(response, surveillanceContext, localState?.detectedDate);
      const tasks = generatePregnancySurveillanceTaskDescriptors({
        household_id: response.household_id,
        woman_id: womanId,
        eligibility_date: anchorDate,
        source_event_id: response.id,
      }).map((descriptor) => toLocalTask(descriptor, {
        submittedAt: response.submitted_at,
        localityCode: response.locality_code,
        sourceFormResponseId: response.id,
      }));
      await saveTasks(tasks);
    }
  }
}

async function promoteWqLocally(response, taskContext) {
  if (response.form_code !== "WQ" || !response.household_id || !response.subject_id) return;
  if (isWqVisitorAnswers(response.answers_json)) return;

  const pregnantAnswer = Number(response.answers_json?.wq_pregnant);
  if (![1, 2, 98].includes(pregnantAnswer)) {
    // Revisit, incapacitated, refused, and other early outcomes are finalized
    // evidence but must not start pregnancy surveillance or enrollment work.
    return;
  }

  const eventId = `local-wq-completed:${response.subject_id}:${response.id}`;
  const promotion = promoteFormSubmission({
    form_code: response.form_code,
    event_id: eventId,
    site_id: Number(response.site_id),
    locality_code: String(response.locality_code || ""),
    household_id: response.household_id,
    subject_id: response.subject_id,
    answers_json: response.answers_json,
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    task_key: response.task_key || taskContext?.task_key,
    form_response_id: response.id,
    device_id: response.device_id,
    context: {
      woman_id: taskContext?.woman_id || response.subject_id,
    },
  });
  if (!promotion) return;

  const tasks = promotion.task_descriptors.map((descriptor) =>
    toLocalTask(pregnantAnswer === 1 && descriptor.task_type === "PEF"
      ? { ...descriptor, pregnancy_id: buildDetectedPregnancyId(response.subject_id, response.id) }
      : descriptor, {
      submittedAt: response.submitted_at,
      subjectName: taskContext?.subject_name,
      localityCode: response.locality_code,
      sourceFormResponseId: response.id,
    }),
  );
  await saveDomainEvent(promotion.event, response.submitted_at);

  await saveTasks(tasks);
}

async function promotePofLocally(response, taskContext) {
  if (response.form_code !== "POF" || !response.household_id || !response.subject_id) return;
  const womanId = taskContext?.woman_id || response.answers_json?.pof_woman_hh_member_id;
  const pregnancyId = taskContext?.pregnancy_id ||
    (response.subject_type === "pregnancy" ? response.subject_id : null);
  if (!womanId || !pregnancyId) return;
  const promotion = promoteFormSubmission({
    form_code: "POF",
    event_id: `local-pregnancy-outcome:${pregnancyId}:${response.id}`,
    site_id: Number(response.site_id),
    locality_code: String(response.locality_code || ""),
    household_id: response.household_id,
    subject_id: pregnancyId,
    answers_json: response.answers_json,
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    task_key: response.task_key,
    form_response_id: response.id,
    device_id: response.device_id,
    context: { pregnancy_id: pregnancyId, woman_id: womanId },
  });
  if (!promotion) return;
  const tasks = [
    ...promotion.task_descriptors,
    ...generatePregnancySurveillanceTaskDescriptors({
      household_id: response.household_id,
      woman_id: womanId,
      eligibility_date: promotion.event.payload.outcome_date,
      source_event_id: promotion.event.event_id,
    }),
  ].map((descriptor) => toLocalTask(descriptor, {
    submittedAt: response.submitted_at,
    localityCode: response.locality_code,
    sourceFormResponseId: response.id,
  }));
  await saveDomainEvent(promotion.event, response.submitted_at);
  await saveTasks(tasks);
}

async function promotePsfLocally(response, taskContext) {
  if (response.form_code !== "PSF" || !response.household_id ||
      calculatePsfTrackingDisposition(response.answers_json).disposition === "stopped" ||
      Number(response.answers_json?.psf_pregnant_now) !== 1) return;
  const womanId = taskContext?.woman_id ||
    (response.subject_type === "woman" ? response.subject_id : null);
  if (!womanId) return;
  const promotion = pregnancyDetected.promoteEvidence({
    event_id: `local-pregnancy-detected:${womanId}:${response.id}`,
    site_id: Number(response.site_id),
    locality_code: String(response.locality_code || ""),
    household_id: response.household_id,
    woman_id: womanId,
    detected_date: response.answers_json?.psf_interview_date || response.submitted_at.slice(0, 10),
    recorded_at: response.submitted_at,
    task_id: response.task_id,
    task_key: response.task_key,
    form_response_id: response.id,
    device_id: response.device_id,
  });
  let taskRepository = null;
  try {
    taskRepository = await import("../tasks/taskRepository.js");
  } catch {
    // Node tests and web fallback do not load the native SQLite adapter.
  }
  if (taskRepository?.cancelLocalPsfTasksForPregnancyDetection) {
    taskRepository.cancelLocalPsfTasksForPregnancyDetection({
      householdId: response.household_id,
      womanId,
    });
  } else {
    const storage = getStorage();
    if (storage) {
      const state = readWebSqliteState(storage);
      state.follow_up_tasks = (state.follow_up_tasks || []).map((task) =>
        task.household_id === response.household_id && task.subject_id === womanId &&
        task.task_type === "PSF" &&
        !["completed", "missed", "cancelled", "superseded", "closed", "closed_final_reason"].includes(task.status)
          ? { ...task, status: "cancelled", lifecycle_status: "cancelled",
            closed_reason: "pregnancy_detected", closed_at: response.submitted_at }
          : task);
      storage.setItem(WEB_SQLITE_STORAGE_KEY, JSON.stringify(state));
    }
  }
  await saveDomainEvent(promotion.event, response.submitted_at);
  await saveTasks(promotion.task_descriptors.map((descriptor) => toLocalTask({
    ...descriptor,
    pregnancy_id: descriptor.task_type === "PEF"
      ? buildDetectedPregnancyId(womanId, response.id)
      : descriptor.pregnancy_id,
  }, {
    submittedAt: response.submitted_at,
    localityCode: response.locality_code,
    sourceFormResponseId: response.id,
  })));
}

async function promoteChildFormLocally(response, taskContext) {
  const formCode = response.form_code;
  if (!["BAF", "NFF", "CDF"].includes(formCode) || !response.household_id) return;
  const pregnancyId = taskContext?.pregnancy_id || response.answers_json?.baf_pregnancy_id;
  const womanId = taskContext?.woman_id || response.answers_json?.baf_woman_hh_member_id;
  const birthRank = formCode === "BAF"
    ? /^BAF-birth-(\d+)$/.exec(String(taskContext?.protocol_visit_label || ""))
    : null;
  const childId = taskContext?.child_id || response.answers_json?.baf_birth_id ||
    (response.subject_type === "child" ? response.subject_id : null) ||
    (pregnancyId && birthRank
      ? buildChildId({ pregnancy_id: pregnancyId, birth_rank: Number(birthRank[1]) })
      : null);
  if (!childId || !pregnancyId || !womanId) return;

  let promotion;
  if (formCode === "NFF") {
    if (Number(response.answers_json?.nff_child_vital_status) !== 2) return;
    const event = childDeathRecorded.buildEvent({
      event_id: `local-child-death:${childId}:${response.id}`,
      site_id: Number(response.site_id),
      locality_code: String(response.locality_code || ""),
      household_id: response.household_id,
      pregnancy_id: pregnancyId,
      woman_id: womanId,
      child_id: childId,
      death_date: response.answers_json?.nff_interview_date || response.submitted_at.slice(0, 10),
      recorded_at: response.submitted_at,
      task_id: response.task_id,
      task_key: response.task_key,
      form_response_id: response.id,
      device_id: response.device_id,
    });
    promotion = { event, task_descriptors: childDeathRecorded.planWorkflow({ event }) };
  } else {
    if (formCode === "BAF" && !(
      taskContext?.birth_date || response.answers_json?.baf_birth_date
    )) return;
    if (formCode === "BAF" && (
      ![1, 2].includes(Number(response.answers_json?.baf_vital_status_infant_birth)) ||
      ![1, 2].includes(Number(response.answers_json?.baf_child_vital_status))
    )) return;
    promotion = promoteFormSubmission({
      form_code: formCode,
      event_id: `local-${formCode.toLowerCase()}:${childId}:${response.id}`,
      site_id: Number(response.site_id),
      locality_code: String(response.locality_code || ""),
      household_id: response.household_id,
      subject_id: childId,
      answers_json: response.answers_json,
      recorded_at: response.submitted_at,
      task_id: response.task_id,
      task_key: response.task_key,
      form_response_id: response.id,
      device_id: response.device_id,
      context: {
        pregnancy_id: pregnancyId,
        woman_id: womanId,
        child_id: childId,
        ...(formCode === "BAF" ? {
          birth_date: taskContext?.birth_date || response.answers_json?.baf_birth_date,
          birth_status: Number(response.answers_json?.baf_vital_status_infant_birth) === 2
            ? "stillbirth" : "live_birth",
          current_vital_status: Number(response.answers_json?.baf_child_vital_status) === 2
            ? "deceased" : "alive",
          death_date: taskContext?.death_date || response.answers_json?.baf_death_date,
        } : {}),
      },
    });
  }
  if (!promotion) return;
  await saveDomainEvent(promotion.event, response.submitted_at);
  await saveTasks(promotion.task_descriptors
    .filter((descriptor) => formCode !== "CDF" || descriptor.task_type !== "CDF")
    .map((descriptor) => ({
      ...toLocalTask(descriptor, {
        submittedAt: response.submitted_at,
        localityCode: response.locality_code,
        sourceFormResponseId: response.id,
      }),
      pregnancy_id: descriptor.pregnancy_id || pregnancyId,
    })));
}

export async function listQuestionnaireSubmissions(formCode) {
  const storage = getStorage();
  if (!storage) return [];
  const rows = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
  return rows.filter((row) => row.form_code === formCode);
}

export function markQuestionnaireSubmissionSynced(submissionId) {
  const storage = getStorage();
  if (!storage || !submissionId) return;
  const rows = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      rows.map((row) =>
        row.submission_id === submissionId || row.id === submissionId
          ? {
              ...row,
              sync_status: "synced",
              sync_error: null,
              sync_error_at: null,
              updated_at: new Date().toISOString(),
            }
          : row,
      ),
    ),
  );
}

export function markQuestionnaireSubmissionUploadError(submissionId, message) {
  const storage = getStorage();
  if (!storage || !submissionId) return;
  const now = new Date().toISOString();
  const rows = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      rows.map((row) =>
        row.submission_id === submissionId || row.id === submissionId
          ? {
              ...row,
              sync_status: "upload_error",
              sync_error: message || "Upload failed",
              sync_error_at: now,
              updated_at: now,
            }
          : row,
      ),
    ),
  );
}

export async function saveQuestionnaireSubmission({
  formCode,
  formVersion,
  payload,
  taskId,
  taskContext,
  deviceId,
  userId,
  correctionResponseId,
}) {
  const storage = getStorage();
  const now = new Date().toISOString();
  let taskRepository = null;
  try {
    taskRepository = await import("../tasks/taskRepository.js");
  } catch {
    // Node-only repository tests may not load the Metro SQLite binding.
  }
  const correctionSource = correctionResponseId
    ? taskRepository?.getFormResponseById?.(correctionResponseId)
    : null;
  if (correctionResponseId && !canCorrectExcludedWqResponse(correctionSource, Date.now())) {
    throw new Error("This excluded form is no longer within the 10-minute correction period.");
  }
  let finalPayload = stripHouseholdGpsMetadata(payload || {});
  if (String(formCode || "").toUpperCase() === "PSF") {
    const conflict = getPsfAnswerConflict(finalPayload);
    if (conflict) throw new Error(conflict);
    const tracking = calculatePsfTrackingDisposition(finalPayload);
    finalPayload = { ...finalPayload, psf_tracking_disposition: tracking.disposition,
      psf_stop_reason: tracking.stopReason };
  }
  if (String(formCode || "").toUpperCase() === "WQ" && taskContext?.subject_id &&
    finalPayload.wq_enter_structure_id_woman &&
    String(finalPayload.wq_enter_structure_id_woman).trim() !== String(taskContext.subject_id).trim()) {
    throw new Error("The woman's ID in these answers does not match the selected task. Reopen the correct woman's form.");
  }
  const dwellingExclusion = String(formCode || "").toUpperCase() === "HHQ" ? getHhqDwellingExclusion(finalPayload) : null;
  if (dwellingExclusion?.outcome === 12 && (!dwellingExclusion.reason_text || dwellingExclusion.reason_text.length > 120)) {
    throw new Error("Specify the other dwelling reason (1 to 120 characters).");
  }
  let finalizedUufReports = null;
  if (String(formCode || "").toUpperCase() === "UF") {
    finalizedUufReports = finalPayload.uf_ultrasound_reports;
    const error = validatePefUltrasoundReports(finalizedUufReports);
    if (error) throw new Error(error);
    finalPayload = { ...finalPayload, uf_upload_only: true,
      uf_pregnancy_id: taskContext?.pregnancy_id || taskContext?.subject_id || finalPayload.uf_pregnancy_id,
      uf_ultrasound_reports: sanitizePefUltrasoundReports(finalizedUufReports) };
  }
  let finalizedUltrasoundReports = null;
  let finalizedAncCardImage = null;
  let finalizedPffFirstUltrasoundImage = null;
  let finalizedPffAdditionalUltrasoundReports = null;
  let finalizedPffAncCardImage = null;
  if (
    String(formCode || "").toUpperCase() === "PEF" &&
    Number(finalPayload[PEF_ULTRASOUND_AVAILABLE_FIELD]) === 1
  ) {
    finalizedUltrasoundReports = finalPayload[PEF_ULTRASOUND_REPORTS_FIELD];
    const attachmentError = validatePefUltrasoundReports(finalizedUltrasoundReports);
    if (attachmentError) throw new Error(attachmentError);
    finalPayload = {
      ...finalPayload,
      [PEF_ULTRASOUND_REPORTS_FIELD]: sanitizePefUltrasoundReports(finalizedUltrasoundReports),
    };
  } else if (Object.prototype.hasOwnProperty.call(finalPayload, PEF_ULTRASOUND_REPORTS_FIELD)) {
    finalPayload = { ...finalPayload };
    delete finalPayload[PEF_ULTRASOUND_REPORTS_FIELD];
  }
  if (
    String(formCode || "").toUpperCase() === "PEF" &&
    Number(finalPayload[PEF_ANC_CARD_VISIBLE_FIELD]) === 1
  ) {
    finalizedAncCardImage = finalPayload[PEF_ANC_CARD_IMAGE_FIELD];
    const attachmentError = validatePefAncCardImage(finalizedAncCardImage);
    if (attachmentError) throw new Error(attachmentError);
    finalPayload = {
      ...finalPayload,
      [PEF_ANC_CARD_IMAGE_FIELD]: sanitizePefAncCardImage(finalizedAncCardImage),
    };
  } else if (Object.prototype.hasOwnProperty.call(finalPayload, PEF_ANC_CARD_IMAGE_FIELD)) {
    finalPayload = { ...finalPayload };
    delete finalPayload[PEF_ANC_CARD_IMAGE_FIELD];
  }
  if (String(formCode || "").toUpperCase() === "PFF") {
    let hasInheritedPefImages = false;
    try { hasInheritedPefImages = !!finalPayload.pff_pregnancy_id && require("./pffUltrasoundContext.js").getPffUltrasoundContext(finalPayload.pff_pregnancy_id).images.length > 0; } catch { /* Missing trusted context must still require a report. */ }
    if (Number(finalPayload.pff_first_ultrasound_report) === 1 && !hasInheritedPefImages) {
      finalizedPffFirstUltrasoundImage = finalPayload[PFF_FIRST_ULTRASOUND_IMAGE_FIELD];
      const multipleReports = Array.isArray(finalizedPffFirstUltrasoundImage?.reports);
      const attachmentError = multipleReports
        ? validatePefUltrasoundReports(finalizedPffFirstUltrasoundImage)
        : validatePefAncCardImage(finalizedPffFirstUltrasoundImage);
      if (attachmentError) throw new Error(attachmentError.replace("ANC card", "ultrasound report"));
      finalPayload = {
        ...finalPayload,
        [PFF_FIRST_ULTRASOUND_IMAGE_FIELD]: multipleReports
          ? sanitizePefUltrasoundReports(finalizedPffFirstUltrasoundImage)
          : sanitizePefAncCardImage(finalizedPffFirstUltrasoundImage),
      };
    } else if (Object.prototype.hasOwnProperty.call(finalPayload, PFF_FIRST_ULTRASOUND_IMAGE_FIELD)) {
      finalPayload = { ...finalPayload };
      delete finalPayload[PFF_FIRST_ULTRASOUND_IMAGE_FIELD];
    }
    if (Number(finalPayload.pff_other_ultrasound_tests_since_first) === 1) {
      finalizedPffAdditionalUltrasoundReports = finalPayload[PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD];
      const attachmentError = validatePefUltrasoundReports(finalizedPffAdditionalUltrasoundReports);
      if (attachmentError) throw new Error(attachmentError);
      finalPayload = {
        ...finalPayload,
        [PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD]: sanitizePefUltrasoundReports(
          finalizedPffAdditionalUltrasoundReports,
        ),
      };
    } else if (Object.prototype.hasOwnProperty.call(finalPayload, PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD)) {
      finalPayload = { ...finalPayload };
      delete finalPayload[PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD];
    }
    if (Number(finalPayload.pff_may_see_anc_card) === 1) {
      finalizedPffAncCardImage = finalPayload[PFF_ANC_CARD_IMAGE_FIELD];
      const attachmentError = validatePefAncCardImage(finalizedPffAncCardImage);
      if (attachmentError) throw new Error(attachmentError);
      finalPayload = {
        ...finalPayload,
        [PFF_ANC_CARD_IMAGE_FIELD]: sanitizePefAncCardImage(finalizedPffAncCardImage),
      };
    } else if (Object.prototype.hasOwnProperty.call(finalPayload, PFF_ANC_CARD_IMAGE_FIELD)) {
      finalPayload = { ...finalPayload };
      delete finalPayload[PFF_ANC_CARD_IMAGE_FIELD];
    }
  }

  const response = buildQuestionnaireResponse({
    formCode,
    formVersion,
    payload: finalPayload,
    taskId,
    taskContext,
    deviceId,
    userId,
    submittedAt: now,
  });
  if (response.form_code === "HHQ") {
    const previous = taskRepository?.listFormResponses
      ? taskRepository.listFormResponses({ form_code: "HHQ", household_id: response.household_id })
      : (readWebSqliteState(storage).form_responses || []).filter(row => row.form_code === "HHQ" && row.household_id === response.household_id);
    const priorBaseline = previous.some(row => {
      if (row.id === response.id) return false;
      if (["duplicate", "revisit_needed", "superseded_revisit", "excluded_after_revisits", "invalid_rejected", "held_for_review"].includes(row.server_response_status)) return false;
      const answers = typeof row.answers_json === "string" ? JSON.parse(row.answers_json) : row.answers_json || {};
      return ![2, 3].includes(Number(answers[HHQ_COMPETENT_RESPONDENT_FIELD]));
    });
    response.server_response_status = priorBaseline ? "duplicate" : getHhqDwellingExclusion(response.answers_json) ? "household_excluded" : null;
  }
  const submission = { ...response };

  if (finalizedUufReports) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({ response, questionName: "uf_ultrasound_reports",
      value: finalizedUufReports, womanId: taskContext?.woman_id || taskContext?.household_member_id
        || taskRepository.getLocalPregnancyWomanId?.(taskContext?.pregnancy_id || response.subject_id),
      taskContext });
  }
  if (finalizedUltrasoundReports) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({
      response,
      questionName: PEF_ULTRASOUND_REPORTS_FIELD,
      value: finalizedUltrasoundReports,
      womanId: taskContext?.woman_id || finalPayload.pef_woman_hh_member_id || response.subject_id,
    });
  }
  if (finalizedAncCardImage) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({
      response,
      questionName: PEF_ANC_CARD_IMAGE_FIELD,
      value: { reports: [finalizedAncCardImage] },
      womanId: taskContext?.woman_id || finalPayload.pef_woman_hh_member_id || response.subject_id,
    });
  }
  if (finalizedPffFirstUltrasoundImage) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({
      response,
      questionName: PFF_FIRST_ULTRASOUND_IMAGE_FIELD,
      value: Array.isArray(finalizedPffFirstUltrasoundImage.reports)
        ? finalizedPffFirstUltrasoundImage
        : { reports: [finalizedPffFirstUltrasoundImage] },
      womanId: taskContext?.woman_id || taskContext?.household_member_id,
      taskContext,
    });
  }
  if (finalizedPffAdditionalUltrasoundReports) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({
      response,
      questionName: PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD,
      value: finalizedPffAdditionalUltrasoundReports,
      womanId: taskContext?.woman_id || taskContext?.household_member_id,
      taskContext,
    });
  }
  if (finalizedPffAncCardImage) {
    const { saveFinalizedAttachments } = await import("../attachments/attachmentRepository.js");
    await saveFinalizedAttachments({
      response,
      questionName: PFF_ANC_CARD_IMAGE_FIELD,
      value: { reports: [finalizedPffAncCardImage] },
      womanId: taskContext?.woman_id || taskContext?.household_member_id,
      taskContext,
    });
  }

  let postSubmitBaseline = null;
  if (response.form_code === "PSF") {
    try { postSubmitBaseline = await captureFormPostSubmitBefore(response, taskContext); }
    catch (error) { console.warn("Could not retain this form's local editing history:", error); }
  }
  await saveCanonicalFormResponse(response);
  if (!["HHQ", "PSF"].includes(response.form_code)) {
    try { postSubmitBaseline = await captureFormPostSubmitBefore(response, taskContext); }
    catch (error) { console.warn("Could not retain this form's local editing history:", error); }
  }
  if (response.form_code === "HHQ" && !response.server_response_status && !isHhqEarlyStopResponse(response)) {
    await createBhqEditWindow(response, { userId });
  }
  if (correctionResponseId) {
    taskRepository?.supersedePendingWqVisitorResponse?.(correctionResponseId, response.id);
  }
  if (response.form_code === "WQ" && isWqVisitorAnswers(payload)) {
    taskRepository?.applyLocalWqVisitorExclusion?.({
      taskId: response.task_id,
      subjectId: response.subject_id,
    });
  } else if (response.form_code === "WQ" && correctionResponseId) {
    taskRepository?.restoreLocalWqVisitorEligibility?.({
      subjectId: response.subject_id,
      pregnantNow: Number(payload?.wq_pregnant) === 1,
    });
  }
  await promoteHhqLocally(response);
  await promoteWqLocally(response, taskContext);
  await promotePefLocally(response, taskContext);
  await promotePffLocally(response, taskContext);
  await promotePofLocally(response, taskContext);
  await promotePsfLocally(response, taskContext);
  await promoteChildFormLocally(response, taskContext);
  if (
    response.form_code === "PEF" &&
    response.household_id &&
    response.subject_id &&
    !isPefNegativeUptAnswers(response.answers_json)
  ) {
    try {
      const taskRepository = await import("../tasks/taskRepository.js");
      taskRepository.supersedeLocalPsfTasksForWoman?.({
        householdId: response.household_id,
        subjectId: response.subject_id,
      });
    } catch (error) {
      console.warn("Could not close local PSF tasks after PEF:", error);
    }
  }

  if (!storage) {
    if (postSubmitBaseline) {
      try {
        if (await captureFormPostSubmitAfter(response, postSubmitBaseline)) await createFormEditWindow(response, { userId });
      } catch (error) { console.warn("Could not open this form's local editing period:", error); }
    }
    return submission;
  }

  const rows = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
  const updatedRows = correctionResponseId
    ? rows.map((row) =>
        row.submission_id === correctionResponseId || row.id === correctionResponseId
          ? {
              ...row,
              sync_status: "superseded",
              server_response_status: `superseded_by:${response.id}`,
              updated_at: now,
            }
          : row,
      )
    : rows;
  storage.setItem(STORAGE_KEY, JSON.stringify([submission, ...updatedRows]));

  if (postSubmitBaseline) {
    try {
      if (await captureFormPostSubmitAfter(response, postSubmitBaseline)) await createFormEditWindow(response, { userId });
    } catch (error) { console.warn("Could not open this form's local editing period:", error); }
  }

  return submission;
}
