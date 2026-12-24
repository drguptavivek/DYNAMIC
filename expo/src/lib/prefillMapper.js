/**
 * Prefill mapper - builds read-only fields and prefill data for forms
 * Maps household and member context to SurveyJS field values
 */

import { getFormResponseById, getLocalPregnancyWomanId, listFormResponses } from "../modules/tasks/taskRepository.js";
import { getDb } from "../modules/tasks/taskSchema.js";
import { getHouseholdMemberSync } from "./householdSync.js";
import { buildUfIdentityPrefill, findUfSourceResponse, resolveBwqWomanMobile, resolvePregnancyHusbandName, resolveWomanHusbandName } from "./ufPrefillHelpers.js";
import { getSavedHouseholdGps } from "../modules/households/householdGpsRepository.js";
import {
  buildPefSourcePrefill,
  findPefSourceResponse,
} from "./pefPrefillHelpers.js";
import {
  buildPffLinkedSourcePrefill,
  parsePffSourceAnswers,
  parsePffTaskSnapshot,
} from "./pffPrefillHelpers.js";

function formatLocalIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function clampBaselineVisitNo(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 1;
  return Math.min(3, Math.max(1, Math.trunc(numericValue)));
}

function deriveBaselineVisitNo(task) {
  const failedAttemptCount = Number(task?.failed_attempt_count);
  if (!Number.isFinite(failedAttemptCount)) return 1;
  return clampBaselineVisitNo(failedAttemptCount + 1);
}

/**
 * Build prefill for Household Questionnaire (HHQ)
 * Read-only: site_id, locality_code
 */
export function buildHhqPrefill(household, today = new Date()) {
  const prefill = {
    hhq_interview_date: formatLocalIsoDate(today),
  };

  if (!household) {
    return { prefill, readOnlyFields: [] };
  }

  Object.assign(prefill, {
    hhq_site_id: household.site_id,
    hhq_locality_code: household.locality_code,
    hhq_household_head_name: household.household_head_name || household.head_name || "",
    hhq_household_address: household.address || "",
  });

  const gps = getSavedHouseholdGps(household.household_id);
  if (gps) {
    Object.assign(prefill, {
      hhq_gps_latitude: gps.latitude,
      hhq_gps_longitude: gps.longitude,
    });
  }

  // Auto-select the residence area type from the locality's admin-managed
  // master data (synced onto the device with the household, so this also
  // works fully offline). Field workers may still correct the answer.
  const localityType = String(household.locality_type || "").trim().toLowerCase();
  if (localityType === "urban") {
    prefill.hhq_residence_area_type = 1;
  } else if (localityType === "rural") {
    prefill.hhq_residence_area_type = 2;
  }

  const readOnlyFields = ["hhq_site_id", "hhq_locality_code"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Woman Questionnaire (WQ)
 * Read-only: generated woman/household identity fields only
 */
export function buildWqPrefill(member, household, task = null, today = new Date()) {
  if (!household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const womanId = member?.individual_id || task?.subject_id || "";
  const womanName = member?.member_name || task?.subject_name || "";
  const localityLabel = [
    household.locality_name || household.locality_code,
    household.site_name || household.site_id,
  ]
    .filter((value) => value !== undefined && value !== null && value !== "")
    .join(" / ");

  const prefill = {
    wq_enter_structure_id_woman: womanId,
    wq_name_woman: womanName,
    wq_household_head_name: household.household_head_name || household.head_name || "",
    wq_village_study_site: localityLabel,
    wq_interview_date: formatLocalIsoDate(today),
    wq_visit_no: deriveBaselineVisitNo(task),
  };

  const readOnlyFields = [
    "wq_enter_structure_id_woman",
    "wq_household_head_name",
    "wq_village_study_site",
    "wq_visit_no",
  ];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Household Rounds Form (HRF)
 * Read-only: household identifiers
 */
export function buildHrfPrefill(household, task) {
  if (!household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    hrf_household_id: household.household_id,
    hrf_household_head_name: household.household_head_name,
  };

  const readOnlyFields = ["hrf_household_id", "hrf_household_head_name"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Pregnancy Enrollment Form (PEF)
 * Read-only: woman identifiers
 */
export function buildPefPrefill(member, household, task = null) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const direct = String(task?.generation_source || "").toLowerCase() === "contextual_action";
  let source = direct ? "direct" : null;
  const sourceResponses = direct
    ? []
    : listFormResponses({ subject_id: member.individual_id });
  const sourceResponse = direct ? null : findPefSourceResponse(sourceResponses, task);
  const sourceCode = String(sourceResponse?.form_code || "").toUpperCase();
  if (sourceCode === "WQ" || sourceCode === "BWQ") source = "wq";
  if (sourceCode === "PSF") source = "psf";
  let sourceAnswers = {};
  try {
    sourceAnswers = typeof sourceResponse?.answers_json === "object"
      ? sourceResponse.answers_json
      : JSON.parse(sourceResponse?.answers_json || "{}");
  } catch (_error) {
    sourceAnswers = {};
  }

  // Direct household-member entry is intentionally manual. Scheduled WQ/PSF
  // entry gets identity values from the synced household/member roster and
  // the originating response where available.
  if (direct) {
    return {
      prefill: {},
      readOnlyFields: [],
      pefSource: "direct",
    };
  }

  const sameWoman = (!task?.household_id || task.household_id === household.household_id) &&
    (!member.household_id || member.household_id === household.household_id) &&
    (task?.site_id == null || household.site_id == null || String(task.site_id) === String(household.site_id)) &&
    (member.site_id == null || household.site_id == null || String(member.site_id) === String(household.site_id)) &&
    [task?.woman_id, task?.household_member_id,
      ["person", "woman", "household_member"].includes(task?.subject_type) ? task.subject_id : null].every(id => !id || id === member.individual_id);

  const prefill = {
    pef_pregnancy_information_source: source === "psf" ? 2 : 1,
    pef_woman_hh_member_id: member.individual_id,
    pef_woman_name: member.member_name,
    pef_husband_name: sameWoman ? resolveWomanHusbandName(sourceResponses, {
      ...task, household_id: household.household_id, site_id: task?.site_id ?? household.site_id,
      woman_id: member.individual_id, as_of: new Date().toISOString(),
    }, sourceResponse) : "",
    pef_household_head_name: household.household_head_name || household.head_name || "",
    pef_current_address: household.address || sourceAnswers.psf_current_address || "",
  };

  const sourcePrefill = buildPefSourcePrefill(source, sourceAnswers);
  Object.assign(prefill, sourcePrefill.prefill);

  const readOnlyFields = [
    "pef_woman_hh_member_id", "pef_woman_name",
    "pef_household_head_name", "pef_current_address",
  ];
  if (prefill.pef_husband_name) readOnlyFields.push("pef_husband_name");
  readOnlyFields.push(...sourcePrefill.readOnlyFields);

  return { prefill, readOnlyFields, pefSource: source || "wq" };
}

/**
 * Build prefill for Pregnancy Follow-up Form (PFF)
 * Read-only: pregnancy/woman identifiers
 */
export function buildPffPrefill(member, household, task = null, today = new Date()) {
  const pregnancyId = task?.pregnancy_id || task?.subject_id || "";
  const householdId = task?.household_id || household?.household_id;
  const pregnancyWomanId = pregnancyId ? getLocalPregnancyWomanId(pregnancyId) : "";
  const womanId = task?.woman_id || task?.household_member_id || pregnancyWomanId ||
    (member?.individual_id?.startsWith(`${householdId}-`) &&
      (!member.household_id || member.household_id === householdId) ? member.individual_id : "");
  const context = { ...task, household_id: householdId,
    site_id: task?.site_id ?? household?.site_id, pregnancy_id: pregnancyId, woman_id: womanId };
  if (!pregnancyId || (task?.subject_type === "pregnancy" && task.subject_id && task.subject_id !== pregnancyId) ||
      [task?.woman_id, task?.household_member_id, pregnancyWomanId].some(id => id && id !== womanId)) {
    context.woman_id = "";
  }
  const responses = context.household_id
    ? listFormResponses({ household_id: context.household_id }).filter(row => row.household_id === householdId) : [];
  const db = getDb();
  const stored = db.getFirstSync("SELECT value FROM sync_meta WHERE key = ?", ["pef_ultrasound_context"]);
  let enrollment;
  try {
    enrollment = context.woman_id && JSON.parse(stored?.value || "[]").find(row => row.pregnancy_id === pregnancyId &&
      row.household_id === householdId && row.woman_id === context.woman_id);
  } catch { /* Offline records and scoped task snapshot remain available. */ }

  // The scheduler's pregnancy:woman:response key differs from the PEF's woman-rank display ID.
  // Only an exact enrollment link can establish that alias for a given pregnancy.
  const sourceId = task?.source_form_response_id || task?.sourceFormResponseId || task?.source_response_id;
  const linked = sourceId ? responses.find(row => row.id === sourceId) || getFormResponseById(sourceId) : null;
  const fromFollowup = linked?.form_code === "PFF" && linked.subject_id === pregnancyId &&
    linked.household_id === householdId && linked.subject_type === "pregnancy";
  const linkedSourceId = enrollment?.form_response_id || (fromFollowup ? null : sourceId);
  const linkedSource = linkedSourceId === sourceId ? linked : responses.find(row => row.id === linkedSourceId);
  if (linkedSource && !responses.includes(linkedSource)) responses.unshift(linkedSource);
  context.source_form_response_id = linkedSourceId;
  context.sourceFormResponseId = context.source_response_id = null;
  const snapshot = parsePffTaskSnapshot(task) || {};
  const displayId = enrollment?.pef_pregnancy_id || parsePffSourceAnswers(linkedSource).pef_pregnancy_id ||
    snapshot.pef_pregnancy_id;
  if (pregnancyId.startsWith(`pregnancy:${context.woman_id}:`) &&
      displayId?.startsWith?.(`${context.woman_id}-`) && /^[1-9]$/.test(displayId.slice(context.woman_id.length + 1))) {
    context.pefDisplayId = displayId;
  }
  const pefSource = linkedSourceId && !linkedSource ? null : findUfSourceResponse(responses.filter(response =>
    String(response.form_code || "").toUpperCase() === "PEF"), context);
  const validSnapshot = context.woman_id && (!linkedSource || pefSource) && snapshot.pef_woman_hh_member_id === context.woman_id &&
    (snapshot.pef_pregnancy_id === pregnancyId || (context.pefDisplayId && snapshot.pef_pregnancy_id === context.pefDisplayId)) &&
    (!snapshot.household_id || snapshot.household_id === householdId) &&
    (snapshot.site_id == null || context.site_id == null || String(snapshot.site_id) === String(context.site_id));
  const retained = validSnapshot ? snapshot : {};
  const effective = { ...retained, ...parsePffSourceAnswers(pefSource) };
  if (enrollment) {
    effective.pef_pregnancy_id = enrollment.pef_pregnancy_id || pregnancyId;
    effective.pef_woman_hh_member_id = enrollment.woman_id;
    if (enrollment.pef_enrollment_date) effective.pef_enrollment_date = enrollment.pef_enrollment_date;
    if (enrollment.pef_husband_name != null) effective.pef_husband_name = enrollment.pef_husband_name;
  }
  const verifiedSource = pefSource && { ...pefSource, answers_json: effective };
  const husband = resolvePregnancyHusbandName(responses, context, verifiedSource,
    enrollment ? effective : retained);
  const visits = new Map();
  for (const row of responses) {
    if (!context.woman_id || row.form_code !== "PFF" || row.subject_id !== pregnancyId) continue;
    const visit = !row.task_key && row.task_id
      ? db.getFirstSync("SELECT * FROM follow_up_tasks WHERE id = ?", [row.task_id]) : null;
    visits.set(row.id, { ...row, protocol_visit_label: visit?.protocol_visit_label || row.protocol_visit_label });
  }
  // The server includes effective corrections and visits submitted by another worker.
  // Never displace a newer unsent local correction for the same response.
  if (Array.isArray(enrollment?.pff_visits)) {
    for (const visit of enrollment.pff_visits) {
      if (!visit?.id || visits.get(visit.id)?.sync_status === "pending") continue;
      visits.set(visit.id, { ...visits.get(visit.id), id: visit.id, task_id: visit.task_id,
        protocol_visit_label: visit.protocol_visit_label, form_code: "PFF", household_id: householdId,
        subject_type: "pregnancy", subject_id: pregnancyId, sync_status: "synced", server_response_status: "primary",
        answers_json: { pff_visit_date: visit.pff_visit_date } });
    }
  }
  const sourcePrefill = buildPffLinkedSourcePrefill([...visits.values()], { ...context, pff_pef_snapshot_json: effective,
    pff_last_visit_date: context.woman_id && !visits.size && !Array.isArray(enrollment?.pff_visits)
      ? task?.pff_last_visit_date : null });
  const pefAnswers = sourcePrefill.pefAnswers;
  const wqResponse = context.woman_id && responses.find(response => response.subject_id === context.woman_id &&
    ["WQ", "BWQ"].includes(String(response.form_code || "").toUpperCase()));
  const wqAnswers = parsePffSourceAnswers(wqResponse);
  const height = wqAnswers.wq_height_measured_site_cm
    || pefAnswers.pef_height_cm
    || pefAnswers.pef_height_cm_automatically_filled_woman_s_questionnaire
    || "";
  const prefill = {
    ...sourcePrefill.prefill,
    pff_husband_name: husband,
    pff_current_address: household?.address || pefAnswers.pef_current_address || "",
    pff_visit_date: formatLocalIsoDate(today),
    pff_height_cm_automatically_filled_woman_s_questionnaire: height,
  };

  const readOnlyFields = [
    ...sourcePrefill.readOnlyFields.filter(fieldName => fieldName !== "pff_husband_name"),
    ...(husband ? ["pff_husband_name"] : []),
    "pff_current_address",
  ].filter((fieldName) => prefill[fieldName] !== "");
  if (height) readOnlyFields.push("pff_height_cm_automatically_filled_woman_s_questionnaire");

  return { prefill, readOnlyFields };
}

/** UF identity follows its actual pregnancy source; restored answers remain authoritative. */
export function buildUfPrefill(member, household, task = {}, today = new Date()) {
  const pregnancyId = task.pregnancy_id || (!task.subject_type || task.subject_type === "pregnancy" ? task.subject_id : "");
  const householdId = task.household_id || household?.household_id;
  const womanId = task.woman_id || task.household_member_id ||
    (pregnancyId ? getLocalPregnancyWomanId(pregnancyId) : "");
  const context = { ...task, site_id: task.site_id ?? household?.site_id,
    household_id: householdId, pregnancy_id: pregnancyId, woman_id: womanId };
  const linkedId = task.source_form_response_id || task.sourceFormResponseId || task.source_response_id;
  const linked = linkedId ? getFormResponseById(linkedId) : null;
  const responses = householdId ? listFormResponses({ household_id: householdId }) : [];
  const rosterMember = member || (womanId ? getHouseholdMemberSync(womanId) : null);
  const identity = buildUfIdentityPrefill(linked ? [linked, ...responses] : responses, context, rosterMember);
  return { prefill: { ...identity.prefill, uf_form_completed_date: formatLocalIsoDate(today) },
    readOnlyFields: identity.readOnlyFields };
}

/** Display only. Keep contact details out of form answers and drafts. */
export function getBwqWomanMobile(task) {
  if (!task?.household_id || !["PSF", "PFF"].includes(task.task_type)) return "";
  const pregnancyId = task.task_type === "PFF" ? task.pregnancy_id || task.subject_id : "";
  if (pregnancyId && task.subject_type === "pregnancy" && task.subject_id && pregnancyId !== task.subject_id) return "";
  const ids = [task.woman_id, task.household_member_id,
    task.task_type === "PSF" ? task.subject_id : null,
    pregnancyId ? getLocalPregnancyWomanId(pregnancyId) : null].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ids[0])) return "";
  const responses = listFormResponses({ household_id: task.household_id, subject_id: ids[0] });
  return resolveBwqWomanMobile(responses, { ...task, woman_id: ids[0], pregnancy_id: pregnancyId });
}

/** Build prefill for Pregnancy Surveillance Form without applying task flow. */
export function buildPsfPrefill(member, household, today = new Date(), task = null) {
  if (!member || !household) {
    return { prefill: { psf_interview_date: formatLocalIsoDate(today) }, readOnlyFields: [] };
  }

  const womanId = member.individual_id || member.household_member_id || "";
  const context = { ...task, household_id: household.household_id, site_id: task?.site_id ?? household.site_id,
    woman_id: womanId, as_of: today.toISOString() };
  const sameWoman = (!task?.household_id || task.household_id === household.household_id) &&
    (!member.household_id || member.household_id === household.household_id) &&
    (task?.site_id == null || household.site_id == null || String(task.site_id) === String(household.site_id)) &&
    (member.site_id == null || household.site_id == null || String(member.site_id) === String(household.site_id)) &&
    [task?.woman_id, task?.household_member_id,
      ["person", "woman", "household_member"].includes(task?.subject_type) ? task.subject_id : null].every(id => !id || id === womanId);
  const responses = task && sameWoman ? listFormResponses({ household_id: household.household_id }) : [];
  const linkedId = task?.source_form_response_id || task?.sourceFormResponseId || task?.source_response_id;
  const linked = linkedId && sameWoman ? getFormResponseById(linkedId) : null;
  const prefill = {
    psf_household_id: household.household_id,
    psf_woman_line_number: String(member.line_number ?? member.member_number ?? "").padStart(2, "0"),
    psf_woman_id: member.individual_id || member.household_member_id || "",
    psf_interview_date: formatLocalIsoDate(today),
    psf_woman_name: member.member_name || member.name || "",
    psf_husband_name: sameWoman ? resolveWomanHusbandName(linked ? [linked, ...responses] : responses, context) : "",
    psf_current_address: household.address || "",
  };

  return {
    prefill,
    readOnlyFields: [
      "psf_household_id",
      "psf_woman_line_number",
      "psf_woman_id",
      "psf_woman_name",
      ...(prefill.psf_husband_name ? ["psf_husband_name"] : []),
      "psf_current_address",
    ],
  };
}

/**
 * Build prefill for Pregnancy Outcome Form (POF)
 * Read-only: woman/pregnancy identifiers
 */
export function buildPofPrefill(member, household) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    pof_woman_name: member.member_name,
    pof_woman_hh_member_id: member.individual_id,
  };

  const readOnlyFields = ["pof_woman_name", "pof_woman_hh_member_id"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Birth Assessment Form (BAF)
 * Read-only: woman/child identifiers
 */
export function buildBafPrefill(member, household) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    baf_woman_name: member.member_name,
  };

  const readOnlyFields = ["baf_woman_name"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Neonatal Follow-up Form (NFF)
 * Read-only: child identifiers
 */
export function buildNffPrefill(member, household) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    nff_child_name: member.member_name,
    nff_child_id: member.individual_id,
  };

  const readOnlyFields = ["nff_child_name", "nff_child_id"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Child Death Form (CDF)
 * Read-only: child identifiers
 */
export function buildCdfPrefill(member, household) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    cdf_child_name: member.member_name,
  };

  const readOnlyFields = ["cdf_child_name"];

  return { prefill, readOnlyFields };
}

/**
 * Build prefill for Verbal Autopsy Form (VAF)
 * Read-only: deceased identifiers
 */
export function buildVafPrefill(member, household) {
  if (!member || !household) {
    return { prefill: {}, readOnlyFields: [] };
  }

  const prefill = {
    vaf_deceased_name: member.member_name,
  };

  const readOnlyFields = ["vaf_deceased_name"];

  return { prefill, readOnlyFields };
}

/**
 * Dispatcher: builds prefill based on task type
 * Accepts task context with household and member data
 */
export function buildPrefillForTask(task, household, member) {
  if (!task) {
    return { prefill: {}, readOnlyFields: [] };
  }

  switch (task.task_type) {
    case "HHQ":
      return buildHhqPrefill(household);
    case "WQ":
      return buildWqPrefill(member, household, task);
    case "HRF":
      return buildHrfPrefill(household, task);
    case "PEF":
      return buildPefPrefill(member, household, task);
    case "PFF":
      return buildPffPrefill(member, household, task);
    case "UF":
      return buildUfPrefill(member, household, task);
    case "PSF":
      return buildPsfPrefill(member, household, new Date(), task);
    case "POF":
      return buildPofPrefill(member, household);
    case "BAF":
      return buildBafPrefill(member, household);
    case "NFF":
      return buildNffPrefill(member, household);
    case "CDF":
      return buildCdfPrefill(member, household);
    case "VAF":
      return buildVafPrefill(member, household);
    default:
      return { prefill: {}, readOnlyFields: [] };
  }
}

function isBlankDraftValue(value) {
  return value === undefined || value === null || value === "";
}

export function mergePrefillIntoBlankValues(existingData, prefillData) {
  const merged = { ...(existingData || {}) };
  if (!prefillData || typeof prefillData !== "object") {
    return merged;
  }

  for (const [key, value] of Object.entries(prefillData)) {
    if (!isBlankDraftValue(value) && isBlankDraftValue(merged[key])) {
      merged[key] = value;
    }
  }

  return merged;
}
