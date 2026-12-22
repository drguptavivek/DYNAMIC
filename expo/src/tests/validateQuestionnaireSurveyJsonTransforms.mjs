/** Verifies HHQ definition transforms used by the native Survey Core renderer. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Model } from "survey-core";
import formTranslation from "../../../shared/formTranslation.cjs";

const {
  getQuestionnairePageIntro,
  normalizeQuestionnaireSurveyData,
  prepareQuestionnaireSurveyJson,
} = await import(
  "../modules/questionnaires/questionnaireSurveyJsonTransforms.js"
);

const root = path.dirname(fileURLToPath(import.meta.url));
const uf = JSON.parse(fs.readFileSync(path.resolve(root, "../data/forms/ultrasound_form_v2026.05.11.json"), "utf8"));
const retiredUfUpload = "uf_upload_photo_pdf_usg_report_ancy";
const ufQuestions = uf.pages.flatMap(page => page.elements);
assert.equal(ufQuestions.some(question => question.name === retiredUfUpload), false);
assert.equal(ufQuestions.at(-1).name, "uf_ultrasound_reports");
const cachedUf = structuredClone(uf);
cachedUf.pages.at(-1).elements.push({ type: "file", name: retiredUfUpload, title: "Old upload", isRequired: true });
const preparedUf = prepareQuestionnaireSurveyJson(cachedUf);
const uploadModel = new Model(preparedUf);
assert.deepEqual(uploadModel.getAllQuestions().filter(question => question.isVisible).map(question => question.name), ["uf_ultrasound_reports"]);
assert.equal(uploadModel.getValue("uf_upload_only"), true);
assert.equal(uploadModel.getQuestionByName("uf_ultrasound_reports").renderAs, "form_ultrasound_reports");
assert.equal(uploadModel.getQuestionByName("uf_ultrasound_reports").isRequired, true);
const oldClinical = { uf_measurement_crown_rump_length_mm: 12.34, uf_organ_status_abdomen_2: 3 };
const oldClinicalBefore = JSON.stringify(oldClinical);
const restoredClinical = normalizeQuestionnaireSurveyData(uf, oldClinical);
assert.equal(JSON.stringify(oldClinical), oldClinicalBefore, "Preparing upload-only UF must not mutate original clinical evidence");
assert.equal(restoredClinical.uf_measurement_crown_rump_length_mm, 12.34);
assert.equal(restoredClinical.uf_organ_status_abdomen, 3);

assert.equal(new Model(preparedUf).getQuestionByName(retiredUfUpload), null, "Older cached UF definitions cannot require the retired upload");
assert.equal(formTranslation.flattenFormText(preparedUf).some(row => row.name === retiredUfUpload), false);
assert.ok(cachedUf.pages.at(-1).elements.some(question => question.name === retiredUfUpload), "Preparation preserves stored definitions/evidence");
assert.deepEqual(preparedUf.pages.flatMap(page => page.elements).map(question => question.name),
  prepareQuestionnaireSurveyJson(uf).pages.flatMap(page => page.elements).map(question => question.name));
const hhqPath = path.resolve(
  root,
  "../data/forms/baseline_household_questionnaire_v2026.05.09.json"
);
const hhq = JSON.parse(fs.readFileSync(hhqPath, "utf8"));
const wq = JSON.parse(fs.readFileSync(path.resolve(
  root,
  "../data/forms/baseline_woman_s_questionnaire_v2026.05.09.json"
), "utf8"));
const pef = JSON.parse(fs.readFileSync(path.resolve(
  root,
  "../data/forms/pregnancy_enrollment_form_v2026.08.25.json"
), "utf8"));

function findElementByName(surveyJson, name) {
  const queue = surveyJson.pages.flatMap((page) => page.elements || []);
  while (queue.length) {
    const element = queue.shift();
    if (element.name === name) return element;
    if (Array.isArray(element.elements)) queue.push(...element.elements);
    if (Array.isArray(element.templateElements)) queue.push(...element.templateElements);
  }
  return null;
}

function findTopLevelElementByName(surveyJson, name) {
  return surveyJson.pages
    .flatMap((page) => page.elements || [])
    .find((element) => element.name === name) || null;
}

const surveyJson = prepareQuestionnaireSurveyJson(hhq);
const wqSurveyJson = prepareQuestionnaireSurveyJson(wq);
const pefSurveyJson = prepareQuestionnaireSurveyJson(pef);
const pefOutcomePage = pefSurveyJson.pages.find((page) => page.name === "page_pef_outcome");
assert.ok(pefOutcomePage, "PEF must include a Negative UPT outcome page");
const pefModel = new Model(pefSurveyJson);
pefModel.setValue("pef_pregnancy_information_source", 1);
pefModel.setValue("pef_pregnancy_confirmed_upt", 2);
pefModel.setValue("pef_on_spot_upt_result", 2);
assert.equal(pefModel.getPageByName("page_pef_outcome").isVisible, true);
assert.equal(pefModel.getQuestionByName("pef_pregnancy_rank_since_baseline").isVisible, false);
pefModel.setValue("pef_on_spot_upt_result", 1);
assert.equal(pefModel.getPageByName("page_pef_outcome").isVisible, false);
assert.equal(pefModel.getQuestionByName("pef_pregnancy_rank_since_baseline").isVisible, true);
const staleSyncedWq = structuredClone(wq);
const staleDomesticViolencePage = staleSyncedWq.pages.find(
  (page) => page.name === "page_05_domestic_violence",
);
for (const element of staleDomesticViolencePage?.elements || []) {
  if (["2", "21"].includes(String(element.sourceCode))) {
    element.renderAs = undefined;
    element.renderingHint = { ...(element.renderingHint || {}), render_as: "radio" };
  }
}
const staleBiomarkersPage = staleSyncedWq.pages.find(
  (page) => page.name === "page_06_biomarkers",
);
for (const [fieldName, maxLength, regex] of [
  ["wq_height_measured_site_cm", 3, "^\\d{3}$"],
  ["wq_weight_measured_site_kg", 6, "^\\d{3}\\.\\d{2}$"],
  ["wq_hemoglobin_measured_site", 2, "^\\d{2}$"],
]) {
  const field = staleBiomarkersPage?.elements?.find((element) => element.name === fieldName);
  if (field) {
    field.sourceType = "integer";
    field.maxLength = maxLength;
    field.validators = field.validators.map((validator) =>
      validator.type === "regex" ? { ...validator, regex } : validator
    );
  }
}
const staleBloodPressure = staleBiomarkersPage?.elements?.find(
  (element) => element.name === "wq_blood_pressure_measured_site",
);
const staleDiastolic = staleBloodPressure?.items?.find((item) => item.name === "diastolic");
if (staleDiastolic) {
  staleDiastolic.validators = staleDiastolic.validators.map((validator) =>
    validator.type === "regex" ? { ...validator, regex: "^\\d{3}$" } : validator
  );
}
const staleHusbandBackgroundPage = staleSyncedWq.pages.find(
  (page) => page.name === "page_04_husband_background_woman_work",
);
const staleQ20Payment = staleHusbandBackgroundPage?.elements?.find(
  (element) =>
    element.name ===
    "wq_04_husband_s_backgroun_are_you_paid_in_cash_or_kind_for_this_work",
);
if (staleQ20Payment) {
  staleQ20Payment.choices = staleQ20Payment.choices.map((choice) =>
    Number(choice.value) === 1
      ? { ...choice, text: { ...choice.text, default: "Cash only" } }
      : choice
  );
}
const staleReproductionPage = staleSyncedWq.pages.find(
  (page) => page.name === "page_02_reproduction",
);
staleReproductionPage.elements = staleReproductionPage.elements
  .filter((element) => element.name !== "wq_02_reproduction_birth_history_intro")
  .map((element) => {
    if (element.name === "wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt") {
      return {
        ...element,
        title: {
          ...element.title,
          default: "Now I would like to ask about all the births you have had during your life. Have you ever given birth?",
        },
      };
    }
    if (element.name === "wq_02_reproduction_check_12") {
      return { ...element, title: { ...element.title, default: "CHECK 12" } };
    }
    return element;
  });
const staleSyncedWqSurveyJson = prepareQuestionnaireSurveyJson(staleSyncedWq);
for (const [label, preparedWq] of [
  ["bundled BWQ", wqSurveyJson],
  ["synced BWQ", staleSyncedWqSurveyJson],
]) {
  const biomarkersIndex = preparedWq.pages.findIndex(
    (page) => page.name === "page_06_biomarkers",
  );
  const domesticViolenceIndex = preparedWq.pages.findIndex(
    (page) => page.name === "page_05_domestic_violence",
  );
  const outcomeIndex = preparedWq.pages.findIndex((page) => page.name === "page_outcome");
  assert.ok(biomarkersIndex >= 0, `${label} must retain its Biomarker section`);
  assert.equal(
    domesticViolenceIndex,
    biomarkersIndex + 1,
    `${label} must display Domestic Violence immediately after Biomarkers`,
  );
  assert.equal(
    outcomeIndex,
    domesticViolenceIndex + 1,
    `${label} must keep Outcome immediately after Domestic Violence`,
  );
}
const mobilePanel = findElementByName(surveyJson, "hhq_contact_mobile_numbers");
const wqMobilePanel = findElementByName(wqSurveyJson, "wq_woman_mobile_numbers");
const wqHusbandPartnerMobile = findElementByName(
  wqSurveyJson,
  "wq_husband_partner_mobile",
);
const wqHusbandPartnerMobileHolder = findElementByName(
  wqSurveyJson,
  "wq_husband_partner_mobile_holder_name",
);
const wqComplicationsOther = findElementByName(
  wqSurveyJson,
  "wq_02_reproduction_what_were_the_complications_mark_all_that_other_specify",
);
const wqTobaccoOther = findElementByName(
  wqSurveyJson,
  "wq_03_other_health_issues_what_other_type_of_tobacco_do_you_currentl_other_specify",
);
const wqProgressiveDob = findElementByName(
  wqSurveyJson,
  "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born",
);
const wqResidenceYears = findElementByName(
  wqSurveyJson,
  "wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously",
);
const wqGeneralHealth = findElementByName(
  wqSurveyJson,
  "wq_01_respondent_s_backgr_in_general_would_you_say_your_health_is_ve",
);
const wqHighestGrade = findElementByName(
  wqSurveyJson,
  "wq_01_respondent_s_backgr_what_is_the_highest_grade_you_completed",
);
const wqHusbandHighestGrade = findElementByName(
  wqSurveyJson,
  "wq_04_husband_s_backgroun_what_was_the_highest_grade_he_completed",
);
const wqReproductionQ1 = findElementByName(
  wqSurveyJson,
  "wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt",
);
const wqReproductionQ13 = findElementByName(
  wqSurveyJson,
  "wq_02_reproduction_check_12",
);
const wqPregnancyHistory = findElementByName(wqSurveyJson, "wq_pregnancy_history");
const wqReproductionQ23 = findElementByName(
  wqSurveyJson,
  "pregnancy_02_reproduction_check_16_17_and_21_if_16_i_1_or_17_i_1_the",
);
const wqReproductionQ32 = findElementByName(wqSurveyJson, "wq_pregnant");
const wqReproductionQ35 = findElementByName(
  wqSurveyJson,
  "wq_02_reproduction_how_old_were_you_when_you_had_your_first_m",
);
const wqHealthPage = wqSurveyJson.pages.find(
  (page) => page.name === "page_03_other_health_issues",
);
const staleSyncedWqHealthPage = staleSyncedWqSurveyJson.pages.find(
  (page) => page.name === "page_03_other_health_issues",
);
const wqHusbandBackgroundPage = wqSurveyJson.pages.find(
  (page) => page.name === "page_04_husband_background_woman_work",
);
const staleSyncedWqHusbandBackgroundPage = staleSyncedWqSurveyJson.pages.find(
  (page) => page.name === "page_04_husband_background_woman_work",
);
const wqDomesticViolencePage = wqSurveyJson.pages.find(
  (page) => page.name === "page_05_domestic_violence",
);
const staleSyncedWqDomesticViolencePage = staleSyncedWqSurveyJson.pages.find(
  (page) => page.name === "page_05_domestic_violence",
);
for (const preparedWq of [wqSurveyJson, staleSyncedWqSurveyJson]) {
  for (const [fieldName, maxLength, regex] of [
    ["wq_height_measured_site_cm", 5, "^\\d{3}(?:\\.\\d)?$"],
    ["wq_weight_measured_site_kg", 5, "^\\d{2,3}\\.\\d$"],
    ["wq_hemoglobin_measured_site", 4, "^\\d{1,2}(?:\\.\\d)?$"],
  ]) {
    const field = findElementByName(preparedWq, fieldName);
    const regexValidator = field?.validators?.find((validator) => validator.type === "regex");
    assert.equal(field?.sourceType, "decimal", `${fieldName} must use decimal input`);
    assert.equal(field?.maxLength, maxLength, `${fieldName} must enforce its corrected input length`);
    assert.equal(regexValidator?.regex, regex, `${fieldName} must enforce its corrected decimal format`);
  }
  const bloodPressure = findElementByName(preparedWq, "wq_blood_pressure_measured_site");
  const diastolic = bloodPressure?.items?.find((item) => item.name === "diastolic");
  const diastolicRegex = diastolic?.validators?.find((validator) => validator.type === "regex");
  assert.equal(diastolic?.maxLength, 3, "BWQ Biomarker Diastolic must allow up to 3 digits");
  assert.equal(
    diastolicRegex?.regex,
    "^\\d{2,3}$",
    "BWQ Biomarker Diastolic must require 2 to 3 digits",
  );
}
assert.equal(
  wqHealthPage?.elements?.[0]?.type,
  "html",
  "BWQ Section 3 must begin with a read-only instruction",
);
assert.equal(
  wqHealthPage?.elements?.[0]?.html,
  "I would like to ask some questions about your current health condition",
  "BWQ Section 3 must show the current-health reading prompt at the top",
);
for (const healthPage of [wqHealthPage, staleSyncedWqHealthPage]) {
  assert.equal(
    healthPage?.elements?.[0]?.name,
    "wq_03_other_health_issues_i_would_like_to_ask_some_questions_about_y",
    "BWQ Section 3 current-health instruction must be the first displayed item",
  );
  assert.equal(
    healthPage?.elements?.[0]?.renderAs,
    "instruction",
    "BWQ Section 3 current-health text must use the yellow instruction renderer",
  );
  const smokingQuestionIndex = healthPage?.elements?.findIndex(
    (element) =>
      element.name ===
      "wq_03_other_health_issues_now_i_would_like_to_ask_you_some_questions",
  );
  assert.ok(smokingQuestionIndex > 0, "BWQ Q10 must remain in Section 3");
  assert.equal(
    healthPage.elements[smokingQuestionIndex - 1]?.name,
    "wq_03_smoking_tobacco_intro",
    "BWQ Q10 must have its read-only smoking introduction immediately above it",
  );
  assert.equal(
    healthPage.elements[smokingQuestionIndex - 1]?.html,
    "Now I would like to ask you some questions on smoking and tobacco use.",
    "BWQ Q10 smoking introduction must use the requested reading text",
  );
  assert.equal(
    healthPage.elements[smokingQuestionIndex - 1]?.renderAs,
    "instruction",
    "BWQ Q10 introduction must use the yellow instruction renderer",
  );
  assert.equal(
    healthPage.elements[smokingQuestionIndex]?.title?.default,
    "10. Do you currently smoke cigarettes every day, some days, or not at all?",
    "BWQ Q10 title must contain only the answerable question",
  );
  const alcoholQuestionIndex = healthPage?.elements?.findIndex(
    (element) =>
      element.name ===
      "wq_03_other_health_issues_now_i_would_like_to_ask_you_some_questions_2",
  );
  assert.ok(alcoholQuestionIndex > 0, "BWQ Q16 must remain in Section 3");
  assert.equal(
    healthPage.elements[alcoholQuestionIndex - 1]?.name,
    "wq_03_drinking_alcohol_intro",
    "BWQ Q16 must have its read-only alcohol introduction immediately above it",
  );
  assert.equal(
    healthPage.elements[alcoholQuestionIndex - 1]?.html,
    "Now I would like to ask you some questions about drinking alcohol.",
    "BWQ Q16 alcohol introduction must use the requested reading text",
  );
  assert.equal(
    healthPage.elements[alcoholQuestionIndex - 1]?.renderAs,
    "instruction",
    "BWQ Q16 introduction must use the yellow instruction renderer",
  );
  assert.equal(
    healthPage.elements[alcoholQuestionIndex]?.title?.default,
    "16. Have you ever consumed any alcohol, such as beer, wine, spirits, or [ADD OTHER LOCAL EXAMPLES]?",
    "BWQ Q16 title must contain only the answerable question",
  );
}
for (const husbandPage of [wqHusbandBackgroundPage, staleSyncedWqHusbandBackgroundPage]) {
  const smokingQuestionIndex = husbandPage?.elements?.findIndex(
    (element) =>
      element.name ===
      "wq_04_husband_s_backgroun_now_i_would_like_to_ask_you_some_questions",
  );
  assert.ok(smokingQuestionIndex > 0, "BWQ Section 4 Q6 must remain in Section 4");
  assert.equal(
    husbandPage.elements[smokingQuestionIndex - 1]?.name,
    "wq_04_husband_smoking_tobacco_intro",
    "BWQ Section 4 Q6 must have its read-only introduction immediately above it",
  );
  assert.equal(
    husbandPage.elements[smokingQuestionIndex - 1]?.html,
    "Now I would like to ask you some questions on smoking and tobacco use of your husband/partner.",
    "BWQ Section 4 Q6 must show the requested reading text",
  );
  assert.equal(
    husbandPage.elements[smokingQuestionIndex - 1]?.renderAs,
    "instruction",
    "BWQ Section 4 Q6 introduction must use the yellow instruction renderer",
  );
  assert.equal(
    husbandPage.elements[smokingQuestionIndex]?.title?.default,
    "6. Does your husband/partner currently smoke cigarettes every day, some days, or not at all?",
    "BWQ Section 4 Q6 title must contain only the answerable question",
  );
  const alcoholDaysQuestion = husbandPage.elements.find(
    (element) =>
      element.name ===
      "wq_04_husband_s_backgroun_during_the_last_one_month_on_how_many_days",
  );
  assert.equal(
    alcoholDaysQuestion?.title?.default,
    "13. During the last one month, on how many days did your husband/partner have at least one drink of alcohol?\nIf non-numeric answer, probe to get an estimate. If respondent answers 'every day' or 'almost every day'",
    "BWQ Section 4 Q13 title must omit the code 95 wording",
  );
  assert.equal(
    alcoholDaysQuestion?.description?.default,
    "Enter 01 to 30 days as exactly 2 digits.",
    "BWQ Section 4 Q13 must omit the Use 00 through Q15 hint text",
  );
  assert.equal(
    alcoholDaysQuestion?.allowYearsOverrideSpecialCodes,
    true,
    "BWQ Section 4 Q13 Days entry must remain editable after a special-code choice",
  );
  const alcoholDrinksQuestion = husbandPage.elements.find(
    (element) =>
      element.name ===
      "wq_04_husband_s_backgroun_we_count_one_drink_of_alcohol_as_one_can_o",
  );
  assert.equal(
    alcoholDrinksQuestion?.entryUnitLabel,
    "Drinks",
    "BWQ Section 4 Q14 numeric entry must use the Drinks unit label",
  );
  assert.equal(
    alcoholDrinksQuestion?.allowYearsOverrideSpecialCodes,
    true,
    "BWQ Section 4 Q14 Drinks entry must remain editable after a special-code choice",
  );
  const paymentQuestion = husbandPage.elements.find(
    (element) =>
      element.name ===
      "wq_04_husband_s_backgroun_are_you_paid_in_cash_or_kind_for_this_work",
  );
  assert.equal(
    paymentQuestion?.choices?.find((choice) => Number(choice.value) === 1)?.text?.default,
    "Cash /Online/UPI",
    "BWQ Section 4 Q20 option 1 must use the requested payment label",
  );
}
for (const domesticPage of [wqDomesticViolencePage, staleSyncedWqDomesticViolencePage]) {
  for (const [sourceCode, fieldName] of [
    ["2", "wq_05_domestic_violence_check_answer_to_marital_status_on_01_respo"],
    ["21", "wq_05_domestic_violence_check_12a_13a_14a_15a_16a_17a_18a_19a_20a"],
  ]) {
    const calculatedQuestion = domesticPage?.elements?.find(
      (element) => element.name === fieldName,
    );
    assert.ok(calculatedQuestion, `BWQ Domestic Violence Q${sourceCode} must remain defined`);
    assert.equal(
      calculatedQuestion.renderAs,
      "background",
      `BWQ Domestic Violence Q${sourceCode} must be hidden from the interviewer UI`,
    );
    assert.equal(
      calculatedQuestion.readOnly,
      true,
      `BWQ Domestic Violence Q${sourceCode} must remain a read-only calculated field`,
    );
  }
}
const singleMobile = findElementByName(surveyJson, "hhq_contact_mobile");
const memberMaritalStatus = findElementByName(surveyJson, "member_marital_status");
const memberEligibility = findElementByName(surveyJson, "member_woman_questionnaire_eligible");
const memberBirthRegistration = findElementByName(surveyJson, "member_birth_registration_status");
const memberEverAttendedSchool = findElementByName(surveyJson, "member_ever_attended_school");
const memberHighestGrade = findElementByName(surveyJson, "member_highest_grade_completed");
const memberLivingSinceBirth = findElementByName(surveyJson, "member_living_since_birth");
assert.equal(
  memberLivingSinceBirth.renderAs,
  "background",
  "Q6_i living-since-birth storage must not render or count as a separate question",
);
const drinkingWaterSource = findElementByName(
  surveyJson,
  "hhq_main_source_drinking_water_members_household_piped_water"
);
const toiletFacilityType = findElementByName(
  surveyJson,
  "hhq_kind_toilet_facility_members_household_usually_use_flush"
);
const floorMaterialType = findElementByName(
  surveyJson,
  "hhq_main_material_floor_natural_floor"
);
const roofMaterialType = findElementByName(
  surveyJson,
  "hhq_main_material_roof_natural_roofing"
);
const wallMaterialType = findElementByName(
  surveyJson,
  "hhq_main_material_external_walls_natural_walls"
);
const householdTotal = findElementByName(surveyJson, "hhq_total_household_members");
const householdNumber = findElementByName(surveyJson, "hhq_household_number");
const interviewDate = findElementByName(surveyJson, "hhq_interview_date");
const visitNo = findElementByName(surveyJson, "hhq_visit_no");
const competentRespondent = findElementByName(surveyJson, "hhq_competent_respondent_available");
const consent = findElementByName(
  surveyJson,
  "hhq_consent_study_provide_pis_explain_study_adult_member",
);
const outcomeResult = findElementByName(surveyJson, "hhq_result_interview");
const languageQuestion = findElementByName(surveyJson, "hhq_language_questionnaire");

assert.equal(languageQuestion.renderAs, "background");
assert.equal(findElementByName(wqSurveyJson, "wq_language_questionnaire").renderAs, "background");
assert.equal(wqProgressiveDob.renderAs, "wq_progressive_dob");
assert.equal(wqResidenceYears.type, "text");
assert.equal(wqResidenceYears.renderAs, "years_with_special_codes");
assert.equal(wqResidenceYears.allowYearsOverrideSpecialCodes, true);
assert.equal(wqGeneralHealth.description, undefined);
assert.equal(wqGeneralHealth.choices[0].text.default || wqGeneralHealth.choices[0].text, "Very Good");
assert.equal(wqHighestGrade.type, "text");
assert.equal(wqHighestGrade.renderAs, "years_with_special_codes");
assert.equal(wqHighestGrade.allowYearsOverrideSpecialCodes, true);
assert.equal(wqHighestGrade.description, "Training - refer to NFHS-6 Manual");
assert.deepEqual(wqHighestGrade.choices.map((choice) => choice.value), [0, 98]);
assert.equal(wqHusbandHighestGrade.type, "text");
assert.equal(wqHusbandHighestGrade.renderAs, "years_with_special_codes");
assert.equal(wqHusbandHighestGrade.allowYearsOverrideSpecialCodes, true);
assert.equal(wqHusbandHighestGrade.description, "Training - refer to NFHS-6 Manual");
assert.deepEqual(wqHusbandHighestGrade.choices.map((choice) => choice.value), [0, 98]);
assert.equal(
  getQuestionnairePageIntro(wq, "page_02_reproduction"),
  "Now I would like to ask about all the births you have had during your life.",
);
assert.equal(getQuestionnairePageIntro(wq, "page_01_respondent_background"), "");
assert.equal(
  wqReproductionQ1.title.default || wqReproductionQ1.title,
  "1. Have you ever given birth?",
);
assert.equal(
  wqReproductionQ13.title.default || wqReproductionQ13.title,
  "13. Now i would like to confirm if you had (Read these options to Respondent)",
);
assert.equal(
  wqPregnancyHistory.title.default || wqPregnancyHistory.title,
  "14. Now I would like to record all your pregnancies including live births, stillbirths, miscarriages, and abortions, starting with your first pregnancy",
);
assert.doesNotMatch(
  wqPregnancyHistory.title.default || wqPregnancyHistory.title,
  /Answer questions 15 to 21/,
);
assert.equal(
  wqReproductionQ23.title.default || wqReproductionQ23.title,
  "23_i. PREGNANCY OUTCOME",
);
assert.doesNotMatch(
  wqReproductionQ23.title.default || wqReproductionQ23.title,
  /PREGNANCY OUTCOME =/,
);
assert.equal(wqReproductionQ32.description, undefined);
assert.equal(wqReproductionQ35.description, undefined);
const staleQ1 = findElementByName(
  staleSyncedWqSurveyJson,
  "wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt",
);
const staleQ13 = findElementByName(
  staleSyncedWqSurveyJson,
  "wq_02_reproduction_check_12",
);
const staleQ23 = findElementByName(
  staleSyncedWqSurveyJson,
  "pregnancy_02_reproduction_check_16_17_and_21_if_16_i_1_or_17_i_1_the",
);
const staleQ32 = findElementByName(staleSyncedWqSurveyJson, "wq_pregnant");
const staleQ35 = findElementByName(
  staleSyncedWqSurveyJson,
  "wq_02_reproduction_how_old_were_you_when_you_had_your_first_m",
);
assert.equal(staleQ1.title.default || staleQ1.title, "1. Have you ever given birth?");
assert.equal(
  staleQ13.title.default || staleQ13.title,
  "13. Now i would like to confirm if you had (Read these options to Respondent)",
  "synced WQ definitions must receive the updated Q13 display text",
);
assert.equal(
  staleQ23.title.default || staleQ23.title,
  "23_i. PREGNANCY OUTCOME",
  "synced WQ definitions must hide the Q23_i calculation instructions",
);
assert.equal(staleQ32.description, undefined, "synced WQ definitions must hide the Q32 description");
assert.equal(staleQ35.description, undefined, "synced WQ definitions must hide the Q35 description");
assert.equal(findTopLevelElementByName(wqSurveyJson, "wq_woman_mobile"), null);
assert.equal(findTopLevelElementByName(wqSurveyJson, "wq_woman_mobile_holder_name"), null);
assert.equal(wqMobilePanel.type, "paneldynamic");
assert.equal(wqMobilePanel.minPanelCount, 0);
assert.equal(wqMobilePanel.panelCount, 0);
assert.equal(wqMobilePanel.addPanelText, "Add mobile number");
assert.equal(wqMobilePanel.visibleIf, "{wq_woman_available} = 1 and {wq_consent_study} = 1");
assert.deepEqual(
  wqMobilePanel.templateElements.map(({ name, isRequired }) => ({ name, isRequired })),
  [
    { name: "wq_woman_mobile_holder_name", isRequired: true },
    { name: "wq_woman_mobile", isRequired: true },
  ],
);
const holderNameRegex = {
  type: "regex",
  regex: "^[^0-9]+$",
  text: {
    default: "Name must not contain numbers.",
    hi: "",
    kn: "",
    mr: "",
    ta: "",
    te: "",
    ur: "",
  },
};
assert.deepEqual(wqMobilePanel.templateElements[0].validators, [holderNameRegex]);
assert.deepEqual(
  wqHusbandPartnerMobileHolder.validators,
  [{ ...holderNameRegex, mobileHolderName: true }],
  "BWQ husband/partner mobile-holder name must reject numeric characters",
);
const holderValidationModel = new Model(wqSurveyJson);
holderValidationModel.setValue("wq_woman_available", 1);
holderValidationModel.setValue("wq_consent_study", 1);
holderValidationModel.setValue("wq_current_marital_status", 1);
const husbandHolderQuestion = holderValidationModel.getQuestionByName(
  "wq_husband_partner_mobile_holder_name",
);
husbandHolderQuestion.value = "Holder 123";
assert.equal(husbandHolderQuestion.validate(), false);
assert.match(husbandHolderQuestion.errors[0].getText(), /must not contain numbers/i);
husbandHolderQuestion.value = "Holder Name";
assert.equal(husbandHolderQuestion.validate(), true);
const wqMobileField = wqMobilePanel.templateElements.find(
  (element) => element.name === "wq_woman_mobile",
);
assert.equal(wqMobileField.inputType, "tel");
assert.equal(wqMobileField.maxLength, 10);
assert.deepEqual(wqMobileField.validators, [
  {
    type: "regex",
    regex: "^[0-9]{10}$",
    text: {
      default: "Enter exactly 10 digits.",
      hi: "",
      kn: "",
      mr: "",
      ta: "",
      te: "",
      ur: "",
    },
  },
]);
assert.equal(wqHusbandPartnerMobile.inputType, "tel");
assert.equal(wqHusbandPartnerMobile.maxLength, 10);
assert.deepEqual(wqHusbandPartnerMobile.validators, [
  {
    type: "regex",
    regex: "^[0-9]{10}$",
    text: {
      default: "Enter exactly 10 digits.",
      hi: "",
      kn: "",
      mr: "",
      ta: "",
      te: "",
      ur: "",
    },
  },
]);
assert.deepEqual(
  normalizeQuestionnaireSurveyData(wq, {
    wq_woman_mobile: "9999999999",
    wq_woman_mobile_holder_name: "Respondent",
  }),
  {
    wq_woman_mobile_numbers: [{
      wq_woman_mobile_holder_name: "Respondent",
      wq_woman_mobile: "9999999999",
    }],
  },
);
const wqMobileModel = new Model(wqSurveyJson);
wqMobileModel.setValue("wq_woman_available", 1);
wqMobileModel.setValue("wq_consent_study", 1);
const wqMobileQuestion = wqMobileModel.getQuestionByName("wq_woman_mobile_numbers");
assert.equal(wqMobileQuestion.isVisible, true);
const firstWqMobilePanel = wqMobileQuestion.addPanel();
firstWqMobilePanel.getQuestionByName("wq_woman_mobile_holder_name").value = "Respondent";
firstWqMobilePanel.getQuestionByName("wq_woman_mobile").value = "9999999999";
const secondWqMobilePanel = wqMobileQuestion.addPanel();
secondWqMobilePanel.getQuestionByName("wq_woman_mobile_holder_name").value = "Husband";
secondWqMobilePanel.getQuestionByName("wq_woman_mobile").value = "8888888888";
assert.deepEqual(wqMobileQuestion.value, [
  { wq_woman_mobile_holder_name: "Respondent", wq_woman_mobile: "9999999999" },
  { wq_woman_mobile_holder_name: "Husband", wq_woman_mobile: "8888888888" },
]);

assert.equal(singleMobile, null);
assert.equal(mobilePanel.type, "paneldynamic");
assert.equal(mobilePanel.panelCount, 1);
assert.equal(mobilePanel.minPanelCount, 1);
assert.equal(
  mobilePanel.visibleIf,
  "{hhq_consent_study_provide_pis_explain_study_adult_member} = 1"
);
assert.equal(mobilePanel.isRequired, undefined);
assert.equal(mobilePanel.templateElements.length, 2);
assert.equal(mobilePanel.templateElements[0].name, "mobile_holder_name");
assert.equal(mobilePanel.templateElements[0].inputType, "text");
assert.deepEqual(
  mobilePanel.templateElements[0].validators,
  [holderNameRegex],
  "BHQ mobile-holder names must reject numeric characters",
);
const hhqHolderValidationModel = new Model(surveyJson);
hhqHolderValidationModel.setValue(
  "hhq_consent_study_provide_pis_explain_study_adult_member",
  1,
);
const hhqMobileQuestion = hhqHolderValidationModel.getQuestionByName("hhq_contact_mobile_numbers");
const hhqMobileRow = hhqMobileQuestion.panels[0];
const hhqHolderQuestion = hhqMobileRow.getQuestionByName("mobile_holder_name");
hhqHolderQuestion.value = "Owner9";
assert.equal(hhqHolderQuestion.validate(), false);
hhqHolderQuestion.value = "Owner Name";
assert.equal(hhqHolderQuestion.validate(), true);
assert.equal(mobilePanel.templateElements[1].name, "mobile_number");
assert.equal(mobilePanel.templateElements[1].inputType, "tel");
assert.equal(mobilePanel.templateElements[1].isRequired, true);
assert.deepEqual(mobilePanel.templateElements[1].validators, [
  {
    type: "regex",
    regex: "^[0-9]{10}$",
    text: {
      default: "Enter exactly 10 digits.",
      hi: "",
      kn: "",
      mr: "",
      ta: "",
      te: "",
      ur: ""
    }
  }
]);

assert.ok(wqComplicationsOther, "BWQ Q31b Other (specify) must have a text input");
assert.ok(wqTobaccoOther, "BWQ Q15 Other (specify) must have a text input");
const wqOtherSpecifyModel = new Model(wqSurveyJson);
wqOtherSpecifyModel.setValue("wq_02_reproduction_check_12", 1);
wqOtherSpecifyModel.setValue(
  "wq_02_reproduction_did_you_ever_experience_a_delivery_by_caes",
  1,
);
assert.equal(
  wqOtherSpecifyModel.getQuestionByName(wqComplicationsOther.name).isVisible,
  false,
);
wqOtherSpecifyModel.setValue(wqComplicationsOther.name.replace("_other_specify", ""), ["f"]);
assert.equal(
  wqOtherSpecifyModel.getQuestionByName(wqComplicationsOther.name).isVisible,
  true,
  "BWQ Q31b specify input must appear when Other is checked",
);
wqOtherSpecifyModel.setValue(
  "wq_03_other_health_issues_do_you_currently_smoke_or_use_any_other_ty",
  1,
);
wqOtherSpecifyModel.setValue(wqTobaccoOther.name.replace("_other_specify", ""), ["x"]);
assert.equal(
  wqOtherSpecifyModel.getQuestionByName(wqTobaccoOther.name).isVisible,
  true,
  "BWQ Q15 specify input must appear when Other is checked",
);
assert.equal(memberMaritalStatus.visibleIf, "{panel.member_age_years} >= 13");
assert.equal(memberBirthRegistration.visibleIf, "{panel.member_age_years} >= 0 and {panel.member_age_years} <= 4");
assert.equal(memberEverAttendedSchool.visibleIf, "{panel.member_age_years} >= 5");
assert.equal(memberHighestGrade.type, "text");
assert.equal(memberHighestGrade.renderAs, "years_with_special_codes");
assert.deepEqual(memberHighestGrade.choices.map((choice) => choice.value), [0, 98]);
assert.equal(memberHighestGrade.visibleIf, "{panel.member_ever_attended_school} = 1");
assert.notEqual(memberLivingSinceBirth.isRequired, true);
assert.equal(memberEligibility.readOnly, true);
assert.equal(drinkingWaterSource.renderAs, "grouped_drinking_water_source");
assert.deepEqual(
  drinkingWaterSource.choices.map((choice) => choice.value),
  [11, 12, 13, 14, 21, 31, 32, 41, 42, 51, 61, 71, 81, 91, 92, 96]
);
assert.equal(toiletFacilityType.renderAs, "grouped_toilet_facility_type");
assert.deepEqual(
  toiletFacilityType.choices.map((choice) => choice.value),
  [11, 12, 13, 14, 15, 21, 22, 23, 31, 41, 51, 96]
);
assert.equal(floorMaterialType.renderAs, "grouped_floor_material_type");
assert.deepEqual(
  floorMaterialType.choices.map((choice) => choice.value),
  [11, 12, 13, 21, 22, 23, 24, 31, 32, 33, 34, 35, 36, 96]
);
assert.equal(roofMaterialType.renderAs, "grouped_roof_material_type");
assert.deepEqual(
  roofMaterialType.choices.map((choice) => choice.value),
  [11, 12, 13, 14, 15, 21, 22, 23, 24, 25, 31, 32, 33, 34, 35, 36, 37, 38, 39, 96]
);
assert.equal(wallMaterialType.renderAs, "grouped_external_wall_material_type");
assert.deepEqual(
  wallMaterialType.choices.map((choice) => choice.value),
  [11, 12, 13, 14, 21, 22, 23, 24, 25, 26, 31, 32, 33, 34, 35, 36, 96]
);
assert.equal(householdTotal.renderAs, "readonly_calculated_numeric");
assert.equal(householdNumber.renderAs, "db_check");
assert.equal(visitNo.renderAs, "readonly_summary");
assert.equal(visitNo.readOnly, true);
assert.equal(visitNo.visibleIf, "{hhq_interview_date} notempty");
assert.equal(visitNo.isRequired, undefined);
assert.equal(
  surveyJson.pages[0].elements.findIndex((element) => element.name === "hhq_visit_no"),
  surveyJson.pages[0].elements.findIndex((element) => element.name === "hhq_interview_date") + 1,
);
assert.equal(competentRespondent.renderAs, "radio");
assert.equal(competentRespondent.visibleIf, "{hhq_interview_date} notempty");
assert.equal(competentRespondent.choices.length, 8);
assert.equal(competentRespondent.choices[2].visibleIf, "{hhq_visit_no} < 3");
assert.equal(consent.visibleIf, "{hhq_competent_respondent_available} = 1");
assert.ok(outcomeResult.choices.every((choice) => choice.visibleIf));
assert.equal(surveyJson.clearInvisibleValues, "onHiddenContainer");
assert.equal(
  surveyJson.pages[1].visibleIf,
  "{hhq_competent_respondent_available} = 1 and {hhq_consent_study_provide_pis_explain_study_adult_member} = 1"
);

const consentModel = new Model(surveyJson);
assert.equal(consentModel.getQuestionByName("hhq_visit_no").isVisible, false);
assert.equal(consentModel.getQuestionByName("hhq_competent_respondent_available").isVisible, false);
consentModel.setValue("hhq_interview_date", "2026-09-01");
assert.equal(consentModel.getQuestionByName("hhq_visit_no").isVisible, true);
assert.equal(consentModel.getQuestionByName("hhq_competent_respondent_available").isVisible, true);
consentModel.setValue("hhq_visit_no", 1);
assert.deepEqual(
  consentModel
    .getQuestionByName("hhq_competent_respondent_available")
    .visibleChoices.map((choice) => choice.value),
  [1, 2, 3, 7, 8, 9, 11, 12],
);
consentModel.setValue("hhq_visit_no", 3);
assert.deepEqual(
  consentModel
    .getQuestionByName("hhq_competent_respondent_available")
    .visibleChoices.map((choice) => choice.value),
  [1, 2, 7, 8, 9, 11, 12],
);
consentModel.setValue("hhq_competent_respondent_available", 2);
assert.equal(
  consentModel.getQuestionByName("hhq_consent_study_provide_pis_explain_study_adult_member").isVisible,
  false,
);
assert.equal(consentModel.visiblePages.length, 1);
consentModel.setValue("hhq_competent_respondent_available", 1);

const scheduleModel = new Model(surveyJson);
scheduleModel.setValue("hhq_site_id", 1);
scheduleModel.setValue("hhq_locality_code", "01");
scheduleModel.setValue("hhq_structure_map_id", "0001");
scheduleModel.setValue("hhq_household_number", "01");
scheduleModel.setValue("hhq_interview_date", "2026-09-01");
scheduleModel.setValue("hhq_competent_respondent_available", 1);
scheduleModel.setValue("hhq_consent_study_provide_pis_explain_study_adult_member", 1);
const scheduleRoster = scheduleModel.getQuestionByName("hhq_household_members");
scheduleRoster.value = [
  {
    member_name: "Age Twelve",
    member_age_years: 12,
    member_sex: 2,
    member_marital_status: 7,
  },
];
let schedulePanel = scheduleRoster.panels[0];
assert.equal(schedulePanel.getQuestionByName("member_marital_status").isVisible, false);
assert.equal(schedulePanel.getQuestionByName("member_birth_registration_status").isVisible, false);
assert.equal(schedulePanel.getQuestionByName("member_ever_attended_school").isVisible, true);
assert.equal(schedulePanel.getQuestionByName("member_highest_grade_completed").isVisible, false);

scheduleRoster.value = [
  {
    member_name: "Age Four",
    member_age_years: 4,
  },
];
schedulePanel = scheduleRoster.panels[0];
assert.equal(schedulePanel.getQuestionByName("member_birth_registration_status").isVisible, true);
assert.equal(schedulePanel.getQuestionByName("member_ever_attended_school").isVisible, false);

scheduleRoster.value = [
  {
    member_name: "Age Five",
    member_age_years: 5,
    member_ever_attended_school: 2,
  },
];
schedulePanel = scheduleRoster.panels[0];
assert.equal(schedulePanel.getQuestionByName("member_birth_registration_status").isVisible, false);
assert.equal(schedulePanel.getQuestionByName("member_ever_attended_school").isVisible, true);
assert.equal(schedulePanel.getQuestionByName("member_highest_grade_completed").isVisible, false);
scheduleRoster.value = [
  {
    member_name: "Age Five",
    member_age_years: 5,
    member_ever_attended_school: 1,
  },
];
schedulePanel = scheduleRoster.panels[0];
assert.equal(schedulePanel.getQuestionByName("member_highest_grade_completed").isVisible, true);
assert.equal(
  consentModel.getQuestionByName("hhq_consent_study_provide_pis_explain_study_adult_member").isVisible,
  true,
);
assert.equal(interviewDate.inputType, "date");
consentModel.setValue("hhq_consent_study_provide_pis_explain_study_adult_member", 1);
consentModel.setValue("hhq_result_interview", 1);
consentModel.setValue("hhq_language_questionnaire", 1);
consentModel.setValue("hhq_consent_study_provide_pis_explain_study_adult_member", 2);
assert.equal(consentModel.visiblePages.length, 1);
assert.equal(consentModel.getQuestionByName("hhq_result_interview").isVisible, false);
assert.equal(consentModel.getValue("hhq_result_interview"), undefined);
assert.equal(consentModel.getValue("hhq_language_questionnaire"), undefined);

const outcomeModel = new Model(surveyJson);
outcomeModel.setValue("hhq_interview_date", "2026-09-01");
outcomeModel.setValue("hhq_competent_respondent_available", 1);
outcomeModel.setValue("hhq_consent_study_provide_pis_explain_study_adult_member", 1);
const outcomeQuestion = outcomeModel.getQuestionByName("hhq_result_interview");
outcomeModel.setValue("hhq_we_like_learn_about_places_that_households_use", 2);
assert.deepEqual(outcomeQuestion.visibleChoices.map((choice) => choice.value), [1]);
outcomeModel.setValue("hhq_we_like_learn_about_places_that_households_use", 3);
assert.deepEqual(outcomeQuestion.visibleChoices.map((choice) => choice.value), [1]);
outcomeModel.setValue("hhq_we_like_learn_about_places_that_households_use", 4);
assert.deepEqual(outcomeQuestion.visibleChoices.map((choice) => choice.value), [10]);
outcomeModel.setValue("hhq_we_like_learn_about_places_that_households_use", 1);
outcomeModel.setValue("hhq_observation_only", ["A"]);
assert.deepEqual(outcomeQuestion.visibleChoices.map((choice) => choice.value), [1]);

console.log("Validated questionnaire SurveyJS JSON transforms.");

for (const code of [7, 8, 9, 11, 12]) {
  const dwellingModel = new Model(surveyJson);
  dwellingModel.data = {
    hhq_interview_date: "2026-10-24", hhq_competent_respondent_available: code,
    hhq_consent_study_provide_pis_explain_study_adult_member: 1,
    hhq_we_like_learn_about_places_that_households_use: 2,
    hhq_result_interview: code,
  };
  assert.equal(dwellingModel.getPageByName("page_04_outcome").isVisible, true);
  assert.equal(dwellingModel.getPageByName("page_02_household_schedule").isVisible, false);
  assert.equal(dwellingModel.getPageByName("page_03_household_characteristics").isVisible, false);
  const outcome = dwellingModel.getQuestionByName("hhq_result_interview");
  assert.equal(outcome.isVisible, true);
  assert.equal(outcome.isReadOnly, true);
  assert.deepEqual(outcome.visibleChoices.map(c => c.value), [code]);
  assert.equal(dwellingModel.getQuestionByName("hhq_total_household_members").isVisible, false);
  assert.equal(dwellingModel.getQuestionByName("hhq_total_eligible_women").isVisible, false);
  assert.equal(dwellingModel.getQuestionByName("hhq_dwelling_termination_notice").isVisible, true);
  assert.equal(dwellingModel.getQuestionByName("hhq_supervisor_household_notice").isVisible, code === 11 || code === 12);
  dwellingModel.setValue("hhq_competent_respondent_available", 1);
  dwellingModel.clearValue("hhq_result_interview");
  assert.equal(outcome.isReadOnly, false);
  assert.equal(dwellingModel.getQuestionByName("hhq_dwelling_termination_notice").isVisible, false);
}

const bhqRows = formTranslation.flattenFormText(surveyJson);
for (const name of ["hhq_competent_respondent_available", "hhq_result_interview"]) {
  const row = bhqRows.find(row => row.name === name);
  assert.equal(row.choices.find(choice => choice.value === "11").text, "Dwelling shifted within the area");
  assert.equal(row.choices.find(choice => choice.value === "12").text, "Other (specify)");
}
for (const name of ["hhq_competent_respondent_other_specify", "hhq_dwelling_other_specify"]) {
  assert.equal(bhqRows.find(row => row.name === name).title, "Specify other response");
  assert.equal(formTranslation.flattenFormText(prepareQuestionnaireSurveyJson(wq)).some(row => row.name === name), false);
}
const newTextRows = bhqRows.filter(row => row.name.includes("hhq_competent_respondent_other_specify") || row.name.includes("hhq_dwelling_other_specify") || row.name.includes("hhq_supervisor_household_notice"));
assert.ok(newTextRows.some(row => row.title === "Please report to site supervisor for adding new household"));
assert.ok(newTextRows.some(row => row.title === "Specify the other response."));
assert.ok(newTextRows.some(row => row.title === "Specify the other response in 120 characters or fewer."));
const newTranslations = Object.fromEntries([...newTextRows, ...bhqRows.filter(row => ["hhq_competent_respondent_available", "hhq_result_interview"].includes(row.name))].map(row => [row.name, {
  title: `Translated ${row.title}`, ...(row.choices.length ? { choices: Object.fromEntries(row.choices.map(choice => [choice.value, `Translated ${choice.text}`])) } : {}),
}]));
const translatedBhq = formTranslation.applyFormTextTranslations(surveyJson, "hi", newTranslations);
const extractedNewTranslations = formTranslation.extractFormTextTranslations(translatedBhq, "hi");
for (const [name, translation] of Object.entries(newTranslations)) {
  assert.deepEqual(extractedNewTranslations[name], translation, `${name} must round trip through the shared admin/mobile translation inventory`);
}
