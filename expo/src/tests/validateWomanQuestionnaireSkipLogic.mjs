/** Verifies Excel-derived WQ skip logic in the Survey Core runtime. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";

const { prepareQuestionnaireSurveyJson } = await import(
  "../modules/questionnaires/questionnaireSurveyJsonTransforms.js"
);
const {
  WQ_AGE_FIELD,
  WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD,
  WQ_FOLLOWUP_COMPLETED_FIELD,
  WQ_CURRENT_MARITAL_STATUS_FIELD,
  WQ_HYSTERECTOMY_FIELD,
  WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD,
  WQ_LMP_FIELD,
  WQ_NOT_PREGNANT_OR_UNSURE_FIELD,
  WQ_OTHER_PREGNANCIES_FIELD,
  WQ_PREGNANCY_BIRTH_RESULT_FIELD,
  WQ_PREGNANCY_CHILD_ALIVE_FIELD,
  WQ_PREGNANCY_CHILD_AGE_FIELD,
  WQ_PREGNANCY_CHILD_LINE_FIELD,
  WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD,
  WQ_PREGNANCY_DEATH_AGE_FIELD,
  WQ_PREGNANCY_DURATION_FIELD,
  WQ_PREGNANCY_OUTCOME_FIELD,
  WQ_PREGNANCY_ROW_ID_FIELD,
  WQ_PREGNANCY_SIGN_OF_LIFE_FIELD,
  WQ_REPRODUCTION_COMPARISON_RESULT_FIELD,
  WQ_STERILIZATION_FIELD,
  attachWqValidation,
  applyWqBiomarkerSiteAccess,
  applyWqDomesticViolenceSiteAccess,
   applyWqDomesticViolenceCalculations,
  applyWqLmpTimingChecks,
  applyWqSectionTwoCompletion,
   applyWqPregnancyHistoryCalculations,
   applyWqReproductionComparisonResult,
  calculateWqReproductionComparison,
  hasWqReproductionComparisonDeficit,
  hasIncompleteWqBornAliveChildFollowups,
  applyWqReproductionSummary,
  attachWqHouseholdRoster,
  buildWqHusbandPartnerChoices,
  mergeWqHouseholdMembers,
   calculateWqDomesticViolencePhysicalCheckValue,
  calculateWqPregnancyHistoryOutcomeValue,
   calculateWqPregnancyTrackingEligibilityValue,
  calculateWqLmpMoreThanSixMonthsValue,
  calculateWqNotPregnantOrUnsureValue,
  deriveWqBiomarkerSiteId,
  getWqChildBirthdayPrompt,
  getWqOutsideHouseholdHusbandLineNumber,
  resolveWqHusbandPartnerSelection,
  requestNextWqPregnancy,
  shouldRecalculateWqDomesticViolence,
  shouldRecalculateWqPregnancyHistory,
  shouldRecalculateWqReproductionSummary,
  shouldCompleteWqAfterReproduction,
  shouldCompleteWqInterviewAfterPage,
  shouldPromptWqChildBirthday,
} = await import("../lib/womanSurveyBehaviors.js");
const {
  activateWqProgressiveDobMode,
  normalizeWqProgressiveDob,
  sanitizeWqProgressiveDobPart,
  validateWqProgressiveDob,
} = await import("../lib/wqProgressiveDob.js");

assert.equal(sanitizeWqProgressiveDobPart("month", "12", 2), "12");
assert.equal(sanitizeWqProgressiveDobPart("month", "13", 2), "12");
assert.equal(sanitizeWqProgressiveDobPart("month", "99", 2), "12");
assert.equal(sanitizeWqProgressiveDobPart("month", "2", 2), "2");
assert.equal(sanitizeWqProgressiveDobPart("day", "31", 2), "31");
assert.equal(shouldPromptWqChildBirthday({ months: "12", years: "00" }), true);
assert.equal(shouldPromptWqChildBirthday({ months: "00", years: "01" }), true);
assert.equal(shouldPromptWqChildBirthday({ months: "00", years: "05" }), true);
assert.equal(shouldPromptWqChildBirthday({ months: "11", years: "00" }), false);
assert.equal(
  getWqChildBirthdayPrompt({ months: "12", years: "00" }),
  "If the child celebrated first birthday?",
);
assert.equal(
  getWqChildBirthdayPrompt({ months: "00", years: "01" }),
  "If the child celebrated first birthday?",
);
assert.equal(
  getWqChildBirthdayPrompt({ months: "00", years: "05" }),
  "If the child celebrated fifth birthday?",
);
assert.equal(getWqChildBirthdayPrompt({ months: "11", years: "00" }), null);

assert.deepEqual(normalizeWqProgressiveDob({ month: "02", year: "1996" }), {
  mode: "month_year",
  month: "02",
  year: "1996",
});
assert.deepEqual(activateWqProgressiveDobMode({ month: "02", year: "1996" }, "year"), {
  mode: "year",
  year: "1996",
});
assert.equal(validateWqProgressiveDob({ mode: "exact", day: "29", month: "02", year: "1996" }), null);
assert.match(
  validateWqProgressiveDob({ mode: "exact", day: "31", month: "02", year: "1996" }),
  /valid date of birth/,
);
assert.equal(validateWqProgressiveDob({ mode: "month_year", month: "02", year: "1996" }), null);
assert.equal(validateWqProgressiveDob({ mode: "year", year: "1996" }), null);
assert.equal(validateWqProgressiveDob({ mode: "unknown" }), null);
const {
  appendDynamicPanel,
  getNativeQuestionTitle,
  getNativeQuestionChoices,
  getPanelCommitLabel,
  getWqMultipleBirthRow,
  getWqPregnancyChildSummary,
  getWqPregnancyGapPrompt,
  getWqPregnancyReviewLabel,
  getVisiblePageQuestions,
  groupWqPregnancyHistoryPanels,
  insertLatestWqPregnancyGroupAt,
  isNativeInternalPanelField,
  reorderWqPregnancyHistoryValues,
  shouldShowWqPregnancyHistoryQuestion,
  WQ_MULTIPLE_BIRTH_COUNT_FIELD,
  WQ_MULTIPLE_BIRTH_INDEX_FIELD,
  WQ_PREGNANCY_GROUP_FIELD,
  WQ_PREGNANCY_PLURALITY_FIELD,
} = await import("../components/forms/nativeSurveyModel.js");

assert.equal(
  isNativeInternalPanelField("pregnancy_02_reproduction_what_name_was_given_to_the_baby"),
  false,
  "Q18_i child name must remain visible in the Q14 pregnancy editor"
);
assert.equal(
  isNativeInternalPanelField("pregnancy_02_reproduction_is_name_a_boy_or_a_girl"),
  false,
  "Q19_i child sex must remain visible in the Q14 pregnancy editor"
);

const pregnancyActionQuestion = { addPanelText: "Add pregnancy outcome" };
const pregnancyActionPanel = {
  getQuestionByName(name) {
    return {
      value:
        name === WQ_MULTIPLE_BIRTH_COUNT_FIELD || name === WQ_PREGNANCY_PLURALITY_FIELD
          ? 2
          : 1,
    };
  },
};
assert.equal(
  getPanelCommitLabel(pregnancyActionQuestion, pregnancyActionPanel, "add", true),
  "Add child 1"
);
const finalPregnancyActionPanel = {
  getQuestionByName(name) {
    return {
      value:
        name === WQ_MULTIPLE_BIRTH_COUNT_FIELD ||
        name === WQ_PREGNANCY_PLURALITY_FIELD ||
        name === WQ_MULTIPLE_BIRTH_INDEX_FIELD
          ? 2
          : 1,
    };
  },
};
assert.equal(
  getPanelCommitLabel(pregnancyActionQuestion, finalPregnancyActionPanel, "add", true),
  "Add pregnancy outcome"
);
assert.equal(
  getPanelCommitLabel(pregnancyActionQuestion, pregnancyActionPanel, "edit", true),
  "Update child 1"
);
assert.equal(
  getPanelCommitLabel(pregnancyActionQuestion, pregnancyActionPanel, "add", false),
  "Add pregnancy outcome"
);
const appendedPanels = [];
const appendedQuestion = {
  panels: appendedPanels,
  addPanel(index) {
    assert.equal(index, -1, "Dynamic panels should be appended explicitly");
    const panel = { id: `panel-${appendedPanels.length + 1}` };
    appendedPanels.push(panel);
    return panel;
  },
};
const appended = appendDynamicPanel(appendedQuestion);
assert.equal(appended.panel, appendedPanels[0]);
assert.equal(appended.index, 0);
const { getNativeKeyboardType, normalizeMultipleTextInputValue } = await import(
  "../components/forms/renderers/multipleTextValue.js"
);

const root = path.dirname(fileURLToPath(import.meta.url));
const wqPath = path.resolve(
  root,
  "../data/forms/baseline_woman_s_questionnaire_v2026.05.09.json"
);
const wq = JSON.parse(fs.readFileSync(wqPath, "utf8"));
const wqSection4 = wq.pages.find((page) => page.name === "page_04_husband_background_woman_work");
const wqSection5 = wq.pages.find((page) => page.name === "page_05_domestic_violence");
assert.ok(wqSection4, "Expected WQ Section 4 to exist");
assert.ok(wqSection5, "Expected WQ Section 5 to exist");
assert.deepEqual(
  wqSection4.elements.filter((element) => element.sourceCode).map((element) => element.sourceCode),
  [
    ...Array.from({ length: 11 }, (_, index) => String(index + 1)),
    "11_specifyother",
    ...Array.from({ length: 17 }, (_, index) => String(index + 12)),
  ],
  "WQ Section 4 source codes should be sequential after correcting the duplicate Q23 typo"
);

// Release bundles crash at runtime (not build time) when questionnaire code
// references an undeclared module-level identifier (Metro does not scope-check
// globals), so pin every WQ_* symbol and every WQ/HRF behavior-helper call to
// a declaration or an import in the modules that coordinate WQ behavior.
const WQ_HELPER_CALL_PATTERN =
  /\b((?:shouldRecalculate|applyWq|applyHrf|applyHousehold|calculateWq|calculateHrf|requestNext|hasIncomplete|buildWq|routeWq|getWq|normalizeWq)[A-Za-z0-9]*)\s*\(/g;
for (const relativePath of [
  "../modules/questionnaires/QuestionnaireDashboard.js",
  "../components/forms/renderers/DynamicPanelRenderer.js",
  "../components/forms/renderers/WqPregnancyHistoryConfirmationRenderer.js",
]) {
  const sourcePath = path.resolve(root, relativePath);
  const source = fs.readFileSync(sourcePath, "utf8");
  const declared = new Set(
    (source.match(/(?:const|let|var|function)\s+([A-Za-z0-9_]+)/g) || []).map(
      (statement) => statement.split(/\s+/)[1]
    )
  );
  for (const importClause of source.matchAll(/import\s*\{([^}]*)\}/g)) {
    for (const name of importClause[1].split(",")) {
      const identifier = name.trim().split(/\s+as\s+/)[0].trim();
      if (identifier) declared.add(identifier);
    }
  }
  const required = new Set(source.match(/\bWQ_[A-Z0-9_]+\b/g) || []);
  for (const helperCall of source.matchAll(WQ_HELPER_CALL_PATTERN)) {
    required.add(helperCall[1]);
  }
  for (const identifier of required) {
    assert.ok(
      declared.has(identifier),
      `${path.basename(sourcePath)} must declare or import "${identifier}"; undeclared identifiers crash release builds`
    );
  }
}

const questionnaireDashboardSource = fs.readFileSync(
  path.resolve(root, "../modules/questionnaires/QuestionnaireDashboard.js"),
  "utf8",
);
for (const modelName of ["model", "survey"]) {
  assert.ok(
    questionnaireDashboardSource.includes(
      `applyWqDomesticViolenceSiteAccess(${modelName}, { taskContext, prefillData, user });`,
    ),
    `BWQ ${modelName === "model" ? "initialization" : "draft restoration"} must apply Domestic Violence site access`,
  );
}
assert.match(
  questionnaireDashboardSource,
  /shouldCompleteWqInterviewAfterPage\(sender, options\?\.oldCurrentPage\?\.name\)/,
  "BWQ final-section completion must use the final visible interview page",
);

const dynamicPanelRendererSource = fs.readFileSync(
  path.resolve(root, "../components/forms/renderers/DynamicPanelRenderer.js"),
  "utf8"
);
assert.match(
  dynamicPanelRendererSource,
  /onRequestTopLevelFocus\?\.\(question\.name\)/,
  "Saving an intermediate multiple-birth child must return focus to the pregnancy-history panel"
);
assert.match(
  dynamicPanelRendererSource,
  /const topLevelFocusRef = useRef\(onRequestTopLevelFocus\)/,
  "Pregnancy-history editor focus must use a stable callback reference"
);
assert.doesNotMatch(
  dynamicPanelRendererSource,
  /\[editingIndex,\s*isWqPregnancyHistory,\s*onRequestTopLevelFocus,/,
  "Answer updates must not retrigger pregnancy-history editor focus"
);
const nativeSurveyRendererSource = fs.readFileSync(
  path.resolve(root, "../components/forms/NativeSurveyRenderer.js"),
  "utf8"
);
assert.match(
  nativeSurveyRendererSource,
  /onRequestTopLevelFocus=\{scrollToQuestionByName\}/,
  "The native survey renderer must wire repeat-panel continuation focus to its scroll controller"
);
const historyConfirmationRendererSource = fs.readFileSync(
  path.resolve(root, "../components/forms/renderers/WqPregnancyHistoryConfirmationRenderer.js"),
  "utf8"
);
assert.match(
  historyConfirmationRendererSource,
  /page_02a_pregnancy_history/,
  "Q22b No must return the interviewer to the editable Q14 pregnancy-history page"
);
assert.match(
  historyConfirmationRendererSource,
  /setValue\?\.\(question\.name, undefined\)/,
  "Q22b No must clear the transient disagreement so the revised list is re-confirmed"
);
assert.match(
  historyConfirmationRendererSource,
  /Year of Outcome/,
  "Q22b must show the Q20_i outcome year for every pregnancy child row"
);
const bornAliveChildRendererSource = fs.readFileSync(
  path.resolve(root, "../components/forms/renderers/WqBornAliveChildFollowupsRenderer.js"),
  "utf8"
);
assert.match(
  bornAliveChildRendererSource,
  /Number\(panelValue\(activePanel, CHILD_LIVING_WITH_FIELD\)\) === 1/,
  "The extra Q27_i generated-number display must appear only when Q26_i is Yes"
);

function createWqModel() {
  return createSurveyModel(prepareQuestionnaireSurveyJson(wq));
}

function question(model, name) {
  const item = model.getQuestionByName(name);
  assert.ok(item, `Expected WQ question ${name} to exist`);
  return item;
}

function isVisible(model, name) {
  return question(model, name).isVisible;
}

function addPregnancyHistoryPanel(model) {
  const panelDynamic = question(model, "wq_pregnancy_history");
  panelDynamic.addPanel();
  assert.equal(panelDynamic.panels.length, 1, "Expected one pregnancy-history row");
  return panelDynamic.panels[0];
}

function panelQuestion(panel, name) {
  const item = panel.getQuestionByName(name);
  assert.ok(item, `Expected pregnancy-history question ${name} to exist`);
  return item;
}

const model = createWqModel();

assert.equal(isVisible(model, "wq_consent_study"), false);
assert.equal(isVisible(model, "wq_visit_no"), false);
const interviewDateQuestion = question(model, "wq_interview_date");
assert.equal(interviewDateQuestion.inputType, "date");
assert.equal(interviewDateQuestion.renderAs, "date_picker");
assert.ok(
  !interviewDateQuestion.validators.some((validator) => validator.getType?.() === "numeric"),
  "WQ interview date must not use numeric validation"
);
model.setValue("wq_interview_date", "2026-08-14");
model.setValue("wq_visit_no", 1);
assert.equal(isVisible(model, "wq_visit_no"), true);
model.setValue("wq_woman_available", 1);
assert.equal(isVisible(model, "wq_consent_study"), true);
model.setValue("wq_consent_study", 1);
assert.equal(model.getPageByName("page_outcome").isVisible, true);

const residenceDurationQuestion = question(
  model,
  "wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously"
);
assert.equal(residenceDurationQuestion.getType(), "text");
assert.equal(residenceDurationQuestion.renderAs, "years_with_special_codes");
assert.equal(residenceDurationQuestion.jsonObj?.allowYearsOverrideSpecialCodes, true);
assert.equal(residenceDurationQuestion.jsonObj?.inputType, "number");
assert.equal(residenceDurationQuestion.jsonObj?.maxLength, 2);
assert.equal(residenceDurationQuestion.jsonObj?.preserveString, true);
assert.deepEqual(
  residenceDurationQuestion.jsonObj.choices.map((choice) => choice.value),
  [95, 96]
);
for (const specialCode of [95, 96]) {
  model.setValue(residenceDurationQuestion.name, specialCode);
  assert.equal(model.getValue(residenceDurationQuestion.name), specialCode);
  model.setValue(residenceDurationQuestion.name, "12");
  assert.equal(
    model.getValue(residenceDurationQuestion.name),
    "12",
    `Q9 must allow a typed year to replace special code ${specialCode}`,
  );
}

const birthMonthYearQuestion = question(
  model,
  "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born"
);
assert.equal(birthMonthYearQuestion.getType(), "multipletext");
assert.deepEqual(
  birthMonthYearQuestion.items.map((item) => ({
    name: item.name,
    inputType: item.inputType,
    maxLength: item.maxLength,
    preserveString: item.jsonObj?.preserveString,
    unknownValue: item.jsonObj?.unknownChoice?.value,
  })),
  [
    { name: "month", inputType: "number", maxLength: 2, preserveString: true, unknownValue: 98 },
    { name: "year", inputType: "number", maxLength: 4, preserveString: true, unknownValue: 9998 },
  ]
);
assert.equal(
  model.getQuestionByName("wq_01_respondent_s_backgr_birth_month_year_unknown"),
  null
);
const ageLastBirthdayQuestion = question(model, "wq_age_last_birthday");
assert.equal(ageLastBirthdayQuestion.inputType, "text");
assert.equal(ageLastBirthdayQuestion.jsonObj?.maxLength, 2);
assert.equal(ageLastBirthdayQuestion.renderAs, "numeric_textbox");

const q4VisitModel = createWqModel();
q4VisitModel.setValue("wq_interview_date", "2026-08-14");
q4VisitModel.setValue("wq_visit_no", 3);
const q4Choices = question(q4VisitModel, "wq_woman_available").visibleChoices.map((choice) => choice.value);
assert.deepEqual(q4Choices, [1, 2, 4]);

const q4IncapacitatedModel = createWqModel();
q4IncapacitatedModel.setValue("wq_interview_date", "2026-08-14");
q4IncapacitatedModel.setValue("wq_visit_no", 1);
q4IncapacitatedModel.setValue("wq_woman_available", 2);
assert.equal(q4IncapacitatedModel.getPageByName("page_02_reproduction").isVisible, false);
assert.equal(q4IncapacitatedModel.getPageByName("page_outcome").isVisible, true);
assert.deepEqual(
  q4IncapacitatedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [6],
  "Q4 incapacitated must show only the Incapacitated outcome option"
);

const q4PostponedModel = createWqModel();
q4PostponedModel.setValue("wq_interview_date", "2026-08-14");
q4PostponedModel.setValue("wq_visit_no", 1);
q4PostponedModel.setValue("wq_woman_available", 3);
assert.equal(q4PostponedModel.getPageByName("page_02_reproduction").isVisible, false);
assert.equal(q4PostponedModel.getPageByName("page_outcome").isVisible, true);
assert.deepEqual(
  q4PostponedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [3],
  "Q4 postponed must show only the Posponed outcome option"
);

const q4NotAtHomeModel = createWqModel();
q4NotAtHomeModel.setValue("wq_interview_date", "2026-08-14");
q4NotAtHomeModel.setValue("wq_visit_no", 1);
q4NotAtHomeModel.setValue("wq_woman_available", 4);
assert.equal(q4NotAtHomeModel.getPageByName("page_02_reproduction").isVisible, false);
assert.equal(q4NotAtHomeModel.getPageByName("page_outcome").isVisible, true);
assert.deepEqual(
  q4NotAtHomeModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [2],
  "Q4 not at home must show only the Not at home outcome option"
);

const q5ConsentRefusedModel = createWqModel();
q5ConsentRefusedModel.setValue("wq_interview_date", "2026-08-14");
q5ConsentRefusedModel.setValue("wq_visit_no", 1);
q5ConsentRefusedModel.setValue("wq_woman_available", 1);
q5ConsentRefusedModel.setValue("wq_consent_study", 2);
assert.equal(q5ConsentRefusedModel.getPageByName("page_outcome").isVisible, true);
assert.deepEqual(
  q5ConsentRefusedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [8],
  "Q5 consent refused must show only the Refused (consent or, refused during interview) outcome option"
);

const q5ConsentYesModel = createWqModel();
q5ConsentYesModel.setValue("wq_interview_date", "2026-08-14");
q5ConsentYesModel.setValue("wq_visit_no", 1);
q5ConsentYesModel.setValue("wq_woman_available", 1);
q5ConsentYesModel.setValue("wq_consent_study", 1);
assert.deepEqual(
  q5ConsentYesModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [1, 2, 3, 4, 5, 6, 8, 7],
  "Q5 consent yes must keep the full outcome option list"
);

const q17NeverMarriedModel = createWqModel();
q17NeverMarriedModel.setValue("wq_interview_date", "2026-08-14");
q17NeverMarriedModel.setValue("wq_visit_no", 1);
q17NeverMarriedModel.setValue("wq_woman_available", 1);
q17NeverMarriedModel.setValue("wq_consent_study", 1);
q17NeverMarriedModel.setValue("wq_current_marital_status", 7);
assert.equal(q17NeverMarriedModel.getPageByName("page_outcome").isVisible, true);
assert.deepEqual(
  q17NeverMarriedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [1],
  "Q17 never married must show only the Completed outcome option"
);

const biomarkersCompletedModel = createWqModel();
biomarkersCompletedModel.setValue("wq_interview_date", "2026-08-14");
biomarkersCompletedModel.setValue("wq_visit_no", 1);
biomarkersCompletedModel.setValue("wq_woman_available", 1);
biomarkersCompletedModel.setValue("wq_consent_study", 1);
biomarkersCompletedModel.setValue("wq_current_marital_status", 1);
biomarkersCompletedModel.setValue("wq_full_interview_completed", 1);
assert.deepEqual(
  biomarkersCompletedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [1],
  "full interview completion must show only the Completed outcome option"
);
biomarkersCompletedModel.setValue("wq_woman_available", 2);
assert.deepEqual(
  biomarkersCompletedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [6],
  "a hard stop after completion must still force its own outcome option"
);

const section2Model = createWqModel();
section2Model.setValue("wq_interview_date", "2026-08-14");
section2Model.setValue("wq_visit_no", 1);
section2Model.setValue("wq_woman_available", 1);
section2Model.setValue("wq_consent_study", 1);
section2Model.setValue("wq_current_marital_status", 1);
section2Model.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 1);
assert.equal(isVisible(section2Model, "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom"), true);
assert.equal(isVisible(section2Model, "wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl"), true);

section2Model.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 2);
assert.equal(
  isVisible(section2Model, "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom"),
  false,
  "Q1 no must hide the living-children chain"
);
assert.equal(
  isVisible(section2Model, "wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl"),
  true,
  "Q1 no must keep Q6 reachable as the skip target"
);
assert.equal(
  isVisible(section2Model, "wq_02_reproduction_how_many_boys_have_died"),
  false,
  "Q6-dependent counts must stay hidden while Q6 is unanswered"
);
section2Model.setValue("wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl", 1);
assert.equal(isVisible(section2Model, "wq_02_reproduction_how_many_boys_have_died"), true);

const q17MarriedModel = createWqModel();
q17MarriedModel.setValue("wq_interview_date", "2026-08-14");
q17MarriedModel.setValue("wq_visit_no", 1);
q17MarriedModel.setValue("wq_woman_available", 1);
q17MarriedModel.setValue("wq_consent_study", 1);
q17MarriedModel.setValue("wq_current_marital_status", 1);
assert.deepEqual(
  q17MarriedModel
    .getQuestionByName("wq_result_interview")
    .visibleChoices.map((choice) => choice.value),
  [1, 2, 3, 4, 5, 6, 8, 7],
  "Q17 married must keep the full outcome option list"
);

for (const maritalStatus of [2, 3, 4, 5, 6]) {
  const sectionTwoCompletionModel = createWqModel();
  sectionTwoCompletionModel.setValue("wq_interview_date", "2026-08-14");
  sectionTwoCompletionModel.setValue("wq_visit_no", 1);
  sectionTwoCompletionModel.setValue("wq_woman_available", 1);
  sectionTwoCompletionModel.setValue("wq_consent_study", 1);
  sectionTwoCompletionModel.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, maritalStatus);
  assert.equal(shouldCompleteWqAfterReproduction(maritalStatus), true);
  assert.equal(
    isVisible(sectionTwoCompletionModel, "wq_02_reproduction_are_you_or_your_partner_currently_doing_so"),
    false,
    `Q17=${maritalStatus} must hide Q36`,
  );
  assert.equal(
    isVisible(sectionTwoCompletionModel, WQ_STERILIZATION_FIELD),
    false,
    `Q17=${maritalStatus} must hide Q37`,
  );
  assert.equal(
    isVisible(sectionTwoCompletionModel, "wq_pregnancy_tracking_eligible"),
    false,
    `Q17=${maritalStatus} must hide Q38`,
  );
  assert.equal(applyWqSectionTwoCompletion(sectionTwoCompletionModel), true);
  assert.equal(sectionTwoCompletionModel.getValue("wq_result_interview"), 1);
  assert.equal(sectionTwoCompletionModel.getValue("wq_full_interview_completed"), 1);
  assert.deepEqual(
    sectionTwoCompletionModel
      .getQuestionByName("wq_result_interview")
      .visibleChoices.map((choice) => choice.value),
    [1],
    `Q17=${maritalStatus} must mark the outcome Completed`,
  );
}
assert.equal(shouldCompleteWqAfterReproduction(1), false);
assert.equal(shouldCompleteWqAfterReproduction(8), false);

const wqOutcomeJson = wq.pages
  .find((page) => page.name === "page_outcome")
  .elements.find((element) => element.name === "wq_result_interview");
assert.deepEqual(
  wqOutcomeJson.choices.map((choice) => [choice.value, choice.text.default]),
  [
    [1, "Completed"],
    [2, "Not at home"],
    [3, "Posponed"],
    [4, "Refused"],
    [5, "Partly completed"],
    [6, "Incapacitated"],
    [8, "Refused (consent or, refused during interview)"],
    [7, "Other (specify)"],
  ],
  "Refused-during-interview must sit directly above Other (specify); value 7 stays Other for existing data"
);

const specifyModel = createWqModel();
specifyModel.setValue("wq_interview_date", "2026-08-14");
specifyModel.setValue("wq_visit_no", 1);
specifyModel.setValue("wq_woman_available", 1);
specifyModel.setValue("wq_consent_study", 1);
assert.equal(isVisible(specifyModel, "wq_result_interview_other_specify"), false);
assert.equal(question(specifyModel, "wq_result_interview_other_specify").isRequired, true);
specifyModel.setValue("wq_result_interview", 7);
assert.equal(isVisible(specifyModel, "wq_result_interview_other_specify"), true);
specifyModel.setValue("wq_result_interview", 3);
assert.equal(isVisible(specifyModel, "wq_result_interview_other_specify"), false);

const q4RevisitModel = createWqModel();
q4RevisitModel.setValue("wq_interview_date", "2026-08-14");
q4RevisitModel.setValue("wq_visit_no", 1);
q4RevisitModel.setValue("wq_woman_available", 4);
assert.equal(q4RevisitModel.getPageByName("page_02_reproduction").isVisible, false);
assert.equal(q4RevisitModel.getPageByName("page_outcome").isVisible, true);

assert.equal(
  isVisible(model, "wq_01_respondent_s_backgr_what_is_the_highest_grade_you_completed"),
  false
);
model.setValue("wq_01_respondent_s_backgr_have_you_ever_attended_school", 1);
assert.equal(
  isVisible(model, "wq_01_respondent_s_backgr_what_is_the_highest_grade_you_completed"),
  true
);
model.setValue("wq_01_respondent_s_backgr_have_you_ever_attended_school", 2);
assert.equal(
  isVisible(model, "wq_01_respondent_s_backgr_what_is_the_highest_grade_you_completed"),
  false
);

model.setValue("wq_current_marital_status", 7);
assert.equal(isVisible(model, "wq_husband_partner_name"), false);
assert.equal(model.getPageByName("page_02_reproduction").isVisible, false);
assert.equal(model.getPageByName("page_outcome").isVisible, true);
assert.equal(
  model.getQuestionByName("wq_pregnancy_tracking_eligible").page.isVisible,
  false,
  "Q17 never married must hide the page containing Q38",
);
model.setValue("wq_current_marital_status", 1);
assert.equal(isVisible(model, "wq_husband_partner_name"), true);
assert.equal(model.getPageByName("page_02_reproduction").isVisible, true);
assert.equal(question(model, "wq_husband_partner_name").renderAs, "household_member_dropdown");
assert.deepEqual(
  buildWqHusbandPartnerChoices([
    { member_name: "Male Eighteen", sex: 1, age_years: 18, line_number: 1, individual_id: "hh-01" },
    {
      member_name: "Adult Male Head",
      sex: 1,
      age_years: 45,
      relationship_to_head: 1,
      line_number: 2,
      individual_id: "hh-02",
    },
    {
      member_name: "Male Head No Age",
      sex: 1,
      age_years: null,
      relationship_to_head: 1,
      line_number: 6,
      individual_id: "hh-06",
    },
    {
      member_name: "Male Head Eighteen",
      sex: 1,
      age_years: 18,
      relationship_to_head: 1,
      line_number: 7,
      individual_id: "hh-07",
    },
    {
      member_name: "Labelled Male Head",
      sex: "Male",
      age_years: null,
      relationship_to_head: "Head",
      line_number: 9,
      individual_id: "hh-09",
    },
    { member_name: "Female Head", sex: 2, age_years: 40, relationship_to_head: 1, line_number: 8, individual_id: "hh-08" },
    { member_name: "Adult Male Member", sex: 1, age_years: 19, line_number: 3, individual_id: "hh-03" },
    { member_name: "Female Adult", sex: 2, age_years: 30, line_number: 4, individual_id: "hh-04" },
    { member_name: "Male Unknown Age", sex: 1, age_years: null, line_number: 5, individual_id: "hh-05" },
  ]).map((choice) => choice.value),
  [
    "Adult Male Head",
    "Male Head No Age",
    "Male Head Eighteen",
    "Labelled Male Head",
    "Adult Male Member",
    "Husband not in household",
  ],
);
assert.deepEqual(
  buildWqHusbandPartnerChoices(
    [
      {
        member_name: "Stored Male Head",
        sex: 1,
        age_years: 17,
        relationship_to_head: 2,
        line_number: 9,
        individual_id: "hh-09",
      },
      {
        member_name: "Stored Female Head",
        sex: 2,
        age_years: 35,
        relationship_to_head: 2,
        line_number: 10,
        individual_id: "hh-10",
      },
    ],
    { householdHeadName: "  stored MALE head " }
  ).map((choice) => choice.value),
  ["Stored Male Head", "Husband not in household"],
  "Q18 must include the stored household head when he is male even if the roster relationship is stale",
);
const recoveredRoster = mergeWqHouseholdMembers(
  [{ individual_id: "hh-01", member_name: "Male Head", sex: "", line_number: 1 }],
  [{
    individual_id: "hh-01",
    household_id: "hh",
    member_name: "Male Head",
    sex: 1,
    relationship_to_head: 1,
    line_number: 1,
  }],
);
assert.equal(recoveredRoster.length, 1);
assert.equal(recoveredRoster[0].sex, 1, "blank cached sex must not erase recovered BHQ roster sex");
assert.deepEqual(
  buildWqHusbandPartnerChoices(recoveredRoster).map((choice) => choice.value),
  ["Male Head", "Husband not in household"],
  "Q18 must include a male head recovered from the source BHQ response",
);
const outsideHusbandMembers = [
  { member_name: "Woman One", sex: 2, age_years: 24, line_number: 1, individual_id: "2-02-0003-01-01" },
  { member_name: "Woman Two", sex: 2, age_years: 30, line_number: 2, individual_id: "2-02-0003-01-02" },
  { member_name: "Woman Three", sex: 2, age_years: 38, line_number: 3, individual_id: "2-02-0003-01-03" },
];
assert.equal(
  getWqOutsideHouseholdHusbandLineNumber({
    members: outsideHusbandMembers,
    currentWomanId: "2-02-0003-01-01",
  }),
  "00"
);
assert.equal(
  getWqOutsideHouseholdHusbandLineNumber({
    members: outsideHusbandMembers,
    currentWomanId: "2-02-0003-01-02",
  }),
  "99"
);
assert.equal(
  getWqOutsideHouseholdHusbandLineNumber({
    members: outsideHusbandMembers,
    currentWomanId: "2-02-0003-01-03",
  }),
  "98"
);
assert.equal(
  buildWqHusbandPartnerChoices(outsideHusbandMembers, {
    currentWomanId: "2-02-0003-01-02",
  }).at(-1).lineNumber,
  "99"
);

// Q18/Q19 selection resolution: listed member vs. typed outside-household name.
const husbandChoices = buildWqHusbandPartnerChoices(
  [
    ...outsideHusbandMembers,
    { member_name: "Ravi", sex: 1, age_years: 32, line_number: 4, individual_id: "2-02-0003-01-04" },
  ],
  { currentWomanId: "2-02-0003-01-02" }
);
assert.equal(husbandChoices.at(-1).lineNumber, "99");
assert.deepEqual(
  resolveWqHusbandPartnerSelection({ nameValue: undefined, lineNumberValue: undefined, choices: husbandChoices }),
  { mode: "none", choice: null, typedName: "" }
);
const memberSelection = resolveWqHusbandPartnerSelection({
  nameValue: "Ravi",
  lineNumberValue: "04",
  choices: husbandChoices,
});
assert.equal(memberSelection.mode, "member");
assert.equal(memberSelection.choice.lineNumber, "04");
// Sentinel just picked, no name typed yet.
const outsideSelection = resolveWqHusbandPartnerSelection({
  nameValue: "Husband not in household",
  lineNumberValue: "99",
  choices: husbandChoices,
});
assert.equal(outsideSelection.mode, "outside");
assert.equal(outsideSelection.choice.lineNumber, "99");
assert.equal(outsideSelection.typedName, "");
// Name typed for an outside husband keeps the outside line number.
const typedSelection = resolveWqHusbandPartnerSelection({
  nameValue: "Suresh",
  lineNumberValue: "99",
  choices: husbandChoices,
});
assert.equal(typedSelection.mode, "outside");
assert.equal(typedSelection.typedName, "Suresh");
// A typed name equal to a listed member's name, but with the outside line
// number, is still an outside husband.
const homonymSelection = resolveWqHusbandPartnerSelection({
  nameValue: "Ravi",
  lineNumberValue: "99",
  choices: husbandChoices,
});
assert.equal(homonymSelection.mode, "outside");
assert.equal(homonymSelection.typedName, "Ravi");
// Legacy free-text name with no line number is treated as outside.
assert.equal(
  resolveWqHusbandPartnerSelection({ nameValue: "Mahesh", lineNumberValue: "", choices: husbandChoices }).mode,
  "outside"
);

model.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 2);
assert.equal(
  isVisible(model, "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom"),
  false
);
model.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 1);
assert.equal(
  isVisible(model, "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom"),
  true
);
model.setValue("wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom", 2);
assert.equal(isVisible(model, "wq_02_reproduction_how_many_sons_live_with_you"), false);
model.setValue("wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom", 1);
assert.equal(isVisible(model, "wq_02_reproduction_how_many_sons_live_with_you"), true);

model.setValue("wq_02_reproduction_women_sometimes_have_a_pregnancy_that_does", 2);
assert.equal(
  isVisible(model, "wq_02_reproduction_how_many_miscarriages_abortions_and_stillb"),
  false
);
model.setValue("wq_02_reproduction_women_sometimes_have_a_pregnancy_that_does", 1);
assert.equal(
  isVisible(model, "wq_02_reproduction_how_many_miscarriages_abortions_and_stillb"),
  true
);

const reproductionSummaryModel = createWqModel();
applyWqReproductionSummary(reproductionSummaryModel);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"),
  "00"
);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_8_and_11_and_enter_total_if"),
  "00"
);
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_check_12"), 2);
assert.equal(
  question(
    reproductionSummaryModel,
    "wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"
  ).isReadOnly,
  true
);
reproductionSummaryModel.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 1);
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_sons_live_with_you", "02");
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_daugthers_live_with_you", "03");
reproductionSummaryModel.setValue(
  "wq_02_reproduction_how_many_sons_are_alive_but_do_not_live_wi",
  "04"
);
reproductionSummaryModel.setValue(
  "wq_02_reproduction_how_many_daugthers_are_alive_but_do_not_li",
  "05"
);
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_boys_have_died", "01");
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_girls_have_died", "02");
reproductionSummaryModel.setValue(
  "wq_02_reproduction_how_many_miscarriages_abortions_and_stillb",
  "03"
);
applyWqReproductionSummary(reproductionSummaryModel);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"),
  "17"
);
assert.match(
  getNativeQuestionTitle(
    question(
      reproductionSummaryModel,
      "wq_02_reproduction_check_8_just_to_make_sure_that_i_have_this"
    )
  ),
  /TOTAL 17 births/,
  "Q9 CHECK 8 title must display the calculated Q8 value"
);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_8_and_11_and_enter_total_if"),
  "20"
);
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_check_12"), 1);
reproductionSummaryModel.setValue("wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt", 2);
reproductionSummaryModel.setValue("wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl", 2);
applyWqReproductionSummary(reproductionSummaryModel);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"),
  "00"
);
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_how_many_sons_live_with_you"), "00");
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_how_many_daugthers_live_with_you"), "00");
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_how_many_sons_are_alive_but_do_not_live_wi"),
  "00"
);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_how_many_daugthers_are_alive_but_do_not_li"),
  "00"
);
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_how_many_boys_have_died"), "00");
assert.equal(reproductionSummaryModel.getValue("wq_02_reproduction_how_many_girls_have_died"), "00");
reproductionSummaryModel.setValue("wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl", 1);
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_boys_have_died", "01");
reproductionSummaryModel.setValue("wq_02_reproduction_how_many_girls_have_died", "02");
applyWqReproductionSummary(reproductionSummaryModel);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"),
  "03",
  "Q8 must sum Q7 after the Excel Q1=No -> Q6 skip path"
);
assert.equal(
  isVisible(reproductionSummaryModel, "wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no"),
  true,
  "Q8 must be visible once Q6 is answered"
);
reproductionSummaryModel.setValue("wq_02_reproduction_women_sometimes_have_a_pregnancy_that_does", 2);
applyWqReproductionSummary(reproductionSummaryModel);
assert.equal(
  reproductionSummaryModel.getValue("wq_02_reproduction_how_many_miscarriages_abortions_and_stillb"),
  "00",
  "Q11 must save 00 when Q10 is No"
);
assert.equal(
  shouldRecalculateWqReproductionSummary("wq_02_reproduction_how_many_sons_live_with_you"),
  true
);
assert.equal(
  shouldRecalculateWqReproductionSummary("wq_02_reproduction_women_sometimes_have_a_pregnancy_that_does"),
  true
);

model.setValue("wq_02_reproduction_check_12", 2);
assert.equal(isVisible(model, "wq_02_reproduction_compare_12_with_number_of_pregnancy_outcom"), false);
assert.equal(isVisible(model, "wq_02_reproduction_did_you_ever_experience_a_delivery_by_caes"), false);
assert.equal(isVisible(model, "wq_02_reproduction_did_you_ever_have_a_delivery_that_had_comp"), false);
model.setValue("wq_02_reproduction_check_12", 1);
assert.equal(isVisible(model, "wq_02_reproduction_did_you_ever_have_a_delivery_that_had_comp"), true);
model.setValue("wq_02_reproduction_did_you_ever_have_a_delivery_that_had_comp", 2);
assert.equal(isVisible(model, "wq_02_reproduction_what_were_the_complications_mark_all_that"), false);
model.setValue("wq_02_reproduction_did_you_ever_have_a_delivery_that_had_comp", 1);
assert.equal(isVisible(model, "wq_02_reproduction_what_were_the_complications_mark_all_that"), true);

const pregnancyPanel = addPregnancyHistoryPanel(model);
const pregnancyOutcomeDate = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_check_16_and_17_type_of_pregnancy_outcome"
);
const pregnancyDuration = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_how_long_did_this_pregnancy_last_in_weeks"
);
const pregnancyPlurality = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_if_i_1_think_back_to_your_first_pregnancy"
);
const pregnancyOutcome = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor"
);
const criedMovedBreathed = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_did_the_baby_cry_move_or_breathe"
);
const pregnancyBabyName = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_what_name_was_given_to_the_baby"
);
const pregnancyBabySex = panelQuestion(
  pregnancyPanel,
  "pregnancy_02_reproduction_is_name_a_boy_or_a_girl"
);
const pregnancyChildAge = question(
  model,
  "pregnancy_02_reproduction_if_born_alive_and_still_living_if_18_i_1_b"
);
const pregnancyDeathAge = question(model, WQ_PREGNANCY_DEATH_AGE_FIELD);
assert.equal(pregnancyOutcomeDate.isVisible, false);
assert.equal(pregnancyDuration.isVisible, false);
assert.equal(
  wq.pages
    .flatMap((page) => page.elements || [])
    .find((element) => element.name === "wq_pregnancy_history")?.sourceCode,
  "14"
);
const pregnancyHistoryJson = wq.pages
  .flatMap((page) => page.elements || [])
  .find((element) => element.name === "wq_pregnancy_history");
const preparedPregnancyHistoryJson = prepareQuestionnaireSurveyJson(wq).pages
  .flatMap((page) => page.elements || [])
  .find((element) => element.name === "wq_pregnancy_history");
assert.ok(
  preparedPregnancyHistoryJson.templateElements.some(
    (element) => element.name === WQ_PREGNANCY_ROW_ID_FIELD && element.visible === false
  ),
  "Each pregnancy row must persist a hidden stable ID"
);
const pregnancyOutcomeJson = pregnancyHistoryJson.templateElements.find(
  (element) => element.name === "pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor"
);
const pregnancyPluralityJson = pregnancyHistoryJson.templateElements.find(
  (element) => element.name === "pregnancy_02_reproduction_if_i_1_think_back_to_your_first_pregnancy"
);
const reproductionPageJson = wq.pages.find((page) => page.name === "page_02_reproduction");
const pregnancyHistoryPageJson = wq.pages.find((page) => page.name === "page_02a_pregnancy_history");
const reproductionFollowUpPageJson = wq.pages.find(
  (page) => page.name === "page_02b_reproduction_follow_up"
);
const pregnancyOutcomeCheckJson = reproductionFollowUpPageJson.elements.find(
  (element) => element.name === WQ_PREGNANCY_OUTCOME_FIELD
);
const preparedWq = prepareQuestionnaireSurveyJson(wq);
const preparedLmpJson = preparedWq.pages
  .flatMap((page) => page.elements || [])
  .find((element) => element.name === WQ_LMP_FIELD);
assert.equal(preparedLmpJson.renderAs, "wq_lmp_timing", "Q33a must use its mixed date/relative/special renderer");
const preparedReproductionFollowUpPageJson = preparedWq.pages.find(
  (page) => page.name === "page_02b_reproduction_follow_up"
);
const preparedQ22bPageJson = preparedWq.pages.find(
  (page) => page.name === "page_02c_reproduction_confirmation"
);
const preparedComparisonPageJson = preparedWq.pages.find(
  (page) => page.name === "page_02d_reproduction_comparison"
);
const comparisonTableIndex = preparedComparisonPageJson.elements.findIndex(
  (element) => element.name === "wq_reproduction_comparison_table"
);
const q29Index = preparedComparisonPageJson.elements.findIndex(
  (element) => element.name === "wq_02_reproduction_compare_12_with_number_of_pregnancy_outcom"
);
assert.equal(comparisonTableIndex, q29Index - 1, "The reconciliation table must appear immediately above Q29");
assert.equal(preparedComparisonPageJson.elements[q29Index].visible, false, "Q29 must be hidden because it is app-calculated");
assert.equal(preparedComparisonPageJson.elements[q29Index].readOnly, true, "Q29 must be read-only");
assert.equal(
  preparedReproductionFollowUpPageJson.elements.at(-1).name,
  "wq_02_reproduction_have_you_had_any_pregnancies_that_ended_si",
  "The page before Q22b must end with the transformed Q22a question"
);
assert.equal(
  preparedQ22bPageJson.elements[0].name,
  "wq_02_reproduction_read_the_list_of_pregnancy_outcomes_in_ord",
  "Q22b must begin the next page"
);
assert.equal(preparedQ22bPageJson.elements[0].isRequired, true, "Q22b must require an explicit answer");
const olderOptionalWq = structuredClone(wq);
olderOptionalWq.pages.flatMap((page) => page.elements || [])
  .find((element) => element.name === preparedQ22bPageJson.elements[0].name).isRequired = false;
const restoredConfirmationPage = prepareQuestionnaireSurveyJson(olderOptionalWq).pages
  .find((page) => page.name === preparedQ22bPageJson.name);
assert.equal(restoredConfirmationPage.elements[0].isRequired, true, "Older synced forms must also require Q22b");
const confirmationModel = createSurveyModel({
  pages: [restoredConfirmationPage, preparedComparisonPageJson],
});
confirmationModel.setValue("wq_02_reproduction_check_12", 1);
const confirmationQuestion = confirmationModel.getQuestionByName(preparedQ22bPageJson.elements[0].name);
assert.equal(confirmationQuestion.isVisible, true);
assert.equal(confirmationQuestion.value, undefined, "Q22b must not receive an automatic answer");
assert.equal(confirmationModel.nextPage(), false, "Blank Q22b must block Next");
assert.equal(confirmationModel.currentPage.name, restoredConfirmationPage.name);
assert.equal(confirmationModel.validate(), false, "Blank Q22b must block final submission");
confirmationQuestion.value = 1;
assert.equal(confirmationModel.validate(), true, "Explicit agreement must allow validation");
assert.equal(confirmationModel.nextPage(), true, "Explicit agreement must allow Next");
confirmationQuestion.value = undefined;
confirmationModel.setValue("wq_02_reproduction_check_12", 2);
assert.equal(confirmationQuestion.isVisible, false);
assert.equal(confirmationModel.validate(), true, "Q22b must not block interviews with no pregnancy history");
assert.deepEqual(
  preparedComparisonPageJson.elements.map((element) => element.name),
  [
    "wq_reproduction_comparison_table",
    "wq_02_reproduction_compare_12_with_number_of_pregnancy_outcom",
  ],
  "The comparison table and calculated Q29 must occupy their own page"
);
const comparisonVisibilityModel = createWqModel();
comparisonVisibilityModel.setValue("wq_02_reproduction_check_12", 1);
const comparisonVisibilityPage = comparisonVisibilityModel.pages.find(
  (page) => page.name === "page_02d_reproduction_comparison"
);
assert.deepEqual(
  getVisiblePageQuestions(comparisonVisibilityPage).map((question) => question.name),
  ["wq_reproduction_comparison_table"],
  "The comparison page must display its table instead of opening as a blank page"
);
const postComparisonPageJson = preparedWq.pages.find(
  (page) => page.name === "page_02e_reproduction_after_comparison"
);
assert.equal(
  postComparisonPageJson.elements[0].name,
  "wq_02_reproduction_did_you_ever_experience_a_delivery_by_caes",
  "Q30 must always begin the page after the Q29 comparison"
);
const otherPregnanciesJson = reproductionFollowUpPageJson.elements.find(
  (element) => element.name === WQ_OTHER_PREGNANCIES_FIELD
);
assert.deepEqual(
  wq.pages.slice(1, 4).map((page) => page.name),
  ["page_02_reproduction", "page_02a_pregnancy_history", "page_02b_reproduction_follow_up"],
  "WQ reproduction must flow from Q1-Q13 to pregnancy history and then Q22 onward"
);
assert.deepEqual(
  wq.pages.slice(1, 4).map((page) => page.title?.default),
  ["02-Reproduction", "02-Reproduction", "02-Reproduction"],
  "All three internal reproduction pages must display as one logical 02-Reproduction section"
);
assert.equal(
  reproductionPageJson.elements.at(-1)?.sourceCode,
  "13",
  "The first reproduction section must end at Q13"
);
assert.deepEqual(
  pregnancyHistoryPageJson.elements.map((element) => element.sourceCode),
  ["14"],
  "The pregnancy-history section must contain only the Q14-Q21 repeat workflow"
);
assert.equal(
  reproductionFollowUpPageJson.elements[0]?.sourceCode,
  "22_i",
  "The reproduction follow-up section must begin at Q22_i"
);
const pregnancyGroupJson = pregnancyHistoryJson.templateElements.find(
  (element) => element.name === WQ_PREGNANCY_GROUP_FIELD
);
assert.deepEqual(
  { readOnly: pregnancyGroupJson?.readOnly, visible: pregnancyGroupJson?.visible },
  { readOnly: true, visible: false },
  "Pregnancy group metadata must remain hidden and read-only"
);
assert.equal(pregnancyPluralityJson.sourceCode, "15_i");
assert.deepEqual(
  pregnancyHistoryJson.templateElements.filter((element) => element.sourceCode).map((element) => element.sourceCode),
  ["15_i", "16_i", "17_i", "18_i", "19_i", "20_i", "21_i"],
  "Each repeated pregnancy must contain only Q15_i through Q21_i"
);
assert.equal(pregnancyPlurality.readOnly, false, "Q15_i must remain answerable");
pregnancyPlurality.__nativePanelRowNumber = 1;
assert.match(
  getNativeQuestionTitle(pregnancyPlurality),
  /Think back to your first pregnancy/,
  "Q15_i should use first-pregnancy wording for the first repeat row"
);
const pregnancyHistoryQuestion = question(model, "wq_pregnancy_history");
model.setValue(WQ_OTHER_PREGNANCIES_FIELD, 1);
assert.equal(requestNextWqPregnancy(model), true);
assert.equal(Number.isFinite(pregnancyHistoryQuestion.dynamicAddRequestToken), true);
assert.equal(model.getValue(WQ_OTHER_PREGNANCIES_FIELD), undefined);
pregnancyHistoryQuestion.addPanel();
const secondPregnancyPlurality = panelQuestion(
  pregnancyHistoryQuestion.panels[1],
  "pregnancy_02_reproduction_if_i_1_think_back_to_your_first_pregnancy"
);
secondPregnancyPlurality.__nativePanelRowNumber = 2;
assert.match(
  getNativeQuestionTitle(secondPregnancyPlurality),
  /Think back to your next pregnancy/,
  "Q15_i should use next-pregnancy wording after the first repeat row"
);
assert.equal(pregnancyOutcomeCheckJson.sourceCode, "23_i");
assert.equal(otherPregnanciesJson.sourceCode, "22_i");
assert.deepEqual(
  otherPregnanciesJson.choices.map((choice) => choice.value),
  [1, 2],
  "Q22_i must retain the Excel Yes and No option codes"
);
assert.equal(
  otherPregnanciesJson.renderAs,
  "wq_pregnancy_gap_review",
  "Q22_i must use the ordered pregnancy-gap review renderer"
);
const pregnancySinceLastJson = reproductionFollowUpPageJson.elements.find(
  (element) => element.sourceCode === "22a"
);
assert.equal(
  pregnancySinceLastJson.renderAs,
  "wq_pregnancy_since_last",
  "Q22a must append a pregnancy through its dedicated renderer"
);
assert.deepEqual(
  pregnancySinceLastJson.choices.map((choice) => choice.value),
  [1, 2],
  "Q22a must retain the Excel Yes and No option codes"
);
const pregnancyHistoryConfirmationJson = reproductionFollowUpPageJson.elements.find(
  (element) => element.sourceCode === "22b"
);
assert.equal(pregnancyHistoryConfirmationJson.type, "radiogroup");
assert.equal(
  pregnancyHistoryConfirmationJson.renderAs,
  "wq_pregnancy_history_confirmation",
  "Q22b must review the ordered pregnancy table through its dedicated renderer"
);
assert.deepEqual(
  pregnancyHistoryConfirmationJson.choices.map((choice) => choice.value),
  [1, 2],
  "Q22b must retain the Excel Yes and No option codes"
);
const structureIdJson = wq.pages
  .find((page) => page.name === "page_01_respondent_background")
  .elements.find((element) => element.name === "wq_enter_structure_id_woman");
assert.equal(
  structureIdJson.type,
  "text",
  "The prefilled 11-digit structure-ID question must stay a text field so prefill writes render"
);
assert.ok(
  pregnancyHistoryPageJson.elements.length === 1
    && pregnancyHistoryPageJson.elements[0] === pregnancyHistoryJson
    && reproductionFollowUpPageJson.elements[0] === otherPregnanciesJson,
  "Q14 pregnancy history must occupy its own page and Q22_i must start the following page"
);
assert.deepEqual(
  reproductionFollowUpPageJson.elements
    .slice(
      reproductionFollowUpPageJson.elements.indexOf(otherPregnanciesJson),
      reproductionFollowUpPageJson.elements.indexOf(otherPregnanciesJson) + 9
    )
    .map((element) => element.sourceCode),
  ["22_i", "22a", "22b", "23_i", "24_i", "25_i", "26_i", "27_i", "28_i"],
  "Q22a and Q22b must follow Q22_i before Q23_i through Q28_i"
);
assert.equal(pregnancyOutcomeCheckJson.calculated, true);
assert.equal(
  pregnancyOutcomeCheckJson.renderAs,
  "wq_pregnancy_outcome_review",
  "Q23_i must display the calculated outcome for every ordered pregnancy child row"
);
assert.equal(pregnancyOutcome.getType(), "radiogroup");
assert.equal(pregnancyOutcomeJson.sourceType, "select_one");
assert.deepEqual(
  pregnancyOutcomeJson.choices.map((choice) => choice.value),
  [1, 2, 3, 4],
  "Every Q16_i baby row must keep all four coded outcome options"
);
pregnancyPlurality.value = 1;
assert.match(
  getNativeQuestionTitle(pregnancyOutcome),
  /Was the baby born alive, born dead, or did you have a miscarriage or abortion\?/,
  "Q16_i must use the single-pregnancy wording when Q15_i is Single"
);
pregnancyOutcome.value = 1;
assert.equal(
  criedMovedBreathed.isVisible,
  false,
  "Q16_i born alive must skip Q17_i for that baby"
);
assert.equal(
  panelQuestion(
    pregnancyPanel,
    "pregnancy_02_reproduction_what_name_was_given_to_the_baby"
  ).isVisible,
  true,
  "Q16_i born alive must continue at Q18_i for that baby"
);
pregnancyPlurality.value = 3;
assert.deepEqual(getWqMultipleBirthRow(pregnancyPanel), { count: 3, index: 1, plurality: 3 });
assert.match(
  getNativeQuestionTitle(pregnancyOutcome),
  /Was the first baby in this pregnancy born alive or born dead\?/,
  "Q16_i must use first-baby wording for the first baby of a multiple pregnancy"
);
assert.equal(
  shouldShowWqPregnancyHistoryQuestion(pregnancyPlurality, getWqMultipleBirthRow(pregnancyPanel)),
  true
);
panelQuestion(pregnancyPanel, WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = 3;
panelQuestion(pregnancyPanel, WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = 2;
const secondBabyOutcome = panelQuestion(
  pregnancyHistoryQuestion.panels[1],
  "pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor"
);
panelQuestion(
  pregnancyHistoryQuestion.panels[1],
  WQ_MULTIPLE_BIRTH_COUNT_FIELD
).value = 3;
panelQuestion(
  pregnancyHistoryQuestion.panels[1],
  WQ_MULTIPLE_BIRTH_INDEX_FIELD
).value = 2;
secondBabyOutcome.value = 2;
assert.match(
  getNativeQuestionTitle(secondBabyOutcome),
  /Was the next baby in this pregnancy born alive or born dead\?/,
  "Q16_i must use next-baby wording for later babies of a multiple pregnancy"
);
assert.equal(
  pregnancyOutcome.value,
  1,
  "Baby 1 must retain its own Q16_i answer when baby 2 is recorded"
);
assert.equal(
  secondBabyOutcome.value,
  2,
  "Baby 2 must store its Q16_i answer separately in the same repeat-column field"
);
assert.equal(
  shouldShowWqPregnancyHistoryQuestion(pregnancyPlurality, getWqMultipleBirthRow(pregnancyPanel)),
  false,
  "Continuation rows must start at Q16_i instead of asking Q15_i again"
);
panelQuestion(pregnancyPanel, WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = 3;
function mockPregnancyRow(values) {
  return {
    getQuestionByName(name) {
      return { value: values[name] };
    },
  };
}
const groupedPregnancyRows = groupWqPregnancyHistoryPanels([
  mockPregnancyRow({
    [WQ_PREGNANCY_GROUP_FIELD]: 1,
    [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 1,
    [WQ_MULTIPLE_BIRTH_COUNT_FIELD]: 2,
  }),
  mockPregnancyRow({
    [WQ_PREGNANCY_GROUP_FIELD]: 1,
    [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 2,
    [WQ_MULTIPLE_BIRTH_COUNT_FIELD]: 2,
  }),
  mockPregnancyRow({
    [WQ_PREGNANCY_GROUP_FIELD]: 2,
    [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 1,
    [WQ_MULTIPLE_BIRTH_COUNT_FIELD]: 3,
  }),
  mockPregnancyRow({
    [WQ_PREGNANCY_GROUP_FIELD]: 2,
    [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 2,
    [WQ_MULTIPLE_BIRTH_COUNT_FIELD]: 3,
  }),
  mockPregnancyRow({
    [WQ_PREGNANCY_GROUP_FIELD]: 2,
    [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 3,
    [WQ_MULTIPLE_BIRTH_COUNT_FIELD]: 3,
  }),
]);
assert.deepEqual(
  groupedPregnancyRows.map((group) => ({
    babies: group.rows.map((row) => row.multipleBirth.index),
    groupIndex: group.groupIndex,
  })),
  [
    { babies: [1, 2], groupIndex: 1 },
    { babies: [1, 2, 3], groupIndex: 2 },
  ],
  "Twins and triplets must remain grouped under their own pregnancy"
);
assert.deepEqual(
  groupedPregnancyRows.flatMap((group, groupPosition) =>
    group.rows.map((_, childPosition) =>
      getWqPregnancyReviewLabel(groupPosition, childPosition)
    )
  ),
  ["Pregnancy 1", "", "Pregnancy 2", "", ""],
  "The pregnancy review must label each pregnancy once instead of presenting each baby as another pregnancy"
);
const reorderedPregnancyRows = reorderWqPregnancyHistoryValues(
  [
    {
      marker: "pregnancy-1-baby-1",
      [WQ_PREGNANCY_GROUP_FIELD]: 1,
      [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 1,
    },
    {
      marker: "pregnancy-1-baby-2",
      [WQ_PREGNANCY_GROUP_FIELD]: 1,
      [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 2,
    },
    {
      marker: "pregnancy-2-baby-1",
      [WQ_PREGNANCY_GROUP_FIELD]: 2,
      [WQ_MULTIPLE_BIRTH_INDEX_FIELD]: 1,
    },
  ],
  1,
  0
);
assert.deepEqual(
  reorderedPregnancyRows.map((row) => ({
    group: row[WQ_PREGNANCY_GROUP_FIELD],
    marker: row.marker,
  })),
  [
    { group: 1, marker: "pregnancy-2-baby-1" },
    { group: 2, marker: "pregnancy-1-baby-1" },
    { group: 2, marker: "pregnancy-1-baby-2" },
  ],
  "Moving Pregnancy 2 above Pregnancy 1 must renumber both pregnancies and keep twins together"
);
const insertedPregnancyRows = insertLatestWqPregnancyGroupAt(
  [
    { marker: "pregnancy-1-baby-1", [WQ_PREGNANCY_GROUP_FIELD]: 1 },
    { marker: "pregnancy-1-baby-2", [WQ_PREGNANCY_GROUP_FIELD]: 1 },
    { marker: "pregnancy-2-baby-1", [WQ_PREGNANCY_GROUP_FIELD]: 2 },
    { marker: "new-pregnancy-baby-1", [WQ_PREGNANCY_GROUP_FIELD]: 3 },
    { marker: "new-pregnancy-baby-2", [WQ_PREGNANCY_GROUP_FIELD]: 3 },
  ],
  1
);
assert.deepEqual(
  insertedPregnancyRows.map((row) => [row[WQ_PREGNANCY_GROUP_FIELD], row.marker]),
  [
    [1, "pregnancy-1-baby-1"],
    [1, "pregnancy-1-baby-2"],
    [2, "new-pregnancy-baby-1"],
    [2, "new-pregnancy-baby-2"],
    [3, "pregnancy-2-baby-1"],
  ],
  "A pregnancy added at a Q22_i gap must be inserted there with all children attached"
);
assert.equal(
  getWqPregnancyGapPrompt(1, 0),
  "Were there any other pregnancies before Pregnancy 1?"
);
assert.equal(
  getWqPregnancyGapPrompt(3, 1),
  "Were there any other pregnancies between Pregnancy 1 and Pregnancy 2?"
);
assert.deepEqual(
  getWqPregnancyChildSummary({
    getQuestionByName(name) {
      if (name === "pregnancy_02_reproduction_what_name_was_given_to_the_baby") {
        return { value: "Asha" };
      }
      if (name === "pregnancy_02_reproduction_is_name_a_boy_or_a_girl") {
        return { value: 2, getDisplayValue: () => "Girl" };
      }
      if (name === WQ_PREGNANCY_BIRTH_RESULT_FIELD) {
        return { value: 2 };
      }
      if (name === WQ_PREGNANCY_SIGN_OF_LIFE_FIELD) {
        return { value: 2 };
      }
      if (name === WQ_PREGNANCY_DURATION_FIELD) {
        return { value: { weeks: "08", months: "02" } };
      }
      if (name === "pregnancy_02_reproduction_check_16_and_17_type_of_pregnancy_outcome") {
        return { value: { day: "17", month: "06", year: "2021" } };
      }
      return null;
    },
  }),
  {
    bornStatus: "Born Dead",
    name: "Asha",
    outcome: "Miscarriage",
    outcomeYear: "2021",
    pregnancyLasts: "08 weeks",
    sex: "Girl",
  },
  "Pregnancy summaries must show one saved duration unit for each child"
);
pregnancyHistoryQuestion.removePanel(1);
panelQuestion(pregnancyPanel, WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = undefined;
panelQuestion(pregnancyPanel, WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = undefined;
pregnancyPlurality.value = undefined;
assert.equal(pregnancyOutcomeDate.getType(), "multipletext");
assert.deepEqual(pregnancyOutcomeDate.items.map((item) => item.name), ["day", "month", "year"]);
assert.deepEqual(
  pregnancyOutcomeDate.items.map((item) => item.inputType),
  ["text", "text", "text"],
  "Q20_i date components must use text storage so leading zeroes survive native entry"
);
assert.equal(
  normalizeMultipleTextInputValue(pregnancyOutcomeDate.items[1], "02").value,
  "02",
  "Q20_i month must retain its leading zero through the native input pipeline"
);
assert.equal(pregnancyDuration.getType(), "multipletext");
assert.equal(pregnancyDuration.name, WQ_PREGNANCY_DURATION_FIELD);
assert.deepEqual(pregnancyDuration.items.map((item) => item.name), ["weeks", "months"]);
assert.deepEqual(
  pregnancyDuration.items.map((item) => ({
    inputType: item.inputType,
    maxLength: item.maxLength,
  })),
  [
    { inputType: "text", maxLength: 2 },
    { inputType: "text", maxLength: 2 },
  ],
  "Q21_i selected duration value must preserve two-digit entries while using the numeric keyboard"
);
pregnancyDuration.value = { weeks: "01" };
assert.equal(
  normalizeMultipleTextInputValue(pregnancyDuration.items[0], "01").value,
  "01",
  "Q21_i weeks must retain its leading zero through the native input pipeline"
);
assert.deepEqual(
  pregnancyDuration.value,
  { weeks: "01" },
  "Q21_i must retain the selected unit and its leading zero"
);
pregnancyDuration.value = undefined;
assert.equal(pregnancyDeathAge.getType(), "multipletext");
assert.deepEqual(pregnancyDeathAge.items.map((item) => item.name), ["days", "months", "years"]);
pregnancyOutcome.value = 2;
assert.equal(criedMovedBreathed.isVisible, true);
assert.equal(pregnancyOutcomeDate.isVisible, false);
criedMovedBreathed.value = 2;
assert.equal(pregnancyOutcomeDate.isVisible, true);
assert.equal(pregnancyDuration.isVisible, true);
pregnancyBabyName.value = "Asha";
assert.match(getNativeQuestionTitle(pregnancyOutcomeDate), /Born dead/);
assert.match(getNativeQuestionTitle(pregnancyOutcomeDate), /pregnancy end/);
pregnancyOutcome.value = 1;
assert.doesNotMatch(getNativeQuestionTitle(pregnancyOutcomeDate), /Born alive/i);
assert.match(getNativeQuestionTitle(pregnancyOutcomeDate), /Asha born/);
pregnancyBabySex.value = 1;
assert.match(getNativeQuestionTitle(pregnancyChildAge), /Asha at his last birthday/);
assert.match(getNativeQuestionTitle(pregnancyDeathAge), /Asha when he died/);
pregnancyBabySex.value = 2;
assert.match(getNativeQuestionTitle(pregnancyChildAge), /Asha at her last birthday/);
assert.match(getNativeQuestionTitle(pregnancyDeathAge), /Asha when she died/);
pregnancyOutcome.value = 3;
assert.equal(pregnancyOutcomeDate.isVisible, true);
assert.equal(pregnancyDuration.isVisible, true);
assert.match(getNativeQuestionTitle(pregnancyOutcomeDate), /Miscarriage/);
pregnancyDuration.value = { months: "06" };
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_OUTCOME_FIELD).value, 3);
assert.deepEqual(pregnancyDuration.value, { months: "06" });
pregnancyDuration.value = { months: "07" };
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_OUTCOME_FIELD).value, 2);
pregnancyOutcome.value = 4;
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_OUTCOME_FIELD).value, 4);
assert.match(getNativeQuestionTitle(pregnancyOutcomeDate), /Abortion/);
question(model, WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 2;
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_CHILD_LINE_FIELD).value, "00");
assert.equal(question(model, WQ_PREGNANCY_CHILD_LINE_FIELD).readOnly, true);
question(model, WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_CHILD_LINE_FIELD).readOnly, false);
pregnancyOutcome.value = undefined;
criedMovedBreathed.value = undefined;
pregnancyDuration.value = undefined;
applyWqPregnancyHistoryCalculations(model);
assert.equal(question(model, WQ_PREGNANCY_OUTCOME_FIELD).value, undefined);
pregnancyDeathAge.value = { months: "03" };
applyWqPregnancyHistoryCalculations(model);
assert.deepEqual(pregnancyDeathAge.value, { months: "03", days: "00", years: "00" });
assert.equal(
  calculateWqPregnancyHistoryOutcomeValue({
    [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: 2,
    [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: 1,
    [WQ_PREGNANCY_DURATION_FIELD]: { weeks: "08" },
  }),
  1
);
assert.equal(shouldRecalculateWqPregnancyHistory(WQ_PREGNANCY_DURATION_FIELD), true);

const childLoopModel = createWqModel();
childLoopModel.setValue("wq_husband_partner_line_number", "97");
const childLoopHistory = question(childLoopModel, "wq_pregnancy_history");
function addChildLoopHistoryRow({ birthResult, childIndex = 1, duration, groupIndex, name, signOfLife }) {
  childLoopHistory.addPanel();
  const panel = childLoopHistory.panels.at(-1);
  panel.getQuestionByName(WQ_PREGNANCY_GROUP_FIELD).value = groupIndex;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = childIndex;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = 1;
  panel.getQuestionByName(WQ_PREGNANCY_BIRTH_RESULT_FIELD).value = birthResult;
  panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value = name;
  if (signOfLife !== undefined) {
    panel.getQuestionByName(WQ_PREGNANCY_SIGN_OF_LIFE_FIELD).value = signOfLife;
  }
  if (duration !== undefined) {
    panel.getQuestionByName(WQ_PREGNANCY_DURATION_FIELD).value = duration;
  }
}
addChildLoopHistoryRow({ birthResult: 1, groupIndex: 1, name: "Asha" });
addChildLoopHistoryRow({ birthResult: 2, groupIndex: 2, name: "Ravi", signOfLife: 1 });
addChildLoopHistoryRow({ birthResult: 2, duration: { months: "08" }, groupIndex: 3, name: "Stillborn", signOfLife: 2 });
applyWqPregnancyHistoryCalculations(childLoopModel);
const childLoop = question(childLoopModel, WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
assert.equal(childLoop.panels.length, 1, "Q24_i-Q28_i must expose only the first Born Alive child");
assert.equal(hasIncompleteWqBornAliveChildFollowups(childLoopModel), true);
assert.deepEqual(
  childLoop.panels.map((panel) =>
    panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value
  ),
  ["Asha"],
  "The born-alive loop must begin with the first child in pregnancy order"
);
const firstChildFollowup = childLoop.panels[0];
const firstChildAlive = firstChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD);
const firstChildAge = firstChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_AGE_FIELD);
const firstChildLivingWith = firstChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD);
const firstChildLine = firstChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD);
const firstChildDeathAge = firstChildFollowup.getQuestionByName(WQ_PREGNANCY_DEATH_AGE_FIELD);
firstChildAlive.value = 1;
assert.equal(firstChildAge.isVisible, true, "Q24_i Yes must show Q25_i");
assert.equal(firstChildLivingWith.isVisible, true, "Q24_i Yes must show Q26_i");
assert.equal(firstChildLine.isVisible, false, "Q27_i must wait for Q26_i Yes");
assert.equal(firstChildDeathAge.isVisible, false, "Q24_i Yes must skip Q28_i");
firstChildLivingWith.value = 1;
assert.equal(firstChildLine.isVisible, true, "Q26_i Yes must show Q27_i");
firstChildLivingWith.value = 2;
assert.equal(firstChildLine.isVisible, false, "Q26_i No must hide Q27_i");
applyWqPregnancyHistoryCalculations(childLoopModel);
assert.equal(
  childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "96",
  "A still-alive child not living with the respondent must retain a unique reverse line number"
);
assert.equal(childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).readOnly, true);
childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(childLoopModel);
assert.equal(
  childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "96",
  "The first resident child must continue after husband line 97"
);
childLoop.panels[0].getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
assert.equal(typeof childLoop.wqAdvanceToNextChild, "function");
childLoop.wqAdvanceToNextChild();
assert.equal(
  childLoop.panels[0].getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value,
  1,
  "Adding one child's details to the table must persist its committed state"
);
assert.equal(
  childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).readOnly,
  true,
  "Q27_i must be app-generated and read-only"
);
assert.equal(childLoop.panels.length, 2, "Saving the first child must activate exactly one next child");
assert.equal(
  childLoop.panels[1].getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value,
  "Ravi",
  "The next Born Alive child must open only after the prior child is committed"
);
const secondChildFollowup = childLoop.panels[1];
secondChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
secondChildFollowup.getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(childLoopModel);
assert.equal(
  childLoop.panels[1].getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "95",
  "Each later resident child must receive the next distinct reverse Q27_i number"
);
childLoop.panels[1].getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(childLoopModel);
assert.equal(hasIncompleteWqBornAliveChildFollowups(childLoopModel), false);

const wrappedChildLineModel = createWqModel();
wrappedChildLineModel.setValue("wq_husband_partner_line_number", "02");
const wrappedHistory = question(wrappedChildLineModel, "wq_pregnancy_history");
for (const [index, name] of ["Piku", "Rohu", "Rk"].entries()) {
  wrappedHistory.addPanel();
  const panel = wrappedHistory.panels.at(-1);
  panel.getQuestionByName(WQ_PREGNANCY_GROUP_FIELD).value = index + 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = 1;
  panel.getQuestionByName(WQ_PREGNANCY_BIRTH_RESULT_FIELD).value = 1;
  panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value = name;
}
applyWqPregnancyHistoryCalculations(wrappedChildLineModel);
const wrappedLoop = question(wrappedChildLineModel, WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
for (const expectedLine of ["01", "00", "99"]) {
  const active = wrappedLoop.panels.at(-1);
  active.getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
  active.getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
  applyWqPregnancyHistoryCalculations(wrappedChildLineModel);
  assert.equal(
    wrappedLoop.panels.at(-1).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
    expectedLine,
    `Reverse Q27_i numbering must allocate ${expectedLine} without repeating 01`
  );
  wrappedLoop.panels.at(-1).getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
  wrappedLoop.wqAdvanceToNextChild();
}
wrappedHistory.removePanel(1);
wrappedHistory.panels.forEach((panel, index) => {
  panel.getQuestionByName(WQ_PREGNANCY_GROUP_FIELD).value = index + 1;
});
applyWqPregnancyHistoryCalculations(wrappedChildLineModel);
assert.deepEqual(
  wrappedLoop.panels.map((panel) =>
    panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value
  ),
  ["Piku", "Rk"],
  "Deleting one pregnancy must remove only its child follow-up and preserve remaining saved children after renumbering"
);
assert.ok(
  wrappedLoop.panels.every(
    (panel) => Number(panel.getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value) === 1
  ),
  "Remaining pregnancies must retain their completed child details"
);

const nonResidentChildLineModel = createWqModel();
nonResidentChildLineModel.setValue("wq_husband_partner_line_number", "01");
const nonResidentHistory = question(nonResidentChildLineModel, "wq_pregnancy_history");
for (const [index, name] of ["One", "Two"].entries()) {
  nonResidentHistory.addPanel();
  const panel = nonResidentHistory.panels.at(-1);
  panel.getQuestionByName(WQ_PREGNANCY_GROUP_FIELD).value = index + 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = 1;
  panel.getQuestionByName(WQ_PREGNANCY_BIRTH_RESULT_FIELD).value = 1;
  panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value = name;
}
applyWqPregnancyHistoryCalculations(nonResidentChildLineModel);
const nonResidentLoop = question(nonResidentChildLineModel, WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
for (const expectedLine of ["00", "99"]) {
  const active = nonResidentLoop.panels.at(-1);
  active.getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
  active.getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 2;
  applyWqPregnancyHistoryCalculations(nonResidentChildLineModel);
  assert.equal(
    nonResidentLoop.panels.at(-1).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
    expectedLine,
    `Non-resident still-alive children must receive distinct reverse line ${expectedLine}`
  );
  nonResidentLoop.panels.at(-1).getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
  nonResidentLoop.wqAdvanceToNextChild();
}

// Q27_i with the BHQ roster attached: Q26_i Yes shows the child's roster line
// number; Q26_i No keeps reverse numbering, and roster matches do not consume
// a reverse slot.
const rosterChildLineModel = createWqModel();
rosterChildLineModel.setValue("wq_husband_partner_line_number", "97");
attachWqHouseholdRoster(rosterChildLineModel, [
  { member_name: "Asha", sex: 2, line_number: 4, individual_id: "hh-04" },
  { member_name: " Ravi  Kumar ", sex: 1, line_number: 7, individual_id: "hh-07" },
]);
const rosterHistory = question(rosterChildLineModel, "wq_pregnancy_history");
for (const [index, name] of ["Asha", "Ravi Kumar", "Away"].entries()) {
  rosterHistory.addPanel();
  const panel = rosterHistory.panels.at(-1);
  panel.getQuestionByName(WQ_PREGNANCY_GROUP_FIELD).value = index + 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_INDEX_FIELD).value = 1;
  panel.getQuestionByName(WQ_MULTIPLE_BIRTH_COUNT_FIELD).value = 1;
  panel.getQuestionByName(WQ_PREGNANCY_BIRTH_RESULT_FIELD).value = 1;
  panel.getQuestionByName("pregnancy_02_reproduction_what_name_was_given_to_the_baby").value = name;
}
applyWqPregnancyHistoryCalculations(rosterChildLineModel);
const rosterLoop = question(rosterChildLineModel, WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
function rosterChildPanel(index) {
  return rosterLoop.panels[index];
}
rosterChildPanel(0).getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
rosterChildPanel(0).getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(rosterChildLineModel);
assert.equal(
  rosterChildPanel(0).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "04",
  "Q26_i Yes must show the child's BHQ roster line number in Q27_i"
);
rosterChildPanel(0).getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
rosterLoop.wqAdvanceToNextChild();
rosterChildPanel(1).getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
rosterChildPanel(1).getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 1;
applyWqPregnancyHistoryCalculations(rosterChildLineModel);
assert.equal(
  rosterChildPanel(1).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "07",
  "Q27_i roster lookup must tolerate case and spacing differences in the roster name"
);
rosterChildPanel(1).getQuestionByName(WQ_FOLLOWUP_COMPLETED_FIELD).value = 1;
rosterLoop.wqAdvanceToNextChild();
rosterChildPanel(2).getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 1;
rosterChildPanel(2).getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 2;
applyWqPregnancyHistoryCalculations(rosterChildLineModel);
assert.equal(
  rosterChildPanel(2).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "96",
  "Q26_i No must keep the reverse numbering, unaffected by roster-matched siblings"
);
rosterChildPanel(0).getQuestionByName(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD).value = 2;
applyWqPregnancyHistoryCalculations(rosterChildLineModel);
assert.equal(
  rosterChildPanel(0).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "96",
  "Switching Q26_i from Yes to No must fall back to the reverse numbering"
);
assert.equal(
  rosterChildPanel(2).getQuestionByName(WQ_PREGNANCY_CHILD_LINE_FIELD).value,
  "95",
  "Reverse numbers must stay unique after Q26_i answers change"
);
childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_ALIVE_FIELD).value = 2;
assert.equal(childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_CHILD_AGE_FIELD).isVisible, false);
assert.equal(childLoop.panels[0].getQuestionByName(WQ_PREGNANCY_DEATH_AGE_FIELD).isVisible, true, "Q24_i No must skip to Q28_i");
childLoopModel.setValue("wq_02_reproduction_how_many_sons_live_with_you", "01");
childLoopModel.setValue("wq_02_reproduction_how_many_daugthers_live_with_you", "00");
childLoopModel.setValue("wq_02_reproduction_how_many_sons_are_alive_but_do_not_live_wi", "00");
childLoopModel.setValue("wq_02_reproduction_how_many_daugthers_are_alive_but_do_not_li", "00");
childLoopModel.setValue("wq_02_reproduction_how_many_boys_have_died", "01");
childLoopModel.setValue("wq_02_reproduction_how_many_girls_have_died", "00");
childLoopModel.setValue("wq_02_reproduction_how_many_miscarriages_abortions_and_stillb", "01");
applyWqReproductionSummary(childLoopModel);
assert.deepEqual(calculateWqReproductionComparison(childLoopModel), {
  summary: { living: 1, elsewhere: 0, died: 1, losses: 1 },
  detailed: { living: 1, elsewhere: 0, died: 1, losses: 1 },
});
assert.equal(
  hasWqReproductionComparisonDeficit(childLoopModel),
  false,
  "Equal detailed and earlier-summary totals must allow forward navigation"
);
applyWqReproductionComparisonResult(childLoopModel);
assert.equal(
  childLoopModel.getValue(WQ_REPRODUCTION_COMPARISON_RESULT_FIELD),
  1,
  "Q29 must store 1 when the detailed total equals the earlier-summary total"
);
childLoopModel.setValue("wq_02_reproduction_how_many_sons_live_with_you", "02");
assert.equal(
  hasWqReproductionComparisonDeficit(childLoopModel),
  true,
  "A lower detailed-history total must block forward navigation"
);
applyWqReproductionComparisonResult(childLoopModel);
assert.equal(
  childLoopModel.getValue(WQ_REPRODUCTION_COMPARISON_RESULT_FIELD),
  2,
  "Q29 must store 2 when the detailed total is less than the earlier-summary total"
);
childLoopModel.setValue("wq_02_reproduction_how_many_sons_live_with_you", "00");
assert.equal(
  hasWqReproductionComparisonDeficit(childLoopModel),
  false,
  "A greater detailed-history total must allow forward navigation"
);

model.setValue("wq_pregnant", 2);
model.setValue("wq_02_reproduction_when_did_your_last_menstrual_period_start", 995);
assert.equal(
  isVisible(model, "wq_02_reproduction_check_32_if_not_pregnant_or_unsure"),
  false,
  "Q33c must wait until Q33b says LMP was more than 6 months ago"
);
assert.equal(
  isVisible(model, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"),
  false,
  "Q34 must wait until both Q33b and Q33c route to it"
);
model.setValue("wq_02_reproduction_check_33a_if_last_menstrual_period_6_month", 2);
assert.equal(isVisible(model, "wq_02_reproduction_check_32_if_not_pregnant_or_unsure"), false);
assert.equal(isVisible(model, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"), false);
model.setValue("wq_02_reproduction_check_33a_if_last_menstrual_period_6_month", 1);
assert.equal(isVisible(model, "wq_02_reproduction_check_32_if_not_pregnant_or_unsure"), true);
assert.equal(isVisible(model, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"), false);
model.setValue("wq_02_reproduction_check_32_if_not_pregnant_or_unsure", 2);
assert.equal(isVisible(model, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"), false);
model.setValue("wq_02_reproduction_check_32_if_not_pregnant_or_unsure", 1);
assert.equal(isVisible(model, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"), true);

model.setValue(WQ_AGE_FIELD, 30);
model.setValue("wq_pregnancy_tracking_eligible", 2);
assert.equal(model.getPageByName("page_03_other_health_issues").isVisible, true, "Tracking ineligibility must not hide health questions");
assert.equal(model.getPageByName("page_04_husband_background_woman_work").isVisible, false, "Husband/background section stays hidden at every site");
model.setValue("wq_pregnancy_tracking_eligible", 1);
assert.equal(model.getPageByName("page_03_other_health_issues").isVisible, true);
assert.equal(model.getPageByName("page_04_husband_background_woman_work").isVisible, false);

// Boundary ages apply even when current pregnancy continues the interview.
for (const age of [undefined, 17, 18, 44, 45, "18", "44"]) {
  model.setValue(WQ_AGE_FIELD, age);
  assert.equal(model.getPageByName("page_03_other_health_issues").isVisible,
    age !== undefined && Number(age) >= 18 && Number(age) <= 44, `Health section age ${age}`);
  assert.equal(model.getPageByName("page_04_husband_background_woman_work").isVisible, false);
}
model.setValue(WQ_AGE_FIELD, 30);

// A pre-update cached draft keeps saved hidden answers and applies the new gates.
const cachedWq = structuredClone(wq);
for (const page of cachedWq.pages) {
  if (page.name === "page_03_other_health_issues" || page.name === "page_04_husband_background_woman_work") {
    delete page.visibleIf;
  }
}
for (const site of [1, 2, 3, 4]) {
  const restored = createSurveyModel(prepareQuestionnaireSurveyJson(cachedWq));
  const savedHealth = "wq_03_other_health_issues_do_you_currently_have_diabetes";
  const savedHusband = wqSection4.elements.find((element) => element.type !== "html").name;
  restored.data = { site_id: site, [WQ_AGE_FIELD]: 45, [savedHealth]: 1, [savedHusband]: 1 };
  assert.equal(restored.getPageByName("page_03_other_health_issues").isVisible, false);
  assert.equal(restored.getPageByName("page_04_husband_background_woman_work").isVisible, false);
  assert.equal(restored.getValue(savedHealth), 1);
  assert.equal(restored.getValue(savedHusband), 1);
  assert.equal(restored.visiblePages.some((page) => page.name === "page_04_husband_background_woman_work"), false);
  restored.setValue(WQ_AGE_FIELD, 18);
  assert.equal(restored.getPageByName("page_03_other_health_issues").isVisible, true);
}

const q38Question = question(model, "wq_pregnancy_tracking_eligible");
assert.equal(q38Question.readOnly, true);
const q36Field = "wq_02_reproduction_are_you_or_your_partner_currently_doing_so";
for (const maritalStatus of [2, 3, 4, 5, 6]) {
  model.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, maritalStatus);
  assert.equal(isVisible(model, q36Field), false, `Q36 must be hidden for Q17=${maritalStatus}`);
  assert.equal(
    isVisible(model, WQ_STERILIZATION_FIELD),
    false,
    `Q37 must be hidden for Q17=${maritalStatus}`
  );
  assert.equal(
    isVisible(model, "wq_pregnancy_tracking_eligible"),
    false,
    `Q38 must be hidden for Q17=${maritalStatus}`
  );
}
for (const maritalStatus of [1, 8]) {
  model.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, maritalStatus);
  assert.equal(isVisible(model, q36Field), true, `Q36 must be shown for Q17=${maritalStatus}`);
  assert.equal(isVisible(model, WQ_STERILIZATION_FIELD), true, `Q37 must be shown for Q17=${maritalStatus}`);
  assert.equal(
    isVisible(model, "wq_pregnancy_tracking_eligible"),
    true,
    `Q38 must be shown for Q17=${maritalStatus}`
  );
}

assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 30,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: 995,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  1,
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 25,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: { mode: "date", day: "15", month: "08", year: "2026" },
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  1,
  "A Q33a exact-date object must count as an answered LMP"
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 25,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: { mode: "relative", unit: "weeks", value: "02" },
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  1,
  "A Q33a relative-time object must count as an answered LMP"
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 30,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: 995,
    [WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD]: 1,
    [WQ_NOT_PREGNANT_OR_UNSURE_FIELD]: 1,
    [WQ_HYSTERECTOMY_FIELD]: 1,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  2,
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 30,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: 995,
    [WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD]: 1,
    [WQ_NOT_PREGNANT_OR_UNSURE_FIELD]: 1,
    [WQ_HYSTERECTOMY_FIELD]: 2,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  1,
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 45,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
    [WQ_LMP_FIELD]: 995,
    [WQ_HYSTERECTOMY_FIELD]: 2,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  2,
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 30,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 3,
    [WQ_LMP_FIELD]: 995,
    [WQ_HYSTERECTOMY_FIELD]: 2,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  2,
);
assert.equal(
  calculateWqPregnancyTrackingEligibilityValue({
    [WQ_AGE_FIELD]: 30,
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: 2,
    [WQ_LMP_FIELD]: 994,
    [WQ_HYSTERECTOMY_FIELD]: 2,
    [WQ_STERILIZATION_FIELD]: 4,
  }),
  2,
);

// Q33b converts the mixed Q33a control into days and compares against 180.
const Q33A_INTERVIEW_DATE = { wq_interview_date: "2026-08-29" };
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "date", day: "01", month: "01", year: "2026" },
  }),
  1,
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "date", day: "02", month: "03", year: "2026" },
  }),
  2,
  "A Q33a date 180 days before the interview is not greater than 6 months"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "date", day: "31", month: "01", year: "2026" },
  }),
  1,
  "A Q33a date 181 days before the interview must store Q33b=1"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "relative", unit: "months", value: "07" },
  }),
  1,
  "Seven months ago (210 days) must store Q33b=1"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "relative", unit: "months", value: "05" },
  }),
  2,
  "Five months ago (150 days) must store Q33b=2"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "relative", unit: "days", value: "99" },
  }),
  2,
  "99 days ago must store Q33b=2 at the two-digit entry limit"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "relative", unit: "years", value: "01" },
  }),
  1,
  "One year ago (365 days) must store Q33b=1"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({ ...Q33A_INTERVIEW_DATE, [WQ_LMP_FIELD]: 993 }),
  null,
  "Q33a hysterectomy (993) skips Q33b entirely"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({ ...Q33A_INTERVIEW_DATE, [WQ_LMP_FIELD]: 994 }),
  1,
  "Q33a menopause (994) means LMP was not within 6 months"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({ ...Q33A_INTERVIEW_DATE, [WQ_LMP_FIELD]: 995 }),
  1,
  "Q33a before-last-birth (995) means LMP was not within 6 months"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({ ...Q33A_INTERVIEW_DATE, [WQ_LMP_FIELD]: 996 }),
  1,
  "Q33a never-menstruated (996) means LMP was not within 6 months"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({}),
  null,
  "An unanswered Q33a must not store Q33b"
);
assert.equal(
  calculateWqLmpMoreThanSixMonthsValue({
    ...Q33A_INTERVIEW_DATE,
    [WQ_LMP_FIELD]: { mode: "date", day: "15", month: "", year: "2026" },
  }),
  null,
  "A partially entered Q33a date must not store Q33b"
);

// Q33c mirrors Q32: not pregnant or unsure stores 1, pregnant stores 2.
assert.equal(calculateWqNotPregnantOrUnsureValue({ wq_pregnant: 2 }), 1);
assert.equal(calculateWqNotPregnantOrUnsureValue({ wq_pregnant: 98 }), 1);
assert.equal(calculateWqNotPregnantOrUnsureValue({ wq_pregnant: 1 }), 2);
assert.equal(calculateWqNotPregnantOrUnsureValue({}), null);

// The dashboard applier stores both checks automatically and routes the flow.
const lmpChecksModel = createWqModel();
lmpChecksModel.setValue("wq_woman_available", 1);
lmpChecksModel.setValue("wq_consent_study", 1);
lmpChecksModel.setValue("wq_current_marital_status", 1);
lmpChecksModel.setValue("wq_pregnancy_tracking_eligible", 1);
lmpChecksModel.setValue("wq_interview_date", "2026-08-29");
lmpChecksModel.setValue(
  WQ_LMP_FIELD,
  { mode: "date", day: "01", month: "01", year: "2026" }
);
applyWqLmpTimingChecks(lmpChecksModel);
assert.equal(
  lmpChecksModel.getValue(WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD),
  1,
  "Q33b must be auto-stored as 1 for an LMP over 6 months ago"
);
assert.equal(
  isVisible(lmpChecksModel, WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD),
  false,
  "Q33b is a backend calculation and must never be shown to the interviewer"
);
assert.equal(question(lmpChecksModel, WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD).readOnly, true);
assert.equal(question(lmpChecksModel, WQ_NOT_PREGNANT_OR_UNSURE_FIELD).readOnly, true);
assert.equal(
  lmpChecksModel.getValue(WQ_NOT_PREGNANT_OR_UNSURE_FIELD),
  undefined,
  "Q33c must wait until Q32 is answered"
);
lmpChecksModel.setValue("wq_pregnant", 2);
applyWqLmpTimingChecks(lmpChecksModel);
assert.equal(lmpChecksModel.getValue(WQ_NOT_PREGNANT_OR_UNSURE_FIELD), 1);
assert.equal(
  isVisible(lmpChecksModel, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"),
  true,
  "Q33b=1 with Q32=no must reach Q34"
);
lmpChecksModel.setValue("wq_pregnant", 1);
applyWqLmpTimingChecks(lmpChecksModel);
assert.equal(lmpChecksModel.getValue(WQ_NOT_PREGNANT_OR_UNSURE_FIELD), 2);
assert.equal(
  isVisible(lmpChecksModel, "wq_02_reproduction_some_women_undergo_an_operation_to_remove"),
  false,
  "Q33c=2 (pregnant) must skip Q34 and continue at Q35"
);
lmpChecksModel.setValue(WQ_LMP_FIELD, { mode: "relative", unit: "months", value: "05" });
applyWqLmpTimingChecks(lmpChecksModel);
assert.equal(lmpChecksModel.getValue(WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD), 2);
assert.equal(
  lmpChecksModel.getValue(WQ_NOT_PREGNANT_OR_UNSURE_FIELD),
  undefined,
  "Q33c must be cleared when Q33b is not 1"
);
lmpChecksModel.setValue(WQ_LMP_FIELD, 993);
applyWqLmpTimingChecks(lmpChecksModel);
assert.equal(
  lmpChecksModel.getValue(WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD),
  undefined,
  "Q33b must be cleared for the hysterectomy special response"
);
assert.equal(
  isVisible(lmpChecksModel, WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD),
  false,
  "Q33a=993 keeps Q33b hidden per the source skip logic"
);

model.setValue("wq_03_other_health_issues_do_you_currently_have_diabetes", 2);
assert.equal(
  isVisible(model, "wq_03_other_health_issues_have_you_sought_treatment_for_this_problem"),
  false
);
model.setValue("wq_03_other_health_issues_do_you_currently_have_diabetes", 1);
assert.equal(
  isVisible(model, "wq_03_other_health_issues_have_you_sought_treatment_for_this_problem"),
  true
);

const alcoholSkipModel = createWqModel();
alcoholSkipModel.setValue("wq_pregnancy_tracking_eligible", 1);
alcoholSkipModel.setValue("wq_woman_available", 1);
alcoholSkipModel.setValue("wq_consent_study", 1);
alcoholSkipModel.setValue("wq_current_marital_status", 1);
const alcoholEverField = "wq_03_other_health_issues_now_i_would_like_to_ask_you_some_questions_2";
const alcoholDaysField = "wq_03_other_health_issues_during_the_last_one_month_on_how_many_days";
const alcoholDrinksField = "wq_03_other_health_issues_we_count_one_drink_of_alcohol_as_one_can_o";
alcoholSkipModel.setValue(alcoholEverField, 2);
assert.equal(isVisible(alcoholSkipModel, alcoholDaysField), false);
assert.equal(isVisible(alcoholSkipModel, alcoholDrinksField), false);
alcoholSkipModel.setValue(alcoholEverField, 1);
alcoholSkipModel.setValue(alcoholDaysField, 0);
assert.equal(isVisible(alcoholSkipModel, alcoholDrinksField), false);
alcoholSkipModel.setValue(alcoholDaysField, 95);
assert.equal(isVisible(alcoholSkipModel, alcoholDrinksField), true);

model.setValue(
  "wq_04_husband_s_backgroun_check_answer_to_marital_status_on_01_respo",
  2
);
assert.equal(
  isVisible(model, "wq_04_husband_s_backgroun_how_old_was_your_husband_on_his_last_birth"),
  false
);
assert.equal(
  isVisible(model, "wq_04_husband_s_backgroun_now_i_would_like_to_ask_you_some_questions"),
  true
);
model.setValue(
  "wq_04_husband_s_backgroun_check_answer_to_marital_status_on_01_respo",
  1
);
assert.equal(
  isVisible(model, "wq_04_husband_s_backgroun_how_old_was_your_husband_on_his_last_birth"),
  true
);

const workHusbandModel = createWqModel();
workHusbandModel.setValue("wq_pregnancy_tracking_eligible", 1);
workHusbandModel.setValue("wq_woman_available", 1);
workHusbandModel.setValue("wq_consent_study", 1);
workHusbandModel.setValue("wq_current_marital_status", 1);
const husbandMaritalCheck =
  "wq_04_husband_s_backgroun_check_answer_to_marital_status_on_01_respo";
const husbandAge = "wq_04_husband_s_backgroun_how_old_was_your_husband_on_his_last_birth";
const husbandSchool = "wq_04_husband_s_backgroun_did_your_last_husband_ever_attend_school";
const husbandOccupation =
  "wq_04_husband_s_backgroun_if_1_1_currently_married_what_is_your_last";
const husbandCigaretteUse =
  "wq_04_husband_s_backgroun_now_i_would_like_to_ask_you_some_questions";
const husbandCigaretteCount =
  "wq_04_husband_s_backgroun_on_average_how_many_cigarettes_does_your_h";
const husbandAlcoholEver =
  "wq_04_husband_s_backgroun_now_i_would_like_to_ask_you_some_questions_2";
const husbandBidiCount =
  "wq_04_husband_s_backgroun_on_average_how_many_bidis_does_your_husban";
const husbandAlcoholDays =
  "wq_04_husband_s_backgroun_during_the_last_one_month_on_how_many_days";
const husbandAlcoholDrinks =
  "wq_04_husband_s_backgroun_we_count_one_drink_of_alcohol_as_one_can_o";
const womanWorkLastSevenDays =
  "wq_04_husband_s_backgroun_aside_from_your_own_housework_have_you_don";
const womanPaidWorkLastSevenDays =
  "wq_04_husband_s_backgroun_as_you_know_some_women_take_up_jobs_for_wh";
const womanAbsentWork =
  "wq_04_husband_s_backgroun_although_you_did_not_work_in_the_last_seve";
const womanWorkLastYear =
  "wq_04_husband_s_backgroun_have_you_done_any_work_in_the_last_12_mont";
const womanOccupation = "wq_04_husband_s_backgroun_what_is_your_occupation_that_is_what_kind";
const womanPaidKind = "wq_04_husband_s_backgroun_are_you_paid_in_cash_or_kind_for_this_work";
const womanEarningsDecision =
  "wq_04_husband_s_backgroun_who_decides_how_the_money_you_earn_will_be";

assert.equal(
  question(workHusbandModel, womanPaidKind).choices.find((choice) => Number(choice.value) === 1)?.text,
  "Cash /Online/UPI",
  "WQ Section 4 Q20 option 1 must display Cash /Online/UPI",
);

workHusbandModel.setValue(husbandMaritalCheck, 2);
assert.equal(isVisible(workHusbandModel, husbandAge), false);
assert.equal(isVisible(workHusbandModel, husbandSchool), false);
assert.equal(isVisible(workHusbandModel, husbandOccupation), false);
assert.equal(isVisible(workHusbandModel, husbandCigaretteUse), true);
workHusbandModel.setValue(husbandCigaretteUse, 2);
assert.equal(isVisible(workHusbandModel, husbandCigaretteCount), false);
assert.equal(isVisible(workHusbandModel, husbandAlcoholEver), true);
workHusbandModel.setValue(husbandAlcoholEver, 1);
assert.equal(isVisible(workHusbandModel, husbandAlcoholDays), true);

workHusbandModel.setValue(husbandMaritalCheck, 3);
assert.equal(isVisible(workHusbandModel, husbandAge), false);
assert.equal(isVisible(workHusbandModel, husbandSchool), true);
assert.equal(isVisible(workHusbandModel, husbandOccupation), true);
assert.equal(isVisible(workHusbandModel, husbandCigaretteUse), false);

workHusbandModel.setValue(husbandMaritalCheck, 1);
assert.match(getNativeQuestionTitle(question(workHusbandModel, husbandOccupation)), /^5\. What is your/);
assert.match(getNativeQuestionTitle(question(workHusbandModel, husbandOccupation)), /does he mainly do\?$/);
for (const [fieldName, label] of [
  [husbandAge, "husband age"],
  [husbandCigaretteCount, "cigarette count"],
  [husbandBidiCount, "bidi count"],
]) {
  const item = question(workHusbandModel, fieldName);
  assert.equal(item.inputType, "text", `WQ Section 4 ${label} should preserve leading zeroes`);
  assert.equal(item.maxLength, 2, `WQ Section 4 ${label} should accept only two typed digits`);
  assert.equal(item.renderAs, "numeric_textbox", `WQ Section 4 ${label} should use native numeric textbox`);
  assert.ok(
    item.validators.some(
      (validator) => validator.getType?.() === "regexvalidator" && validator.regex === "^\\d{2}$"
    ),
    `WQ Section 4 ${label} should require exactly two digits`
  );
}
for (const [fieldName, label, expectedSpecialCodes, expectedEntryHint] of [
  [husbandAlcoholDays, "alcohol days", ["00", "95"], "days_with_special_codes"],
  [husbandAlcoholDrinks, "alcohol drinks", ["00"], "years_with_special_codes"],
]) {
  const item = question(workHusbandModel, fieldName);
  assert.equal(item.getType(), "text", `WQ Section 4 ${label} must accept required free-entry numbers and coded special choices`);
  assert.equal(item.renderAs, expectedEntryHint, `WQ Section 4 ${label} should show a 2-digit entry with special codes`);
  assert.equal(item.jsonObj?.maxLength, 2, `WQ Section 4 ${label} should accept only two typed digits`);
  assert.deepEqual(
    getNativeQuestionChoices(item, "en").map((choice) => String(choice.value)),
    expectedSpecialCodes,
    `WQ Section 4 ${label} should keep the Excel special codes`
  );
}
workHusbandModel.setValue(husbandAlcoholEver, 2);
assert.equal(isVisible(workHusbandModel, husbandAlcoholDays), false);
assert.equal(isVisible(workHusbandModel, husbandAlcoholDrinks), false);
workHusbandModel.setValue(husbandAlcoholEver, 1);
workHusbandModel.setValue(husbandAlcoholDays, "00");
assert.equal(isVisible(workHusbandModel, husbandAlcoholDrinks), false);
workHusbandModel.setValue(husbandAlcoholDays, "95");
assert.equal(
  question(workHusbandModel, husbandAlcoholDays).renderAs,
  "days_with_special_codes",
  "WQ Section 4 Q13 alcohol-days entry must show the Days unit"
);
assert.equal(
  question(workHusbandModel, husbandAlcoholDays).jsonObj?.allowYearsOverrideSpecialCodes,
  true,
  "WQ Section 4 Q13 Days entry must allow typed digits to replace a selected special code",
);
workHusbandModel.setValue(husbandAlcoholDays, "12");
assert.equal(
  String(workHusbandModel.getValue(husbandAlcoholDays)),
  "12",
  "WQ Section 4 Q13 must accept a numeric correction after selecting a coded option",
);
assert.equal(
  question(workHusbandModel, husbandAlcoholDrinks).jsonObj?.entryUnitLabel,
  "Drinks",
  "WQ Section 4 Q14 numeric entry must display Drinks instead of Years",
);
assert.equal(
  question(workHusbandModel, husbandAlcoholDrinks).jsonObj?.allowYearsOverrideSpecialCodes,
  true,
  "WQ Section 4 Q14 Drinks entry must allow typed digits to replace a selected special code",
);
workHusbandModel.setValue(husbandAlcoholDrinks, "00");
workHusbandModel.setValue(husbandAlcoholDrinks, "04");
assert.equal(
  String(workHusbandModel.getValue(husbandAlcoholDrinks)),
  "04",
  "WQ Section 4 Q14 must accept a numeric correction after selecting 00",
);

const husbandHealthDecision = "wq_04_husband_s_backgroun_who_usually_makes_decisions_about_health_c";
assert.equal(
  isVisible(workHusbandModel, husbandHealthDecision),
  true,
  "WQ Section 4 Q22 must stay visible regardless of marital status"
);
assert.deepEqual(
  question(workHusbandModel, husbandHealthDecision).visibleChoices.map((choice) => choice.value),
  [1, 2, 3, 4, 6],
  "WQ Section 4 Q22 shows every option while currently married"
);
for (const otherMarital of [2, 3]) {
  workHusbandModel.setValue(husbandMaritalCheck, otherMarital);
  assert.equal(isVisible(workHusbandModel, husbandHealthDecision), true);
  assert.deepEqual(
    question(workHusbandModel, husbandHealthDecision).visibleChoices.map((choice) => choice.value),
    [2, 3, 4, 6],
    `WQ Section 4 Q22 hides only the Respondent option when marital status is ${otherMarital}`
  );
}
workHusbandModel.setValue(husbandMaritalCheck, 1);

workHusbandModel.setValue(womanWorkLastSevenDays, 1);
assert.equal(isVisible(workHusbandModel, womanPaidWorkLastSevenDays), false);
assert.equal(isVisible(workHusbandModel, womanOccupation), true);
assert.equal(isVisible(workHusbandModel, womanPaidKind), true);
workHusbandModel.setValue(womanPaidKind, 3);
assert.equal(isVisible(workHusbandModel, womanEarningsDecision), false);
workHusbandModel.setValue(womanPaidKind, 1);
assert.equal(isVisible(workHusbandModel, womanEarningsDecision), true);

workHusbandModel.setValue(womanWorkLastSevenDays, 2);
workHusbandModel.setValue(womanPaidWorkLastSevenDays, 2);
workHusbandModel.setValue(womanAbsentWork, 2);
workHusbandModel.setValue(womanWorkLastYear, 2);
assert.equal(isVisible(workHusbandModel, womanOccupation), false);
assert.equal(isVisible(workHusbandModel, womanPaidKind), false);
assert.equal(isVisible(workHusbandModel, womanEarningsDecision), false);

workHusbandModel.setValue(husbandMaritalCheck, 3);
assert.equal(isVisible(workHusbandModel, husbandOccupation), true);
assert.match(getNativeQuestionTitle(question(workHusbandModel, husbandOccupation)), /^5\. What was your/);
assert.match(getNativeQuestionTitle(question(workHusbandModel, husbandOccupation)), /did he mainly do\?$/);

model.setValue("wq_05_domestic_violence_check_for_presence_of_others_do_not_contin", 1);
model.setValue("wq_05_domestic_violence_check_answer_to_marital_status_on_01_respo", 1);
model.setValue("wq_05_domestic_violence_say_or_do_something_to_humiliate_you_in_fr", 2);
assert.equal(
  isVisible(model, "wq_05_domestic_violence_how_often_did_this_happen_in_the_last_12_m"),
  false
);
model.setValue("wq_05_domestic_violence_say_or_do_something_to_humiliate_you_in_fr", 1);
assert.equal(
  isVisible(model, "wq_05_domestic_violence_how_often_did_this_happen_in_the_last_12_m"),
  true
);

const domesticPrivacy = "wq_05_domestic_violence_check_for_presence_of_others_do_not_contin";
const domesticMaritalCheck = "wq_05_domestic_violence_check_answer_to_marital_status_on_01_respo";
const domesticJealous = "wq_05_domestic_violence_he_is_jealous_or_angry_if_you_talk_to_othe";
const domesticPhysicalCheck =
  "wq_05_domestic_violence_check_12a_13a_14a_15a_16a_17a_18a_19a_20a";
const domesticPhysicalPush = "wq_05_domestic_violence_push_you_shake_you_or_throw_something_at_y";
const domesticPhysicalTwist = "wq_05_domestic_violence_twist_your_arm_or_pull_your_hair";
const domesticPhysicalSlap = "wq_05_domestic_violence_slap_you";
const domesticPhysicalPunch =
  "wq_05_domestic_violence_punch_you_with_his_fist_or_with_something";
const domesticPhysicalKick = "wq_05_domestic_violence_kick_you_drag_you_or_beat_you_up";
const domesticPhysicalChoke =
  "wq_05_domestic_violence_try_to_choke_you_or_burn_you_on_purpose";
const domesticPhysicalWeapon =
  "wq_05_domestic_violence_threaten_or_attack_you_with_a_knife_gun_or";
const domesticPhysicalForceAct =
  "wq_05_domestic_violence_physically_force_you_to_perform_any_other";
const domesticPhysicalForceThreats =
  "wq_05_domestic_violence_force_you_with_threats_or_in_any_other_way";
const domesticViolenceYears =
  "wq_05_domestic_violence_how_long_after_you_first_got_married_to_yo";
const domesticRespondentViolence =
  "wq_05_domestic_violence_have_you_ever_hit_slapped_kicked_or_done_a";

const domesticModel = createWqModel();
domesticModel.setValue("wq_woman_available", 1);
domesticModel.setValue("wq_consent_study", 1);
domesticModel.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, 7);
domesticModel.setValue(domesticPrivacy, 1);
applyWqDomesticViolenceCalculations(domesticModel);
assert.equal(domesticModel.getValue(domesticMaritalCheck), 2);
assert.equal(isVisible(domesticModel, domesticJealous), false);

domesticModel.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, 1);
applyWqDomesticViolenceCalculations(domesticModel);
assert.equal(domesticModel.getValue(domesticMaritalCheck), 1);
assert.equal(isVisible(domesticModel, domesticJealous), true);
assert.equal(question(domesticModel, domesticMaritalCheck).readOnly, true);
assert.equal(question(domesticModel, domesticMaritalCheck).renderAs, "background");

for (const fieldName of [
  domesticPhysicalPush,
  domesticPhysicalTwist,
  domesticPhysicalSlap,
  domesticPhysicalPunch,
  domesticPhysicalKick,
  domesticPhysicalChoke,
  domesticPhysicalWeapon,
  domesticPhysicalForceAct,
  domesticPhysicalForceThreats,
]) {
  domesticModel.setValue(fieldName, 2);
}
applyWqDomesticViolenceCalculations(domesticModel);
assert.equal(domesticModel.getValue(domesticPhysicalCheck), 2);
assert.equal(question(domesticModel, domesticPhysicalCheck).readOnly, true);
assert.equal(question(domesticModel, domesticPhysicalCheck).renderAs, "background");
assert.equal(isVisible(domesticModel, domesticViolenceYears), false);
assert.equal(isVisible(domesticModel, domesticRespondentViolence), true);

domesticModel.setValue(domesticPhysicalSlap, 1);
applyWqDomesticViolenceCalculations(domesticModel);
assert.equal(domesticModel.getValue(domesticPhysicalCheck), 1);
assert.equal(isVisible(domesticModel, domesticViolenceYears), true);
question(domesticModel, domesticViolenceYears);
const domesticYearsElement = wqSection5.elements.find((element) => element.name === domesticViolenceYears);
assert.equal(domesticYearsElement.renderingHint.render_as, "years_with_special_codes");
assert.equal(domesticYearsElement.maxLength, 2);
assert.equal(domesticYearsElement.preserveString, true);
assert.deepEqual(domesticYearsElement.choices.map((choice) => String(choice.value)), ["95"]);
assert.equal(
  calculateWqDomesticViolencePhysicalCheckValue({
    [domesticPhysicalPush]: 2,
    [domesticPhysicalSlap]: 1,
  }),
  1
);
assert.equal(shouldRecalculateWqDomesticViolence(domesticPhysicalSlap), true);

const domesticDraft = {
  wq_age_last_birthday: 30,
  wq_woman_available: 1,
  wq_consent_study: 1,
  [WQ_CURRENT_MARITAL_STATUS_FIELD]: 1,
  wq_pregnancy_tracking_eligible: 1,
  [domesticPrivacy]: 1,
  [domesticMaritalCheck]: 1,
  [domesticJealous]: 1,
};
for (const siteId of [1, 2, 3, 4, "4", null]) {
  const siteModel = createWqModel();
  siteModel.data = { ...domesticDraft };
  const siteContext = { taskContext: { site_id: siteId } };
  const expectedVisible = Number(siteId) === 4;
  assert.equal(applyWqDomesticViolenceSiteAccess(siteModel, siteContext), expectedVisible);
  const page = siteModel.getPageByName("page_05_domestic_violence");
  assert.equal(page.isVisible, expectedVisible, `Domestic Violence site access must match site ${siteId}`);
  assert.equal(
    shouldCompleteWqInterviewAfterPage(siteModel, "page_06_biomarkers"),
    !expectedVisible,
    `Biomarkers must complete the interview only when site ${siteId} skips Domestic Violence`,
  );
  assert.equal(shouldCompleteWqInterviewAfterPage(siteModel, "page_05_domestic_violence"), true);
  for (const earlierPage of [
    "page_01_respondent_background", "page_02_reproduction", "page_02b_reproduction_follow_up",
    "page_03_other_health_issues", "page_04_husband_background_woman_work", "page_outcome", undefined,
  ]) {
    assert.equal(
      shouldCompleteWqInterviewAfterPage(siteModel, earlierPage), false,
      "Earlier exits and stop outcomes must not mark a full interview complete",
    );
  }
  const gate = page.visibleIf;
  applyWqDomesticViolenceSiteAccess(siteModel, siteContext);
  assert.equal(page.visibleIf, gate, "Reapplying the site rule must not duplicate its condition");
  siteModel.data = { ...domesticDraft };
  assert.equal(page.isVisible, expectedVisible, "Restoring a draft must not bypass site access");
  assert.equal(siteModel.getValue(domesticJealous), 1, "Hiding a section must preserve existing draft answers");
  assert.equal(Object.hasOwn(siteModel.data, "wq_domestic_violence_site_enabled"), false);
  if (!expectedVisible) {
    question(siteModel, domesticJealous).isRequired = true;
    siteModel.setValue(domesticJealous, undefined);
    for (const visiblePage of siteModel.visiblePages) {
      for (const item of visiblePage.questions) {
        item.isRequired = false;
        item.validators = [];
      }
    }
    assert.equal(siteModel.validate(), true, "Hidden Domestic Violence must not block final validation");
    const biomarkers = siteModel.getPageByName("page_06_biomarkers");
    for (const item of biomarkers.questions) item.isRequired = false;
    siteModel.currentPage = biomarkers;
    assert.equal(siteModel.nextPage(), true);
    assert.equal(siteModel.currentPage.name, "page_outcome", "Navigation must skip hidden Domestic Violence");
    if (shouldCompleteWqInterviewAfterPage(siteModel, biomarkers.name)) {
      siteModel.setValue("wq_full_interview_completed", 1);
    }
    assert.deepEqual(
      question(siteModel, "wq_result_interview").visibleChoices.map((choice) => choice.value),
      [1], "Skipping Domestic Violence must still offer only the Completed outcome after biomarkers",
    );
  }
}
const domesticSiteToggleModel = createWqModel();
domesticSiteToggleModel.data = { ...domesticDraft };
const domesticPage = domesticSiteToggleModel.getPageByName("page_05_domestic_violence");
applyWqDomesticViolenceSiteAccess(domesticSiteToggleModel, {
  taskContext: { household_id: "2-10-0001-01" }, user: { site_id: 4 },
});
assert.equal(domesticPage.isVisible, false, "Household site must override the logged-in user's site");
applyWqDomesticViolenceSiteAccess(domesticSiteToggleModel, {
  prefillData: { hhq_household_id: "4-04-0001-01" }, user: { site_id: 1 },
});
assert.equal(domesticPage.isVisible, true, "Ayapakkam household context must enable Domestic Violence");
domesticSiteToggleModel.setValue(domesticPrivacy, 2);
assert.equal(isVisible(domesticSiteToggleModel, domesticJealous), false, "Ayapakkam privacy checks must still apply");
domesticSiteToggleModel.setValue(domesticPrivacy, 1);
assert.equal(isVisible(domesticSiteToggleModel, domesticJealous), true);
domesticSiteToggleModel.setValue("wq_consent_study", 2);
assert.equal(domesticPage.isVisible, false, "Site access must retain the consent stop condition");
domesticSiteToggleModel.setValue("wq_consent_study", 1);
domesticSiteToggleModel.setValue("wq_pregnancy_tracking_eligible", 2);
assert.equal(domesticPage.isVisible, true, "Tracking ineligibility must not hide site-appropriate Domestic Violence");
domesticSiteToggleModel.setValue("wq_pregnancy_tracking_eligible", 1);
domesticSiteToggleModel.setValue(WQ_CURRENT_MARITAL_STATUS_FIELD, 7);
assert.equal(domesticPage.isVisible, false, "Site access must retain marital-status stop conditions");
domesticSiteToggleModel.data = { ...domesticDraft };
applyWqDomesticViolenceSiteAccess(domesticSiteToggleModel, { user: { site_id: 1 } });
assert.equal(domesticPage.isVisible, false, "Changing site context must hide an already-visible section");
assert.equal(domesticSiteToggleModel.getValue(domesticJealous), 1);
applyWqDomesticViolenceSiteAccess(domesticSiteToggleModel, { user: { site_id: 4 } });
assert.equal(domesticPage.isVisible, true);

const panelModel = createWqModel();
panelModel.setValue("wq_woman_available", 1);
panelModel.setValue("wq_consent_study", 1);
panelModel.setValue("wq_current_marital_status", 1);
const history = question(panelModel, "wq_pregnancy_history");
history.addPanel();
const panel = history.panels[0];
const bornAlive = panel.getQuestionByName(
  "pregnancy_02_reproduction_what_name_was_given_to_the_baby"
);
const diedAge = panelModel.getQuestionByName(
  "pregnancy_02_reproduction_if_born_alive_and_now_dead_if_19_i_1_boy_h"
);
assert.ok(bornAlive, "Expected pregnancy-history born-alive follow-up question");
assert.ok(diedAge, "Expected pregnancy-history death-age follow-up question");
panel
  .getQuestionByName("pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor")
  .value = 1;
assert.equal(bornAlive.isVisible, true);
bornAlive.value = "Asha";
assert.ok(
  getNativeQuestionTitle(
    panel.getQuestionByName("pregnancy_02_reproduction_is_name_a_boy_or_a_girl")
  ).includes("Asha"),
  "Pregnancy-history titles should replace (NAME) with Q18_i baby name"
);
applyWqPregnancyHistoryCalculations(panelModel);
panelModel.getQuestionByName("pregnancy_02_reproduction_is_name_still_alive").value = 2;
assert.equal(diedAge.isVisible, false, "The obsolete top-level Q28_i copy must remain hidden");

await import("../polyfills/surveyCoreNative.js");

const blockedNextModel = createWqModel();
function fillRequiredBackground(model) {
  model.data = { ...model.data,
    wq_name_woman: "Test woman",
    wq_age_last_birthday: "30",
    wq_01_respondent_s_backgr_which_state_were_you_born_in: 1,
    wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously: 95,
    wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born: { month: "02", year: "1996" },
    wq_01_respondent_s_backgr_in_general_would_you_say_your_health_is_ve: 1,
    wq_01_respondent_s_backgr_have_you_ever_attended_school: 2,
    wq_01_respondent_s_backgr_what_is_your_religion: 1,
    wq_01_respondent_s_backgr_do_you_belong_to_a_scheduled_caste_a_sched: 1,
    wq_husband_partner_name: "Test partner",
    wq_husband_partner_line_number: "02",
  };
}
fillRequiredBackground(blockedNextModel);
blockedNextModel.setValue("wq_interview_date", "2026-08-14");
blockedNextModel.setValue("wq_visit_no", 1);
blockedNextModel.setValue("wq_woman_available", 1);
blockedNextModel.setValue("wq_consent_study", 1);
blockedNextModel.setValue("wq_current_marital_status", 1);
blockedNextModel.setValue("wq_age_last_birthday", "3");
assert.equal(
  blockedNextModel.nextPage(),
  false,
  "Invalid section answers must block Next without throwing on DOM-less runtimes"
);
assert.equal(blockedNextModel.currentPage.name, "page_01_respondent_background");
assert.ok(
  question(blockedNextModel, "wq_age_last_birthday").errors.some((error) =>
    /2 digits/.test(error.text || "")
  ),
  "Blocked Next must leave the failing validator error on the question"
);
blockedNextModel.setValue("wq_age_last_birthday", "30");
assert.equal(blockedNextModel.nextPage(), true);
assert.equal(blockedNextModel.currentPage.name, "page_02_reproduction");

const {
  getNativeQuestionErrors,
  hasNativeValidationProblem,
} = await import("../components/forms/nativeSurveyModel.js");

const itemErrorModel = createWqModel();
fillRequiredBackground(itemErrorModel);
itemErrorModel.setValue("wq_interview_date", "2026-08-14");
itemErrorModel.setValue("wq_visit_no", 1);
itemErrorModel.setValue("wq_woman_available", 1);
itemErrorModel.setValue("wq_consent_study", 1);
itemErrorModel.setValue("wq_current_marital_status", 1);
itemErrorModel.setValue("wq_age_last_birthday", "28");
itemErrorModel.setValue("wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born", {
  month: "2",
  year: "1996",
});
assert.equal(itemErrorModel.nextPage(), false);
assert.equal(itemErrorModel.currentPage.name, "page_01_respondent_background");
const dobQuestion = question(itemErrorModel, "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born");
const monthItem = dobQuestion.items.find((item) => item.name === "month");
assert.equal(
  dobQuestion.errors.length,
  0,
  "multipletext validators report on the item editor, not the parent question"
);
assert.equal(hasNativeValidationProblem(dobQuestion), true);
assert.ok(
  getNativeQuestionErrors(monthItem.editor ?? monthItem).some((text) => /2 digits/.test(text)),
  "Blocked Next must surface the month 2-digit validator error on the item"
);
itemErrorModel.setValue("wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born", {
  month: "02",
  year: "1996",
});
assert.equal(itemErrorModel.nextPage(), true);

// Don't-know sentinels (98 month / 9998 year) must validate cleanly so the
// unknown radio never leaves the item blocked with a pattern error.
const dobUnknownModel = createWqModel();
fillRequiredBackground(dobUnknownModel);
dobUnknownModel.setValue("wq_interview_date", "2026-08-14");
dobUnknownModel.setValue("wq_visit_no", 1);
dobUnknownModel.setValue("wq_woman_available", 1);
dobUnknownModel.setValue("wq_consent_study", 1);
dobUnknownModel.setValue("wq_current_marital_status", 1);
dobUnknownModel.setValue("wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born", {
  month: "98",
  year: "9998",
});
assert.equal(dobUnknownModel.nextPage(), true);
assert.equal(
  hasNativeValidationProblem(
    question(dobUnknownModel, "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born")
  ),
  false,
  "don't know sentinels must pass item validation"
);
assert.equal(itemErrorModel.currentPage.name, "page_02_reproduction");

const progressiveDobValidationModel = createWqModel();
attachWqValidation(progressiveDobValidationModel);
const progressiveDobQuestion = question(
  progressiveDobValidationModel,
  "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born",
);
progressiveDobValidationModel.setValue(progressiveDobQuestion.name, {
  mode: "exact",
  day: "31",
  month: "02",
  year: "1996",
});
assert.equal(progressiveDobQuestion.validate(), false);
assert.ok(progressiveDobQuestion.errors.some((error) => /valid date of birth/.test(error.text || "")));
progressiveDobValidationModel.setValue(progressiveDobQuestion.name, {
  mode: "year",
  year: "1996",
});
assert.equal(progressiveDobQuestion.validate(), true);

// Biomarker entry formats (user spec):
// Q1 height 3 digits with an optional single decimal, Q2 weight 2-3 digits
// with exactly 1 decimal,
// Q3 systolic 3 digits and diastolic 2-3 digits; Q4 hemoglobin 1-2 digits
// with an optional single decimal.
const biomarkerModel = createWqModel();
const biomarkerFormat = [
  ["wq_height_measured_site_cm", ["165", "165.5"], ["16.5", "165.55"]],
  ["wq_weight_measured_site_kg", ["45.6", "121.4"], ["9.5", "121.45", "1234.5"]],
  ["wq_hemoglobin_measured_site", ["9", "12", "9.5", "12.5"], ["123", "9.55", "123.4"]],
];
for (const [fieldName, validValues, invalidValues] of biomarkerFormat) {
  const item = question(biomarkerModel, fieldName);
  assert.equal(item.renderAs, "numeric_textbox", `WQ Section 6 ${fieldName} must use the string-preserving numeric entry`);
  for (const validValue of validValues) {
    item.value = validValue;
    assert.equal(item.validate() !== false && !item.errors.length, true, `WQ Biomarkers ${fieldName} must accept ${validValue}`);
  }
  for (const invalidValue of invalidValues) {
    item.value = invalidValue;
    assert.equal(item.validate() !== false && !item.errors.length, false, `WQ Biomarkers ${fieldName} must reject ${invalidValue}`);
  }
  item.value = undefined;
}
assert.equal(
  getNativeKeyboardType(question(biomarkerModel, "wq_height_measured_site_cm")),
  "decimal-pad",
  "WQ Biomarker Height must open the decimal keyboard",
);
assert.equal(
  getNativeKeyboardType(question(biomarkerModel, "wq_weight_measured_site_kg")),
  "decimal-pad",
  "WQ Biomarker Weight must open the decimal keyboard",
);
assert.equal(
  getNativeKeyboardType(question(biomarkerModel, "wq_hemoglobin_measured_site")),
  "decimal-pad",
  "WQ Biomarker Hemoglobin must open the decimal keyboard",
);
assert.equal(
  deriveWqBiomarkerSiteId({ household_id: "3-01-0001-01" }),
  3,
  "WQ Biomarker access must derive Belagavi from the household identity",
);
for (const [siteId, entryEnabled] of [[1, true], [3, false], [2, false], [4, false]]) {
  const siteModel = createWqModel();
  siteModel.setValue("wq_blood_pressure_measured_site", { systolic: "120", diastolic: "80" });
  siteModel.setValue("wq_hemoglobin_measured_site", "12.5");
  assert.equal(
    applyWqBiomarkerSiteAccess(siteModel, {
      taskContext: { household_id: `${siteId}-01-0001-01` },
    }),
    entryEnabled,
    `WQ Biomarker Q3/Q4 access must match site ${siteId}`,
  );
  for (const fieldName of ["wq_blood_pressure_measured_site", "wq_hemoglobin_measured_site"]) {
    const biomarkerQuestion = question(siteModel, fieldName);
    assert.equal(
      biomarkerQuestion.readOnly,
      !entryEnabled,
      `${fieldName} must ${entryEnabled ? "allow" : "block"} entry at site ${siteId}`,
    );
    assert.notEqual(
      biomarkerQuestion.visible,
      false,
      `${fieldName} must remain displayed at site ${siteId}`,
    );
  }
  assert.deepEqual(siteModel.getValue("wq_blood_pressure_measured_site"), { systolic: "120", diastolic: "80" });
  assert.equal(siteModel.getValue("wq_hemoglobin_measured_site"), "12.5", "Locking biomarkers must preserve existing answers");
  for (const fieldName of ["wq_height_measured_site_cm", "wq_weight_measured_site_kg"]) {
    assert.equal(question(siteModel, fieldName).readOnly, false, "Height and weight access must remain unchanged");
  }
}
const unknownSiteModel = createWqModel();
assert.equal(applyWqBiomarkerSiteAccess(unknownSiteModel), false);
assert.equal(question(unknownSiteModel, "wq_blood_pressure_measured_site").readOnly, true);
assert.equal(question(unknownSiteModel, "wq_hemoglobin_measured_site").readOnly, true);
const bloodPressure = question(biomarkerModel, "wq_blood_pressure_measured_site");
assert.equal(bloodPressure.getType(), "multipletext", "WQ Section 6 Q3 must be a systolic/diastolic compound entry");
assert.deepEqual(
  bloodPressure.items.map((item) => item.name),
  ["systolic", "diastolic"]
);
bloodPressure.value = { systolic: "095", diastolic: "85" };
assert.equal(bloodPressure.validate() !== false && !bloodPressure.errors.length, true, "WQ Biomarker Q3 must accept a 2-digit diastolic value");
bloodPressure.value = { systolic: "095", diastolic: "085" };
assert.equal(bloodPressure.validate() !== false && !bloodPressure.errors.length, true, "WQ Biomarker Q3 must accept a 3-digit diastolic value");
bloodPressure.value = { systolic: "95", diastolic: "085" };
assert.equal(bloodPressure.validate() !== false && !bloodPressure.errors.length, false, "WQ Biomarker Q3 must still reject a short systolic value");
bloodPressure.value = { systolic: "095", diastolic: "8" };
assert.equal(bloodPressure.validate() !== false && !bloodPressure.errors.length, false, "WQ Biomarker Q3 must reject a 1-digit diastolic value");
bloodPressure.value = undefined;

console.log("Validated WQ Excel-derived skip logic.");
