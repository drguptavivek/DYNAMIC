import { attachPffUltrasoundContext } from "./pffUltrasoundContext.js";
import { showFormAlert } from "../../lib/nativeFormPopups.js";
import { requestFinalSubmissionConfirmation, waitForSubmissionAcknowledgement } from "../households/finalSubmissionAlerts.js";
import { formatNativeFormText, getNativeFormText } from "../../lib/nativeFormText.js";
import { getFormDisplayCode } from "../../lib/formDisplayCodes.js";
import { shouldShowPffOutcomeReminder } from "../../lib/pffOutcomeReminder.js";
import { startTiming } from "../../lib/perfLog.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { NativeSurveyRenderer } from "../../components/forms/NativeSurveyRenderer.js";
import { findFirstNativeValidationQuestion } from "../../components/forms/nativeValidationFocus.js";
import { hasNativeValidationProblem, validateNativeQuestionTree } from "../../components/forms/nativeSurveyModel.js";
import { FormLanguageSelection } from "../../components/forms/FormLanguageSelection.js";
import { RendererLanguageSwitcher } from "../../components/forms/RendererLanguageSwitcher.js";
import { QUESTIONNAIRE_LANGUAGES } from "../../components/forms/questionnaireLanguages.js";
import { getDraftFormLocale } from "../../lib/formLanguage.js";
import { PreviewRenderer } from "../../components/forms/renderers/PreviewRenderer.js";
import { getRuntimeFormByCode } from "../../data/runtimeFormCatalog";
import { ROUTES, navigateTo } from "../../navigation/routes";
import {
  listQuestionnaireSubmissions,
  saveQuestionnaireSubmission,
} from "./questionnaireSubmissionRepository";
import { previewFormPostSubmitCorrection, saveFormPostSubmitCorrection } from "./formPostSubmitRepository.js";
import { listPendingAttachmentsForResponses } from "../attachments/attachmentRepository.js";
import {
  getActiveQuestionnaireDraft,
  markQuestionnaireDraftSubmitted,
  removeQuestionnaireDraft,
  saveQuestionnaireDraft,
} from "./questionnaireDraftRepository";
import { getFormResponseById, linkWqVisitorCorrectionDraft } from "../tasks/taskRepository.js";
import {
  COMPACT_PREVIEW_SECTION_NAME,
  HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME,
  addSurveyReviewSections,
  buildSurveySections,
  calculateSurveyProgress,
  getSurveyValidationQuestion,
  goToSurveySection,
} from "./surveyNavigation";
import {
  attachHouseholdSurveyBehaviors,
  refreshHouseholdSurveyBehaviors,
} from "../../lib/householdSurveyBehaviors.js";
import {
  applyHrfHouseholdContext,
  applyHrfNewWomanEligibilityCalculations,
  attachHouseholdRoundsSurveyBehaviors,
  refreshHouseholdRoundsSurveyBehaviors,
  shouldRecalculateHrfNewWomanEligibility,
} from "../../lib/householdRoundsSurveyBehaviors.js";
import { buildHouseholdMemberSummaryRows } from "./householdMemberSummary";
import {
  getQuestionnairePageIntro,
  getPreparedSurveyJson,
  normalizeQuestionnaireSurveyData,
} from "./questionnaireSurveyJsonTransforms";
import { applyReadOnlyFields } from "./questionnaireReadOnlyFields.js";
import { getBwqWomanMobile, mergePrefillIntoBlankValues } from "../../lib/prefillMapper.js";
import {
  PEF_NEGATIVE_UPT_VALUE,
  PEF_ON_SPOT_UPT_RESULT_FIELD,
  PEF_OUTCOME_PAGE_NAME,
  applyPefBiomarkerSiteRequirements,
  applyPefEnrollmentDate,
  applyPefOnSpotUptSiteVisibility,
  applyPefPregnancyId,
  applyPffBloodPressureSiteAccess,
  shouldRecalculatePefPregnancyId,
} from "../../lib/pefPrefillHelpers.js";
import {
  applyPregnancySurveillanceCalculations,
  attachPregnancySurveillanceValidation,
  getPsfAnswerConflict,
  shouldRecalculatePregnancySurveillance,
} from "../../lib/pregnancySurveillanceBehaviors.js";
import { getHousehold, listHouseholdMembers } from "../households/householdRepository.js";
import { extractMemberRows } from "../households/householdIds.js";
import { getDraftSavedMessage } from "./draftSaveMessages.js";
import { applyQuestionnaireLanguageFromLocale } from "../../lib/questionnaireLanguageField.js";
import { createSurveyModel } from "../../polyfills/surveyCoreNative.js";
import {
  PEF_ANC_CARD_IMAGE_FIELD,
  PEF_ANC_CARD_VISIBLE_FIELD,
  validatePefAncCardImage,
} from "../attachments/pefAncCardImage.js";
import {
  PEF_ULTRASOUND_AVAILABLE_FIELD,
  PEF_ULTRASOUND_REPORTS_FIELD,
  validatePefUltrasoundReports,
} from "../attachments/pefUltrasoundReports.js";
import {
  removePersistedPefAncCardImage,
  removePersistedPefUltrasoundImage,
} from "../attachments/pefUltrasoundAttachmentStorage.js";
import {
  WQ_RESIDENCE_DURATION_FIELD,
  WQ_VISITOR_EXCLUDED_FIELD,
  WQ_VISITOR_VALUE,
  applyWqVisitorSurveyRouting,
  isWqVisitorAnswers,
} from "./wqVisitorExclusion.js";
import {
  WQ_CURRENT_MARITAL_STATUS_FIELD,
  WQ_OTHER_PREGNANCIES_FIELD,
  WQ_BORN_ALIVE_PROBE_FIELD,
  WQ_CHECK8_CONFIRMATION_FIELD,
  WQ_CHECK8_CONFIRMATION_MESSAGE,
  applyWqBiomarkerSiteAccess,
  applyWqSectionTwoCompletion,
  applyWqAgeConsistencyCheck,
  applyWqBornAliveProbe,
  applyWqCheck8Confirmation,
  applyWqDomesticViolenceCalculations,
  applyWqDomesticViolenceSiteAccess,
  shouldCompleteWqInterviewAfterPage,
  applyWqLmpTimingChecks,
   applyWqPregnancyHistoryCalculations,
   applyWqPregnancyTrackingEligibility,
   applyWqReproductionSummary,
  attachWqHouseholdRoster,
  attachWqValidation,
  buildWqHusbandPartnerChoices,
  mergeWqHouseholdMembers,
  hasIncompleteWqBornAliveChildFollowups,
  hasWqReproductionComparisonDeficit,
  requestNextWqPregnancy,
  shouldCompleteWqAfterReproduction,
   shouldRecalculateWqAgeConsistency,
   shouldRecalculateWqDomesticViolence,
   shouldRecalculateWqLmpTimingChecks,
  shouldRecalculateWqPregnancyHistory,
   shouldRecalculateWqPregnancyTrackingEligibility,
  shouldRecalculateWqReproductionSummary,
} from "../../lib/womanSurveyBehaviors.js";

const AUTOSAVE_INTERVAL_MS = 30000;
const HOUSEHOLD_SCHEDULE_PAGE_NAME = "page_02_household_schedule";
const HOUSEHOLD_CHARACTERISTICS_PAGE_NAME = "page_03_household_characteristics";
const MAX_WQ_VISIT_NO = 3;
const WQ_VISIT_NO_FIELD = "wq_visit_no";
const WQ_INTERVIEW_DATE_FIELD = "wq_interview_date";
const WQ_WOMAN_AVAILABLE_FIELD = "wq_woman_available";
const WQ_RESULT_INTERVIEW_FIELD = "wq_result_interview";
const WQ_OUTCOME_PAGE_NAME = "page_outcome";
const WQ_SECTION_TWO_FINAL_PAGE_NAME = "page_02e_reproduction_after_comparison";
const WQ_REPRODUCTION_COMPARISON_PAGE_NAME = "page_02d_reproduction_comparison";
const WQ_REPRODUCTION_COMPARISON_FIELD = "wq_reproduction_comparison_table";
const WQ_FULL_INTERVIEW_COMPLETED_FIELD = "wq_full_interview_completed";
const WQ_HUSBAND_PARTNER_NAME_FIELD = "wq_husband_partner_name";
const WQ_HUSBAND_PARTNER_LINE_NUMBER_FIELD = "wq_husband_partner_line_number";
const WQ_EXCLUDED_MESSAGE = "This women is excluded from the study";
const WQ_RESCHEDULE_MESSAGE = "Reschedule has been setup";
const PEF_ULTRASOUND_FIELD = "pef_any_time_during_pregnancy_ultrasound";
const PFF_FIRST_ULTRASOUND_IMAGE_FIELD = "pff_first_ultrasound_report_image";
const PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD = "pff_additional_ultrasound_reports";
const PFF_ANC_CARD_IMAGE_FIELD = "pff_anc_card_image";

function isHouseholdQuestionnaire(form) {
  return String(form?.form_code || "").toUpperCase() === "HHQ";
}

function isWomanQuestionnaire(form) {
  return String(form?.form_code || "").toUpperCase() === "WQ";
}

function isHouseholdRoundsForm(form) {
  return String(form?.form_code || "").toUpperCase() === "HRF";
}

function isPregnancySurveillanceForm(form) {
  return String(form?.form_code || "").toUpperCase() === "PSF";
}

function isPregnancyEnrollmentForm(form) {
  return String(form?.form_code || "").toUpperCase() === "PEF";
}

function isPregnancyFollowupForm(form) {
  return String(form?.form_code || "").toUpperCase() === "PFF";
}

function clampWqVisitNo(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 1;
  return Math.min(MAX_WQ_VISIT_NO, Math.max(1, Math.trunc(numericValue)));
}

function deriveWqVisitNo(taskContext) {
  const failedAttemptCount = Number(taskContext?.failed_attempt_count);
  if (!Number.isFinite(failedAttemptCount)) return 1;
  return clampWqVisitNo(failedAttemptCount + 1);
}

function applyWqVisitNo(model, taskContext) {
  const question = model?.getQuestionByName?.(WQ_VISIT_NO_FIELD);
  if (!question) return;
  const visitNo = deriveWqVisitNo(taskContext);
  model.setValue(WQ_VISIT_NO_FIELD, visitNo);
  question.readOnly = true;
  if (visitNo >= MAX_WQ_VISIT_NO && Number(model.getValue(WQ_WOMAN_AVAILABLE_FIELD)) === 3) {
    model.setValue(WQ_WOMAN_AVAILABLE_FIELD, undefined);
  }
}

function isWqRevisitStop(model) {
  const value = Number(model?.getValue?.(WQ_WOMAN_AVAILABLE_FIELD));
  return value === 3 || value === 4;
}

function getWqRevisitStopMessage(model) {
  if (!isWqRevisitStop(model)) return "";
  const visitNo = Number(model.getValue(WQ_VISIT_NO_FIELD));
  return visitNo >= MAX_WQ_VISIT_NO ? WQ_EXCLUDED_MESSAGE : WQ_RESCHEDULE_MESSAGE;
}

const WQ_CONSENT_FIELD = "wq_consent_study";
const WQ_CONSENT_NO_VALUE = 2;
const WQ_NEVER_MARRIED_VALUE = 7;
const WQ_OUTCOME_COMPLETED_VALUE = 1;
const WQ_OUTCOME_REFUSED_CONSENT_VALUE = 8;
const WQ_STOP_OUTCOME_BY_AVAILABILITY = { 2: 6, 3: 3, 4: 2 };
const WQ_EVER_GIVEN_BIRTH_FIELD = "wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt";
const WQ_EVER_GIVEN_BIRTH_NO = 2;
const WQ_BORN_ALIVE_LATER_DIED_FIELD = "wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl";
const WQ_STOP_MESSAGES = {
  2: "Interview stopped. Complete the outcome before final save.",
  3: "Visit postponed. Complete the outcome before final save.",
  4: "Woman not at home. Complete the outcome before final save.",
};
const WQ_CONSENT_STOP_MESSAGE =
  "Consent not provided. Complete the outcome before final save.";

function forcedWqOutcomeFor(availability, consent, marital) {
  const stopOutcome = WQ_STOP_OUTCOME_BY_AVAILABILITY[availability];
  if (stopOutcome !== undefined) return stopOutcome;
  if (consent === WQ_CONSENT_NO_VALUE) return WQ_OUTCOME_REFUSED_CONSENT_VALUE;
  // Never-married stops the questionnaire but the interview itself completed;
  // follow-up/revisit workflow is decided server-side by the task workflow.
  if (marital === WQ_NEVER_MARRIED_VALUE) return WQ_OUTCOME_COMPLETED_VALUE;
  return undefined;
}

function routeWqStopToOutcome(model, { navigate = true } = {}) {
  if (!model) return;
  const forcedOutcome = forcedWqOutcomeFor(
    Number(model.getValue(WQ_WOMAN_AVAILABLE_FIELD)),
    Number(model.getValue(WQ_CONSENT_FIELD)),
    Number(model.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD)),
  );
  if (forcedOutcome === undefined) return;
  model.setValue(WQ_RESULT_INTERVIEW_FIELD, forcedOutcome);
  if (!navigate) return;
  const outcomePage = model.getPageByName?.(WQ_OUTCOME_PAGE_NAME);
  if (outcomePage?.isVisible) {
    goToSurveySection(model, WQ_OUTCOME_PAGE_NAME);
  }
}

function routeWqVisitorToOutcome(model) {
  if (!model) return;
  model.setValue(WQ_VISITOR_EXCLUDED_FIELD, 1);
  model.setValue(WQ_RESULT_INTERVIEW_FIELD, WQ_OUTCOME_COMPLETED_VALUE);
  const resultQuestion = model.getQuestionByName?.(WQ_RESULT_INTERVIEW_FIELD);
  if (resultQuestion) resultQuestion.readOnly = true;
  const outcomePage = model.getPageByName?.(WQ_OUTCOME_PAGE_NAME);
  if (outcomePage?.isVisible) goToSurveySection(model, WQ_OUTCOME_PAGE_NAME);
}

function clearWqVisitorOutcome(model) {
  if (!model) return;
  const wasVisitorExcluded = Number(model.getValue(WQ_VISITOR_EXCLUDED_FIELD)) === 1;
  model.setValue(WQ_VISITOR_EXCLUDED_FIELD, undefined);
  const resultQuestion = model.getQuestionByName?.(WQ_RESULT_INTERVIEW_FIELD);
  if (resultQuestion) resultQuestion.readOnly = false;
  if (wasVisitorExcluded && Number(model.getValue(WQ_RESULT_INTERVIEW_FIELD)) === WQ_OUTCOME_COMPLETED_VALUE) {
    model.setValue(WQ_RESULT_INTERVIEW_FIELD, undefined);
  }
}

// When a stop answer (availability stop, consent refusal, or never married)
// changes back to a continue answer, the outcome it forced must not linger as
// a stale pre-selection on the outcome page.
function clearStaleWqForcedOutcome(model, changedName, oldValue) {
  if (!model) return;
  const previousForced = forcedWqOutcomeFor(
    changedName === WQ_WOMAN_AVAILABLE_FIELD
      ? Number(oldValue)
      : Number(model.getValue(WQ_WOMAN_AVAILABLE_FIELD)),
    changedName === WQ_CONSENT_FIELD
      ? Number(oldValue)
      : Number(model.getValue(WQ_CONSENT_FIELD)),
    changedName === WQ_CURRENT_MARITAL_STATUS_FIELD
      ? Number(oldValue)
      : Number(model.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD)),
  );
  if (previousForced === undefined) return;
  const currentForced = forcedWqOutcomeFor(
    Number(model.getValue(WQ_WOMAN_AVAILABLE_FIELD)),
    Number(model.getValue(WQ_CONSENT_FIELD)),
    Number(model.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD)),
  );
  if (currentForced !== undefined) return;
  if (Number(model.getValue(WQ_RESULT_INTERVIEW_FIELD)) === previousForced) {
    model.setValue(WQ_RESULT_INTERVIEW_FIELD, undefined);
  }
}

function deriveHouseholdIdFromTask(taskContext, prefillData) {
  const directId =
    taskContext?.household_id ||
    taskContext?.payload?.household_id ||
    prefillData?.household_id ||
    prefillData?.hhq_household_id;
  if (directId) return String(directId);
  const subjectId = taskContext?.subject_id || taskContext?.woman_id;
  const parts = String(subjectId || "").split("-");
  if (parts.length >= 5) return parts.slice(0, 4).join("-");
  return "";
}

function deriveCurrentWomanIdFromTask(taskContext, prefillData) {
  return String(
    taskContext?.subject_id ||
      taskContext?.woman_id ||
      taskContext?.payload?.woman_id ||
      taskContext?.payload?.subject_id ||
      prefillData?.wq_enter_structure_id_woman ||
      ""
  );
}

function applyWqHusbandPartnerChoices(model, members, household, taskContext, prefillData) {
  const question = model?.getQuestionByName?.(WQ_HUSBAND_PARTNER_NAME_FIELD);
  if (!question) return;
  question.householdMemberChoices = buildWqHusbandPartnerChoices(members, {
    currentWomanId: deriveCurrentWomanIdFromTask(taskContext, prefillData),
    householdHeadName:
      household?.household_head_name ||
      prefillData?.wq_household_head_name ||
      prefillData?.household_head_name ||
      "",
  });
  question.husbandPartnerLineNumberField = WQ_HUSBAND_PARTNER_LINE_NUMBER_FIELD;
}

function getWqSourceHouseholdContext(taskContext, householdId) {
  const response = getFormResponseById(
    taskContext?.source_form_response_id || taskContext?.sourceFormResponseId
  );
  if (String(response?.form_code || "").toUpperCase() !== "HHQ") {
    return { members: [], householdHeadName: "" };
  }
  const answers = response?.answers_json || {};
  return {
    members: extractMemberRows(
      householdId,
      answers,
      response?.submitted_at || response?.updated_at || new Date().toISOString()
    ),
    householdHeadName: String(answers?.hhq_household_head_name || ""),
  };
}

function getDataSignature(data) {
  return JSON.stringify(data || {});
}

function hydrateCorrectionAttachments(data, attachments) {
  const byId = new Map(attachments.map(row => [row.attachment_id, row]));
  const hydrate = value => {
    if (Array.isArray(value)) return value.map(hydrate);
    if (!value || typeof value !== "object") return value;
    const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, hydrate(child)]));
    const saved = byId.get(value.attachment_id);
    return saved ? { ...result, local_uri: saved.local_uri, server_path: saved.server_path || result.server_path } : result;
  };
  return hydrate(data);
}

export function QuestionnaireDashboard({
  formCode,
  locale,
  mode,
  onLocaleChange,
  taskContext,
  prefillData,
  readOnlyFields,
  user,
  allowNewResponse = false,
  correctionContext,
  onDraftSaved,
}) {
  const isPostSubmitCorrection = correctionContext?.kind === "post_submit";
  const [submissions, setSubmissions] = useState([]);
  const [saveMessage, setSaveMessage] = useState("");
  const [draftCorrection, setDraftCorrection] = useState(null);
  const [activeLocale, setActiveLocale] = useState(locale || "default");
  const [languageState, setLanguageState] = useState("loading");
  const [languageError, setLanguageError] = useState("");
  const formLocaleRef = useRef(null);
  const [sections, setSections] = useState([]);
  const [progress, setProgress] = useState({ answered: 0, total: 0, percent: 0 });
  const [rendererAnswerData, setRendererAnswerData] = useState({});
  const [draftId, setDraftId] = useState(null);
  const [lastSavedAt, setLastSavedAt] = useState("");
  const [dirty, setDirty] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewConfirmed, setPreviewConfirmed] = useState(false);
  const [memberSummaryOpen, setMemberSummaryOpen] = useState(false);
  const [memberSummaryConfirmed, setMemberSummaryConfirmed] = useState(false);
  const [sectionDrawerOpen, setSectionDrawerOpen] = useState(false);
  const [validationFocusRequest, setValidationFocusRequest] = useState(null);
  const { width } = useWindowDimensions();
  const compact = Platform.OS !== "web" || width < 700;
  // Keep one form definition for the lifetime of this questionnaire screen.
  // Re-cloning a cached definition on each state update recreates SurveyJS and
  // disconnects restored answers and native input handlers from the UI.
  const form = useMemo(() => getRuntimeFormByCode(formCode), [formCode]);
  const showForm = mode === "new";
  const draftIdRef = useRef(null);
  const dirtyRef = useRef(false);
  const finalizedResponseRef = useRef(null);
  const hasPreviewedRef = useRef(false);
  const previewSignatureRef = useRef("");
  const finalConfirmationPendingRef = useRef(false);
  const correctionSavingRef = useRef(false);
  const memberSummaryConfirmedRef = useRef(false);
  const pefSearchPromptedRef = useRef(false);
  const draftRestoreInProgressRef = useRef(false);
  const wqVisitorPromptOpenRef = useRef(false);
  const surveyRef = useRef(null);
  const answerSnapshotRef = useRef({});
  const rendererRef = useRef(null);

  useEffect(() => {
    if (!showForm) {
      setActiveLocale(locale || "default");
    }
  }, [locale, showForm]);

  const hideDashboardShell = showForm && compact;
  useEffect(() => {
    if (hideDashboardShell) return;
    let active = true;
    listQuestionnaireSubmissions(formCode).then(rows => {
      if (active) setSubmissions(rows);
    });
    return () => { active = false; };
  }, [formCode, hideDashboardShell]);

  const draftContext = useMemo(() => {
    if (!form) return null;
    return {
      formCode: form.form_code,
      formVersion: form.version,
      taskId: taskContext?.id,
      subjectType: taskContext?.subject_type,
      subjectId: taskContext?.subject_id,
      householdId: deriveHouseholdIdFromTask(taskContext, prefillData),
      keyTaskId: correctionContext ? `${isPostSubmitCorrection ? "form" : "wq"}-correction:${correctionContext.responseId}` : undefined,
      preferredDraftId: correctionContext?.draftId,
      strictDraftKey: Boolean(correctionContext),
      deviceId: user?.device_id || "dev-device",
      userId: user?.user_id || user?.id || user?.username || "dev-user",
    };
  }, [form, taskContext, prefillData, user, correctionContext]);

  function updateSurveyStatus(model) {
    const nextData = { ...(model?.data || {}) };
    answerSnapshotRef.current = nextData;
    setRendererAnswerData(nextData);
    const sections = buildSurveySections(model);
    setSections(sections);
    setProgress(calculateSurveyProgress(model, sections));
  }

  function revealValidationError(model, question = getSurveyValidationQuestion(model)) {
    if (!question) return false;
    if (question.page?.name) goToSurveySection(model, question.page.name);
    if (question.page && model.currentPage !== question.page) return false;
    setPreviewOpen(false);
    setMemberSummaryOpen(false);
    setSectionDrawerOpen(false);
    setValidationFocusRequest((previous) => ({ question, sequence: (previous?.sequence || 0) + 1 }));
    updateSurveyStatus(model);
    return true;
  }

  function blockPsfAnswerConflict(model) {
    if (!isPregnancySurveillanceForm(form)) return false;
    const message = getPsfAnswerConflict(model?.data);
    if (!message) return false;
    const question = model.getQuestionByName("psf_pregnant_now");
    question?.validate();
    model.getQuestionByName("psf_last_menstrual_period")?.validate();
    showFormAlert(model, Alert.alert, "Conflict in the answers", message);
    revealValidationError(model, question);
    return true;
  }

  function requestCompleteFromModel(model, confirmed = false) {
    if (!model || model.state === "completed" || correctionSavingRef.current || (!confirmed && finalConfirmationPendingRef.current)) return false;
    if (blockPsfAnswerConflict(model)) return false;
    if (!model.validate()) {
      revealValidationError(model);
      return false;
    }
    if (isWomanQuestionnaire(form)) {
      const children = model.getQuestionByName("wq_born_alive_child_followups");
      if (children?.isVisible && children.page?.isVisible && hasIncompleteWqBornAliveChildFollowups(model)) {
        setSaveMessage("Add details for every Born Alive child before continuing.");
        revealValidationError(model, findFirstNativeValidationQuestion([children]) || children);
        return false;
      }
      const comparison = model.getQuestionByName(WQ_REPRODUCTION_COMPARISON_FIELD);
      if (comparison?.isVisible && comparison.page?.isVisible && hasWqReproductionComparisonDeficit(model)) {
        setSaveMessage("The detailed-history total is lower than the earlier-summary total. Reverify Q3 or Q14 before continuing.");
        revealValidationError(model, comparison);
        return false;
      }
    }
    if (!hasPreviewedRef.current || previewSignatureRef.current !== getDataSignature(model.data)) {
      openPreviewFromModel(model);
      setSaveMessage("Preview the saved draft before final save");
      return false;
    }
    if (!confirmed) {
      finalConfirmationPendingRef.current = true;
      requestFinalSubmissionConfirmation({
        showAlert: Alert.alert,
        survey: model,
        onCancel: () => { finalConfirmationPendingRef.current = false; },
        onConfirm: () => {
          finalConfirmationPendingRef.current = false;
          requestCompleteFromModel(model, true);
        },
      });
      return false;
    }
    if (isPostSubmitCorrection) {
      savePostSubmitCorrectionFromModel(model);
      return false;
    }
    model.doComplete();
    return true;
  }

  async function savePostSubmitCorrectionFromModel(model) {
    if (correctionSavingRef.current) return;
    correctionSavingRef.current = true;
    try {
      const input = { responseId: correctionContext.responseId, payload: JSON.parse(JSON.stringify(model.data || {})),
        userId: user?.user_id || user?.id || null };
      const preview = await previewFormPostSubmitCorrection(input);
      if (!preview.canApply) throw new Error(preview.warnings?.join(" ") || "This form can no longer be edited.");
      const created = [...(preview.tasksToCreate || []), ...(preview.tasksToRestore || [])];
      const withdrawn = preview.tasksToWithdraw || [];
      const taskLabel = task => `${getFormDisplayCode(task.form_code || task.task_type) || "Task"}${task.subject_name ? `: ${task.subject_name}` : ""}`;
      const summary = [
        `${formatNativeFormText(model, "form_edit_tasks_create", "{count} tasks to create or restore", { count: created.length })}${created.length ? `: ${created.map(taskLabel).join(", ")}` : ""}`,
        `${formatNativeFormText(model, "form_edit_tasks_withdraw", "{count} unfinished tasks to withdraw", { count: withdrawn.length })}${withdrawn.length ? `: ${withdrawn.map(taskLabel).join(", ")}` : ""}`,
        getNativeFormText(model, "form_edit_preserve_completed", "Completed forms and completed tasks will be preserved."),
        getNativeFormText(model, "form_edit_single_use", "After these corrections are saved successfully, this form cannot be edited again in the app. No draft will be saved."),
      ].join("\n");
      const confirmed = await new Promise(resolve => showFormAlert(model, Alert.alert,
        formatNativeFormText(model, "form_edit_review_title", "Review {form} corrections", { form: getFormDisplayCode(form.form_code) }), summary, [
          { text: getNativeFormText(model, "cancel", "Cancel"), style: "cancel", onPress: () => resolve(false) },
          { text: getNativeFormText(model, "form_edit_save", "Save corrections"), onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }));
      if (!confirmed) return;
      await saveFormPostSubmitCorrection({ ...input, previewToken: preview.previewToken });
      dirtyRef.current = false;
      setDirty(false);
      await waitForSubmissionAcknowledgement(Alert.alert, model);
      navigateTo(ROUTES.completedForms);
    } catch (error) {
      const message = error?.message || "The correction could not be saved.";
      setSaveMessage(message);
      showFormAlert(model, Alert.alert, "Unable to save form", message);
    } finally {
      correctionSavingRef.current = false;
    }
  }

  function markDirty() {
    dirtyRef.current = true;
    setDirty(true);
    hasPreviewedRef.current = false;
    setPreviewConfirmed(false);
    memberSummaryConfirmedRef.current = false;
    setMemberSummaryConfirmed(false);
  }

  function handleFormLanguageChange(nextLocale) {
    const selectedLocale = String(nextLocale || "").trim().toLowerCase();
    if (!showForm || !survey || languageState !== "locked" ||
        !QUESTIONNAIRE_LANGUAGES.some(language => language.code === selectedLocale) ||
        formLocaleRef.current === selectedLocale) return;
    // Keep the live model, answers and section; normal draft saving retains this locale.
    const rosterConfirmed = memberSummaryConfirmedRef.current;
    formLocaleRef.current = selectedLocale;
    survey.locale = selectedLocale;
    applyQuestionnaireLanguageFromLocale(survey, selectedLocale);
    setActiveLocale(selectedLocale);
    markDirty();
    updateSurveyStatus(survey);
    // A translated language answer is not a change to the confirmed roster.
    memberSummaryConfirmedRef.current = rosterConfirmed;
    setMemberSummaryConfirmed(rosterConfirmed);
    onLocaleChange?.(selectedLocale);
  }

  async function saveDraftFromModel(model, { silent = false, manual = false } = {}) {
    if (isPostSubmitCorrection || finalizedResponseRef.current) return { skipped: true };
    if (!model || !draftContext || !formLocaleRef.current) return null;
    const payload = {
      ...(answerSnapshotRef.current || {}),
      ...(model.data || {}),
    };
    answerSnapshotRef.current = payload;
    setRendererAnswerData(payload);
    const endSave = startTiming("draft.save", { form: form?.form_code, manual });
    const draft = await saveQuestionnaireDraft({
      ...draftContext,
      draftId: draftIdRef.current || correctionContext?.draftId,
      payload,
      completionState: {
        currentPageName: model.currentPage?.name || null,
        correctionResponseId: correctionContext?.responseId || null,
        locale: formLocaleRef.current,
      },
    });
    if (correctionContext) {
      try {
        linkWqVisitorCorrectionDraft(correctionContext.responseId, draft.draft_id);
      } catch (error) {
        await removeQuestionnaireDraft(draft.draft_id);
        draftIdRef.current = null;
        setDraftId(null);
        const message = error?.message || "The correction draft could not be saved.";
        setSaveMessage(message);
        showFormAlert(model, Alert.alert, "Correction period ended", message);
        return null;
      }
    }
    endSave({ answers: Object.keys(payload).length });
    draftIdRef.current = draft.draft_id;
    setDraftId(draft.draft_id);
    setLastSavedAt(draft.updated_at);
    // A slow SQLite write may finish after the next answer has been entered.
    if (answerSnapshotRef.current === payload) {
      dirtyRef.current = false;
      setDirty(false);
    }
    if (!silent) {
      onDraftSaved?.();
      const savedMessage = getNativeFormText(model, "popup_draft_saved", getDraftSavedMessage(activeLocale));
      setSaveMessage(savedMessage);
      if (manual) {
        showFormAlert(model, Alert.alert, savedMessage, "", [
          {
            text: "OK",
            onPress: () =>
              navigateTo(
                correctionContext ? ROUTES.completedForms : ROUTES.worklist,
                { replace: true },
              ),
          },
        ]);
      }
    }
    return draft;
  }

  async function openPreviewFromModel(model) {
    if (!model) return;
    if (blockPsfAnswerConflict(model)) return;
    setPreviewOpen(true);
    setMemberSummaryOpen(false);
    setSectionDrawerOpen(false);
    hasPreviewedRef.current = true;
    setPreviewConfirmed(true);
    previewSignatureRef.current = getDataSignature(model.data);
    updateSurveyStatus(model);
    setSaveMessage(isPostSubmitCorrection
      ? getNativeFormText(model, "form_edit_preview", "Review the corrections before saving.")
      : "Preview generated from the saved local draft");
  }

  function openMemberSummaryFromModel(model) {
    if (!model || !isHouseholdQuestionnaire(form)) return;
    refreshHouseholdSurveyBehaviors(model, form);
    setPreviewOpen(false);
    setSectionDrawerOpen(false);
    setMemberSummaryOpen(true);
    updateSurveyStatus(model);
    setSaveMessage("Confirm household member summary before Section 03");
  }

  async function confirmMemberSummary(model) {
    if (!model) return;
    refreshHouseholdSurveyBehaviors(model, form);
    const schedule = model.getPageByName(HOUSEHOLD_SCHEDULE_PAGE_NAME);
    const questions = schedule?.questions || [];
    questions.forEach(validateNativeQuestionTree);
    if (questions.some(hasNativeValidationProblem)) {
      revealValidationError(model, getSurveyValidationQuestion(model, schedule.name));
      return;
    }
    memberSummaryConfirmedRef.current = true;
    setMemberSummaryConfirmed(true);
    setMemberSummaryOpen(false);
    setSectionDrawerOpen(false);
    await saveDraftFromModel(model, { silent: true });
    goToSurveySection(model, HOUSEHOLD_CHARACTERISTICS_PAGE_NAME);
    updateSurveyStatus(model);
  }

  function goBackFromMemberSummary(model) {
    setMemberSummaryOpen(false);
    if (model) {
      goToSurveySection(model, HOUSEHOLD_SCHEDULE_PAGE_NAME);
      updateSurveyStatus(model);
    }
  }

  function handleSectionNavPress(model, sectionName) {
    if (!model) return;
    if (sectionName === COMPACT_PREVIEW_SECTION_NAME) {
      openPreviewFromModel(model);
      return;
    }
    if (sectionName === HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME) {
      openMemberSummaryFromModel(model);
      return;
    }
    if (
      isHouseholdQuestionnaire(form) &&
      sectionName === HOUSEHOLD_CHARACTERISTICS_PAGE_NAME &&
      !memberSummaryConfirmedRef.current
    ) {
      openMemberSummaryFromModel(model);
      return;
    }
    const invalidQuestion = getSurveyValidationQuestion(model, sectionName);
    if (invalidQuestion && buildSurveySections(model).some((section) => section.name === sectionName && section.hasErrors)) {
      revealValidationError(model, invalidQuestion);
      return;
    }
    goToSurveySection(model, sectionName);
    setPreviewOpen(false);
    setMemberSummaryOpen(false);
    setSectionDrawerOpen(false);
    updateSurveyStatus(model);
  }

  async function handleCloseForm(model) {
    if (model && dirtyRef.current) {
      await saveDraftFromModel(model, { silent: true });
    }
    navigateTo(ROUTES.worklist, { replace: true });
  }

  // Provider renders can recreate prefill objects, especially for UUF. Keep the live interview.
  const interviewKey = JSON.stringify([draftContext, taskContext?.pregnancy_id, user?.site_id]);
  const survey = useMemo(() => {
    if (!showForm || !form) return null;
    const endOpen = startTiming("form.open", { form: form.form_code });
    const surveyJson = getPreparedSurveyJson(form);
    if (isWomanQuestionnaire(form)) applyWqVisitorSurveyRouting(surveyJson);
    const model = createSurveyModel(surveyJson);
    if (isPregnancySurveillanceForm(form) || isPregnancyFollowupForm(form)) {
      model.bwqWomanMobile = getBwqWomanMobile(taskContext);
    }
    if (String(form?.form_code || "").toUpperCase() === "UF") {
      model.onValidateQuestion.add((sender, options) => {
        if (options.name === "uf_ultrasound_reports") {
          const message = validatePefUltrasoundReports(options.value ?? sender.getValue(options.name));
          if (message) options.error = message;
        }
      });
    }
    model.showCompletedPage = false;
    model.showPreviewBeforeComplete = "noPreview";
    model.completeText = "Submit";

    // Apply prefill values if provided
    if (prefillData && typeof prefillData === "object") {
      for (const [key, value] of Object.entries(prefillData)) {
        model.setValue(key, value);
      }
      model.data = normalizeQuestionnaireSurveyData(form, model.data || {});
    }
    answerSnapshotRef.current = { ...(model.data || {}) };

    // Apply read-only constraints if provided
    if (readOnlyFields && Array.isArray(readOnlyFields)) {
      applyReadOnlyFields(model, readOnlyFields);
    }
    if (isPostSubmitCorrection) {
      model.data = normalizeQuestionnaireSurveyData(form, correctionContext.answers || {});
    } else if (isWomanQuestionnaire(form) && correctionContext?.answers) {
      model.data = normalizeQuestionnaireSurveyData(form, {
        ...(model.data || {}),
        ...(correctionContext.answers || {}),
        [WQ_RESIDENCE_DURATION_FIELD]: undefined,
        [WQ_VISITOR_EXCLUDED_FIELD]: undefined,
        [WQ_RESULT_INTERVIEW_FIELD]: undefined,
      });
    }

    if (isPregnancyEnrollmentForm(form)) {
      pefSearchPromptedRef.current = false;
      applyPefEnrollmentDate(model, { initialize: !isPostSubmitCorrection });
      applyPefOnSpotUptSiteVisibility(model, { taskContext, prefillData, user });
      applyPefBiomarkerSiteRequirements(model, { taskContext, prefillData, user });
      applyPefPregnancyId(model);
      model.onValidateQuestion.add((sender, options) => {
        if (
          options.name === PEF_ULTRASOUND_REPORTS_FIELD &&
          Number(sender.getValue(PEF_ULTRASOUND_AVAILABLE_FIELD)) === 1
        ) {
          const reportValue = options.value ?? sender.getValue(PEF_ULTRASOUND_REPORTS_FIELD);
          const message = validatePefUltrasoundReports(reportValue);
          if (message) options.error = message;
        }
        if (
          options.name === PEF_ANC_CARD_IMAGE_FIELD &&
          Number(sender.getValue(PEF_ANC_CARD_VISIBLE_FIELD)) === 1
        ) {
          const imageValue = options.value ?? sender.getValue(PEF_ANC_CARD_IMAGE_FIELD);
          const message = validatePefAncCardImage(imageValue);
          if (message) options.error = message;
        }
      });
    }

    if (isPregnancyFollowupForm(form)) {
      applyPffBloodPressureSiteAccess(model, { taskContext, prefillData, user });
      attachPffUltrasoundContext(model);
      model.onValidateQuestion.add((sender, options) => {
        if (
          options.name === PFF_FIRST_ULTRASOUND_IMAGE_FIELD &&
          sender.getVariable("pff_has_pef_images") !== true &&
          Number(sender.getValue("pff_first_ultrasound_report")) === 1
        ) {
          const message = validatePefUltrasoundReports(
            options.value ?? sender.getValue(PFF_FIRST_ULTRASOUND_IMAGE_FIELD),
          );
          if (message) options.error = message;
        }
        if (
          options.name === PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD &&
          Number(sender.getValue("pff_other_ultrasound_tests_since_first")) === 1
        ) {
          const message = validatePefUltrasoundReports(
            options.value ?? sender.getValue(PFF_ADDITIONAL_ULTRASOUND_REPORTS_FIELD),
          );
          if (message) options.error = message;
        }
        if (
          options.name === PFF_ANC_CARD_IMAGE_FIELD &&
          Number(sender.getValue("pff_may_see_anc_card")) === 1
        ) {
          const message = validatePefAncCardImage(
            options.value ?? sender.getValue(PFF_ANC_CARD_IMAGE_FIELD),
          );
          if (message) options.error = message;
        }
      });
    }

    if (isWomanQuestionnaire(form)) {
      attachWqValidation(model);
      applyWqBiomarkerSiteAccess(model, { taskContext, prefillData, user });
      applyWqDomesticViolenceSiteAccess(model, { taskContext, prefillData, user });
      applyWqVisitNo(model, taskContext);
      applyWqReproductionSummary(model);
       applyWqPregnancyHistoryCalculations(model);
      applyWqLmpTimingChecks(model);
       applyWqPregnancyTrackingEligibility(model);
      applyWqDomesticViolenceCalculations(model);
      applyWqAgeConsistencyCheck(model);
      applyWqCheck8Confirmation(model);
    }

    if (isHouseholdQuestionnaire(form)) {
      attachHouseholdSurveyBehaviors(model, form);
    }

    if (isHouseholdRoundsForm(form)) {
      attachHouseholdRoundsSurveyBehaviors(model, form);
    }

    if (isPregnancySurveillanceForm(form)) {
      attachPregnancySurveillanceValidation(model);
      applyPregnancySurveillanceCalculations(model);
    }

    model.onValueChanged.add((sender, options) => {
      markDirty();
      const nextData = {
        ...(answerSnapshotRef.current || {}),
        ...(sender.data || {}),
      };
      if (options?.name) {
        nextData[options.name] = options.value;
      }
      answerSnapshotRef.current = nextData;
      setRendererAnswerData(nextData);
      if (
        isPregnancyEnrollmentForm(form) &&
        shouldRecalculatePefPregnancyId(options.name)
      ) {
        applyPefPregnancyId(sender);
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === "pef_pregnancy_information_source" &&
        [3, 4].includes(Number(options.value)) &&
        !pefSearchPromptedRef.current
      ) {
        pefSearchPromptedRef.current = true;
        showFormAlert(model, Alert.alert,
          "Database search required",
          "Conduct search procedure in the database to locate women in the database.",
          [{ text: "OK" }],
        );
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === PEF_ULTRASOUND_AVAILABLE_FIELD &&
        Number(options.value) !== 1
      ) {
        const previous = sender.getValue(PEF_ULTRASOUND_REPORTS_FIELD);
        for (const report of previous?.reports || []) {
          if (!isPostSubmitCorrection) removePersistedPefUltrasoundImage(report?.local_uri).catch(() => {});
        }
        sender.clearValue(PEF_ULTRASOUND_REPORTS_FIELD);
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === PEF_ULTRASOUND_FIELD &&
        Number(options.value) !== 1
      ) {
        const previous = sender.getValue(PEF_ULTRASOUND_REPORTS_FIELD);
        for (const report of previous?.reports || []) {
          if (!isPostSubmitCorrection) removePersistedPefUltrasoundImage(report?.local_uri).catch(() => {});
        }
        sender.clearValue(PEF_ULTRASOUND_REPORTS_FIELD);
        sender.clearValue(PEF_ULTRASOUND_AVAILABLE_FIELD);
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === PEF_ANC_CARD_VISIBLE_FIELD &&
        Number(options.value) !== 1
      ) {
        const previous = sender.getValue(PEF_ANC_CARD_IMAGE_FIELD);
        if (!isPostSubmitCorrection) removePersistedPefAncCardImage(previous?.local_uri).catch(() => {});
        sender.clearValue(PEF_ANC_CARD_IMAGE_FIELD);
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === "pef_anc_card_related_to_pregnancy" &&
        Number(options.value) !== 1
      ) {
        const previous = sender.getValue(PEF_ANC_CARD_IMAGE_FIELD);
        if (!isPostSubmitCorrection) removePersistedPefAncCardImage(previous?.local_uri).catch(() => {});
        sender.clearValue(PEF_ANC_CARD_IMAGE_FIELD);
        sender.clearValue(PEF_ANC_CARD_VISIBLE_FIELD);
      }
      if (
        isPregnancyEnrollmentForm(form) &&
        options.name === PEF_ON_SPOT_UPT_RESULT_FIELD &&
        sender.getQuestionByName(PEF_ON_SPOT_UPT_RESULT_FIELD)?.isVisible &&
        Number(options.value) === PEF_NEGATIVE_UPT_VALUE
      ) {
        setSaveMessage("UPT result is Negative. Complete the outcome and final-submit this form.");
        requestAnimationFrame(() => {
          goToSurveySection(sender, PEF_OUTCOME_PAGE_NAME);
          updateSurveyStatus(sender);
        });
      }
      if (isWomanQuestionnaire(form)) {
        if (options.name === WQ_INTERVIEW_DATE_FIELD) {
          applyWqVisitNo(sender, taskContext);
        }
        if (options.name === WQ_RESIDENCE_DURATION_FIELD) {
          if (Number(options.value) === WQ_VISITOR_VALUE && !wqVisitorPromptOpenRef.current) {
            wqVisitorPromptOpenRef.current = true;
            showFormAlert(model, Alert.alert,
              "Are you Really a Visitor ?",
              "If yes you will be excluded from this study.",
              [
                {
                  text: "No",
                  onPress: () => {
                    wqVisitorPromptOpenRef.current = false;
                    clearWqVisitorOutcome(sender);
                    sender.setValue(WQ_RESIDENCE_DURATION_FIELD, undefined);
                    updateSurveyStatus(sender);
                    requestAnimationFrame(() => {
                      rendererRef.current?.focusQuestion(WQ_RESIDENCE_DURATION_FIELD);
                    });
                  },
                },
                {
                  text: "Yes",
                  onPress: () => {
                    wqVisitorPromptOpenRef.current = false;
                    routeWqVisitorToOutcome(sender);
                    setSaveMessage("This women is Excluded From study");
                    updateSurveyStatus(sender);
                  },
                },
              ],
              { cancelable: false },
            );
          } else if (Number(options.value) !== WQ_VISITOR_VALUE) {
            clearWqVisitorOutcome(sender);
          }
        }
        const isWqOutcomeDriver =
          options.name === WQ_WOMAN_AVAILABLE_FIELD ||
          options.name === WQ_CONSENT_FIELD ||
          options.name === WQ_CURRENT_MARITAL_STATUS_FIELD;
        if (isWqOutcomeDriver) {
          clearStaleWqForcedOutcome(sender, options.name, options.oldValue);
        }
        if (options.name === WQ_WOMAN_AVAILABLE_FIELD) {
          const stopMessage = WQ_STOP_MESSAGES[Number(options.value)];
          if (stopMessage) {
            setSaveMessage(stopMessage);
            requestAnimationFrame(() => {
              routeWqStopToOutcome(sender);
              updateSurveyStatus(sender);
            });
          }
        }
        if (options.name === WQ_CONSENT_FIELD && Number(options.value) === WQ_CONSENT_NO_VALUE) {
          setSaveMessage(WQ_CONSENT_STOP_MESSAGE);
          requestAnimationFrame(() => {
            routeWqStopToOutcome(sender);
            updateSurveyStatus(sender);
          });
        }
        if (
          options.name === WQ_CURRENT_MARITAL_STATUS_FIELD &&
          Number(options.value) === WQ_NEVER_MARRIED_VALUE
        ) {
          setSaveMessage("Never married selected. Complete the outcome before final save.");
          requestAnimationFrame(() => {
            routeWqStopToOutcome(sender);
            updateSurveyStatus(sender);
          });
        }
        if (
          options.name === WQ_EVER_GIVEN_BIRTH_FIELD &&
          Number(options.value) === WQ_EVER_GIVEN_BIRTH_NO
        ) {
          // Excel 02 row 4: Q1 "no" skips straight to Q6 (born alive but
          // later died); the remaining living-children questions are hidden
          // by their visibleIf rules.
          requestAnimationFrame(() => {
            rendererRef.current?.focusQuestion(WQ_BORN_ALIVE_LATER_DIED_FIELD);
          });
        }
        if (
          options.name === WQ_BORN_ALIVE_PROBE_FIELD ||
          options.name === WQ_BORN_ALIVE_LATER_DIED_FIELD
        ) {
          const focusFieldName = applyWqBornAliveProbe(sender, options.name);
          if (focusFieldName) {
            requestAnimationFrame(() => {
              rendererRef.current?.focusQuestion(focusFieldName);
            });
          }
        }
        if (
          options.name === WQ_OTHER_PREGNANCIES_FIELD &&
          Number(options.value) === 1 &&
          requestNextWqPregnancy(sender)
        ) {
          requestAnimationFrame(() => {
            rendererRef.current?.focusQuestion("wq_pregnancy_history");
          });
        }
        if (shouldRecalculateWqLmpTimingChecks(options.name)) {
          applyWqLmpTimingChecks(sender);
        }
        if (shouldRecalculateWqPregnancyTrackingEligibility(options.name)) {
          applyWqPregnancyTrackingEligibility(sender);
        }
        if (shouldRecalculateWqReproductionSummary(options.name)) {
          applyWqReproductionSummary(sender);
          // The Q8 total may have just changed and cleared Q9's stale
          // confirmation; refresh Q9's inline message to match.
          applyWqCheck8Confirmation(sender);
        }
        if (shouldRecalculateWqPregnancyHistory(options.name)) {
          applyWqPregnancyHistoryCalculations(sender);
        }
        if (shouldRecalculateWqDomesticViolence(options.name)) {
          applyWqDomesticViolenceCalculations(sender);
        }
        if (shouldRecalculateWqAgeConsistency(options.name)) {
          applyWqAgeConsistencyCheck(sender);
        }
        if (options.name === WQ_CHECK8_CONFIRMATION_FIELD) {
          applyWqCheck8Confirmation(sender);
          if (Number(options.value) === 2) {
            setSaveMessage(WQ_CHECK8_CONFIRMATION_MESSAGE);
            requestAnimationFrame(() => {
              rendererRef.current?.focusQuestion(WQ_EVER_GIVEN_BIRTH_FIELD);
            });
          }
        }
      }
      if (
        isHouseholdRoundsForm(form) &&
        shouldRecalculateHrfNewWomanEligibility(options.name)
      ) {
        applyHrfNewWomanEligibilityCalculations(sender);
        answerSnapshotRef.current = { ...(sender.data || {}) };
        setRendererAnswerData(answerSnapshotRef.current);
      }
  if (
        isPregnancySurveillanceForm(form) &&
        shouldRecalculatePregnancySurveillance(options.name)
      ) {
        if (
          options.name === "psf_sterilization_reconfirmation" &&
          Number(options.value) === 2
        ) {
          sender.setValue("psf_sterilization_status", undefined);
          sender.setValue("psf_sterilization_reconfirmation", undefined);
          setSaveMessage("Please ask the sterilization question again.");
          requestAnimationFrame(() => rendererRef.current?.focusQuestion("psf_sterilization_status"));
        }
        applyPregnancySurveillanceCalculations(sender);
        if (["psf_pregnant_now", "psf_last_menstrual_period"].includes(options.name)) {
          if (!blockPsfAnswerConflict(sender)) {
            for (const name of ["psf_pregnant_now", "psf_last_menstrual_period"]) {
              const question = sender.getQuestionByName(name);
              if (question?.errors?.length) question.validate();
            }
          }
        }
        answerSnapshotRef.current = { ...(sender.data || {}) };
        setRendererAnswerData(answerSnapshotRef.current);
      }
    });

    model.onCurrentPageChanging.add((sender, options) => {
      const oldPageIndex = sender.pages.indexOf(options.oldCurrentPage);
      const newPageIndex = sender.pages.indexOf(options.newCurrentPage);
      if (newPageIndex > oldPageIndex && blockPsfAnswerConflict(sender)) {
        options.allow = false;
        return;
      }
      const reproductionComparisonPageIndex = sender.pages.findIndex(
        (page) => page.name === WQ_REPRODUCTION_COMPARISON_PAGE_NAME
      );
      if (
        isWomanQuestionnaire(form) &&
        reproductionComparisonPageIndex >= 0 &&
        newPageIndex > reproductionComparisonPageIndex &&
        hasWqReproductionComparisonDeficit(sender)
      ) {
        options.allow = false;
        const message =
          "The detailed-history total is lower than the earlier-summary total. Reverify Q3 or Q14 before continuing.";
        setSaveMessage(message);
        showFormAlert(model, Alert.alert, "Reproductive history totals do not match", message);
        revealValidationError(sender, sender.getQuestionByName(WQ_REPRODUCTION_COMPARISON_FIELD));
        return;
      }
      if (
        isWomanQuestionnaire(form) &&
        options.oldCurrentPage?.name === WQ_SECTION_TWO_FINAL_PAGE_NAME &&
        shouldCompleteWqAfterReproduction(sender.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD))
      ) {
        applyWqSectionTwoCompletion(sender);
        const outcomePage = sender.getPageByName?.(WQ_OUTCOME_PAGE_NAME);
        if (outcomePage?.isVisible && options.newCurrentPage?.name !== WQ_OUTCOME_PAGE_NAME) {
          options.newCurrentPage = outcomePage;
        }
      }
      if (
        isWomanQuestionnaire(form) &&
        newPageIndex > oldPageIndex &&
        options.oldCurrentPage?.getQuestionByName?.("wq_born_alive_child_followups") &&
        hasIncompleteWqBornAliveChildFollowups(sender)
      ) {
        options.allow = false;
        setSaveMessage("Add details for every Born Alive child before continuing.");
        showFormAlert(model, Alert.alert,
          "Born Alive child details incomplete",
          "Add and save Q24_i-Q28_i for every child shown as Born Alive before continuing."
        );
        const children = sender.getQuestionByName("wq_born_alive_child_followups");
        revealValidationError(sender, findFirstNativeValidationQuestion([children]) || children);
        return;
      }
      if (
        isHouseholdQuestionnaire(form) &&
        options.oldCurrentPage?.name === HOUSEHOLD_SCHEDULE_PAGE_NAME &&
        options.newCurrentPage?.name === HOUSEHOLD_CHARACTERISTICS_PAGE_NAME &&
        !memberSummaryConfirmedRef.current
      ) {
        options.allow = false;
        openMemberSummaryFromModel(sender);
      }
    });
    model.onCurrentPageChanged.add((sender, options) => {
      dirtyRef.current = true;
      setDirty(true);
      setPreviewOpen(false);
      setMemberSummaryOpen(false);
      // Completing the last applicable interview section means the whole interview ran:
      // lock the outcome to Completed with only that option visible.
      if (
        isWomanQuestionnaire(form) &&
        sender.currentPage?.name === WQ_OUTCOME_PAGE_NAME &&
        shouldCompleteWqInterviewAfterPage(sender, options?.oldCurrentPage?.name)
      ) {
        sender.setValue(WQ_FULL_INTERVIEW_COMPLETED_FIELD, 1);
        if (
          forcedWqOutcomeFor(
            Number(sender.getValue(WQ_WOMAN_AVAILABLE_FIELD)),
            Number(sender.getValue(WQ_CONSENT_FIELD)),
            Number(sender.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD)),
          ) === undefined
        ) {
          sender.setValue(WQ_RESULT_INTERVIEW_FIELD, WQ_OUTCOME_COMPLETED_VALUE);
        }
      }
      updateSurveyStatus(sender);
    });

    model.onCompleting.add((sender, options) => {
      if (blockPsfAnswerConflict(sender)) {
        options.allow = false;
        options.allowComplete = false;
        return;
      }
      if (isWomanQuestionnaire(form) && isWqRevisitStop(sender)) {
        return;
      }
      const currentSignature = getDataSignature(sender.data);
      if (!hasPreviewedRef.current || previewSignatureRef.current !== currentSignature) {
        options.allow = false;
        options.allowComplete = false;
        openPreviewFromModel(sender);
        setSaveMessage("Preview the saved draft before final save");
      }
    });

    let submissionStarted = false;
    model.onComplete.add(async (sender) => {
      if (isPostSubmitCorrection) return;
      if (submissionStarted) return;
      submissionStarted = true;
      const endSubmit = startTiming("submission.save", { form: form.form_code });
      let submission;
      try {
        submission = await saveQuestionnaireSubmission({
          formCode: form.form_code,
          formVersion: form.version,
          payload: sender.data,
          taskId: taskContext?.id,
          taskContext,
          deviceId: user?.device_id || "dev-device",
          userId: user?.user_id || user?.id || null,
          correctionResponseId: correctionContext?.responseId,
        });
      } catch (error) {
        submissionStarted = false;
        sender.clear(false, false);
        const message = error?.message || "The form could not be finalized.";
        endSubmit({ error: message });
        setSaveMessage(message);
        showFormAlert(model, Alert.alert, "Unable to save form", message);
        return;
      }
      endSubmit();
      finalizedResponseRef.current = submission.submission_id;
      dirtyRef.current = false;
      setDirty(false);
      if (draftIdRef.current) {
        try {
          await markQuestionnaireDraftSubmitted({
            draftId: draftIdRef.current,
            submittedFormResponseId: submission.submission_id,
          });
        } catch (error) {
          // Finalized evidence is already durable; never offer a second submission.
          console.warn("Form saved; its recovery draft could not be marked submitted:", error);
        }
        onDraftSaved?.();
      }
      setSaveMessage(`Finalized ${submission.submission_id}`);
      await waitForSubmissionAcknowledgement(Alert.alert, sender);
      if (isPregnancySurveillanceForm(form) && sender.data?.psf_tracking_disposition === "stopped") {
        showFormAlert(model, Alert.alert, "Thank you. This woman has exited from the study.", "", [
          { text: "OK", onPress: () => navigateTo(ROUTES.completedForms) },
        ]);
      } else if (isPregnancySurveillanceForm(form) && Number(sender.data?.psf_pregnant_now) === 1) {
        showFormAlert(model, Alert.alert, "PEF form generated for this woman.", "", [
          { text: "OK", onPress: () => navigateTo(ROUTES.completedForms) },
        ]);
      } else if (shouldShowPffOutcomeReminder(form.form_code, sender.data)) {
        showFormAlert(model, Alert.alert, "Fill pregnancy outcome form.", "", [
          { text: "OK", onPress: () => navigateTo(ROUTES.completedForms) },
        ]);
      } else if (
        isPregnancySurveillanceForm(form) &&
        [1, 2, 8].includes(Number(sender.data?.psf_current_marital_status)) &&
        [2, 98].includes(Number(sender.data?.psf_pregnant_now))
      ) {
        showFormAlert(model, Alert.alert, "PSF rescheduled.", "", [
          { text: "OK", onPress: () => navigateTo(ROUTES.completedForms) },
        ]);
      } else if (isWomanQuestionnaire(form) && isWqRevisitStop(sender)) {
        const message = getWqRevisitStopMessage(sender);
        showFormAlert(model, Alert.alert, message, "", [
          {
            text: "OK",
            onPress: () => navigateTo(ROUTES.completedForms),
          },
        ]);
      } else {
        navigateTo(ROUTES.completedForms);
      }
    });
    endOpen({ questions: model.getAllQuestions().length });
    return model;
  }, [showForm, form, interviewKey]);

  useEffect(() => {
    surveyRef.current = survey;
    return () => {
      if (surveyRef.current === survey) {
        surveyRef.current = null;
      }
      // Let leave-autosave snapshot answers and React replay effects before releasing the model.
      if (survey) Promise.resolve().then(() => {
        if (surveyRef.current !== survey) survey.dispose();
      });
    };
  }, [survey]);

  useEffect(() => {
    if (!showForm || !survey || !correctionContext || isPostSubmitCorrection || !isWomanQuestionnaire(form)) return;
    const residenceQuestion = survey.getQuestionByName?.(WQ_RESIDENCE_DURATION_FIELD);
    if (residenceQuestion?.page?.name) goToSurveySection(survey, residenceQuestion.page.name);
    updateSurveyStatus(survey);
    const timer = setTimeout(() => rendererRef.current?.focusQuestion(WQ_RESIDENCE_DURATION_FIELD), 150);
    return () => clearTimeout(timer);
  }, [showForm, survey, form, correctionContext]);

  useEffect(() => {
    if (!showForm || !survey || !isWomanQuestionnaire(form)) return undefined;
    let cancelled = false;
    const householdId = deriveHouseholdIdFromTask(taskContext, prefillData);
    async function loadChoices() {
      const [cachedMembers, household] = householdId
        ? await Promise.all([listHouseholdMembers(householdId), getHousehold(householdId)])
        : [[], null];
      if (cancelled) return;
      const sourceContext = getWqSourceHouseholdContext(taskContext, householdId);
      const members = mergeWqHouseholdMembers(cachedMembers, sourceContext.members);
      const resolvedHousehold = sourceContext.householdHeadName && !household?.household_head_name
        ? { ...(household || {}), household_head_name: sourceContext.householdHeadName }
        : household;
      applyWqHusbandPartnerChoices(survey, members, resolvedHousehold, taskContext, prefillData);
      attachWqHouseholdRoster(survey, members);
      applyWqPregnancyHistoryCalculations(survey);
      updateSurveyStatus(survey);
    }
    loadChoices();
    return () => {
      cancelled = true;
    };
  }, [showForm, survey, form, taskContext, prefillData]);

  useEffect(() => {
    if (!showForm || !survey || !isHouseholdRoundsForm(form)) return undefined;
    let cancelled = false;
    const householdId = deriveHouseholdIdFromTask(taskContext, prefillData);
    async function loadHouseholdRoster() {
      const members = householdId ? await listHouseholdMembers(householdId) : [];
      if (cancelled) return;
      applyHrfHouseholdContext(survey, members);
      answerSnapshotRef.current = { ...(survey.data || {}) };
      setRendererAnswerData(answerSnapshotRef.current);
      updateSurveyStatus(survey);
    }
    loadHouseholdRoster();
    return () => {
      cancelled = true;
    };
  }, [showForm, survey, form, taskContext, prefillData]);

  useEffect(() => {
    if (!showForm || !survey || !draftContext) return undefined;
    let cancelled = false;
    async function restoreDraft() {
      setDraftCorrection(null);
      if (isPostSubmitCorrection) {
        const attachments = await listPendingAttachmentsForResponses([correctionContext.responseId]);
        if (cancelled) return;
        survey.data = normalizeQuestionnaireSurveyData(form, hydrateCorrectionAttachments(correctionContext.answers, attachments));
        survey.refreshPffUltrasoundContext?.();
        const restoredLocale = getDraftFormLocale({ json_payload: correctionContext.answers }, survey, locale);
        formLocaleRef.current = restoredLocale;
        survey.locale = restoredLocale;
        setActiveLocale(restoredLocale);
        answerSnapshotRef.current = { ...(survey.data || {}) };
        setRendererAnswerData(answerSnapshotRef.current);
        updateSurveyStatus(survey);
        setLanguageState("locked");
        return;
      }
      const endRestore = startTiming("draft.restore", { form: form?.form_code });
      const draft = await getActiveQuestionnaireDraft(draftContext);
      if (cancelled) return;

      if (draft) {
        setDraftCorrection(draft.completion_state?.bhq_admin_revision ? draft.completion_state : null);
        const restoredLocale = getDraftFormLocale(draft, survey, locale);
        formLocaleRef.current = restoredLocale;
        survey.locale = restoredLocale;
        setActiveLocale(restoredLocale);
        draftIdRef.current = draft.draft_id;
        setDraftId(draft.draft_id);
        const restoredData = {
          ...(survey.data || {}),
          ...(draft.json_payload || {}),
        };
        draftRestoreInProgressRef.current = true;
        try {
          survey.data = normalizeQuestionnaireSurveyData(
            form,
            mergePrefillIntoBlankValues(restoredData, survey.data || {}),
          );
          survey.refreshPffUltrasoundContext?.();
          if (isPregnancyEnrollmentForm(form)) {
            applyPefOnSpotUptSiteVisibility(survey, { taskContext, prefillData, user });
          }
        } finally {
          draftRestoreInProgressRef.current = false;
        }
        if (isPregnancyEnrollmentForm(form)) {
          applyPefPregnancyId(survey);
        }
        answerSnapshotRef.current = { ...(survey.data || {}) };
        setRendererAnswerData(answerSnapshotRef.current);
        if (isHouseholdQuestionnaire(form)) {
          refreshHouseholdSurveyBehaviors(survey, form);
        }
        if (isHouseholdRoundsForm(form)) {
          refreshHouseholdRoundsSurveyBehaviors(survey, form);
        }
        if (isWomanQuestionnaire(form)) {
          applyWqDomesticViolenceSiteAccess(survey, { taskContext, prefillData, user });
          applyWqReproductionSummary(survey);
           applyWqPregnancyHistoryCalculations(survey);
          applyWqLmpTimingChecks(survey);
           applyWqPregnancyTrackingEligibility(survey);
          applyWqDomesticViolenceCalculations(survey);
          applyWqAgeConsistencyCheck(survey);
          applyWqCheck8Confirmation(survey);
          routeWqStopToOutcome(survey, { navigate: false });
        }
        if (isPregnancySurveillanceForm(form)) {
          applyPregnancySurveillanceCalculations(survey);
          answerSnapshotRef.current = { ...(survey.data || {}) };
          setRendererAnswerData(answerSnapshotRef.current);
        }
        setPreviewConfirmed(false);
        memberSummaryConfirmedRef.current = false;
        setMemberSummaryConfirmed(false);
        if (draft.completion_state?.currentPageName) {
          goToSurveySection(survey, draft.completion_state.currentPageName);
        }
        setLastSavedAt(draft.updated_at);
        dirtyRef.current = false;
        setDirty(false);
      } else {
        answerSnapshotRef.current = { ...(survey.data || {}) };
        setRendererAnswerData(answerSnapshotRef.current);
      }

      if (draft) applyQuestionnaireLanguageFromLocale(survey, formLocaleRef.current);
      updateSurveyStatus(survey);
      setLanguageState(draft ? "locked" : "select");
      endRestore({ found: Boolean(draft) });
    }

    restoreDraft().catch((error) => {
      if (!cancelled) setLanguageError(`Could not restore draft: ${error.message}`);
    });
    return () => {
      cancelled = true;
    };
  }, [showForm, survey]);

  // Record the declared language without allowing global preferences to change it.
  useEffect(() => {
    if (!showForm || !survey || languageState !== "locked") return;
    survey.locale = activeLocale;
    if (applyQuestionnaireLanguageFromLocale(survey, activeLocale)) {
      markDirty();
      updateSurveyStatus(survey);
    }
  }, [showForm, survey, activeLocale, languageState]);

  useEffect(() => {
    if (!showForm || !survey || isPostSubmitCorrection) return undefined;

    const saveBeforeLeave = () => {
      if (dirtyRef.current) {
        saveDraftFromModel(survey, { silent: true }).catch(() => {
          if (surveyRef.current === survey) setSaveMessage("Could not autosave. Please save the draft again.");
        });
      }
    };
    let interval = null;
    const handleAppState = state => {
      if (state === "active") {
        interval ??= setInterval(saveBeforeLeave, AUTOSAVE_INTERVAL_MS);
      } else if (interval !== null) {
        clearInterval(interval);
        interval = null;
        saveBeforeLeave();
      }
    };
    handleAppState(AppState.currentState || "active");
    const subscription = AppState.addEventListener("change", handleAppState);

    if (typeof window !== "undefined") {
      window.addEventListener?.("beforeunload", saveBeforeLeave);
    }

    return () => {
      clearInterval(interval);
      subscription.remove();
      saveBeforeLeave();
      if (typeof window !== "undefined") {
        window.removeEventListener?.("beforeunload", saveBeforeLeave);
      }
    };
  }, [showForm, survey]);

  const displayedSections = useMemo(
    () =>
      survey && languageState === "locked"
        ? addSurveyReviewSections(survey, sections, {
            includeHouseholdMemberSummary: isHouseholdQuestionnaire(form),
            includeCompactPreview: true,
            currentSectionName: memberSummaryOpen
              ? HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME
              : previewOpen
                ? COMPACT_PREVIEW_SECTION_NAME
                : null,
            householdMemberSummaryConfirmed: memberSummaryConfirmed,
            compactPreviewConfirmed: previewConfirmed,
          })
        : sections,
    [survey, languageState, form, memberSummaryOpen, previewOpen, memberSummaryConfirmed, previewConfirmed, sections],
  );
  const memberSummaryRows = useMemo(
    () => (memberSummaryOpen && survey ? buildHouseholdMemberSummaryRows(survey.data || {}, form, activeLocale) : []),
    [memberSummaryOpen, survey, form, activeLocale, rendererAnswerData],
  );
  const activeRendererAnswerData = useMemo(
    () => ({
      ...(rendererAnswerData || {}),
      ...(answerSnapshotRef.current || {}),
    }),
    [rendererAnswerData],
  );

  if (!form) {
    return (
      <View style={styles.wrap}>
        <Text style={styles.title}>Questionnaire not found</Text>
      </View>
    );
  }

  if (showForm && languageState === "loading") {
    return <View style={styles.wrap}><Text>{languageError || "Loading saved draft from this device..."}</Text></View>;
  }
  if (showForm && languageState === "select") {
    return <FormLanguageSelection initialLocale={locale} onClose={() => navigateTo(ROUTES.worklist, { replace: true })} onStart={async (selectedLocale) => {
      formLocaleRef.current = selectedLocale;
      survey.locale = selectedLocale;
      applyQuestionnaireLanguageFromLocale(survey, selectedLocale);
      try {
        const draft = await saveDraftFromModel(survey, { silent: true });
        if (!draft) throw new Error("The questionnaire language could not be saved. Please try again.");
      } catch (error) {
        formLocaleRef.current = null;
        throw error;
      }
      updateSurveyStatus(survey);
      setActiveLocale(selectedLocale);
      setLanguageState("locked");
      onLocaleChange?.(selectedLocale);
    }} />;
  }

  return (
    <View style={styles.wrap}>
      {showForm && (
        <View style={[styles.formWindow, compact && styles.formWindowCompact]}>
          {compact ? (
            <View style={[styles.formWindowHeader, styles.formWindowHeaderCompact]}>
              <Pressable
                accessibilityLabel="Open sections"
                onPress={() => setSectionDrawerOpen(true)}
                style={styles.headerIconButton}
              >
                <MaterialCommunityIcons color="#344054" name="format-list-bulleted-square" size={23} />
              </Pressable>
              <Text numberOfLines={1} style={[styles.formWindowTitle, styles.formWindowTitleCompact]}>
                {survey?.title || form.title?.default || form.title}
              </Text>
              <RendererLanguageSwitcher iconOnly locale={activeLocale} onChange={handleFormLanguageChange} />
              <Pressable
                accessibilityLabel="Close questionnaire"
                onPress={() => handleCloseForm(survey)}
                style={styles.headerIconButton}
              >
                <MaterialCommunityIcons color="#d92d20" name="close-circle" size={25} />
              </Pressable>
            </View>
          ) : null}
          <View style={[styles.formWindowHeader, compact && styles.formWindowHeaderHidden]}>
            <View style={[styles.titleBlock, compact && styles.formHeaderTitleBlockCompact]}>
              <Text style={styles.code}>{getFormDisplayCode(form.form_code)}</Text>
              <View>
                <Text numberOfLines={compact ? 1 : undefined} style={[styles.formWindowTitle, compact && styles.formWindowTitleCompact]}>{survey?.title || form.title?.default || form.title}</Text>
                {!isPostSubmitCorrection && <Text style={styles.subtle}>
                  {lastSavedAt
                    ? `Draft saved ${lastSavedAt}${dirty ? " · unsaved changes" : ""}`
                    : "Draft not saved yet"}
                </Text>}
              </View>
            </View>
            <View style={[styles.formWindowActions, compact && styles.formWindowActionsCompact]}>
              <RendererLanguageSwitcher iconOnly locale={activeLocale} onChange={handleFormLanguageChange} />
              {!isPostSubmitCorrection && <Pressable
                onPress={() => saveDraftFromModel(survey, { manual: true })}
                style={[styles.secondaryButton, compact && styles.compactHeaderButtonHidden]}
              >
                <Text style={styles.secondaryButtonText}>Save Draft</Text>
              </Pressable>}
              <Pressable
                onPress={() => openPreviewFromModel(survey)}
                style={[styles.secondaryButton, compact && styles.compactHeaderButtonHidden]}
              >
                <Text style={styles.secondaryButtonText}>Preview</Text>
              </Pressable>
              <Pressable
                onPress={() => handleCloseForm(survey)}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonText}>Close</Text>
              </Pressable>
            </View>
          </View>
          <View pointerEvents="box-none" style={[styles.formWindowBody, compact && styles.formWindowBodyCompact]}>
            {!compact ? <View style={styles.progressHeader}>
              <View style={styles.progressTextRow}>
                <Text style={styles.panelTitle}>Progress</Text>
                <Text style={styles.subtle}>
                  {`${progress.answered}/${progress.total} fields · ${progress.percent}%`}
                </Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
              </View>
            </View> : null}

            <View pointerEvents="box-none" style={[styles.formWorkspace, compact && styles.formWorkspaceCompact]}>
              {!compact ? <View style={styles.sectionNav}>
                <Text style={styles.sectionNavTitle}>Table of Contents</Text>
                <ScrollView style={styles.sectionNavList}>
                  {displayedSections.map((section) => (
                    <Pressable
                      key={section.name}
                      onPress={() => {
                        handleSectionNavPress(survey, section.name);
                      }}
                      style={[
                        styles.sectionNavItem,
                        section.isCurrent && styles.sectionNavItemActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sectionNavItemText,
                          section.isCurrent && styles.sectionNavItemTextActive,
                        ]}
                        numberOfLines={2}
                      >
                        {section.title}
                      </Text>
                      <Text style={styles.sectionNavMeta}>
                        {`${section.answered}/${section.total}`}
                        {section.hasErrors ? " · check" : ""}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View> : null}

              <View pointerEvents="box-none" style={[styles.formContentPane, compact && styles.formContentPaneCompact]}>
                {memberSummaryOpen ? (
                  <View style={styles.memberSummaryPanel}>
                    <View style={[styles.previewHeader, compact && styles.previewHeaderCompact]}>
                      <View style={compact && styles.previewTitleBlockCompact}>
                        <Text style={styles.previewTitle}>02B-Household Member Summary</Text>
                        <Text style={styles.subtle}>Review the household listing before Section 03</Text>
                      </View>
                      <View style={[styles.formWindowActions, compact && styles.previewActionsCompact]}>
                        <Pressable
                          onPress={() => goBackFromMemberSummary(survey)}
                          style={[styles.secondaryButton, compact && styles.previewActionButtonCompact]}
                        >
                          <Text numberOfLines={1} style={[styles.secondaryButtonText, compact && styles.previewActionTextCompact]}>Go Back</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => confirmMemberSummary(survey)}
                          style={[styles.primaryButton, compact && styles.previewActionButtonCompact]}
                        >
                          <Text numberOfLines={1} style={[styles.primaryButtonText, compact && styles.previewActionTextCompact]}>Confirm</Text>
                        </Pressable>
                      </View>
                    </View>
                    <ScrollView style={styles.memberSummaryTableWrap}>
                      <View style={styles.memberSummaryTable}>
                        <View style={[styles.memberSummaryRow, styles.memberSummaryHeaderRow]}>
                          <Text style={[styles.memberSummaryCell, styles.memberSummarySrCell]}>Sr</Text>
                          <Text style={[styles.memberSummaryCell, styles.memberSummaryNameCell]}>Member name</Text>
                          <Text style={styles.memberSummaryCell}>Age</Text>
                          <Text style={styles.memberSummaryCell}>Sex</Text>
                          <Text style={[styles.memberSummaryCell, styles.memberSummaryRelationCell]}>Relation</Text>
                          <Text style={styles.memberSummaryCell}>BWQ Eligible</Text>
                        </View>
                        {memberSummaryRows.length ? (
                          memberSummaryRows.map((row) => (
                            <View key={row.sr} style={styles.memberSummaryRow}>
                              <Text style={[styles.memberSummaryCell, styles.memberSummarySrCell]}>{row.sr}</Text>
                              <Text style={[styles.memberSummaryCell, styles.memberSummaryNameCell]}>{row.memberName}</Text>
                              <Text style={styles.memberSummaryCell}>{row.age}</Text>
                              <Text style={styles.memberSummaryCell}>{row.sex}</Text>
                              <Text style={[styles.memberSummaryCell, styles.memberSummaryRelationCell]}>{row.relation}</Text>
                              <Text style={styles.memberSummaryCell}>{row.wqEligible}</Text>
                            </View>
                          ))
                        ) : (
                          <View style={styles.emptyPanel}>
                            <Text style={styles.subtle}>No household members listed yet.</Text>
                          </View>
                        )}
                      </View>
                    </ScrollView>
                  </View>
                ) : previewOpen ? (
                  <View style={styles.previewPanel}>
                    <View style={[styles.previewHeader, compact && styles.previewHeaderCompact]}>
                      <View style={compact && styles.previewTitleBlockCompact}>
                        <Text style={styles.previewTitle}>Preview</Text>
                        <Text style={styles.subtle}>Compact final review from the saved local draft</Text>
                      </View>
                      <View style={[styles.formWindowActions, compact && styles.previewActionsCompact]}>
                        <Pressable
                          onPress={() => {
                            setPreviewOpen(false);
                            if (survey) updateSurveyStatus(survey);
                          }}
                          style={[styles.secondaryButton, compact && styles.previewActionButtonCompact]}
                        >
                          <Text numberOfLines={1} style={[styles.secondaryButtonText, compact && styles.previewActionTextCompact]}>Edit Form</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => requestCompleteFromModel(survey)}
                          style={[styles.primaryButton, compact && styles.previewActionButtonCompact]}
                        >
                          <Text numberOfLines={1} style={[styles.primaryButtonText, compact && styles.previewActionTextCompact]}>Confirm & Submit</Text>
                        </Pressable>
                      </View>
                    </View>
                    <PreviewRenderer locale={activeLocale} model={survey} />
                  </View>
                ) : survey ? (
                  <NativeSurveyRenderer
                    ref={rendererRef}
                    validationFocusRequest={validationFocusRequest}
                    answerData={activeRendererAnswerData}
                    compactPager={false}
                    locale={activeLocale}
                    model={survey}
                    notice={[
                      draftCorrection ? getNativeFormText(survey, "draft_admin_corrected", "Your data manager or scientist corrected this draft. Review the corrected answers, then continue from your saved section.") : "",
                      draftCorrection?.bhq_admin_conflicts?.length ? getNativeFormText(survey, "draft_admin_conflict", "Some offline answers differed from the verified corrections. The corrected answers are shown; the differing values are preserved for your data manager to review.") : "",
                      saveMessage,
                    ].filter(Boolean).join("\n")}
                    pageIntro={(currentPage) => getQuestionnairePageIntro(form, currentPage?.name, survey)}
                    pageFooter={(currentPage) =>
                      currentPage?.name === WQ_OUTCOME_PAGE_NAME && isWqVisitorAnswers(survey.data)
                        ? getNativeFormText(survey, "visitor_outcome_message", "This women is Excluded From study", activeLocale)
                        : ""
                    }
                    onCompleteRequested={requestCompleteFromModel}
                    onBeforeNext={blockPsfAnswerConflict}
                    onNextRequested={(activeModel, currentPage) => {
                      if (blockPsfAnswerConflict(activeModel)) return true;
                      if (
                        isHouseholdQuestionnaire(form) &&
                        currentPage?.name === HOUSEHOLD_SCHEDULE_PAGE_NAME &&
                        !memberSummaryConfirmedRef.current
                      ) {
                        openMemberSummaryFromModel(activeModel);
                        return true;
                      }
                      return false;
                    }}
                    onPreviewRequested={() => openPreviewFromModel(survey)}
                    onSaveDraft={isPostSubmitCorrection ? undefined : (options) => saveDraftFromModel(survey, options)}
                    sectionDrawerOpen={sectionDrawerOpen}
                    onSectionDrawerOpenChange={setSectionDrawerOpen}
                    sections={compact ? displayedSections : []}
                    onSectionSelect={(section) => handleSectionNavPress(survey, section.name)}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </View>
      )}

      {!hideDashboardShell ? (
        <>
      <View style={styles.toolbar}>
        <View style={styles.titleBlock}>
          <Text style={styles.code}>{getFormDisplayCode(form.form_code)}</Text>
          <View>
            <Text style={styles.title}>{survey?.title || form.title?.default || form.title}</Text>
            <Text style={styles.subtle}>
              {`Version ${form.version} · ${form.question_count} fields`}
            </Text>
          </View>
        </View>
        {allowNewResponse ? (
          <View style={styles.toolbarActions}>
            <Pressable
              onPress={() => navigateTo(ROUTES.questionnaireNew(formCode))}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>Add</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {saveMessage ? <Text style={styles.saveMessage}>{saveMessage}</Text> : null}

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>Submissions</Text>
        {submissions.length ? (
          <ScrollView style={styles.submissionList}>
            {submissions.map((submission) => (
              <View key={submission.submission_id} style={styles.submissionRow}>
                <Text style={styles.submissionId}>{submission.submission_id}</Text>
                <Text style={styles.subtle}>
                  {`${submission.sync_status} · ${submission.created_at}`}
                </Text>
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={styles.emptyPanel} />
        )}
      </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    gap: 14,
    padding: 22,
    ...(Platform.OS === "web" ? { minHeight: "calc(100vh - 76px)" } : {}),
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  toolbarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  titleBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  formHeaderTitleBlockCompact: {
    display: "none",
  },
  code: {
    minWidth: 52,
    textAlign: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: "#1f6feb",
    color: "#ffffff",
    fontWeight: "800",
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: "#18202a",
  },
  subtle: {
    fontSize: 13,
    color: "#667085",
  },
  primaryButton: {
    minHeight: 42,
    justifyContent: "center",
    paddingHorizontal: 18,
    borderRadius: 6,
    backgroundColor: "#1f6feb",
  },
  primaryButtonText: {
    color: "#ffffff",
    fontWeight: "800",
  },
  saveMessage: {
    color: "#047857",
    fontSize: 13,
    fontWeight: "700",
  },
  panel: {
    minHeight: 180,
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
    gap: 10,
  },
  panelTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#18202a",
  },
  emptyPanel: {
    minHeight: 120,
  },
  submissionList: {
    maxHeight: 220,
  },
  submissionRow: {
    minHeight: 48,
    justifyContent: "center",
    borderTopWidth: 1,
    borderTopColor: "#eef2f5",
  },
  submissionId: {
    fontSize: 13,
    fontWeight: "800",
    color: "#18202a",
  },
  formWindow: {
    ...(Platform.OS === "web"
      ? { position: "fixed", top: 0, right: 0, bottom: 0, left: 0 }
      : { flex: 1 }),
    zIndex: 20,
    backgroundColor: "#eef2f5",
  },
  formWindowCompact: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 50,
    elevation: 50,
  },
  formWindowHeader: {
    minHeight: 76,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingHorizontal: 22,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#d8dee4",
  },
  formWindowHeaderCompact: {
    height: 56,
    maxHeight: 56,
    minHeight: 56,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 10,
  },
  formWindowHeaderHidden: {
    display: "none",
  },
  headerIconButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#ffffff",
  },
  formWindowActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 12,
  },
  formWindowActionsCompact: {
    flex: 1,
    width: "100%",
    flexShrink: 0,
    justifyContent: "flex-end",
    gap: 6,
  },
  formWindowTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#18202a",
    flexShrink: 1,
  },
  formWindowTitleCompact: {
    flex: 1,
    maxWidth: undefined,
    textAlign: "center",
    fontSize: 15,
  },
  secondaryButton: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
  },
  secondaryButtonText: {
    color: "#18202a",
    fontWeight: "700",
  },
  compactHeaderButtonHidden: {
    display: "none",
  },
  formWindowBody: {
    flex: 1,
    margin: 18,
    gap: 12,
    overflow: "hidden",
  },
  formWindowBodyCompact: {
    flex: 1,
    minHeight: 0,
    position: "relative",
    margin: 0,
    padding: 12,
  },
  progressHeader: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
    gap: 8,
  },
  progressTextRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#e5e7eb",
    overflow: "hidden",
  },
  progressFill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#1f6feb",
  },
  formWorkspace: {
    flex: 1,
    minHeight: 0,
    flexDirection: "row",
    gap: 12,
  },
  formWorkspaceCompact: {
    flexDirection: "column",
    gap: 0,
  },
  sectionNav: {
    width: 260,
    minWidth: 220,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
    overflow: "hidden",
  },
  sectionNavTitle: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 13,
    fontWeight: "800",
    color: "#18202a",
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
  },
  sectionNavList: {
    maxHeight: "calc(100vh - 190px)",
  },
  sectionNavItem: {
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
    backgroundColor: "#ffffff",
  },
  sectionNavItemActive: {
    backgroundColor: "#eef6ff",
    borderLeftWidth: 4,
    borderLeftColor: "#1f6feb",
  },
  sectionNavItemText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#18202a",
  },
  sectionNavItemTextActive: {
    color: "#1f6feb",
  },
  sectionNavMeta: {
    fontSize: 12,
    fontWeight: "700",
    color: "#667085",
  },
  formContentPane: {
    flex: 1,
    minWidth: 0,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d8dee4",
    backgroundColor: "#ffffff",
    padding: 12,
    ...(Platform.OS === "web" ? { overflow: "auto" } : {}),
  },
  formContentPaneCompact: {
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
  },
  previewPanel: {
    flex: 1,
    minHeight: "100%",
    gap: 12,
  },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
  },
  previewHeaderCompact: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: 10,
  },
  previewTitleBlockCompact: {
    width: "100%",
    minWidth: 0,
  },
  previewActionsCompact: {
    width: "100%",
    flexWrap: "nowrap",
    justifyContent: "flex-end",
    gap: 8,
  },
  previewActionButtonCompact: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    paddingHorizontal: 8,
  },
  previewActionTextCompact: {
    fontSize: 14,
  },
  previewTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#18202a",
  },
  previewRows: {
    flex: 1,
  },
  previewTable: {
    borderWidth: 1,
    borderColor: "#d8dee4",
    borderRadius: 8,
    overflow: "hidden",
  },
  previewRow: {
    minHeight: 44,
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
  },
  previewHeaderRow: {
    backgroundColor: "#f6f8fa",
  },
  previewLabel: {
    fontSize: 13,
    fontWeight: "800",
    color: "#475467",
  },
  previewValue: {
    fontSize: 13,
    color: "#18202a",
  },
  previewFieldCell: {
    width: "48%",
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRightWidth: 1,
    borderRightColor: "#eef2f5",
  },
  previewAnswerCell: {
    width: "52%",
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  previewRepeatBlock: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
    gap: 8,
  },
  previewRepeatTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: "#475467",
  },
  previewRepeatWrap: {
    width: "100%",
  },
  previewRepeatHeader: {
    flexDirection: "row",
    backgroundColor: "#f6f8fa",
    borderWidth: 1,
    borderColor: "#eef2f5",
  },
  previewRepeatRow: {
    flexDirection: "row",
    borderLeftWidth: 1,
    borderLeftColor: "#eef2f5",
    borderRightWidth: 1,
    borderRightColor: "#eef2f5",
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f5",
  },
  previewRepeatHeaderCell: {
    flex: 1,
    minWidth: 56,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRightWidth: 1,
    borderRightColor: "#eef2f5",
    fontSize: 11,
    fontWeight: "800",
    color: "#475467",
  },
  previewRepeatCell: {
    flex: 1,
    minWidth: 56,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRightWidth: 1,
    borderRightColor: "#eef2f5",
    fontSize: 11,
    color: "#18202a",
  },
  memberSummaryPanel: {
    flex: 1,
    minHeight: "100%",
    gap: 12,
  },
  memberSummaryTableWrap: {
    flex: 1,
  },
  memberSummaryTable: {
    minWidth: 560,
    borderWidth: 1,
    borderColor: "#d8dee4",
    borderRadius: 8,
    overflow: "hidden",
  },
  memberSummaryRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "stretch",
    borderTopWidth: 1,
    borderTopColor: "#eef2f5",
    backgroundColor: "#ffffff",
  },
  memberSummaryHeaderRow: {
    borderTopWidth: 0,
    backgroundColor: "#f6f8fa",
  },
  memberSummaryCell: {
    width: 82,
    paddingHorizontal: 8,
    paddingVertical: 12,
    borderRightWidth: 1,
    borderRightColor: "#eef2f5",
    fontSize: 13,
    color: "#18202a",
  },
  memberSummarySrCell: {
    width: 42,
    fontWeight: "800",
  },
  memberSummaryNameCell: {
    width: 150,
  },
  memberSummaryRelationCell: {
    width: 130,
  },
});
