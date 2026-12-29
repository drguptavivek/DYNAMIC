import dwellingOutcome from "../../../../shared/householdDwellingOutcome.cjs";
const { getHhqDwellingExclusion } = dwellingOutcome;

import { showFormAlert } from "../../lib/nativeFormPopups.js";
import { formatNativeFormText, getNativeFormText } from "../../lib/nativeFormText.js";
/**
 * Composes the native baseline household interview, confirmation gate, and final preview flow.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";

import { NativeSurveyRenderer } from "../../components/forms/NativeSurveyRenderer.js";
import { FormLanguageSelection } from "../../components/forms/FormLanguageSelection.js";
import { RendererLanguageSwitcher } from "../../components/forms/RendererLanguageSwitcher.js";
import { QUESTIONNAIRE_LANGUAGES } from "../../components/forms/questionnaireLanguages.js";
import { getDraftFormLocale } from "../../lib/formLanguage.js";
import { SectionNavigator } from "../../components/forms/SectionNavigator.js";
import { DisplayRenderer } from "../../components/forms/renderers/DisplayRenderer.js";
import { PreviewRenderer } from "../../components/forms/renderers/PreviewRenderer.js";
import { getNativeQuestionValue, hasNativeValidationProblem, validateNativeQuestionTree } from "../../components/forms/nativeSurveyModel.js";
import { applyHouseholdMasterChoices } from "../../lib/householdMasterChoices.js";
import {
  attachHouseholdSurveyBehaviors,
  refreshHouseholdSurveyBehaviors,
} from "../../lib/householdSurveyBehaviors.js";
import {
  COMPACT_PREVIEW_SECTION_NAME,
  HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME,
  buildSurveySections,
  getSurveyValidationQuestion,
  goToSurveySection,
} from "../questionnaires/surveyNavigation.js";
import { buildHouseholdMemberSummaryRows } from "../questionnaires/householdMemberSummary.js";
import {
  getActiveQuestionnaireDraft,
  markQuestionnaireDraftSubmitted,
  saveQuestionnaireDraft,
} from "../questionnaires/questionnaireDraftRepository.js";
import { getDraftSavedMessage } from "../questionnaires/draftSaveMessages.js";
import { saveQuestionnaireSubmission } from "../questionnaires/questionnaireSubmissionRepository.js";
import { previewBhqPostSubmitCorrection, saveBhqPostSubmitCorrection } from "../questionnaires/bhqPostSubmitRepository.js";
import { getPreparedSurveyJson } from "../questionnaires/questionnaireSurveyJsonTransforms.js";
import { buildHhqPrefill, mergePrefillIntoBlankValues } from "../../lib/prefillMapper.js";
import { getHouseholdSync } from "../../lib/householdSync.js";
import { applyQuestionnaireLanguageFromLocale } from "../../lib/questionnaireLanguageField.js";
import { startTiming } from "../../lib/perfLog.js";
import { applyHhqTaskHouseholdPrefill } from "./hhqTaskPrefill.js";
import { shouldPersistHhqDraft } from "./hhqDraftPersistence.js";
import { buildHouseholdIdFromHhqData } from "./householdIds.js";
import { extractHouseholdRegistryFields } from "./householdRepository.js";
import {
  requestFinalSubmissionConfirmation,
  waitForSubmissionAcknowledgement,
} from "./finalSubmissionAlerts.js";
import { createSurveyModel } from "../../polyfills/surveyCoreNative.js";

const AUTOSAVE_INTERVAL_MS = 30000;
const MAX_HHQ_VISIT_NO = 3;
const HOUSEHOLD_SCHEDULE_PAGE_NAME = "page_02_household_schedule";
const HOUSEHOLD_CHARACTERISTICS_PAGE_NAME = "page_03_household_characteristics";
const HOUSEHOLD_CHARACTERISTICS_INTRO =
  "Now I would like to ask some questions about household environment, household amenities and possessions.";
const HOUSEHOLD_CONSENT_FIELD = "hhq_consent_study_provide_pis_explain_study_adult_member";
const HHQ_INTERVIEW_DATE_FIELD = "hhq_interview_date";
const HHQ_VISIT_NO_FIELD = "hhq_visit_no";
const HHQ_COMPETENT_RESPONDENT_FIELD = "hhq_competent_respondent_available";
const HHQ_REVISIT_NEEDED_MESSAGE = "Revisit Needed-fill the form again";
const HHQ_EXCLUDED_MESSAGE = "This household is excluded from the study";

function isEmptyDraftValue(value) {
  return value === undefined || value === null || value === "";
}

function cloneSurveyData(data) {
  return JSON.parse(JSON.stringify(data || {}));
}

function isMeaningfulDraftValue(value) {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.some(isMeaningfulDraftValue);
  if (typeof value === "object") return Object.values(value).some(isMeaningfulDraftValue);
  return true;
}

function countDraftAnswers(data) {
  return Object.values(data || {}).filter(isMeaningfulDraftValue).length;
}

function collectTopLevelSurveyData(model) {
  const data = {};
  const pages = model?.pages || [];
  for (const page of pages) {
    for (const question of page.questions || page.elements || []) {
      if (!question?.name || question.getType?.() === "html") continue;
      const value = getNativeQuestionValue(question);
      if (isMeaningfulDraftValue(value)) {
        data[question.name] = cloneSurveyData(value);
      }
    }
  }
  return data;
}

function hasQuestionOnPage(page, questionName) {
  if (!page || !questionName) return false;
  return (page.questions || page.elements || []).some((question) => {
    if (question?.name === questionName) return true;
    if (question?.getType?.() === "paneldynamic") {
      return (question.templateElements || question.template?.questions || []).some(
        (child) => child?.name === questionName,
      );
    }
    return false;
  });
}

function mergeModelDataIntoDraftSnapshot(snapshot, modelData, model, changedQuestionName, changedValue) {
  const next = {
    ...(snapshot || {}),
    ...(cloneSurveyData(modelData) || {}),
  };

  if (
    changedQuestionName &&
    isEmptyDraftValue(changedValue) &&
    hasQuestionOnPage(model?.currentPage, changedQuestionName)
  ) {
    delete next[changedQuestionName];
  }

  return next;
}

function applySurveyDataValues(model, data) {
  if (!model || !data || typeof data !== "object") return;
  const clonedData = cloneSurveyData(data);
  for (const [fieldName, value] of Object.entries(clonedData)) {
    if (fieldName && value !== undefined) {
      model.setValue(fieldName, value);
      const question = model.getQuestionByName?.(fieldName);
      if (question) {
        if (typeof question.data?.setValue === "function") {
          question.data.setValue(fieldName, value);
        }
        question.value = cloneSurveyData(value);
      }
    }
  }
  model.data = {
    ...(cloneSurveyData(model.data || {}) || {}),
    ...clonedData,
  };
  for (const [fieldName, value] of Object.entries(clonedData)) {
    const question = model.getQuestionByName?.(fieldName);
    if (question) question.value = cloneSurveyData(value);
  }
}

function hasDeclinedHouseholdConsent(model) {
  return Number(model.getValue(HOUSEHOLD_CONSENT_FIELD)) === 2;
}

function clampHhqVisitNo(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return 1;
  return Math.min(MAX_HHQ_VISIT_NO, Math.max(1, Math.trunc(numericValue)));
}

function deriveHhqVisitNo(taskContext) {
  const failedAttemptCount = Number(taskContext?.failed_attempt_count);
  if (!Number.isFinite(failedAttemptCount)) return 1;
  return clampHhqVisitNo(failedAttemptCount + 1);
}

function applyHhqVisitNo(model, taskContext) {
  const question = model?.getQuestionByName?.(HHQ_VISIT_NO_FIELD);
  if (!question) return;
  const visitNo = deriveHhqVisitNo(taskContext);
  model.setValue(HHQ_VISIT_NO_FIELD, visitNo);
  question.readOnly = true;
  if (visitNo >= MAX_HHQ_VISIT_NO && Number(model.getValue(HHQ_COMPETENT_RESPONDENT_FIELD)) === 3) {
    model.setValue(HHQ_COMPETENT_RESPONDENT_FIELD, undefined);
  }
}

function getHhqTaskHousehold(taskContext) {
  const householdId = taskContext?.household_id || taskContext?.subject_id;
  if (!householdId) return null;
  return getHouseholdSync(householdId);
}

function getHhqDraftSubjectId(taskContext, selectedLocalityCode) {
  return taskContext?.household_id || taskContext?.subject_id || selectedLocalityCode || "unselected";
}

function applyHhqContextPrefill(model, taskContext) {
  const { prefill } = buildHhqPrefill(getHhqTaskHousehold(taskContext));
  for (const [fieldName, value] of Object.entries(prefill)) {
    if (value !== undefined && value !== null && value !== "") {
      model.setValue(fieldName, value);
    }
  }
  return prefill;
}

function isHhqDwellingStop(model) {
  return Boolean(getHhqDwellingExclusion(model?.data));
}

function isHhqAvailabilityStop(model) {
  const value = Number(model?.getValue?.(HHQ_COMPETENT_RESPONDENT_FIELD));
  return value === 2 || value === 3 || isHhqDwellingStop(model);
}

function getHhqAvailabilityStopMessage(model) {
  if (!isHhqAvailabilityStop(model)) return "";
  if (isHhqDwellingStop(model)) return "";
  const visitNo = Number(model.getValue(HHQ_VISIT_NO_FIELD));
  const value = Number(model.getValue(HHQ_COMPETENT_RESPONDENT_FIELD));
  return visitNo >= MAX_HHQ_VISIT_NO && value === 2
    ? HHQ_EXCLUDED_MESSAGE
    : HHQ_REVISIT_NEEDED_MESSAGE;
}

function showHhqAvailabilityStopPopup(message, survey) {
  if (!message) return;
  showFormAlert(survey, Alert.alert, message);
}

export function BaselineHouseholdForm({
  form,
  locale: initialLocale,
  onLocaleChange,
  user,
  localities,
  selectedLocalityCode,
  taskContext,
  preferredDraftId,
  correctionContext,
  onClose,
  onScrollOffsetChange,
  onSaved,
  onDraftSaved,
  onManualDraftSaved,
}) {
  const { width } = useWindowDimensions();
  const compact = width < 700;
  const [locale, setFormLocale] = useState(initialLocale || "default");
  const [languageState, setLanguageState] = useState("loading");
  const formLocaleRef = useRef(null);
  const languageInitializedKeyRef = useRef(null);
  const [view, setView] = useState("form");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [memberSummaryConfirmed, setMemberSummaryConfirmed] = useState(false);
  const [memberChecklistStep, setMemberChecklistStep] = useState("a");
  const [previewSignature, setPreviewSignature] = useState("");
  const [finalReview, setFinalReview] = useState(false);
  const [sectionDrawerOpen, setSectionDrawerOpen] = useState(false);
  const [validationFocusRequest, setValidationFocusRequest] = useState(null);
  const [renderAnswerData, setRenderAnswerData] = useState({});
  const [draftLookup, setDraftLookup] = useState({ key: "", loading: true, draft: null });
  const [, setRevision] = useState(0);
  const memberSummaryConfirmedRef = useRef(false);
  const draftIdRef = useRef(null);
  const answerSnapshotRef = useRef({});
  const dirtyRef = useRef(false);
  const finalizedResponseRef = useRef(null);
  const submissionSavingRef = useRef(false);
  const draftPersistenceEnabledRef = useRef(false);
  const isRestoringDraftRef = useRef(false);
  const draftMutationVersionRef = useRef(0);
  const postRestoreDraftKeyRef = useRef(null);
  const draftLookupStartedKeyRef = useRef(null);
  const messageTimerRef = useRef(null);
  const delayedRevisionTimerRef = useRef(null);
  const consentTimerRef = useRef(null);
  const activeModelRef = useRef(null);

  const draftContext = useMemo(() => ({
    formCode: form.form_code,
    formVersion: form.version,
    taskId: taskContext?.id || null,
    keyTaskId: null,
    householdId: taskContext?.household_id || null,
    subjectType: taskContext?.subject_type || (taskContext?.household_id ? "household" : "locality"),
    subjectId: getHhqDraftSubjectId(taskContext, selectedLocalityCode),
    deviceId: user?.device_id || "dev-device",
    userId: user?.user_id || user?.id || user?.username || "dev-user",
    preferredDraftId,
  }), [form, preferredDraftId, selectedLocalityCode, taskContext, user]);
  const draftLookupKey = useMemo(() => JSON.stringify({
    formCode: draftContext.formCode,
    formVersion: draftContext.formVersion,
    taskId: draftContext.taskId,
    subjectType: draftContext.subjectType,
    subjectId: draftContext.subjectId,
    deviceId: draftContext.deviceId,
    userId: draftContext.userId,
    preferredDraftId: draftContext.preferredDraftId || null,
    correctionResponseId: correctionContext?.responseId || null,
  }), [draftContext, correctionContext?.responseId]);

  const showTransientMessage = useCallback((text) => {
    if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
    setMessage(text);
    messageTimerRef.current = setTimeout(() => {
      setMessage("");
      messageTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => () => {
    if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
  }, []);

  useEffect(() => {
    if (correctionContext) {
      if (draftLookup.key !== draftLookupKey || draftLookup.loading) {
        setDraftLookup({ key: draftLookupKey, loading: false, draft: null });
      }
      return undefined;
    }
    // A locale change rerenders this screen, but must not restart the same
    // draft lookup or replace the loaded form with the loading screen.
    if (
      draftLookupStartedKeyRef.current === draftLookupKey &&
      draftLookup.key === draftLookupKey &&
      !draftLookup.loading
    ) {
      return undefined;
    }
    draftLookupStartedKeyRef.current = draftLookupKey;
    let cancelled = false;
    setDraftLookup({ key: draftLookupKey, loading: true, draft: null });

    async function loadInitialDraft() {
      try {
        const draft = await getActiveQuestionnaireDraft(draftContext);
        if (!cancelled) {
          setDraftLookup({ key: draftLookupKey, loading: false, draft: draft || null });
        }
      } catch (error) {
        if (!cancelled) {
          const message = `Could not restore draft: ${error.message}`;
          setDraftLookup({ key: draftLookupKey, loading: false, draft: null, error: message });
          setMessage(message);
        }
      }
    }

    loadInitialDraft();
    return () => {
      cancelled = true;
    };
  }, [draftContext, draftLookupKey, correctionContext?.responseId]);

  // Refreshed context objects must not replace the live interview with its initial draft.
  const model = useMemo(() => {
    // Resolve recovery data before constructing the expensive Survey Core model.
    if (draftLookup.key !== draftLookupKey || draftLookup.loading || draftLookup.error) return null;
    const endOpen = startTiming("form.open", { form: "HHQ" });
    const surveyJson = applyHouseholdMasterChoices(getPreparedSurveyJson(form), {
      user,
      localities,
    });
    const survey = createSurveyModel(surveyJson);
    survey.showCompletedPage = false;
    survey.checkErrorsMode = "onValueChanged";

    const availableSites = surveyJson.pages
      .flatMap((page) => page.elements)
      .find((element) => element.name === "hhq_site_id")?.choices || [];
    const availableLocalities = surveyJson.pages
      .flatMap((page) => page.elements)
      .find((element) => element.name === "hhq_locality_code")?.choices || [];
    if (availableSites.length === 1) survey.setValue("hhq_site_id", availableSites[0].value);
    const selectedLocality = availableLocalities.find(
      (choice) => String(choice.value) === String(selectedLocalityCode)
    );
    if (selectedLocality) survey.setValue("hhq_locality_code", selectedLocality.value);
    else if (availableLocalities.length === 1) {
      survey.setValue("hhq_locality_code", availableLocalities[0].value);
    }
    applyHhqContextPrefill(survey, taskContext);
    applyHhqTaskHouseholdPrefill(survey, taskContext);
    applyHhqVisitNo(survey, taskContext);

    const initialDraft = draftLookup.key === draftLookupKey && !draftLookup.loading
      ? draftLookup.draft
      : null;
    if (correctionContext) {
      draftIdRef.current = null;
      draftPersistenceEnabledRef.current = false;
      applySurveyDataValues(survey, cloneSurveyData(correctionContext.answers || {}));
      applyHhqTaskHouseholdPrefill(survey, taskContext);
      answerSnapshotRef.current = cloneSurveyData(survey.data || {});
    } else if (initialDraft) {
      draftIdRef.current = initialDraft.draft_id;
      draftPersistenceEnabledRef.current = true;
      isRestoringDraftRef.current = true;
      const restoredData = mergePrefillIntoBlankValues(
        { ...(survey.data || {}), ...(initialDraft.json_payload || {}) },
        buildHhqPrefill(getHhqTaskHousehold(taskContext)).prefill,
      );
      applySurveyDataValues(survey, restoredData);
      applyHhqTaskHouseholdPrefill(survey, taskContext);
      applyHhqVisitNo(survey, taskContext);
      answerSnapshotRef.current = cloneSurveyData(restoredData);
    } else {
      draftPersistenceEnabledRef.current = false;
      answerSnapshotRef.current = cloneSurveyData(survey.data || {});
    }

    attachHouseholdSurveyBehaviors(survey, form, undefined, {
      findExistingHousehold: null,
    });
    refreshHouseholdSurveyBehaviors(survey, form);
    answerSnapshotRef.current = mergeModelDataIntoDraftSnapshot(
      answerSnapshotRef.current,
      survey.data || {},
      survey,
    );
    dirtyRef.current = false;
    isRestoringDraftRef.current = false;
    survey.onValueChanged.add((sender, options) => {
      if (isRestoringDraftRef.current) return;
      draftMutationVersionRef.current += 1;
      dirtyRef.current = true;
      const nextSnapshot = mergeModelDataIntoDraftSnapshot(
        answerSnapshotRef.current,
        sender.data || {},
        sender,
        options.name,
        options.value,
      );
      answerSnapshotRef.current = nextSnapshot;
      setRenderAnswerData(nextSnapshot);
      setPreviewSignature("");
      if (options.name === HOUSEHOLD_CONSENT_FIELD) {
        if (consentTimerRef.current !== null) clearTimeout(consentTimerRef.current);
        consentTimerRef.current = null;
        const consentDeclined = Number(options.value) === 2;
        if (consentDeclined) {
          memberSummaryConfirmedRef.current = false;
          setMemberSummaryConfirmed(false);
          setFinalReview(false);
          setView("form");
          setSectionDrawerOpen(false);
          setMemberChecklistStep("a");
          setMessage("Consent declined. The interview ends after this section.");
          consentTimerRef.current = setTimeout(() => {
            consentTimerRef.current = null;
            const firstVisiblePageName = sender.firstVisiblePage?.name;
            if (firstVisiblePageName) goToSurveySection(sender, firstVisiblePageName);
            setRevision((value) => value + 1);
          }, 0);
        } else {
          setMessage((currentMessage) =>
            currentMessage === "Consent declined. The interview ends after this section."
              ? ""
              : currentMessage
          );
        }
      }
      if (
        options.name === "hhq_household_members" ||
        String(options.name || "").startsWith("member_")
      ) {
        memberSummaryConfirmedRef.current = false;
        setMemberSummaryConfirmed(false);
        setMemberChecklistStep("a");
      }
      if (options.name === HHQ_INTERVIEW_DATE_FIELD) {
        applyHhqVisitNo(sender, taskContext);
      }
      if (options.name === HHQ_COMPETENT_RESPONDENT_FIELD) {
        if (isHhqDwellingStop(sender) && Number(options.value) !== 12) {
          goToSurveySection(sender, "page_04_outcome");
        }
        const stopMessage = getHhqAvailabilityStopMessage(sender);
        setMessage(stopMessage);
        showHhqAvailabilityStopPopup(stopMessage, survey);
        if (isHhqAvailabilityStop(sender)) {
          memberSummaryConfirmedRef.current = false;
          setMemberSummaryConfirmed(false);
          setFinalReview(false);
          setView("form");
          setSectionDrawerOpen(false);
        }
      }
      setRevision((value) => value + 1);
      if (delayedRevisionTimerRef.current !== null) clearTimeout(delayedRevisionTimerRef.current);
      delayedRevisionTimerRef.current = setTimeout(() => {
        delayedRevisionTimerRef.current = null;
        setRevision((value) => value + 1);
      }, 250);
    });
    survey.onCurrentPageChanging.add((sender, options) => {
      if (
        !hasDeclinedHouseholdConsent(sender) &&
        options.oldCurrentPage?.name === HOUSEHOLD_SCHEDULE_PAGE_NAME &&
        options.newCurrentPage?.name === HOUSEHOLD_CHARACTERISTICS_PAGE_NAME &&
        !memberSummaryConfirmedRef.current
      ) {
        options.allow = false;
        setView("member-summary");
        setMessage(getNativeFormText(sender, "bhq_confirm_roster_before_section_03", "Confirm the household roster before Section 03."));
      }
    });
    survey.onCurrentPageChanged.add(() => setRevision((value) => value + 1));
    endOpen({ questions: survey.getAllQuestions().length });
    return survey;
  }, [draftLookup, draftLookupKey]);

  useEffect(() => {
    activeModelRef.current = model;
    return () => {
      activeModelRef.current = null;
      if (delayedRevisionTimerRef.current !== null) clearTimeout(delayedRevisionTimerRef.current);
      delayedRevisionTimerRef.current = null;
      if (consentTimerRef.current !== null) clearTimeout(consentTimerRef.current);
      consentTimerRef.current = null;
      // Leave-autosave takes its snapshot synchronously. Allow effect replay to reclaim this model.
      if (model) Promise.resolve().then(() => {
        if (activeModelRef.current !== model) model.dispose();
      });
    };
  }, [model]);

  useEffect(() => {
    if (draftLookup.key !== draftLookupKey || draftLookup.loading) return;
    if (languageInitializedKeyRef.current === draftLookupKey) return;
    languageInitializedKeyRef.current = draftLookupKey;
    if (correctionContext || draftLookup.draft) {
      const restoredLocale = getDraftFormLocale(correctionContext ? { json_payload: correctionContext.answers } : draftLookup.draft, model, initialLocale);
      formLocaleRef.current = restoredLocale;
      setFormLocale(restoredLocale);
      setLanguageState("locked");
    } else {
      formLocaleRef.current = null;
      setLanguageState("select");
    }
  }, [draftLookup, draftLookupKey, model]);

  useEffect(() => {
    if (!model || !formLocaleRef.current) return;
    model.locale = formLocaleRef.current;
    if (applyQuestionnaireLanguageFromLocale(model, formLocaleRef.current)) {
      answerSnapshotRef.current = cloneSurveyData(model.data || {});
    }
    setRenderAnswerData(cloneSurveyData(answerSnapshotRef.current || model.data || {}) || {});
    setRevision((value) => value + 1);
  }, [model, locale, languageState]);

  useEffect(() => {
    if (draftLookup.key !== draftLookupKey || draftLookup.loading || !draftLookup.draft) return;
    const restoreKey = `${draftLookupKey}:${draftLookup.draft.draft_id}`;
    const firstRestorePass = postRestoreDraftKeyRef.current !== restoreKey;

    if (firstRestorePass) {
      postRestoreDraftKeyRef.current = restoreKey;
      const consentDeclined = hasDeclinedHouseholdConsent(model);
      if (isHhqDwellingStop(model) && Number(model.getValue(HHQ_COMPETENT_RESPONDENT_FIELD)) !== 12) {
        goToSurveySection(model, "page_04_outcome");
        setView("form");
        setFinalReview(false);
        setMessage("");
      } else if (consentDeclined) {
        const firstVisiblePageName = model.firstVisiblePage?.name;
        if (firstVisiblePageName) goToSurveySection(model, firstVisiblePageName);
        setView("form");
        setFinalReview(false);
        setMessage("Consent declined. The interview ends after this section.");
      } else {
        if (draftLookup.draft.completion_state?.currentPageName) {
          goToSurveySection(model, draftLookup.draft.completion_state.currentPageName);
        }
        showTransientMessage(`Draft restored from this device (${countDraftAnswers(answerSnapshotRef.current)} answers).`);
      }

      memberSummaryConfirmedRef.current = consentDeclined || isHhqDwellingStop(model)
        ? false
        : Boolean(draftLookup.draft.completion_state?.memberSummaryConfirmed);
      setMemberSummaryConfirmed(memberSummaryConfirmedRef.current);
    }
    dirtyRef.current = false;
    setRenderAnswerData(cloneSurveyData(answerSnapshotRef.current || model.data || {}) || {});
    setRevision((value) => value + 1);
  }, [draftLookup, draftLookupKey, model, showTransientMessage]);

  const saveDraft = useCallback(async ({ silent = false, manual = false, reason = "" } = {}) => {
    try {
      if (correctionContext || finalizedResponseRef.current) return { skipped: true };
      if (!model) return { skipped: true };
      if (isRestoringDraftRef.current) return null;
      if (!formLocaleRef.current) return { skipped: true };
      const shouldPersist = shouldPersistHhqDraft({
        currentPageName: model.currentPage?.name,
        hasPersistedDraft: draftPersistenceEnabledRef.current || Boolean(draftIdRef.current),
        manual,
        reason,
      });
      if (!shouldPersist) return { skipped: true };
      draftPersistenceEnabledRef.current = true;
      applyHhqVisitNo(model, taskContext);
      refreshHouseholdSurveyBehaviors(model, form);
      const liveData = {
        ...(model.data || {}),
        ...collectTopLevelSurveyData(model),
      };
      const payload = mergeModelDataIntoDraftSnapshot(answerSnapshotRef.current, liveData, model);
      const householdId = buildHouseholdIdFromHhqData(payload);
      if (householdId) {
        payload.hhq_household_id = householdId;
      }
      answerSnapshotRef.current = cloneSurveyData(payload);
      setRenderAnswerData(cloneSurveyData(payload) || {});
      const savedAnswerCount = countDraftAnswers(payload);
      const savedVersion = ++draftMutationVersionRef.current;
      const endSave = startTiming("draft.save", { form: "HHQ", manual });
      const draft = await saveQuestionnaireDraft({
        ...draftContext,
        draftId: draftIdRef.current,
        payload,
        completionState: {
          currentPageName: model.currentPage?.name || null,
          memberSummaryConfirmed: memberSummaryConfirmedRef.current,
          locale: formLocaleRef.current,
        },
      });
      endSave({ answers: savedAnswerCount });
      if (activeModelRef.current !== model) return draft;
      draftIdRef.current = draft.draft_id;
      if (savedVersion === draftMutationVersionRef.current) dirtyRef.current = false;
      if (!silent) {
        onDraftSaved?.();
        const savedMessage = getNativeFormText(model, "popup_draft_saved", getDraftSavedMessage(locale));
        showTransientMessage(savedMessage);
        if (manual) {
          showFormAlert(model, Alert.alert, savedMessage, `${savedAnswerCount} answer fields saved on this device.`, [
            {
              text: "OK",
              onPress: () => onManualDraftSaved?.(),
            },
          ]);
        }
      }
      return draft;
    } catch (error) {
      setMessage(`Could not save draft: ${error.message}`);
      return null;
    }
  }, [correctionContext, draftContext, form, locale, model, onDraftSaved, onManualDraftSaved, showTransientMessage, taskContext]);

  // Keep every hook unconditional. The draft-loading screen below is a
  // render state, not a separate hook path; declaring this before the early
  // return prevents React's hook order crash while the draft is restored.
  const rendererAnswerData = useMemo(
    () => ({
      ...(renderAnswerData || {}),
      ...(answerSnapshotRef.current || {}),
    }),
    [renderAnswerData],
  );

  const saveDraftRef = useRef(saveDraft);
  useEffect(() => {
    saveDraftRef.current = saveDraft;
  }, [saveDraft]);

  useEffect(() => {
    if (!model) return;
    const saveDirty = () => {
      if (dirtyRef.current) saveDraftRef.current({ silent: true });
    };
    let interval = null;
    const handleAppState = (nextState) => {
      if (nextState === "active") {
        interval ??= setInterval(saveDirty, AUTOSAVE_INTERVAL_MS);
      } else if (interval !== null) {
        clearInterval(interval);
        interval = null;
        saveDirty();
      }
    };
    handleAppState(AppState.currentState || "active");
    const appStateSubscription = AppState.addEventListener("change", handleAppState);
    return () => {
      clearInterval(interval);
      appStateSubscription.remove();
      saveDirty();
    };
  }, [model]);

  if (!model || languageState === "loading") {
    return (
      <View style={styles.window}>
        <View style={[styles.header, compact && styles.headerCompact]}>
          <Text numberOfLines={1} style={[styles.title, compact && styles.titleCompact]}>
            {model?.title || "Baseline Household Questionnaire"}
          </Text>
        </View>
        <View style={styles.body}>
          <Text style={styles.message}>{draftLookup.error || "Loading saved draft from this device..."}</Text>
          {draftLookup.error ? <>
            <Text style={styles.message}>Your saved answers remain on this device. Close and reopen this task to retry.</Text>
            <Pressable accessibilityLabel="Close questionnaire" onPress={onClose} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Close</Text>
            </Pressable>
          </> : null}
        </View>
      </View>
    );
  }

  async function openPreview({ final = false } = {}) {
    applyHhqVisitNo(model, taskContext);
    refreshHouseholdSurveyBehaviors(model, form);
    if (getHhqDwellingExclusion(model.data)?.outcome === 12 &&
      !model.getQuestionByName("hhq_competent_respondent_other_specify")?.validate()) {
      goToSurveySection(model, "page_01_identification");
      revealValidationError(model.getQuestionByName("hhq_competent_respondent_other_specify"));
      setView("form");
      setMessage("Complete the highlighted required fields before final review.");
      return;
    }
    if (!(await saveDraft({ silent: true }))) return;
    setPreviewSignature(JSON.stringify(model.data || {}));
    setFinalReview(final);
    setView("preview");
    setMessage(final ? "Review all entered data before final save." : "Previewing data entered so far.");
  }

  async function openMemberSummary() {
    if (hasDeclinedHouseholdConsent(model)) return;
    applyHhqVisitNo(model, taskContext);
    refreshHouseholdSurveyBehaviors(model, form);
    await saveDraft({ silent: true });
    setFinalReview(false);
    setView("member-summary");
    setMemberChecklistStep("a");
    setMessage(getNativeFormText(model, "bhq_confirm_roster_before_section_03", "Confirm the household roster before Section 03."));
  }

  function revealValidationError(question = getSurveyValidationQuestion(model)) {
    if (!question) return false;
    if (question.page?.name) goToSurveySection(model, question.page.name);
    if (question.page && model.currentPage !== question.page) return false;
    setView("form");
    setSectionDrawerOpen(false);
    setValidationFocusRequest((previous) => ({ question, sequence: (previous?.sequence || 0) + 1 }));
    setRevision((value) => value + 1);
    return true;
  }

  function validateSchedule() {
    applyHhqVisitNo(model, taskContext);
    refreshHouseholdSurveyBehaviors(model, form);
    const page = model.getPageByName(HOUSEHOLD_SCHEDULE_PAGE_NAME);
    const questions = (page?.getAllQuestions?.() || page?.questions || []).filter(
      (question) => question.isVisible !== false && question.getType?.() !== "html"
    );
    questions.forEach(validateNativeQuestionTree);
    refreshHouseholdSurveyBehaviors(model, form);
    return !questions.some(hasNativeValidationProblem);
  }

  async function confirmMemberSummary() {
    if (!validateSchedule()) {
      goToSurveySection(model, HOUSEHOLD_SCHEDULE_PAGE_NAME);
      setView("form");
      revealValidationError(getSurveyValidationQuestion(model, HOUSEHOLD_SCHEDULE_PAGE_NAME));
      setMessage(getNativeFormText(model, "bhq_complete_roster_fields", "Complete the highlighted household roster fields before confirming."));
      setRevision((value) => value + 1);
      return;
    }
    memberSummaryConfirmedRef.current = true;
    setMemberSummaryConfirmed(true);
    setValidationFocusRequest(null);
    goToSurveySection(model, HOUSEHOLD_CHARACTERISTICS_PAGE_NAME);
    setView("form");
    setMessage(getNativeFormText(model, "bhq_roster_confirmed", "Household roster confirmed."));
    setRevision((value) => value + 1);
    await saveDraft({ silent: true });
  }

  async function requestAdditionalHouseholdMember(reason) {
    const roster = model.getQuestionByName?.("hhq_household_members");
    if (roster) {
      roster.dynamicAddRequestToken = Date.now();
    }
    memberSummaryConfirmedRef.current = false;
    setMemberSummaryConfirmed(false);
    setMemberChecklistStep("a");
    goToSurveySection(model, HOUSEHOLD_SCHEDULE_PAGE_NAME);
    setView("form");
    setMessage(reason);
    setRevision((value) => value + 1);
    await saveDraft({ silent: true });
  }

  function continueToChecklistB() {
    setMemberChecklistStep("b");
    setMessage("");
  }

  async function handleSectionSelect(section) {
    if (!section.applicable) return;
    if (section.name === HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME) {
      await openMemberSummary();
      return;
    }
    if (section.name === COMPACT_PREVIEW_SECTION_NAME) {
      await openPreview();
      return;
    }
    if (
      section.name === HOUSEHOLD_CHARACTERISTICS_PAGE_NAME &&
      !memberSummaryConfirmedRef.current
    ) {
      await openMemberSummary();
      return;
    }
    const invalidQuestion = getSurveyValidationQuestion(model, section.name);
    if (section.hasErrors && invalidQuestion) {
      revealValidationError(invalidQuestion);
    } else {
      goToSurveySection(model, section.name);
    }
    setView("form");
    setMessage("");
    setFinalReview(false);
    setRevision((value) => value + 1);
    await saveDraft({ silent: true });
  }

  function closePreview() {
    setView("form");
    setMessage("");
    setFinalReview(false);
  }

  async function requestFinalReview() {
    applyHhqVisitNo(model, taskContext);
    refreshHouseholdSurveyBehaviors(model, form);
    const availabilityStop = isHhqAvailabilityStop(model);
    if (!availabilityStop && !hasDeclinedHouseholdConsent(model) && !memberSummaryConfirmedRef.current) {
      await openMemberSummary();
      return;
    }
    if (!model.validate()) {
      revealValidationError();
      setView("form");
      setMessage("Complete the highlighted required fields before final review.");
      setRevision((value) => value + 1);
      return;
    }
    await openPreview({ final: true });
  }

  async function submitFinal() {
    if (finalizedResponseRef.current || submissionSavingRef.current) return;
    if (previewSignature !== JSON.stringify(model.data || {})) {
      setMessage("Answers changed after preview. Generate the preview again.");
      setView("form");
      return;
    }
    submissionSavingRef.current = true;
    setSaving(true);
    try {
      if (!(await saveDraft({ silent: true, reason: "final-submit" }))) return;
      applyHhqVisitNo(model, taskContext);
      if (!model.validate()) {
        revealValidationError();
        setView("form");
        setMessage("Complete the highlighted required fields before final save.");
        return;
      }
      const availabilityStop = isHhqAvailabilityStop(model);
      const registryRecord = extractHouseholdRegistryFields(model.data);
      if (correctionContext) {
        const correctionInput = { responseId: correctionContext.responseId, payload: cloneSurveyData(model.data), userId: user?.user_id || user?.id || null };
        const preview = await previewBhqPostSubmitCorrection(correctionInput);
        if (preview.canApply === false) throw new Error(preview.warnings?.join(" ") || "This BHQ can no longer be edited.");
        const created = [...(preview.tasksToCreate || []), ...(preview.tasksToRestore || [])];
        const withdrawn = preview.tasksToWithdraw || [];
        const taskLabel = task => `${task.form_code || task.task_type || "Task"}${task.subject_name ? `: ${task.subject_name}` : ""}`;
        const summary = [
          `${formatNativeFormText(model, "bhq_edit_tasks_create", "{count} tasks to create or restore", { count: created.length })}${created.length ? `: ${created.map(taskLabel).join(", ")}` : ""}`,
          `${formatNativeFormText(model, "bhq_edit_tasks_withdraw", "{count} unfinished tasks to withdraw", { count: withdrawn.length })}${withdrawn.length ? `: ${withdrawn.map(taskLabel).join(", ")}` : ""}`,
          getNativeFormText(model, "bhq_edit_preserve_completed", "Completed forms and completed tasks will be preserved."),
          getNativeFormText(model, "form_edit_single_use", "After these corrections are saved successfully, this form cannot be edited again in the app. No draft will be saved."),
        ].join("\n");
        const confirmed = await new Promise(resolve => {
          showFormAlert(model, Alert.alert, getNativeFormText(model, "bhq_edit_review_title", "Review BHQ corrections"), summary, [
            { text: getNativeFormText(model, "cancel", "Cancel"), style: "cancel", onPress: () => resolve(false) },
            { text: getNativeFormText(model, "bhq_edit_save", "Save corrections"), onPress: () => resolve(true) },
          ], { cancelable: true, onDismiss: () => resolve(false) });
        });
        if (!confirmed) return;
        await saveBhqPostSubmitCorrection({ ...correctionInput, previewToken: preview.previewToken });
        dirtyRef.current = false;
        await waitForSubmissionAcknowledgement(Alert.alert, model);
        await onSaved?.(registryRecord);
        return;
      }
      const submission = await saveQuestionnaireSubmission({
        formCode: form.form_code,
        formVersion: form.version,
        payload: model.data,
        taskContext,
        deviceId: user?.device_id || "dev-device",
        userId: user?.user_id || user?.id || null,
      });
      finalizedResponseRef.current = submission.submission_id;
      dirtyRef.current = false;
      if (draftIdRef.current) {
        try {
          await markQuestionnaireDraftSubmitted({
            draftId: draftIdRef.current,
            submittedFormResponseId: submission.submission_id,
          });
        } catch (error) {
          // The response is saved; cleanup failure must not invite duplicate evidence.
          console.warn("Household saved; its recovery draft could not be marked submitted:", error);
        }
        onDraftSaved?.();
      }
      setMessage(availabilityStop ? getHhqAvailabilityStopMessage(model) : `Saved household ${registryRecord.household_id}`);
      await waitForSubmissionAcknowledgement(Alert.alert, model);
      await onSaved?.(registryRecord);
    } catch (error) {
      setMessage(`Could not save household: ${error.message}`);
      setView("form");
    } finally {
      submissionSavingRef.current = false;
      setSaving(false);
    }
  }

  function changeFormLocale(selectedLocale) {
    if (!QUESTIONNAIRE_LANGUAGES.some((language) => language.code === selectedLocale) ||
        selectedLocale === formLocaleRef.current) return;
    formLocaleRef.current = selectedLocale;
    model.locale = selectedLocale;
    applyQuestionnaireLanguageFromLocale(model, selectedLocale);
    answerSnapshotRef.current = mergeModelDataIntoDraftSnapshot(answerSnapshotRef.current, model.data || {}, model);
    setRenderAnswerData(cloneSurveyData(answerSnapshotRef.current));
    draftMutationVersionRef.current += 1;
    dirtyRef.current = true;
    setPreviewSignature("");
    setFormLocale(selectedLocale);
    onLocaleChange?.(selectedLocale);
  }

  if (languageState === "select") {
    return <FormLanguageSelection initialLocale={initialLocale} onClose={onClose} onStart={(selectedLocale) => {
      formLocaleRef.current = selectedLocale;
      model.locale = selectedLocale;
      applyQuestionnaireLanguageFromLocale(model, selectedLocale);
      setFormLocale(selectedLocale);
      setLanguageState("locked");
      onLocaleChange?.(selectedLocale);
    }} />;
  }

  const sections = buildSurveySections(model, {
    includeHouseholdMemberSummary: true,
    includeCompactPreview: true,
    currentSectionName:
      view === "member-summary"
        ? HOUSEHOLD_MEMBER_SUMMARY_SECTION_NAME
        : view === "preview"
          ? COMPACT_PREVIEW_SECTION_NAME
          : null,
    householdMemberSummaryConfirmed: memberSummaryConfirmed,
    compactPreviewConfirmed: !!previewSignature && previewSignature === JSON.stringify(model.data || {}),
  });
  const memberRows = view === "member-summary"
    ? buildHouseholdMemberSummaryRows(model.data || {}, form, locale)
    : [];
  const previewHouseholdId = view === "preview" && finalReview
    ? taskContext?.household_id || buildHouseholdIdFromHhqData(model.data || {})
    : null;

  function confirmFinalSubmission() {
    if (saving) return;
    requestFinalSubmissionConfirmation({
      showAlert: Alert.alert,
      survey: model,
      onConfirm: submitFinal,
    });
  }

  async function closeForm() {
    if (dirtyRef.current && !(await saveDraft({ silent: true }))) return;
    onClose?.();
  }

  return (
    <View style={styles.window}>
      <View style={[styles.header, compact && styles.headerCompact]}>
        <Pressable
          accessibilityLabel="Open sections"
          onPress={() => setSectionDrawerOpen(true)}
          style={styles.headerIconButton}
        >
          <MaterialCommunityIcons color="#344054" name="format-list-bulleted-square" size={23} />
        </Pressable>
        <Text numberOfLines={1} style={[styles.title, compact && styles.titleCompact]}>
          {model?.title || "Baseline Household Questionnaire"}
        </Text>
        <RendererLanguageSwitcher iconOnly locale={locale} onChange={changeFormLocale} />
        <Pressable accessibilityLabel="Close questionnaire" onPress={closeForm} style={styles.headerIconButton}>
          <MaterialCommunityIcons color="#d92d20" name="close-circle" size={25} />
        </Pressable>
      </View>
      {draftLookup.draft?.completion_state?.bhq_admin_revision ? (
        <Text style={styles.message} accessibilityRole="alert">
          {getNativeFormText(model, "bhq_draft_corrected", "Your data manager or scientist corrected this BHQ draft. Review the corrected answers, then continue from your saved section.")}
          {draftLookup.draft.completion_state.bhq_admin_conflicts?.length > 0 ? `\n${getNativeFormText(model, "bhq_draft_correction_conflict", "Some offline answers differed from the verified corrections. The corrected answers are shown; the differing values are preserved for your data manager to review.")}` : ""}
        </Text>
      ) : null}
      <View style={styles.body}>
        {view === "form" ? (
          <NativeSurveyRenderer
            locale={locale}
            validationFocusRequest={validationFocusRequest}
            answerData={rendererAnswerData}
            model={model}
            notice={message}
            pageIntro={
              model.currentPage?.name === HOUSEHOLD_CHARACTERISTICS_PAGE_NAME
                ? getNativeFormText(model, "household_characteristics_intro", HOUSEHOLD_CHARACTERISTICS_INTRO)
                : ""
            }
            onPreviewRequested={() => openPreview()}
            onScrollOffsetChange={onScrollOffsetChange}
            sections={sections}
            sectionDrawerOpen={sectionDrawerOpen}
            onSectionDrawerOpenChange={setSectionDrawerOpen}
            onSectionSelect={handleSectionSelect}
            onCompleteRequested={requestFinalReview}
            onNextRequested={(activeModel, currentPage) => {
              if (
                currentPage?.name === HOUSEHOLD_SCHEDULE_PAGE_NAME &&
                !memberSummaryConfirmedRef.current
              ) {
                setFinalReview(false);
                setView("member-summary");
                setMemberChecklistStep("a");
                setMessage(getNativeFormText(model, "bhq_confirm_roster_before_section_03", "Confirm the household roster before Section 03."));
                return true;
              }
              return false;
            }}
            onSaveDraft={correctionContext ? undefined : saveDraft}
          />
        ) : (
          <>
            {message ? <Text style={styles.message}>{message}</Text> : null}
            <SectionNavigator
              model={model}
              drawerOpen={sectionDrawerOpen}
              onDrawerOpenChange={setSectionDrawerOpen}
              onSelect={handleSectionSelect}
              sections={sections}
              showCompactTrigger={false}
            />
            {view === "member-summary" ? (
              <ScrollView
                style={styles.memberSummaryScroll}
                contentContainerStyle={styles.memberSummaryContent}
                keyboardShouldPersistTaps="handled"
              >
                <DisplayRenderer
                  title={getNativeFormText(model, "bhq_member_summary_heading", "02B-Household Member Summary")}
                  subtitle={formatNativeFormText(model, memberRows.length === 1 ? "bhq_member_summary_one" : "bhq_member_summary_many", memberRows.length === 1 ? "{count} member added. Confirm name, age, and sex before check listing." : "{count} members added. Confirm name, age, and sex before check listing.", { count: memberRows.length })}
                  rows={memberRows}
                  columns={[
                    { key: "sr", title: getNativeFormText(model, "bhq_summary_count", "Count"), width: 54 },
                    { key: "memberName", title: getNativeFormText(model, "bhq_summary_name", "Name"), width: 110 },
                    { key: "age", title: getNativeFormText(model, "bhq_summary_age", "Age"), width: 42 },
                    { key: "sex", title: getNativeFormText(model, "bhq_summary_sex", "Sex"), width: 70 },
                  ]}
                />
                {memberRows.length ? (
                  <View style={styles.checkListingCard}>
                    <Text style={styles.checkListingCode}>{getNativeFormText(model, "bhq_check_listing_heading", "CHECK LISTING")}</Text>
                    <Text style={styles.checkListingTitle}>
                      {getNativeFormText(model, "bhq_check_listing_intro", "Just to make sure that I have a complete household listing.")}
                    </Text>
                    {memberChecklistStep === "a" ? (
                      <>
                        <Text style={styles.checkListingQuestion}>
                          {getNativeFormText(model, "bhq_check_listing_a", "A) Are there any other persons such as small children or infants that we have not listed?")}
                        </Text>
                        <View style={styles.checkListingActions}>
                          <Pressable
                            onPress={() => requestAdditionalHouseholdMember(getNativeFormText(model, "bhq_add_missing_child", "Add the missing small child or infant, then review the listing again."))}
                            style={styles.secondaryButton}
                          >
                            <Text style={styles.secondaryButtonText}>{getNativeFormText(model, "bhq_yes_add_member", "Yes, add member")}</Text>
                          </Pressable>
                          <Pressable onPress={continueToChecklistB} style={styles.primaryButton}>
                            <Text style={styles.primaryButtonText}>{getNativeFormText(model, "bhq_no", "No")}</Text>
                          </Pressable>
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={styles.checkListingQuestion}>
                          {getNativeFormText(model, "bhq_check_listing_b", "B) Are there other people who may not be members of your family such as domestic servants, lodgers or friends who usually live here?")}
                        </Text>
                        <View style={styles.checkListingActions}>
                          <Pressable
                            onPress={() => requestAdditionalHouseholdMember(getNativeFormText(model, "bhq_add_other_resident", "Add the other usual resident, then review the listing again."))}
                            style={styles.secondaryButton}
                          >
                            <Text style={styles.secondaryButtonText}>{getNativeFormText(model, "bhq_yes_add_member", "Yes, add member")}</Text>
                          </Pressable>
                          <Pressable onPress={confirmMemberSummary} style={styles.primaryButton}>
                            <Text style={styles.primaryButtonText}>{getNativeFormText(model, "bhq_no_go_section_3", "No, go to Section 3")}</Text>
                          </Pressable>
                        </View>
                      </>
                    )}
                  </View>
                ) : (
                  <View style={styles.checkListingCard}>
                    <Text style={styles.checkListingTitle}>{getNativeFormText(model, "bhq_add_member_required", "Add at least one household member before continuing.")}</Text>
                  </View>
                )}
                <View style={styles.footerActions}>
                  <Pressable onPress={() => { goToSurveySection(model, HOUSEHOLD_SCHEDULE_PAGE_NAME); setView("form"); }} style={styles.secondaryButton}>
                    <Text style={styles.secondaryButtonText}>{getNativeFormText(model, "bhq_edit_roster", "Edit roster")}</Text>
                  </Pressable>
                </View>
              </ScrollView>
            ) : (
              <View style={styles.specialView}>
                {finalReview && previewHouseholdId ? (
                  <View style={styles.reviewHouseholdBanner}>
                    <Text style={styles.reviewHouseholdLabel}>Household ID</Text>
                    <Text style={styles.reviewHouseholdValue}>{previewHouseholdId}</Text>
                  </View>
                ) : null}
                <PreviewRenderer locale={locale} model={model} />
                <View style={styles.footerActions}>
                  <Pressable onPress={closePreview} style={styles.secondaryButton}>
                    <Text style={styles.secondaryButtonText}>Edit form</Text>
                  </Pressable>
                  {finalReview ? (
                    <Pressable disabled={saving} onPress={confirmFinalSubmission} style={[styles.primaryButton, saving && styles.disabled]}>
                      <Text style={styles.primaryButtonText}>{saving ? "Saving..." : "Confirm & Save"}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: "#eef2f5" },
  header: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#d8dee4", backgroundColor: "#ffffff" },
  headerCompact: { minHeight: 56, paddingVertical: 6 },
  headerIconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: "#ffffff" },
  title: { flex: 1, color: "#18202a", fontSize: 18, fontWeight: "800", textAlign: "center" },
  titleCompact: { fontSize: 15 },
  body: { flex: 1, position: "relative", gap: 10, padding: 12 },
  message: { padding: 9, borderRadius: 7, color: "#1f4d7a", backgroundColor: "#eef6ff", fontSize: 13, fontWeight: "700" },
  specialView: { flex: 1, gap: 10, minHeight: 0 },
  memberSummaryScroll: { flex: 1, minHeight: 0 },
  memberSummaryContent: { gap: 10, paddingBottom: 16 },
  reviewHouseholdBanner: { gap: 2, padding: 12, borderWidth: 1, borderColor: "#b9d6f2", borderRadius: 8, backgroundColor: "#f4f9ff" },
  reviewHouseholdLabel: { color: "#475467", fontSize: 12, fontWeight: "800", textTransform: "uppercase" },
  reviewHouseholdValue: { color: "#18202a", fontSize: 20, fontWeight: "800" },
  footerActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10, paddingTop: 8 },
  checkListingCard: { gap: 10, padding: 12, borderWidth: 1, borderColor: "#c7d7ea", borderRadius: 8, backgroundColor: "#ffffff" },
  checkListingCode: { color: "#1f4d7a", fontSize: 12, fontWeight: "900", letterSpacing: 0, textTransform: "uppercase" },
  checkListingTitle: { color: "#18202a", fontSize: 15, fontWeight: "800" },
  checkListingQuestion: { color: "#344054", fontSize: 14, fontWeight: "700", lineHeight: 20 },
  checkListingActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  primaryButton: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, borderRadius: 8, backgroundColor: "#1f6feb" },
  primaryButtonText: { color: "#ffffff", fontWeight: "800" },
  secondaryButton: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderWidth: 1, borderColor: "#d0d5dd", borderRadius: 8, backgroundColor: "#ffffff" },
  secondaryButtonText: { color: "#18202a", fontWeight: "700" },
  disabled: { opacity: 0.5 },
});
