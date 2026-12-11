import { getNativeFormText, formatNativeFormText, NATIVE_QUESTION_TITLE_KEYS } from "../../lib/nativeFormText.js";
import { normalizePffFirstUltrasoundReports } from "../../modules/attachments/pefUltrasoundReports.js";
/**
 * Centralizes native renderer selection, localized Survey Core metadata, values, and previews.
 */
const NATIVE_SURVEY_TYPES = new Set([
  "checkbox",
  "file",
  "html",
  "multipletext",
  "paneldynamic",
  "radiogroup",
  "text",
]);
export const WQ_PREGNANCY_BABY_NAME_FIELD = "pregnancy_02_reproduction_what_name_was_given_to_the_baby";
const WQ_PREGNANCY_BABY_SEX_FIELD = "pregnancy_02_reproduction_is_name_a_boy_or_a_girl";
const WQ_PREGNANCY_SIGN_OF_LIFE_FIELD =
  "pregnancy_02_reproduction_did_the_baby_cry_move_or_breathe";
export const WQ_PREGNANCY_DURATION_FIELD =
  "pregnancy_02_reproduction_how_long_did_this_pregnancy_last_in_weeks";
const WQ_PREGNANCY_OUTCOME_DATE_FIELD =
  "pregnancy_02_reproduction_check_16_and_17_type_of_pregnancy_outcome";
const WQ_PREGNANCY_CHILD_AGE_FIELD =
  "pregnancy_02_reproduction_if_born_alive_and_still_living_if_18_i_1_b";
const WQ_PREGNANCY_DEATH_AGE_FIELD =
  "pregnancy_02_reproduction_if_born_alive_and_now_dead_if_19_i_1_boy_h";
export const WQ_PREGNANCY_PLURALITY_FIELD =
  "pregnancy_02_reproduction_if_i_1_think_back_to_your_first_pregnancy";
export const WQ_PREGNANCY_OUTCOME_FIELD =
  "pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor";
export const WQ_MULTIPLE_BIRTH_INDEX_FIELD =
  "pregnancy_02_reproduction_multiple_birth_index";
export const WQ_MULTIPLE_BIRTH_COUNT_FIELD =
  "pregnancy_02_reproduction_multiple_birth_count";
export const WQ_PREGNANCY_GROUP_FIELD =
  "pregnancy_02_reproduction_pregnancy_group_index";
export const WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD = "wq_born_alive_child_followups";
export const WQ_REPRODUCTION_COMPARISON_FIELD = "wq_reproduction_comparison_table";
export const WQ_FOLLOWUP_PREGNANCY_INDEX_FIELD = "wq_followup_pregnancy_index";
export const WQ_FOLLOWUP_CHILD_INDEX_FIELD = "wq_followup_child_index";
export const WQ_FOLLOWUP_COMPLETED_FIELD = "wq_followup_completed";
export const WQ_PREGNANCY_ROW_ID_FIELD = "wq_pregnancy_row_id";
const NATIVE_INTERNAL_PANEL_FIELDS = new Set([
  WQ_PREGNANCY_ROW_ID_FIELD,
  WQ_PREGNANCY_GROUP_FIELD,
  WQ_MULTIPLE_BIRTH_INDEX_FIELD,
  WQ_MULTIPLE_BIRTH_COUNT_FIELD,
  WQ_FOLLOWUP_PREGNANCY_INDEX_FIELD,
  WQ_FOLLOWUP_CHILD_INDEX_FIELD,
  WQ_FOLLOWUP_COMPLETED_FIELD,
]);
export const WQ_PREGNANCY_HISTORY_PANEL_FIELD = "wq_pregnancy_history";
export const WQ_OTHER_PREGNANCIES_FIELD =
  "pregnancy_02_reproduction_if_row_i_1_were_there_any_other_pregnancie";
export const WQ_PREGNANCY_FOLLOW_UP_FIELD =
  "wq_02_reproduction_have_you_had_any_pregnancies_that_ended_si";
export const WQ_PREGNANCY_HISTORY_CONFIRMATION_FIELD =
  "wq_02_reproduction_read_the_list_of_pregnancy_outcomes_in_ord";
export const WQ_LMP_TIMING_FIELD =
  "wq_02_reproduction_when_did_your_last_menstrual_period_start";
export const WQ_PREGNANCY_OUTCOME_REVIEW_FIELD =
  "pregnancy_02_reproduction_check_16_17_and_21_if_16_i_1_or_17_i_1_the";
const WQ_SECTION_4_MARITAL_STATUS_CHECK_FIELD =
  "wq_04_husband_s_backgroun_check_answer_to_marital_status_on_01_respo";
const WQ_SECTION_4_HUSBAND_OCCUPATION_FIELD =
  "wq_04_husband_s_backgroun_if_1_1_currently_married_what_is_your_last";
const WQ_CURRENT_HOUSEHOLD_LOCALITY_FIELD = "wq_village_study_site";
const WQ_CURRENT_LOCALITY_DURATION_FIELD =
  "wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously";
const WQ_PROGRESSIVE_DOB_FIELD =
  "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born";

export function isNativeInternalPanelField(name) {
  return NATIVE_INTERNAL_PANEL_FIELDS.has(String(name || ""));
}

export function getPanelCommitLabel(question, panel, editorMode, isWqPregnancyHistory) {
  if (isWqPregnancyHistory) {
    const { count, index } = getWqMultipleBirthRow(panel);
    if (editorMode !== "add") return formatNativeFormText(question.survey, "update_child_childnumber", "Update child {childNumber}", { childNumber: index }, question?.survey?.locale);
    return index < count ? formatNativeFormText(question.survey, "add_child_childnumber", "Add child {childNumber}", { childNumber: index }, question?.survey?.locale) : question?.addPanelText || getNativeFormText(question.survey, "add_pregnancy_outcome", "Add pregnancy outcome", question?.survey?.locale);
  }
  return editorMode === "add" ? question?.addPanelText || getNativeFormText(question.survey, "add_entry", "Add entry", question?.survey?.locale) : getNativeFormText(question.survey, "update_entry", "Update entry", question?.survey?.locale);
}

export function appendDynamicPanel(question) {
  const panel = question?.addPanel?.(-1);
  const panels = question?.panels || [];
  return {
    panel: panel || null,
    index: panel ? panels.indexOf(panel) : -1,
  };
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function stripSurveyHtml(value) {
  return decodeHtmlEntities(
    String(value || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function localizedText(localizable, fallback = "", locale = "default") {
  const activeLocale = locale && locale !== "default" ? String(locale) : "default";
  const localized =
    activeLocale !== "default" && typeof localizable?.getLocaleText === "function"
      ? localizable.getLocaleText(activeLocale)
      : "";
  const defaultText =
    typeof localizable?.getLocaleText === "function"
      ? localizable.getLocaleText("default")
      : "";
  const rendered =
    localized ||
    (activeLocale === "default" ? (localizable?.renderedHtml ?? localizable?.text) : "") ||
    defaultText ||
    localizable?.text ||
    fallback;
  return stripSurveyHtml(rendered || fallback);
}

function getQuestionValueForInterpolation(question, fieldName) {
  const panelValue = question?.parent?.getQuestionByName?.(fieldName)?.value;
  if (panelValue !== undefined && panelValue !== null && panelValue !== "") return panelValue;
  const surveyValue = question?.survey?.getValue?.(fieldName);
  if (surveyValue !== undefined && surveyValue !== null && surveyValue !== "") return surveyValue;
  const pregnancyRows = question?.survey?.getValue?.(WQ_PREGNANCY_HISTORY_PANEL_FIELD);
  if (Array.isArray(pregnancyRows)) {
    for (let index = pregnancyRows.length - 1; index >= 0; index -= 1) {
      const value = pregnancyRows[index]?.[fieldName];
      if (value !== undefined && value !== null && value !== "") return value;
    }
  }
  return undefined;
}

function interpolateSurveyValues(text, question) {
  if (!text) return text;
  let rendered = String(text);
  if (question?.survey && rendered.includes("{")) {
    rendered = rendered.replace(/\{(panel\.)?([A-Za-z0-9_]+)\}/g, (match, panelPrefix, fieldName) => {
      if (panelPrefix) {
        const value = question?.parent?.getQuestionByName?.(fieldName)?.value;
        return value === undefined || value === null ? match : String(value);
      }
      const value = getQuestionValueForInterpolation(question, fieldName);
      if (value === undefined) return match;
      return String(value);
    });
  }
  if (rendered.includes("(NAME")) {
    const value = getQuestionValueForInterpolation(question, WQ_PREGNANCY_BABY_NAME_FIELD);
    if (value !== undefined && value !== null && value !== "") {
      rendered = rendered.replace(/\(NAME(?: in 18_i)?\)/g, String(value));
    }
  }
  return rendered;
}

function defaultChoiceText(choice) {
  const text = choice?.text;
  if (typeof text === "string") return text;
  if (text && typeof text === "object") {
    return text.default || text.en || text.english || "";
  }
  return "";
}

export function getNativePanelRowNumber(question) {
  const explicitRow = Number(question?.__nativePanelRowNumber);
  if (Number.isFinite(explicitRow) && explicitRow > 0) return explicitRow;

  const panel = question?.parent;
  const possibleOwners = [
    panel?.parentQuestion,
    panel?.parent,
    panel?.parentElement,
    panel?.panelDynamic,
    question?.parentQuestion,
  ];
  for (const owner of possibleOwners) {
    const panels = Array.isArray(owner?.panels) ? owner.panels : [];
    const index = panels.indexOf(panel);
    if (index >= 0) return index + 1;
  }
  return null;
}

function normalizeHhqIdPart(value, width = 0) {
  const text = String(value ?? "").trim();
  return width ? text.padStart(width, "0") : text;
}

function getHhqHouseholdId(question) {
  const survey = question?.survey;
  const calculatedId = String(survey?.getValue?.("hhq_household_id") ?? "").trim();
  if (calculatedId) return calculatedId;

  const siteId = normalizeHhqIdPart(survey?.getValue?.("hhq_site_id"));
  const localityCode = normalizeHhqIdPart(survey?.getValue?.("hhq_locality_code"), 2);
  const structureMapId = normalizeHhqIdPart(survey?.getValue?.("hhq_structure_map_id")).toUpperCase();
  const householdNumber = normalizeHhqIdPart(survey?.getValue?.("hhq_household_number"), 2);
  if (!siteId || !localityCode || !structureMapId || !householdNumber) return "";
  return [siteId, localityCode, structureMapId, householdNumber].join("-");
}

/** Always derives HHQ member identity displays from the current panel row. */
export function getNativeQuestionDisplayValue(question, answerData) {
  const rowNumber = getNativePanelRowNumber(question);
  if (rowNumber && question?.name === "member_line_number") {
    return normalizeHhqIdPart(rowNumber, 2);
  }
  if (rowNumber && question?.name === "member_individual_id") {
    const householdId = getHhqHouseholdId(question);
    return householdId ? `${householdId}-${normalizeHhqIdPart(rowNumber, 2)}` : "";
  }
  return getNativeQuestionValue(question, answerData);
}

function sourcePrefixFromTitle(title) {
  return (String(title).match(/^\s*[\dA-Za-z_]+[.)]\s*/i) || [""])[0];
}

function pregnancyOutcomePrompt(question) {
  const birthResult = Number(
    getQuestionValueForInterpolation(question, WQ_PREGNANCY_OUTCOME_FIELD)
  );
  const signOfLife = Number(
    getQuestionValueForInterpolation(question, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD)
  );
  if (birthResult === 1 || signOfLife === 1) return "Born alive";
  if (birthResult === 2 && signOfLife === 2) return "Born dead";
  if (birthResult === 3) return "Miscarriage";
  if (birthResult === 4) return "Abortion";
  return "";
}

function childName(question, locale) {
  return String(
    getQuestionValueForInterpolation(question, WQ_PREGNANCY_BABY_NAME_FIELD) || getNativeFormText(question?.survey, "bwq_child_fallback", "the child", locale)
  );
}

function renderNativeTitleContext(text, question, locale) {
  const sex = Number(getQuestionValueForInterpolation(question, WQ_PREGNANCY_BABY_SEX_FIELD));
  const locality = String(getQuestionValueForInterpolation(question, WQ_CURRENT_HOUSEHOLD_LOCALITY_FIELD) || "").trim().split(/\s+\/\s+/)[0];
  const values = {
    localityName: locality || "the locality of the current household",
    childName: childName(question, locale),
    pronoun: getNativeFormText(question?.survey, sex === 1 ? "bwq_child_pronoun_male" : sex === 2 ? "bwq_child_pronoun_female" : "bwq_child_pronoun_unknown", sex === 1 ? "he" : sex === 2 ? "she" : "they", locale),
    possessive: getNativeFormText(question?.survey, sex === 1 ? "bwq_child_possessive_male" : sex === 2 ? "bwq_child_possessive_female" : "bwq_child_possessive_unknown", sex === 1 ? "his" : sex === 2 ? "her" : "their", locale),
  };
  return interpolateSurveyValues(text, question).replace(/\{(localityName|childName|pronoun|possessive)\}/g,
    (_token, name) => String(values[name]));
}

export function getNativeQuestionTitle(question, locale = "default") {
  const translationLocale = locale === "default" ? "en" : locale;
  const nativeTitleTranslated =
    (NATIVE_QUESTION_TITLE_KEYS[question?.name] || []).some((key) => {
      const text = question?.survey?.nativeText?.[key]?.[translationLocale];
      return typeof text === "string" && text.trim();
    });
  const hasTranslatedTitle = (translationLocale !== "en" || question?.survey?.nativeEnglishQuestionTitles?.includes(question?.name)) &&
    question?.locTitle?.getLocales?.().includes(translationLocale) && question.locTitle.getLocaleText(translationLocale)?.trim();
  if (!nativeTitleTranslated && hasTranslatedTitle) {
    return renderNativeTitleContext(question.locTitle.getLocaleText(translationLocale), question, locale);
  }
  if (question?.name === WQ_CURRENT_LOCALITY_DURATION_FIELD) {
    const originalTitle = localizedText(question?.locTitle, question?.title || "", locale);
    const localityAndSite = String(
      getQuestionValueForInterpolation(question, WQ_CURRENT_HOUSEHOLD_LOCALITY_FIELD) || ""
    ).trim();
    const localityName = localityAndSite.split(/\s+\/\s+/)[0]?.trim();
    const displayedLocality = localityName || "the locality of the current household";
    return (
      sourcePrefixFromTitle(originalTitle) + formatNativeFormText(question.survey, "bwq_locality_duration", "How long have you been living continuously in {localityName}?\nIf less than one year, record 00 years", { localityName: displayedLocality }, locale)
    );
  }
  if (question?.name === WQ_PROGRESSIVE_DOB_FIELD) {
    const originalTitle = localizedText(question?.locTitle, question?.title || "", locale);
    return sourcePrefixFromTitle(originalTitle) + formatNativeFormText(question.survey, "bwq_dob", "What is your date of birth?", {}, locale);
  }
  if (question?.name === WQ_PREGNANCY_OUTCOME_REVIEW_FIELD) {
    const originalTitle = localizedText(question?.locTitle, question?.title || "", locale);
    return (sourcePrefixFromTitle(originalTitle) || "23_i. ") + formatNativeFormText(question.survey, "bwq_pregnancy_outcome_review", "PREGNANCY OUTCOME", {}, locale);
  }
  if (question?.name === WQ_PREGNANCY_OUTCOME_DATE_FIELD) {
    const originalTitle = interpolateSurveyValues(
      localizedText(question?.locTitle, question?.title || "", locale),
      question
    );
    const outcome = pregnancyOutcomePrompt(question);
    if (outcome) {
      const datePrompt =
        outcome === "Born alive"
          ? formatNativeFormText(question.survey, "bwq_baby_birth_date", "On what day, month, and year was {childName} born?", { childName: childName(question, locale) }, locale)
          : formatNativeFormText(question.survey, "bwq_pregnancy_end_date", "On what day, month, and year did this pregnancy end?", {}, locale);
      if (outcome === "Born alive") {
        return `${sourcePrefixFromTitle(originalTitle)}${datePrompt}`;
      }
      return `${sourcePrefixFromTitle(originalTitle)}${getNativeFormText(question.survey, outcome.toLowerCase().replace(/ /g, "_"), outcome, locale)}\n${datePrompt}`;
    }
  }
  if (
    question?.name === WQ_PREGNANCY_CHILD_AGE_FIELD ||
    question?.name === WQ_PREGNANCY_DEATH_AGE_FIELD
  ) {
    const originalTitle = interpolateSurveyValues(
      localizedText(question?.locTitle, question?.title || "", locale),
      question
    );
    const sex = Number(getQuestionValueForInterpolation(question, WQ_PREGNANCY_BABY_SEX_FIELD));
    if (sex === 1 || sex === 2) {
      const pronoun = getNativeFormText(question.survey, sex === 1 ? "bwq_child_pronoun_male" : "bwq_child_pronoun_female", sex === 1 ? "he" : "she", locale);
      const possessive = getNativeFormText(question.survey, sex === 1 ? "bwq_child_possessive_male" : "bwq_child_possessive_female", sex === 1 ? "his" : "her", locale);
      const wording =
        question.name === WQ_PREGNANCY_CHILD_AGE_FIELD
          ? formatNativeFormText(question.survey, "bwq_child_last_birthday", "How old was {childName} at {possessive} last birthday?", { childName: childName(question, locale), possessive }, locale)
          : formatNativeFormText(question.survey, "bwq_child_death_age", "How old was {childName} when {pronoun} died?", { childName: childName(question, locale), pronoun }, locale);
      return sourcePrefixFromTitle(originalTitle) + wording;
    }
  }
  if (question?.name === WQ_PREGNANCY_PLURALITY_FIELD) {
    const rowNumber = getNativePanelRowNumber(question);
    if (rowNumber) {
      const originalTitle = interpolateSurveyValues(
        localizedText(question?.locTitle, question?.title || "", locale),
        question
      );
      const title =
        rowNumber === 1
          ? formatNativeFormText(question.survey, "bwq_first_pregnancy_type", "Think back to your first pregnancy. Was that a single pregnancy, twins, or triplets?", {}, locale)
          : formatNativeFormText(question.survey, "bwq_next_pregnancy_type", "Think back to your next pregnancy. Was that a single pregnancy, twins, or triplets?", {}, locale);
      return sourcePrefixFromTitle(originalTitle) + title;
    }
  }
  if (question?.name === WQ_PREGNANCY_OUTCOME_FIELD) {
    const originalTitle = interpolateSurveyValues(
      localizedText(question?.locTitle, question?.title || "", locale),
      question
    );
    const multipleBirth = getWqMultipleBirthRow(question?.parent);
    const title =
      multipleBirth.count <= 1
        ? formatNativeFormText(question.survey, "bwq_singleton_outcome", "Was the baby born alive, born dead, or did you have a miscarriage or abortion?", {}, locale)
        : multipleBirth.index === 1
          ? formatNativeFormText(question.survey, "bwq_first_baby_outcome", "Was the first baby in this pregnancy born alive or born dead?", {}, locale)
          : formatNativeFormText(question.survey, "bwq_next_baby_outcome", "Was the next baby in this pregnancy born alive or born dead?", {}, locale);
    return sourcePrefixFromTitle(originalTitle) + title;
  }
  if (question?.name === WQ_SECTION_4_HUSBAND_OCCUPATION_FIELD) {
    const maritalStatus = String(
      getQuestionValueForInterpolation(question, WQ_SECTION_4_MARITAL_STATUS_CHECK_FIELD) ?? ""
    );
    if (maritalStatus === "1" || maritalStatus === "3") {
      // prepareSurveyJson prefixes titles with the source code ("5. ");
      // keep that number on the marital-status-aware wording.
      const originalTitle = interpolateSurveyValues(
        localizedText(question?.locTitle, question?.title || "", locale),
        question
      );
      const occupationTitle =
        maritalStatus === "1"
          ? formatNativeFormText(question.survey, "bwq_husband_occupation_present", "What is your (last) husband's occupation? That is, what kind of work does he mainly do?", {}, locale)
          : formatNativeFormText(question.survey, "bwq_husband_occupation_past", "What was your (last) husband's occupation. That is, what kind of work did he mainly do?", {}, locale);
      return sourcePrefixFromTitle(originalTitle) + occupationTitle;
    }
  }
  const fallbackKey = `title_fallback_${question?.name}`;
  const originalTitle = question?.survey?.nativeText?.[fallbackKey];
  const title = originalTitle && !hasTranslatedTitle
    ? getNativeFormText(question.survey, fallbackKey, typeof originalTitle === "string" ? originalTitle : originalTitle.default, locale)
    : localizedText(question?.locTitle, question?.title || question?.name || "", locale);
  return renderNativeTitleContext(title, question, locale);
}

export function getNativeQuestionDescription(question, locale = "default") {
  return localizedText(question?.locDescription, question?.description || "", locale);
}

export function getNativeQuestionErrors(question) {
  if (!Array.isArray(question?.errors)) return [];
  return question.errors
    .map((error) => {
      if (typeof error === "string") return error;
      if (typeof error?.getText === "function") return error.getText();
      return error?.text || String(error || "");
    })
    .filter(Boolean);
}

export function getNativeQuestionChoices(question, locale = "default") {
  const choices =
    question?.visibleChoices ||
    question?.choices ||
    question?.jsonObj?.choices ||
    question?.survey?.nativeQuestionChoices?.[question?.name] ||
    (question?.name === "member_highest_grade_completed"
      ? [
          { value: 0, text: "Less than one year completed" },
          { value: 98, text: "Don't know" },
        ]
      : null) ||
    [];
  return choices.map((choice) => {
    const defaultText = defaultChoiceText(choice);
    const directAnswer = choice.directAnswer ? ` — ${choice.directAnswer}` : "";
    return {
      value: choice.value,
      text: `${localizedText(choice.locText, (typeof choice.text === "object" ? choice.text?.[locale === "default" ? "en" : locale] : "") || defaultText || String(choice.value ?? ""), locale) || defaultText || String(choice.value ?? "")}${directAnswer}`,
      disabled: choice.disabled === true,
    };
  });
}

function numericPanelValue(panel, fieldName) {
  const value = Number(panel?.getQuestionByName?.(fieldName)?.value);
  return Number.isFinite(value) ? value : 0;
}

export function getWqMultipleBirthRow(panel) {
  const plurality = Math.min(
    5,
    Math.max(1, numericPanelValue(panel, WQ_PREGNANCY_PLURALITY_FIELD) || 1)
  );
  const storedIndex = Math.max(1, numericPanelValue(panel, WQ_MULTIPLE_BIRTH_INDEX_FIELD) || 1);
  const storedCount = numericPanelValue(panel, WQ_MULTIPLE_BIRTH_COUNT_FIELD);
  const count = Math.min(5, Math.max(1, storedIndex === 1 ? plurality : storedCount || plurality));
  const index = Math.min(count, storedIndex);
  return { count, index, plurality };
}

export function getWqPregnancyChildSummary(panel, survey = panel?.survey) {
  const nameQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_BABY_NAME_FIELD);
  const sexQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_BABY_SEX_FIELD);
  const birthResultQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_OUTCOME_FIELD);
  const signOfLifeQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_SIGN_OF_LIFE_FIELD);
  const durationQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_DURATION_FIELD);
  const outcomeDateQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_OUTCOME_DATE_FIELD);
  const name = String(nameQuestion?.value ?? "").trim();
  const sex = String(displayValue(sexQuestion) ?? "").trim();
  const birthResult = Number(birthResultQuestion?.value);
  const signOfLife = Number(signOfLifeQuestion?.value);
  const outcomeCode = birthResult === 1 || signOfLife === 1
    ? 1
    : birthResult;
  const bornStatus = {
    1: getNativeFormText(survey, "born_alive", "Born Alive", survey?.locale),
    2: getNativeFormText(survey, "born_dead", "Born Dead", survey?.locale),
    3: getNativeFormText(survey, "miscarriage", "Miscarriage", survey?.locale),
    4: getNativeFormText(survey, "abortion", "Abortion", survey?.locale),
  }[outcomeCode] || "-";
  const duration = durationQuestion?.value;
  const numericDuration = (value) => {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? numericValue : null;
  };
  const durationWeeks = numericDuration(duration?.weeks);
  const durationMonths = numericDuration(duration?.months);
  const outcomeYear = String(outcomeDateQuestion?.value?.year ?? "").trim();
  const hasDuration = durationWeeks !== null || durationMonths !== null;
  const calculatedOutcomeCode = birthResult === 1 || signOfLife === 1
    ? 1
    : birthResult === 4
      ? 4
      : (birthResult === 2 || birthResult === 3) && hasDuration
        ? ((durationMonths !== null && durationMonths >= 7) ||
          (durationWeeks !== null && durationWeeks >= 28) ? 2 : 3)
        : null;
  return {
    bornStatus,
    name: name || "-",
    outcome: {
      1: getNativeFormText(survey, "born_alive", "Born Alive", survey?.locale),
      2: getNativeFormText(survey, "born_dead", "Born Dead", survey?.locale),
      3: getNativeFormText(survey, "miscarriage", "Miscarriage", survey?.locale),
      4: getNativeFormText(survey, "abortion", "Abortion", survey?.locale),
    }[calculatedOutcomeCode] || "-",
    outcomeYear: outcomeYear || "-",
    pregnancyLasts: getWqPregnancyDurationSummary(duration, survey),
    sex: sex || "-",
  };
}

export function getWqPregnancyDurationSummary(duration, survey) {
  const weeks = String(duration?.weeks ?? "").trim();
  const months = String(duration?.months ?? "").trim();
  if (weeks && weeks !== "00") return formatNativeFormText(survey, "count_weeks", "{count} weeks", { count: weeks }, survey?.locale);
  if (months && months !== "00") return formatNativeFormText(survey, "count_months", "{count} months", { count: months }, survey?.locale);
  if (weeks) return formatNativeFormText(survey, "count_weeks", "{count} weeks", { count: weeks }, survey?.locale);
  if (months) return formatNativeFormText(survey, "count_months", "{count} months", { count: months }, survey?.locale);
  return "-";
}

export function groupWqPregnancyHistoryPanels(panels = []) {
  const groups = [];
  let inferredGroupIndex = 0;

  panels.forEach((panel, panelIndex) => {
    const multipleBirth = getWqMultipleBirthRow(panel);
    const storedGroupIndex = numericPanelValue(panel, WQ_PREGNANCY_GROUP_FIELD);
    if (storedGroupIndex > 0) {
      inferredGroupIndex = storedGroupIndex;
    } else if (multipleBirth.index === 1 || inferredGroupIndex === 0) {
      inferredGroupIndex += 1;
    }

    const groupIndex = Math.max(1, inferredGroupIndex);
    let group = groups.find((item) => item.groupIndex === groupIndex);
    if (!group) {
      group = { groupIndex, rows: [] };
      groups.push(group);
    }
    group.rows.push({ panel, panelIndex, multipleBirth });
  });

  return groups;
}

export function getWqPregnancyReviewLabel(groupPosition, childPosition, survey) {
  return childPosition === 0 ? formatNativeFormText(survey, "pregnancy_pregnancynumber", "Pregnancy {pregnancyNumber}", { pregnancyNumber: groupPosition + 1 }, survey?.locale) : "";
}

export function reorderWqPregnancyHistoryValues(values = [], fromPosition, toPosition) {
  if (!Array.isArray(values) || values.length < 2) return values;

  const groups = [];
  let inferredGroupIndex = 0;
  values.forEach((value) => {
    const row = value && typeof value === "object" ? { ...value } : {};
    const storedGroupIndex = Number(row[WQ_PREGNANCY_GROUP_FIELD]) || 0;
    const birthIndex = Number(row[WQ_MULTIPLE_BIRTH_INDEX_FIELD]) || 1;
    if (storedGroupIndex > 0) {
      inferredGroupIndex = storedGroupIndex;
    } else if (birthIndex === 1 || inferredGroupIndex === 0) {
      inferredGroupIndex += 1;
    }

    let group = groups.find((item) => item.groupIndex === inferredGroupIndex);
    if (!group) {
      group = { groupIndex: inferredGroupIndex, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  });

  if (
    fromPosition < 0 ||
    fromPosition >= groups.length ||
    toPosition < 0 ||
    toPosition >= groups.length ||
    fromPosition === toPosition
  ) {
    return values;
  }

  const reorderedGroups = [...groups];
  const [movedGroup] = reorderedGroups.splice(fromPosition, 1);
  reorderedGroups.splice(toPosition, 0, movedGroup);

  return reorderedGroups.flatMap((group, groupPosition) =>
    group.rows.map((row) => ({
      ...row,
      [WQ_PREGNANCY_GROUP_FIELD]: groupPosition + 1,
    }))
  );
}

export function insertLatestWqPregnancyGroupAt(values = [], toPosition) {
  if (!Array.isArray(values) || values.length < 2) return values;

  const groupCount = new Set(
    values.map((row) => Number(row?.[WQ_PREGNANCY_GROUP_FIELD]) || 0)
  ).size;
  if (groupCount < 2) return values;

  const targetPosition = Math.max(0, Math.min(groupCount - 1, Number(toPosition) || 0));
  return reorderWqPregnancyHistoryValues(values, groupCount - 1, targetPosition);
}

export function getWqPregnancyGapPrompt(groupCount, gapPosition, survey) {
  if (groupCount <= 1 || gapPosition <= 0) {
    return getNativeFormText(survey, "were_there_any_other_pregnancies_before_pregnancy_1", "Were there any other pregnancies before Pregnancy 1?", survey?.locale);
  }
  return formatNativeFormText(survey, "were_there_any_other_pregnancies_between_pregnancy_previousnumber_and_pregnancy_nextnumber", "Were there any other pregnancies between Pregnancy {previousNumber} and Pregnancy {nextNumber}?", { previousNumber: gapPosition, nextNumber: gapPosition + 1 }, survey?.locale);
}

export function shouldShowWqPregnancyHistoryQuestion(child, multipleBirth) {
  if (!child || multipleBirth.count <= 1) return true;
  if (child.name === WQ_PREGNANCY_PLURALITY_FIELD) return multipleBirth.index === 1;
  return true;
}

export function getNativeQuestionValue(question, answerData) {
  if (!question) return undefined;
  const parentType = question.parent?.getType?.() || question.parent?.type;
  if (parentType !== "panel" && question.name && typeof question.survey?.getValue === "function") {
    const surveyValue = question.survey.getValue(question.name);
    if (surveyValue !== undefined) return surveyValue;
  }
  if (
    parentType !== "panel" &&
    question.name &&
    question.survey?.data &&
    Object.prototype.hasOwnProperty.call(question.survey.data, question.name)
  ) {
    return question.survey.data[question.name];
  }
  if (
    parentType !== "panel" &&
    question.name &&
    answerData &&
    Object.prototype.hasOwnProperty.call(answerData, question.name)
  ) {
    return answerData[question.name];
  }
  return question.value;
}

export function getVisiblePageQuestions(page) {
  return (page?.questions || page?.elements || []).filter((question) => {
    const type = question?.getType?.() || question?.type;
    const isRenderedHtmlCapability =
      type === "html" &&
      ["instruction", "wq_reproduction_comparison"].includes(question?.renderAs);
    return Boolean(
      question &&
      (type !== "html" || isRenderedHtmlCapability) &&
      question.isVisible !== false &&
      question.renderAs !== "background"
    );
  });
}

export function shouldValidateNativeQuestion(question) {
  const type = question?.getType?.() || question?.type;
  return Boolean(
    question &&
    type !== "html" &&
    question.isVisible !== false &&
    question.renderAs !== "background"
  );
}

export function validateNativeQuestionTree(question) {
  if (!shouldValidateNativeQuestion(question)) return true;
  question.validate?.();
  if (question.getType?.() !== "paneldynamic") return true;
  for (const panel of question.panels || []) {
    for (const panelQuestion of panel.questions || []) {
      validateNativeQuestionTree(panelQuestion);
    }
  }
  return true;
}

function isEmptyNativeQuestionValue(value) {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

function clearStaleRequiredError(question) {
  if (!Array.isArray(question?.errors) || question.errors.length === 0) return;
  question.errors = question.errors.filter((error) => {
    const text = typeof error === "string"
      ? error
      : typeof error?.getText === "function"
        ? error.getText()
        : error?.text || String(error || "");
    return !/response\s+required|required\s+response/i.test(String(text));
  });
}

/**
 * True when the question blocks section navigation: its own errors, a required-but-empty
 * answer, multipletext item errors (stored on the item editor), or any repeat-panel row.
 */
export function hasNativeValidationProblem(question) {
  if (!shouldValidateNativeQuestion(question)) return false;
  if (Array.isArray(question.errors) && question.errors.length > 0) return true;
  if (question.isRequired && !question.isReadOnly && !question.readOnly && isEmptyNativeQuestionValue(question.value)) return true;
  if (Array.isArray(question.items)) {
    if (question.items.some((item) => ((item.editor ?? item)?.errors ?? []).length > 0)) return true;
  }
  if (question.getType?.() !== "paneldynamic") return false;
  return (question.panels || []).some((panel) =>
    (panel.questions || []).some((panelQuestion) => hasNativeValidationProblem(panelQuestion))
  );
}

export function setNativeQuestionValue(question, value) {
  if (!question) return false;
  if (question.readOnly === true) return false;
  const normalizedValue =
    question.getType?.() === "text" && question.inputType === "number"
      ? value === "" || value === null
        ? undefined
        : Number(value)
      : value === ""
        ? undefined
        : value;
  const hasAnswer = !isEmptyNativeQuestionValue(normalizedValue);

  const parentType = question.parent?.getType?.() || question.parent?.type;
  if (parentType !== "panel") {
    if (typeof question.survey?.setValue === "function") {
      question.survey.setValue(question.name, normalizedValue);
    }
    if (typeof question.data?.setValue === "function") {
      question.data.setValue(question.name, normalizedValue);
    }
    question.value = normalizedValue;
    if (hasAnswer) clearStaleRequiredError(question);
    return true;
  }

  if (question.getType?.() === "text" && question.inputType === "number") {
    question.value = normalizedValue;
    if (hasAnswer) clearStaleRequiredError(question);
    return true;
  }
  question.value = normalizedValue;
  if (hasAnswer) clearStaleRequiredError(question);
  return true;
}

export function getNativeRendererKind(question) {
  const type = question.getType?.() || question.type;
  const renderAs = question.renderAs || "";
  const isWqPregnancyGapReview = question.name === WQ_OTHER_PREGNANCIES_FIELD;
  const isWqPregnancySinceLast = question.name === WQ_PREGNANCY_FOLLOW_UP_FIELD;
  const isWqPregnancyHistoryConfirmation =
    question.name === WQ_PREGNANCY_HISTORY_CONFIRMATION_FIELD;
  const isWqPregnancyOutcomeReview = question.name === WQ_PREGNANCY_OUTCOME_REVIEW_FIELD;
  const isWqBornAliveChildFollowups = question.name === WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD;
  const isWqReproductionComparison = question.name === WQ_REPRODUCTION_COMPARISON_FIELD;
  const isWqLmpTiming = question.name === WQ_LMP_TIMING_FIELD;
  const isWqProgressiveDob = question.name === WQ_PROGRESSIVE_DOB_FIELD;
  if (renderAs === "wq_transfusion_timing") return "wq-transfusion-timing";
  if (renderAs === "readonly_calculated_numeric") return "calculate";
  if (renderAs === "readonly_summary") return "display";
  if (renderAs === "db_check") return "db-check";
  if (renderAs === "note") return "note";
  if (renderAs === "camera") return "camera";
  if (renderAs === "file_picker") return "file-picker";
  if (renderAs === "pef_anc_card_image") return "pef-anc-card-image";
  if (renderAs === "pef_ultrasound_reports") return "pef-ultrasound-reports";
  if (renderAs === "form_single_image") return "pef-anc-card-image";
  if (renderAs === "form_ultrasound_reports") return "pef-ultrasound-reports";
  if (renderAs === "gps_decimal" || renderAs === "gps_altitude") return "gps";
  if (renderAs.startsWith("grouped_")) return "grouped-coded-single-select";
  if (renderAs === "household_member_dropdown") return "household-member-dropdown";
  if (renderAs === "wq_pregnancy_gap_review" || isWqPregnancyGapReview) {
    return "wq-pregnancy-gap-review";
  }
  if (renderAs === "wq_pregnancy_since_last" || isWqPregnancySinceLast) {
    return "wq-pregnancy-since-last";
  }
  if (
    renderAs === "wq_pregnancy_history_confirmation" ||
    isWqPregnancyHistoryConfirmation
  ) {
    return "wq-pregnancy-history-confirmation";
  }
  if (renderAs === "wq_pregnancy_outcome_review" || isWqPregnancyOutcomeReview) {
    return "wq-pregnancy-outcome-review";
  }
  if (renderAs === "wq_born_alive_child_followups" || isWqBornAliveChildFollowups) {
    return "wq-born-alive-child-followups";
  }
  if (renderAs === "wq_reproduction_comparison" || isWqReproductionComparison) {
    return "wq-reproduction-comparison";
  }
  if (renderAs === "wq_lmp_timing" || renderAs === "lmp_timing" || isWqLmpTiming) {
    return "wq-lmp-timing";
  }
  if (renderAs === "wq_progressive_dob" || isWqProgressiveDob) {
    return "wq-progressive-dob";
  }
  if (renderAs === "years_with_special_codes" || renderAs === "days_with_special_codes") return "select-one";
  if (type === "radiogroup") return "select-one";
  if (type === "checkbox") return "select-many";
  if (type === "multipletext") return "multiple-text";
  if (type === "paneldynamic") return "dynamic-panel";
  if (type === "html") return "instruction";
  if (type === "file") return "file-picker";
  if (type === "text" && question.inputType === "date") return "date";
  if (
    type === "text" &&
    (question.inputType === "number" ||
      renderAs === "numeric_textbox" ||
      renderAs === "phone_textbox")
  ) return "number";
  if (type === "text") return "text";
  throw new Error(
    `No native renderer registered for ${question.name} (${type}/${renderAs || "default"}).`
  );
}

function collectUnsupportedQuestionTypes(question, results) {
  const type = question?.getType?.() || question?.type || "unknown";
  if (!NATIVE_SURVEY_TYPES.has(type)) {
    results.push({ name: question?.name || "unnamed", type });
  }
  if (type === "paneldynamic") {
    const template = question.templateElements || question.template?.questions || [];
    template.forEach((child) => collectUnsupportedQuestionTypes(child, results));
  }
}

export function assertNativeSurveySupport(model) {
  const unsupported = [];
  for (const page of model?.pages || []) {
    for (const question of page.questions || page.elements || []) {
      collectUnsupportedQuestionTypes(question, unsupported);
    }
  }
  return unsupported;
}

function isEmptyValue(value) {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.values(value).every(isEmptyValue);
  return false;
}

function displayValue(question) {
  if (isEmptyValue(question?.value)) return "-";
  if (question?.renderAs === "wq_transfusion_timing" && String(question.value) === "98") {
    return getNativeQuestionChoices(question, question.survey?.locale).find((choice) => String(choice.value) === "98")?.text || "98";
  }
  if (["pef_ultrasound_reports", "form_ultrasound_reports"].includes(question?.renderAs)) {
    const value = question.name === "pff_first_ultrasound_report_image"
      ? normalizePffFirstUltrasoundReports(question.value)
      : question.value;
    const reports = Array.isArray(value?.reports) ? value.reports : [];
    return reports.length > 0
      ? reports.map((report, index) => `${index + 1}. ${report.ultrasound_date || "Date not selected"}`).join("; ")
      : "-";
  }
  if (["pef_anc_card_image", "form_single_image"].includes(question?.renderAs)) {
    return question.value?.attachment_id ? "1 uploaded image" : "-";
  }
  if (typeof question?.getDisplayValue === "function") {
    const value = question.getDisplayValue(true, question.value);
    if (Array.isArray(value)) return value.join(", ");
    if (value && typeof value === "object") {
      return Object.entries(value)
        .filter(([, itemValue]) => !isEmptyValue(itemValue))
        .map(([key, itemValue]) => `${key.replaceAll("_", " ")}: ${itemValue}`)
        .join("; ");
    }
    if (!isEmptyValue(value)) return String(value);
  }
  if (Array.isArray(question.value)) return question.value.join(", ");
  if (typeof question.value === "object") {
    return Object.entries(question.value)
      .filter(([, itemValue]) => !isEmptyValue(itemValue))
      .map(([key, itemValue]) => `${key.replaceAll("_", " ")}: ${itemValue}`)
      .join("; ");
  }
  return String(question.value);
}

function previewQuestion(question, locale = "default") {
  const type = question.getType?.() || question.type;
  if (type === "html") {
    return {
      name: question.name,
      title: getNativeQuestionTitle(question, locale),
      type,
      value: stripSurveyHtml(question.html),
    };
  }
  if (type === "paneldynamic") {
    return {
      name: question.name,
      title: getNativeQuestionTitle(question, locale),
      type,
      panelRows: (question.panels || []).map((panel, index) => ({
        index: index + 1,
        questions: (panel.questions || [])
          .filter((child) => child.isVisible !== false && child.getType?.() !== "html")
          .map((child) => {
            child.__nativePanelRowNumber = index + 1;
            return {
              name: child.name,
              title: getNativeQuestionTitle(child, locale),
              value: displayValue(child),
            };
          }),
      })),
    };
  }
  return {
    name: question.name,
    title: getNativeQuestionTitle(question, locale),
    type,
    value: displayValue(question),
  };
}

export function buildNativeSurveyPreview(model, locale = "default") {
  return (model?.visiblePages || model?.pages || []).map((page) => ({
    name: page.name,
    title: localizedText(page.locTitle, page.title || page.name, locale),
    questions: getVisiblePageQuestions(page)
      .filter((question) => question.renderAs !== "instruction")
      .map((question) => previewQuestion(question, locale)),
  }));
}
