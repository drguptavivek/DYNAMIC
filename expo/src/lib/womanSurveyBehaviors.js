import { getNativeFormText } from "./nativeFormText.js";
import { validateWqProgressiveDob } from "./wqProgressiveDob.js";

export const WQ_AGE_FIELD = "wq_age_last_birthday";
export const WQ_RESIDENCE_YEARS_FIELD = "wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously";
export const WQ_RESIDENCE_SPECIAL_CODES = [95, 96]; // 95 always, 96 visitor
export const WQ_CURRENT_MARITAL_STATUS_FIELD = "wq_current_marital_status";
export const WQ_SECTION_TWO_COMPLETION_MARITAL_VALUES = [2, 3, 4, 5, 6];
export const WQ_LMP_FIELD = "wq_02_reproduction_when_did_your_last_menstrual_period_start";
export const WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD =
  "wq_02_reproduction_check_33a_if_last_menstrual_period_6_month";
export const WQ_NOT_PREGNANT_OR_UNSURE_FIELD = "wq_02_reproduction_check_32_if_not_pregnant_or_unsure";
export const WQ_HYSTERECTOMY_FIELD = "wq_02_reproduction_some_women_undergo_an_operation_to_remove";
export const WQ_STERILIZATION_FIELD = "wq_02_reproduction_are_you_or_your_partner_sterilized_probe_w";
export const WQ_CONTRACEPTION_FIELD = "wq_02_reproduction_are_you_or_your_partner_currently_doing_so";
export const WQ_PREGNANT_FIELD = "wq_pregnant";
export const WQ_INTERVIEW_DATE_FIELD = "wq_interview_date";
export const WQ_BIRTH_MONTH_YEAR_FIELD =
  "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born";
export const WQ_CHECK8_CONFIRMATION_FIELD =
  "wq_02_reproduction_check_8_just_to_make_sure_that_i_have_this";
 export const WQ_PREGNANCY_TRACKING_ELIGIBLE_FIELD = "wq_pregnancy_tracking_eligible";
export const WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE = "Husband not in household";
export const WQ_EVER_GIVEN_BIRTH_FIELD = "wq_02_reproduction_now_i_would_like_to_ask_about_all_the_birt";
export const WQ_CHILDREN_AT_HOME_FIELD = "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom";
export const WQ_SONS_AT_HOME_FIELD = "wq_02_reproduction_how_many_sons_live_with_you";
export const WQ_DAUGHTERS_AT_HOME_FIELD = "wq_02_reproduction_how_many_daugthers_live_with_you";
export const WQ_CHILDREN_ELSEWHERE_FIELD = "wq_02_reproduction_do_you_have_any_sons_or_daughters_to_whom_2";
export const WQ_SONS_ELSEWHERE_FIELD = "wq_02_reproduction_how_many_sons_are_alive_but_do_not_live_wi";
export const WQ_DAUGHTERS_ELSEWHERE_FIELD = "wq_02_reproduction_how_many_daugthers_are_alive_but_do_not_li";
export const WQ_BORN_ALIVE_LATER_DIED_FIELD = "wq_02_reproduction_have_you_ever_given_birth_to_a_boy_or_girl";
export const WQ_BORN_ALIVE_PROBE_FIELD = "wq_02_reproduction_probe_born_alive_signs_of_life";
export const WQ_BOYS_DEAD_FIELD = "wq_02_reproduction_how_many_boys_have_died";
export const WQ_GIRLS_DEAD_FIELD = "wq_02_reproduction_how_many_girls_have_died";
export const WQ_TOTAL_LIVE_BIRTHS_FIELD = "wq_02_reproduction_sum_answers_to_3_5_and_7_enter_total_if_no";
export const WQ_NON_LIVE_BIRTH_PREGNANCY_FIELD = "wq_02_reproduction_women_sometimes_have_a_pregnancy_that_does";
export const WQ_PREGNANCY_LOSSES_FIELD = "wq_02_reproduction_how_many_miscarriages_abortions_and_stillb";
export const WQ_TOTAL_PREGNANCY_OUTCOMES_FIELD = "wq_02_reproduction_sum_answers_to_8_and_11_and_enter_total_if";
export const WQ_PAST_PREGNANCY_CHECK_FIELD = "wq_02_reproduction_check_12";
export const WQ_PREGNANCY_HISTORY_FIELD = "wq_pregnancy_history";
export const WQ_OTHER_PREGNANCIES_FIELD =
  "pregnancy_02_reproduction_if_row_i_1_were_there_any_other_pregnancie";
export const WQ_PREGNANCY_BIRTH_RESULT_FIELD = "pregnancy_02_reproduction_if_15_i_single_was_the_baby_born_alive_bor";
export const WQ_PREGNANCY_SIGN_OF_LIFE_FIELD = "pregnancy_02_reproduction_did_the_baby_cry_move_or_breathe";
export const WQ_PREGNANCY_DURATION_FIELD = "pregnancy_02_reproduction_how_long_did_this_pregnancy_last_in_weeks";
export const WQ_PREGNANCY_OUTCOME_FIELD = "pregnancy_02_reproduction_check_16_17_and_21_if_16_i_1_or_17_i_1_the";
export const WQ_PREGNANCY_BIRTH_DATE_FIELD =
  "pregnancy_02_reproduction_check_16_and_17_type_of_pregnancy_outcome";
export const WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD = "pregnancy_02_reproduction_if_born_alive_and_still_living_is_name_liv";
export const WQ_PREGNANCY_CHILD_LINE_FIELD = "pregnancy_02_reproduction_if_born_alive_and_still_living_record_hous";
export const WQ_PREGNANCY_DEATH_AGE_FIELD = "pregnancy_02_reproduction_if_born_alive_and_now_dead_if_19_i_1_boy_h";
export const WQ_PREGNANCY_CHILD_ALIVE_FIELD = "pregnancy_02_reproduction_is_name_still_alive";
export const WQ_PREGNANCY_CHILD_AGE_FIELD =
  "pregnancy_02_reproduction_if_born_alive_and_still_living_if_18_i_1_b";
export const WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD = "wq_born_alive_child_followups";
export const WQ_FOLLOWUP_PREGNANCY_INDEX_FIELD = "wq_followup_pregnancy_index";
export const WQ_FOLLOWUP_CHILD_INDEX_FIELD = "wq_followup_child_index";
export const WQ_FOLLOWUP_COMPLETED_FIELD = "wq_followup_completed";
export const WQ_PREGNANCY_ROW_ID_FIELD = "wq_pregnancy_row_id";
export const WQ_REPRODUCTION_COMPARISON_RESULT_FIELD =
  "wq_02_reproduction_compare_12_with_number_of_pregnancy_outcom";
const WQ_HUSBAND_PARTNER_LINE_NUMBER_FIELD = "wq_husband_partner_line_number";
const WQ_PREGNANCY_GROUP_FIELD = "pregnancy_02_reproduction_pregnancy_group_index";
const WQ_MULTIPLE_BIRTH_INDEX_FIELD = "pregnancy_02_reproduction_multiple_birth_index";
const WQ_PREGNANCY_BABY_NAME_FIELD = "pregnancy_02_reproduction_what_name_was_given_to_the_baby";
const WQ_PREGNANCY_BABY_SEX_FIELD = "pregnancy_02_reproduction_is_name_a_boy_or_a_girl";
export const WQ_DV_MARITAL_STATUS_CHECK_FIELD =
  "wq_05_domestic_violence_check_answer_to_marital_status_on_01_respo";
export const WQ_DV_PHYSICAL_VIOLENCE_CHECK_FIELD =
  "wq_05_domestic_violence_check_12a_13a_14a_15a_16a_17a_18a_19a_20a";
export const WQ_DV_PUSH_SHAKE_THROW_FIELD =
  "wq_05_domestic_violence_push_you_shake_you_or_throw_something_at_y";
export const WQ_DV_TWIST_ARM_PULL_HAIR_FIELD =
  "wq_05_domestic_violence_twist_your_arm_or_pull_your_hair";
export const WQ_DV_SLAP_FIELD = "wq_05_domestic_violence_slap_you";
export const WQ_DV_PUNCH_FIELD =
  "wq_05_domestic_violence_punch_you_with_his_fist_or_with_something";
export const WQ_DV_KICK_DRAG_BEAT_FIELD =
  "wq_05_domestic_violence_kick_you_drag_you_or_beat_you_up";
export const WQ_DV_CHOKE_BURN_FIELD =
  "wq_05_domestic_violence_try_to_choke_you_or_burn_you_on_purpose";
export const WQ_DV_WEAPON_FIELD =
  "wq_05_domestic_violence_threaten_or_attack_you_with_a_knife_gun_or";
export const WQ_DV_FORCE_SEX_ACT_FIELD =
  "wq_05_domestic_violence_physically_force_you_to_perform_any_other";
export const WQ_DV_FORCE_SEX_THREATS_FIELD =
  "wq_05_domestic_violence_force_you_with_threats_or_in_any_other_way";
export const WQ_BIOMARKER_BLOOD_PRESSURE_FIELD = "wq_blood_pressure_measured_site";
export const WQ_BIOMARKER_HEMOGLOBIN_FIELD = "wq_hemoglobin_measured_site";
export const WQ_BIOMARKER_ENTRY_SITE_IDS = [1];

const WQ_REPRODUCTION_SUMMARY_SOURCE_FIELDS = [
  WQ_EVER_GIVEN_BIRTH_FIELD,
  WQ_CHILDREN_AT_HOME_FIELD,
  WQ_SONS_AT_HOME_FIELD,
  WQ_DAUGHTERS_AT_HOME_FIELD,
  WQ_CHILDREN_ELSEWHERE_FIELD,
  WQ_SONS_ELSEWHERE_FIELD,
  WQ_DAUGHTERS_ELSEWHERE_FIELD,
  WQ_BORN_ALIVE_LATER_DIED_FIELD,
  WQ_BOYS_DEAD_FIELD,
  WQ_GIRLS_DEAD_FIELD,
  WQ_TOTAL_LIVE_BIRTHS_FIELD,
  WQ_NON_LIVE_BIRTH_PREGNANCY_FIELD,
  WQ_PREGNANCY_LOSSES_FIELD,
];

const WQ_PREGNANCY_HISTORY_SOURCE_FIELDS = [
  WQ_PREGNANCY_HISTORY_FIELD,
  WQ_PREGNANCY_BIRTH_RESULT_FIELD,
  WQ_PREGNANCY_SIGN_OF_LIFE_FIELD,
  WQ_PREGNANCY_DURATION_FIELD,
  WQ_PREGNANCY_BIRTH_DATE_FIELD,
  WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD,
  WQ_PREGNANCY_CHILD_ALIVE_FIELD,
  WQ_PREGNANCY_CHILD_LINE_FIELD,
  WQ_PREGNANCY_CHILD_AGE_FIELD,
  WQ_PREGNANCY_DEATH_AGE_FIELD,
  WQ_FOLLOWUP_COMPLETED_FIELD,
  WQ_INTERVIEW_DATE_FIELD,
];

const WQ_DV_PHYSICAL_VIOLENCE_SOURCE_FIELDS = [
  WQ_DV_PUSH_SHAKE_THROW_FIELD,
  WQ_DV_TWIST_ARM_PULL_HAIR_FIELD,
  WQ_DV_SLAP_FIELD,
  WQ_DV_PUNCH_FIELD,
  WQ_DV_KICK_DRAG_BEAT_FIELD,
  WQ_DV_CHOKE_BURN_FIELD,
  WQ_DV_WEAPON_FIELD,
  WQ_DV_FORCE_SEX_ACT_FIELD,
  WQ_DV_FORCE_SEX_THREATS_FIELD,
];

function parseSiteId(value) {
  if (value === undefined || value === null || value === "") return null;
  const numericValue = Number(String(value).split("-")[0]);
  return Number.isFinite(numericValue) ? numericValue : null;
}

export function deriveWqBiomarkerSiteId(taskContext, prefillData, user) {
  for (const value of [
    taskContext?.site_id,
    taskContext?.payload?.site_id,
    prefillData?.site_id,
    prefillData?.hhq_site_id,
    prefillData?.wq_site_id,
    taskContext?.household_id,
    taskContext?.payload?.household_id,
    prefillData?.household_id,
    prefillData?.hhq_household_id,
    taskContext?.subject_id,
    taskContext?.woman_id,
    prefillData?.wq_enter_structure_id_woman,
    user?.site_id,
  ]) {
    const siteId = parseSiteId(value);
    if (siteId !== null) return siteId;
  }
  return null;
}

export function applyWqBiomarkerSiteAccess(model, { taskContext, prefillData, user } = {}) {
  const siteId = deriveWqBiomarkerSiteId(taskContext, prefillData, user);
  const entryEnabled = WQ_BIOMARKER_ENTRY_SITE_IDS.includes(siteId);
  for (const fieldName of [WQ_BIOMARKER_BLOOD_PRESSURE_FIELD, WQ_BIOMARKER_HEMOGLOBIN_FIELD]) {
    const question = model?.getQuestionByName?.(fieldName);
    if (question) question.readOnly = !entryEnabled;
  }
  return entryEnabled;
}

export function applyWqDomesticViolenceSiteAccess(model, context = {}) {
  const entryEnabled = deriveWqBiomarkerSiteId(
    context.taskContext, context.prefillData, context.user,
  ) === 4;
  const page = model?.getPageByName?.("page_05_domestic_violence");
  if (!page) return entryEnabled;
  const siteGuard = "{wq_domestic_violence_site_enabled} = true";
  model.setVariable("wq_domestic_violence_site_enabled", entryEnabled);
  if (!page.visibleIf.includes(siteGuard)) {
    page.visibleIf = page.visibleIf ? `(${page.visibleIf}) and (${siteGuard})` : siteGuard;
  }
  return entryEnabled;
}

export function shouldCompleteWqInterviewAfterPage(model, pageName) {
  return pageName === "page_05_domestic_violence" || (
    (pageName === "page_06_biomarkers" ||
      (pageName === "page_02e_reproduction_after_comparison" &&
        model.getPageByName("page_03_other_health_issues")?.isVisible === false &&
        model.getPageByName("page_06_biomarkers")?.isVisible === false &&
        Number(model.getValue(WQ_AGE_FIELD)) > 0)) &&
    model?.getPageByName?.("page_05_domestic_violence")?.isVisible === false
  );
}

export function shouldPromptWqChildBirthday(deathAge) {
  return Boolean(getWqChildBirthdayPrompt(deathAge));
}

export function getWqChildBirthdayPrompt(deathAge) {
  const months = Number(deathAge?.months);
  const years = Number(deathAge?.years);
  if (years === 5) return "If the child celebrated fifth birthday?";
  if (months === 12 || years === 1) return "If the child celebrated first birthday?";
  return null;
}

export function shouldCompleteWqAfterReproduction(maritalStatus) {
  return WQ_SECTION_TWO_COMPLETION_MARITAL_VALUES.includes(Number(maritalStatus));
}

export function applyWqSectionTwoCompletion(model) {
  if (!shouldCompleteWqAfterReproduction(model?.getValue?.(WQ_CURRENT_MARITAL_STATUS_FIELD))) {
    return false;
  }
  model.setValue("wq_full_interview_completed", 1);
  model.setValue("wq_result_interview", 1);
  return true;
}

function toFiniteNumber(value) {
  if (value === undefined || value === null || value === "") return null;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : null;
}

function toCount(value) {
  const numericValue = toFiniteNumber(value);
  if (numericValue === null || numericValue < 0) return 0;
  return Math.trunc(numericValue);
}

function toTwoDigitCount(value) {
  return String(Math.min(Math.max(toCount(value), 0), 99)).padStart(2, "0");
}

function normalizeLineNumber(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "00";
  return String(Math.max(0, Math.trunc(numericValue))).padStart(2, "0").slice(-2);
}

function memberSexLabel(sex) {
  if (isMaleWqMemberSex(sex)) return "Male";
  if (isFemaleWqMemberSex(sex)) return "Female";
  return "";
}

function normalizeWqMemberSex(sex) {
  return String(sex ?? "").trim().toLowerCase();
}

function isMaleWqMemberSex(sex) {
  return ["1", "m", "male", "man", "boy"].includes(normalizeWqMemberSex(sex));
}

function isFemaleWqMemberSex(sex) {
  return ["2", "f", "female", "woman", "girl"].includes(normalizeWqMemberSex(sex));
}

function isWqHouseholdHeadRelationship(value) {
  return ["1", "head", "household head"].includes(
    String(value ?? "").trim().toLowerCase()
  );
}

function isEligibleWqHusbandPartnerMember(member, { householdHeadName = "" } = {}) {
  if (!isMaleWqMemberSex(member?.sex)) return false;
  // Q18 lists all household male members; the male head must always be
  // selectable even when his roster relationship is stale or his age is
  // missing/not yet over 18. The stored household-head name is the fallback
  // identity when relationship_to_head was saved incorrectly.
  if (isWqHouseholdHeadRelationship(member?.relationship_to_head)) return true;
  if (
    normalizeWqMemberName(householdHeadName) &&
    normalizeWqMemberName(member?.member_name) === normalizeWqMemberName(householdHeadName)
  ) {
    return true;
  }
  return Number(member?.age_years) > 18;
}

function isEligibleWqWomanMember(member) {
  return String(member?.sex) === "2" && Number(member?.age_years) >= 15;
}

function deriveMemberLineNumber(member) {
  const idParts = String(member?.individual_id || "").split("-");
  return normalizeLineNumber(
    member?.line_number ??
      idParts[idParts.length - 1]
  );
}

export function getWqOutsideHouseholdHusbandLineNumber({
  currentWomanId = "",
  currentWomanLineNumber = "",
  members = [],
} = {}) {
  const fallbackLineNumber = normalizeLineNumber(currentWomanLineNumber);
  const currentWomanIdParts = String(currentWomanId || "").split("-");
  const currentLineNumber =
    currentWomanId && String(currentWomanId).includes("-")
      ? normalizeLineNumber(currentWomanIdParts[currentWomanIdParts.length - 1])
      : fallbackLineNumber;
  const women = members
    .filter(isEligibleWqWomanMember)
    .map((member) => ({
      ...member,
      normalizedLineNumber: deriveMemberLineNumber(member),
    }))
    .sort((a, b) => Number(a.normalizedLineNumber) - Number(b.normalizedLineNumber));
  const index = women.findIndex((member) => {
    if (currentWomanId && String(member.individual_id) === String(currentWomanId)) return true;
    return currentLineNumber && member.normalizedLineNumber === currentLineNumber;
  });
  if (index <= 0) return "00";
  return normalizeLineNumber(100 - index);
}

export function buildWqHusbandPartnerChoices(members = [], options = {}) {
  const outsideLineNumber = getWqOutsideHouseholdHusbandLineNumber({
    ...options,
    members,
  });
  const memberChoices = members
    .filter(
      (member) =>
        member?.member_name && isEligibleWqHusbandPartnerMember(member, options)
    )
    .map((member) => {
      const lineNumber = normalizeLineNumber(member.line_number);
      const age = member.age_years === undefined || member.age_years === null
        ? ""
        : `${member.age_years}y`;
      const detail = [member.individual_id, memberSexLabel(member.sex), age]
        .filter(Boolean)
        .join(" | ");
      return {
        value: String(member.member_name),
        text: `${lineNumber} - ${member.member_name}`,
        detail,
        lineNumber,
        memberId: member.individual_id || "",
      };
    });
  return [
    ...memberChoices,
    {
      value: WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE,
      text: WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE,
      detail: `Line number will be set to ${outsideLineNumber}`,
      lineNumber: outsideLineNumber,
      memberId: "",
    },
  ];
}

export function mergeWqHouseholdMembers(cachedMembers = [], sourceMembers = []) {
  const byId = new Map();
  for (const member of [...sourceMembers, ...cachedMembers]) {
    const key = String(
      member?.individual_id ||
      `${member?.household_id || ""}:${member?.line_number || ""}:${member?.member_name || ""}`
    );
    if (!key) continue;
    const existing = byId.get(key) || {};
    const nonBlankValues = Object.fromEntries(
      Object.entries(member || {}).filter(([, value]) => value !== undefined && value !== null && value !== "")
    );
    byId.set(key, { ...existing, ...nonBlankValues });
  }
  return [...byId.values()].sort((left, right) =>
    Number(left?.line_number || 0) - Number(right?.line_number || 0)
  );
}

/**
 * Works out what the husband/partner dropdown (WQ Q18/Q19) currently holds.
 * - "member": a listed household male was picked (name matches a choice and
 *   the line number, when set, agrees).
 * - "outside": "Husband not in household" was picked. Q18 then stores the
 *   name the interviewer typed (or the sentinel text while it is still
 *   empty) and Q19 stores the per-woman outside line number
 *   (00 for the first eligible woman, then 99, 98, ... so each husband ID
 *   stays unique within the household).
 * - "none": nothing selected yet.
 */
export function resolveWqHusbandPartnerSelection({ nameValue, lineNumberValue, choices = [] } = {}) {
  const outsideChoice = choices.find((choice) => choice?.value === WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE) || null;
  const name = nameValue === undefined || nameValue === null ? "" : String(nameValue);
  const line =
    lineNumberValue === undefined || lineNumberValue === null || lineNumberValue === ""
      ? ""
      : normalizeLineNumber(lineNumberValue);
  const memberChoice = choices.find(
    (choice) => choice?.value !== WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE && String(choice?.value) === name
  );
  if (memberChoice && (line === "" || line === memberChoice.lineNumber)) {
    return { mode: "member", choice: memberChoice, typedName: "" };
  }
  const isSentinel = name === WQ_HUSBAND_NOT_IN_HOUSEHOLD_VALUE;
  const lineIsOutside = Boolean(outsideChoice) && line !== "" && line === outsideChoice.lineNumber;
  if (isSentinel || lineIsOutside || name) {
    return { mode: "outside", choice: outsideChoice, typedName: isSentinel ? "" : name };
  }
  return { mode: "none", choice: null, typedName: "" };
}

export function calculateWqPregnancyTrackingEligibilityValue(answers = {}) {
  const age = toFiniteNumber(answers[WQ_AGE_FIELD]);
  const maritalStatus = toFiniteNumber(answers[WQ_CURRENT_MARITAL_STATUS_FIELD]);
  const lmpAnswer = answers[WQ_LMP_FIELD];
  const lmp = toFiniteNumber(lmpAnswer);
  const hasLmpAnswer =
    lmp !== null ||
    (lmpAnswer && typeof lmpAnswer === "object" && ["date", "relative"].includes(lmpAnswer.mode));
  const lmpMoreThanSixMonths = toFiniteNumber(answers[WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD]);
  const notPregnantOrUnsure = toFiniteNumber(answers[WQ_NOT_PREGNANT_OR_UNSURE_FIELD]);
  const hysterectomy = toFiniteNumber(answers[WQ_HYSTERECTOMY_FIELD]);
  const sterilization = toFiniteNumber(answers[WQ_STERILIZATION_FIELD]);
  const hysterectomyQuestionApplies = lmpMoreThanSixMonths === 1 && notPregnantOrUnsure === 1;
  const hysterectomyEligible = hysterectomyQuestionApplies ? hysterectomy === 2 : true;
  const isEligible =
    age !== null &&
    age >= 18 &&
    age <= 44 &&
    (maritalStatus === 1 || maritalStatus === 2 || maritalStatus === 8) &&
    hasLmpAnswer &&
    lmp !== 993 &&
    lmp !== 994 &&
    hysterectomyEligible &&
    sterilization === 4;
  return isEligible ? 1 : 2;
}

const WQ_LMP_SIX_MONTH_DAYS = 180;
const WQ_LMP_RELATIVE_UNIT_DAYS = { days: 1, weeks: 7, months: 30, years: 365 };
const WQ_LMP_DAY_MS = 86400000;

function wqLmpReferenceDate(interviewDateValue) {
  const match = typeof interviewDateValue === "string" ? interviewDateValue.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function wqLmpDaysAgo(lmpAnswer, referenceDate) {
  if (!lmpAnswer || typeof lmpAnswer !== "object") return null;
  if (lmpAnswer.mode === "date") {
    const day = toFiniteNumber(lmpAnswer.day);
    const month = toFiniteNumber(lmpAnswer.month);
    const year = toFiniteNumber(lmpAnswer.year);
    if (day === null || month === null || year === null) return null;
    const lmpDate = new Date(Date.UTC(year, month - 1, day));
    if (Number.isNaN(lmpDate.getTime())) return null;
    return Math.floor((referenceDate.getTime() - lmpDate.getTime()) / WQ_LMP_DAY_MS);
  }
  if (lmpAnswer.mode === "relative") {
    const amount = toFiniteNumber(lmpAnswer.value);
    const unitDays = WQ_LMP_RELATIVE_UNIT_DAYS[lmpAnswer.unit];
    if (amount === null || !unitDays) return null;
    return amount * unitDays;
  }
  return null;
}

export function calculateWqLmpMoreThanSixMonthsValue(answers = {}) {
  const lmpAnswer = answers[WQ_LMP_FIELD];
  if (lmpAnswer === undefined || lmpAnswer === null || lmpAnswer === "") return null;
  let daysAgo = null;
  if (lmpAnswer && typeof lmpAnswer === "object") {
    daysAgo = wqLmpDaysAgo(lmpAnswer, wqLmpReferenceDate(answers[WQ_INTERVIEW_DATE_FIELD]));
  } else {
    const special = toFiniteNumber(lmpAnswer);
    // Q33a=993 (hysterectomy) skips Q33b entirely per the source skip logic.
    if (special === 993) return null;
    // Menopause, before-last-birth, and never-menstruated all mean the LMP
    // was not within the last 6 months.
    if (special === 994 || special === 995 || special === 996) return 1;
    return null;
  }
  if (daysAgo === null) return null;
  return daysAgo > WQ_LMP_SIX_MONTH_DAYS ? 1 : 2;
}

export function calculateWqNotPregnantOrUnsureValue(answers = {}) {
  const pregnant = toFiniteNumber(answers[WQ_PREGNANT_FIELD]);
  if (pregnant === null) return null;
  return pregnant === 2 || pregnant === 98 ? 1 : 2;
}

export function calculateWqTotalLiveBirthsValue(answers = {}) {
  const total =
    toCount(answers[WQ_SONS_AT_HOME_FIELD]) +
    toCount(answers[WQ_DAUGHTERS_AT_HOME_FIELD]) +
    toCount(answers[WQ_SONS_ELSEWHERE_FIELD]) +
    toCount(answers[WQ_DAUGHTERS_ELSEWHERE_FIELD]) +
    toCount(answers[WQ_BOYS_DEAD_FIELD]) +
    toCount(answers[WQ_GIRLS_DEAD_FIELD]);
  return toTwoDigitCount(total);
}

export function calculateWqTotalPregnancyOutcomesValue(answers = {}) {
  const total =
    toCount(answers[WQ_TOTAL_LIVE_BIRTHS_FIELD]) +
    toCount(answers[WQ_PREGNANCY_LOSSES_FIELD]);
  return toTwoDigitCount(total);
}

export function calculateWqPastPregnancyCheckValue(answers = {}) {
  return toCount(answers[WQ_TOTAL_PREGNANCY_OUTCOMES_FIELD]) > 0 ? 1 : 2;
}

function getMultipleTextNumber(value, key) {
  if (!value || typeof value !== "object") return null;
  return toFiniteNumber(value[key]);
}

export function calculateWqPregnancyHistoryOutcomeValue(answers = {}) {
  const birthResult = toFiniteNumber(answers[WQ_PREGNANCY_BIRTH_RESULT_FIELD]);
  const signOfLife = toFiniteNumber(answers[WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]);
  const duration = answers[WQ_PREGNANCY_DURATION_FIELD];
  const durationWeeks = getMultipleTextNumber(duration, "weeks");
  const durationMonths = getMultipleTextNumber(duration, "months");

  if (birthResult === 1 || signOfLife === 1) return 1;
  if (birthResult === 4) return 4;
  if (birthResult === 2 || birthResult === 3) {
    if (durationMonths === null && durationWeeks === null) return null;
    if (
      (durationMonths !== null && durationMonths >= 7) ||
      (durationWeeks !== null && durationWeeks >= 28)
    ) {
      return 2;
    }
    return 3;
  }
  return null;
}

export function calculateWqDomesticViolenceMaritalStatusCheckValue(answers = {}) {
  const maritalStatus = toFiniteNumber(answers[WQ_CURRENT_MARITAL_STATUS_FIELD]);
  if (maritalStatus === 1 || maritalStatus === 8) return 1;
  if (maritalStatus === 2 || maritalStatus === 7) return 2;
  if ([3, 4, 5, 6].includes(maritalStatus)) return 3;
  return null;
}

export function calculateWqDomesticViolencePhysicalCheckValue(answers = {}) {
  let hasAnswer = false;
  for (const fieldName of WQ_DV_PHYSICAL_VIOLENCE_SOURCE_FIELDS) {
    const value = toFiniteNumber(answers[fieldName]);
    if (value === null) continue;
    hasAnswer = true;
    if (value === 1) return 1;
  }
  return hasAnswer ? 2 : null;
}

function setModelValueIfChanged(model, fieldName, nextValue) {
  const question = model?.getQuestionByName?.(fieldName);
  if (!question) return;
  if (!surveyValuesEqual(model.getValue(fieldName), nextValue)) {
    model.setValue(fieldName, nextValue);
  }
}

function getPanelQuestionValue(panel, fieldName) {
  const question = panel?.getQuestionByName?.(fieldName);
  return question?.value;
}

function setPanelQuestionValueIfChanged(panel, fieldName, nextValue) {
  const question = panel?.getQuestionByName?.(fieldName);
  if (!question) return;
  if (!surveyValuesEqual(question.value, nextValue)) {
    question.value = nextValue;
  }
}

function surveyValuesEqual(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return String(a ?? "") === String(b ?? "");
}

function nextReverseHouseholdLineNumber(baseValue, childOffset) {
  const base = toFiniteNumber(baseValue);
  const start = base === null ? 0 : Math.trunc(base);
  // Household line numbers are two-digit reverse counters. They continue
  // through zero and wrap, for example 02 -> 01 -> 00 -> 99 -> 98.
  const next = ((start - childOffset - 1) % 100 + 100) % 100;
  return String(next).padStart(2, "0");
}

export function attachWqHouseholdRoster(model, members = []) {
  if (!model) return;
  model.wqHouseholdMembers = Array.isArray(members) ? members : [];
}

function normalizeWqMemberName(name) {
  return String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Q26_i Yes means the child lives in the household, so Q27_i must show the
 * child's real BHQ roster line number instead of a generated reverse number.
 * Matches the roster by name (case- and spacing-insensitive), preferring a
 * sex-consistent member when several share the name.
 */
function findWqRosterChildLineNumber(members, babyName, babySex) {
  const normalizedBabyName = normalizeWqMemberName(babyName);
  if (!normalizedBabyName) return null;
  const matches = (Array.isArray(members) ? members : []).filter(
    (member) => normalizeWqMemberName(member?.member_name) === normalizedBabyName
  );
  if (matches.length === 0) return null;
  const sexAware =
    babySex === 1 || babySex === 2
      ? matches.filter((member) => String(member?.sex) === String(babySex))
      : [];
  const member = (sexAware.length > 0 ? sexAware : matches)[0];
  return deriveMemberLineNumber(member);
}

let wqPregnancyRowIdSequence = 0;

function ensureWqPregnancyRowId(panel, panelIndex) {
  const question = panel?.getQuestionByName?.(WQ_PREGNANCY_ROW_ID_FIELD);
  if (!question) return "";
  const existing = String(question.value || "");
  if (existing) return existing;
  wqPregnancyRowIdSequence += 1;
  const rowId = `wq-pregnancy-${Date.now().toString(36)}-${panelIndex + 1}-${wqPregnancyRowIdSequence}`;
  question.value = rowId;
  return rowId;
}

function defaultMultipleTextMissingKeysToZero(value, keys = []) {
  if (!value || typeof value !== "object") return value;
  const hasAnyAnswer = keys.some((key) => String(value[key] ?? "") !== "");
  if (!hasAnyAnswer) return value;
  let changed = false;
  const nextValue = { ...value };
  for (const key of keys) {
    if (String(nextValue[key] ?? "") === "") {
      nextValue[key] = "00";
      changed = true;
    }
  }
  return changed ? nextValue : value;
}

function defaultCountsToZeroWhenNo(model, parentFieldName, childFieldNames = []) {
  if (Number(model?.getValue?.(parentFieldName)) !== 2) return;
  for (const childFieldName of childFieldNames) {
    setModelValueIfChanged(model, childFieldName, "00");
  }
}

export function applyWqReproductionSummary(model) {
  if (Number(model?.getValue?.(WQ_EVER_GIVEN_BIRTH_FIELD)) === 2) {
    for (const fieldName of [
      WQ_SONS_AT_HOME_FIELD,
      WQ_DAUGHTERS_AT_HOME_FIELD,
      WQ_SONS_ELSEWHERE_FIELD,
      WQ_DAUGHTERS_ELSEWHERE_FIELD,
    ]) {
      setModelValueIfChanged(model, fieldName, "00");
    }
  }
  defaultCountsToZeroWhenNo(model, WQ_CHILDREN_AT_HOME_FIELD, [
    WQ_SONS_AT_HOME_FIELD,
    WQ_DAUGHTERS_AT_HOME_FIELD,
  ]);
  defaultCountsToZeroWhenNo(model, WQ_CHILDREN_ELSEWHERE_FIELD, [
    WQ_SONS_ELSEWHERE_FIELD,
    WQ_DAUGHTERS_ELSEWHERE_FIELD,
  ]);
  defaultCountsToZeroWhenNo(model, WQ_BORN_ALIVE_LATER_DIED_FIELD, [
    WQ_BOYS_DEAD_FIELD,
    WQ_GIRLS_DEAD_FIELD,
  ]);
  defaultCountsToZeroWhenNo(model, WQ_NON_LIVE_BIRTH_PREGNANCY_FIELD, [
    WQ_PREGNANCY_LOSSES_FIELD,
  ]);

  const answers = {
    [WQ_EVER_GIVEN_BIRTH_FIELD]: model?.getValue?.(WQ_EVER_GIVEN_BIRTH_FIELD),
    [WQ_SONS_AT_HOME_FIELD]: model?.getValue?.(WQ_SONS_AT_HOME_FIELD),
    [WQ_DAUGHTERS_AT_HOME_FIELD]: model?.getValue?.(WQ_DAUGHTERS_AT_HOME_FIELD),
    [WQ_SONS_ELSEWHERE_FIELD]: model?.getValue?.(WQ_SONS_ELSEWHERE_FIELD),
    [WQ_DAUGHTERS_ELSEWHERE_FIELD]: model?.getValue?.(WQ_DAUGHTERS_ELSEWHERE_FIELD),
    [WQ_BOYS_DEAD_FIELD]: model?.getValue?.(WQ_BOYS_DEAD_FIELD),
    [WQ_GIRLS_DEAD_FIELD]: model?.getValue?.(WQ_GIRLS_DEAD_FIELD),
    [WQ_PREGNANCY_LOSSES_FIELD]: model?.getValue?.(WQ_PREGNANCY_LOSSES_FIELD),
  };
  const previousTotalLiveBirths = model?.getValue?.(WQ_TOTAL_LIVE_BIRTHS_FIELD);
  const totalLiveBirths = calculateWqTotalLiveBirthsValue(answers);
  setModelValueIfChanged(model, WQ_TOTAL_LIVE_BIRTHS_FIELD, totalLiveBirths);
  if (
    !surveyValuesEqual(previousTotalLiveBirths, totalLiveBirths) &&
    model?.getValue?.(WQ_CHECK8_CONFIRMATION_FIELD) !== undefined
  ) {
    // Q9 re-confirms the Q8 total; once that total changes, the prior
    // confirmation (or denial) is stale and must be re-asked.
    setModelValueIfChanged(model, WQ_CHECK8_CONFIRMATION_FIELD, undefined);
  }

  const totalPregnancyOutcomes = calculateWqTotalPregnancyOutcomesValue({
    ...answers,
    [WQ_TOTAL_LIVE_BIRTHS_FIELD]: totalLiveBirths,
  });
  setModelValueIfChanged(model, WQ_TOTAL_PREGNANCY_OUTCOMES_FIELD, totalPregnancyOutcomes);
  setModelValueIfChanged(
    model,
    WQ_PAST_PREGNANCY_CHECK_FIELD,
    calculateWqPastPregnancyCheckValue({
      [WQ_TOTAL_PREGNANCY_OUTCOMES_FIELD]: totalPregnancyOutcomes,
    })
  );
  for (const fieldName of [
    WQ_TOTAL_LIVE_BIRTHS_FIELD,
    WQ_TOTAL_PREGNANCY_OUTCOMES_FIELD,
    WQ_PAST_PREGNANCY_CHECK_FIELD,
  ]) {
    const question = model?.getQuestionByName?.(fieldName);
    if (question) question.readOnly = true;
  }
  applyWqReproductionComparisonResult(model);
}

// Q6a probes for signs of life before the interviewer accepts a Q6 "no"
// (zero child deaths). Confirming a sign of life (probe=1) reopens Q6 as
// "yes" so 7a/7b (boys/girls dead) become answerable; an interviewer
// overriding Q6 by hand after the probe was answered clears the probe so it
// is asked again rather than silently disagreeing with Q6.
export function applyWqBornAliveProbe(model, changedField) {
  if (!model) return undefined;
  if (changedField === WQ_BORN_ALIVE_PROBE_FIELD) {
    const probeValue = Number(model.getValue(WQ_BORN_ALIVE_PROBE_FIELD));
    if (probeValue === 1) {
      if (Number(model.getValue(WQ_BORN_ALIVE_LATER_DIED_FIELD)) !== 1) {
        model.setValue(WQ_BORN_ALIVE_LATER_DIED_FIELD, 1);
      }
      return WQ_BOYS_DEAD_FIELD;
    }
    return undefined;
  }
  if (changedField === WQ_BORN_ALIVE_LATER_DIED_FIELD) {
    const bornAlive = Number(model.getValue(WQ_BORN_ALIVE_LATER_DIED_FIELD));
    const probeValue = Number(model.getValue(WQ_BORN_ALIVE_PROBE_FIELD));
    const interviewerOverrode =
      (bornAlive === 2 && probeValue === 1) || (bornAlive === 1 && probeValue === 2);
    if (interviewerOverrode) {
      setModelValueIfChanged(model, WQ_BORN_ALIVE_PROBE_FIELD, undefined);
    }
    return undefined;
  }
  return undefined;
}

export function applyWqPregnancyTrackingEligibility(model) {
  const question = model?.getQuestionByName?.(WQ_PREGNANCY_TRACKING_ELIGIBLE_FIELD);
  if (!question) return;
  const answers = {
    [WQ_AGE_FIELD]: model.getValue(WQ_AGE_FIELD),
    [WQ_CURRENT_MARITAL_STATUS_FIELD]: model.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD),
    [WQ_LMP_FIELD]: model.getValue(WQ_LMP_FIELD),
    [WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD]: model.getValue(WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD),
    [WQ_NOT_PREGNANT_OR_UNSURE_FIELD]: model.getValue(WQ_NOT_PREGNANT_OR_UNSURE_FIELD),
    [WQ_HYSTERECTOMY_FIELD]: model.getValue(WQ_HYSTERECTOMY_FIELD),
    [WQ_STERILIZATION_FIELD]: model.getValue(WQ_STERILIZATION_FIELD),
  };
  const nextValue = calculateWqPregnancyTrackingEligibilityValue(answers);
  if (Number(model.getValue(WQ_PREGNANCY_TRACKING_ELIGIBLE_FIELD)) !== nextValue) {
    model.setValue(WQ_PREGNANCY_TRACKING_ELIGIBLE_FIELD, nextValue);
  }
  question.readOnly = true;
}

const wqPregnancyDefaultModels = new WeakMap();
const wqPregnancyLmpMessages = new WeakMap();

function getWqPregnancyLmpMessage(model, value) {
  if (Number(model.getValue(WQ_PREGNANT_FIELD)) !== 1) return null;
  if (!value || typeof value !== "object") return null;
  let valid = false;
  if (value.mode === "date") {
    const [day, month, year] = [value.day, value.month, value.year].map(toFiniteNumber);
    const date = new Date(Date.UTC(year, month - 1, day));
    valid = [day, month, year].every(Number.isInteger) && year >= 1000 && year <= 9999 &&
      date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  } else if (value.mode === "relative") {
    const amount = toFiniteNumber(value.value);
    valid = Number.isInteger(amount) && amount >= 0 &&
      Object.hasOwn(WQ_LMP_RELATIVE_UNIT_DAYS, value.unit);
  }
  if (!valid) return getNativeFormText(model, "wq_pregnancy_lmp_invalid",
    "Enter a complete valid last menstrual period date or relative time.");
  const daysAgo = wqLmpDaysAgo(value, wqLmpReferenceDate(model.getValue(WQ_INTERVIEW_DATE_FIELD)));
  if (daysAgo === null || daysAgo >= 28) return null;
  return getNativeFormText(model, "wq_pregnancy_lmp_minimum_days",
    "When currently pregnant, the last menstrual period must be at least 28 days before the interview date.");
}

function applyWqPregnancyDefaults(model) {
  const pregnant = Number(model?.getValue?.(WQ_PREGNANT_FIELD)) === 1;
  const previous = wqPregnancyDefaultModels.get(model) || new Map();
  if (pregnant) wqPregnancyDefaultModels.set(model, previous);
  else wqPregnancyDefaultModels.delete(model);
  for (const [field, value] of [[WQ_CONTRACEPTION_FIELD, 2], [WQ_STERILIZATION_FIELD, 4]]) {
    if (pregnant) {
      if (Number(model.getValue(field)) !== value && !previous.has(field)) {
        previous.set(field, model.getValue(field));
      }
      setModelValueIfChanged(model, field, value);
    } else if (previous.has(field) && Number(model.getValue(field)) === value) {
      // Correcting Q32 restores only answers overwritten by this default.
      setModelValueIfChanged(model, field, previous.get(field));
    }
  }
}

export function applyWqLmpTimingChecks(model) {
  applyWqPregnancyDefaults(model);
  setOrClearQuestionMessage(wqPregnancyLmpMessages, model?.getQuestionByName?.(WQ_LMP_FIELD),
    getWqPregnancyLmpMessage(model, model.getValue(WQ_LMP_FIELD)));
  const checkQuestion = model?.getQuestionByName?.(WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD);
  if (!checkQuestion) return;
  const answers = {
    [WQ_LMP_FIELD]: model.getValue(WQ_LMP_FIELD),
    [WQ_PREGNANT_FIELD]: model.getValue(WQ_PREGNANT_FIELD),
    [WQ_INTERVIEW_DATE_FIELD]: model.getValue(WQ_INTERVIEW_DATE_FIELD),
  };
  const moreThanSixMonths = calculateWqLmpMoreThanSixMonthsValue(answers);
  checkQuestion.readOnly = true;
  const notPregnantQuestion = model?.getQuestionByName?.(WQ_NOT_PREGNANT_OR_UNSURE_FIELD);
  if (notPregnantQuestion) notPregnantQuestion.readOnly = true;
  if (moreThanSixMonths === null) {
    setModelValueIfChanged(model, WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD, undefined);
  } else {
    setModelValueIfChanged(model, WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD, moreThanSixMonths);
  }
  if (moreThanSixMonths === 1) {
    const notPregnantOrUnsure = calculateWqNotPregnantOrUnsureValue(answers);
    setModelValueIfChanged(
      model,
      WQ_NOT_PREGNANT_OR_UNSURE_FIELD,
      notPregnantOrUnsure === null ? undefined : notPregnantOrUnsure
    );
  } else {
    setModelValueIfChanged(model, WQ_NOT_PREGNANT_OR_UNSURE_FIELD, undefined);
  }
}

function getErrorText(error) {
  if (typeof error === "string") return error;
  if (typeof error?.text === "string") return error.text;
  if (typeof error?.getText === "function") return error.getText();
  return String(error || "");
}

function removeQuestionMessage(question, message) {
  if (!message || !Array.isArray(question?.errors)) return;
  question.errors = question.errors.filter((error) => getErrorText(error) !== message);
}

function addQuestionMessage(question, message) {
  if (!question?.addError) return;
  const hasMessage = Array.isArray(question.errors)
    ? question.errors.some((error) => getErrorText(error) === message)
    : false;
  if (!hasMessage) {
    question.addError(message);
  }
}

function wqReferenceDate(interviewDateValue) {
  return wqLmpReferenceDate(interviewDateValue);
}

function formatWqBirthMonthYear(month, year) {
  const monthNum = toFiniteNumber(month);
  if (monthNum !== null && monthNum >= 1 && monthNum <= 12) {
    return `${String(monthNum).padStart(2, "0")}/${year}`;
  }
  return String(year);
}

function formatWqAgeList(ages) {
  return [...ages].sort((a, b) => a - b).join(" or ");
}

// Q10 asks for month/year of birth; month may be unknown (98), which leaves
// two possible completed ages depending on whether the birthday has passed
// relative to the interview date (Q3), or today if Q3 is not yet answered.
export function calculateWqAgesFromBirthDate({ month, year, referenceDate } = {}) {
  const yearNum = toFiniteNumber(year);
  if (yearNum === null || yearNum === 9998) return null;
  const refDate =
    referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
      ? referenceDate
      : new Date();
  const refYear = refDate.getFullYear();
  const refMonth = refDate.getMonth() + 1;
  const baseAge = refYear - yearNum;
  const monthNum = toFiniteNumber(month);
  if (monthNum !== null && monthNum >= 1 && monthNum <= 12) {
    const age = baseAge - (refMonth < monthNum ? 1 : 0);
    return [Math.max(0, age)];
  }
  const ages = [...new Set([baseAge, baseAge - 1].filter((age) => age >= 0))];
  return ages.length ? ages : [0];
}

export function calculateWqAgeConsistencyMessage(answers = {}, referenceDate) {
  const ageValue = answers[WQ_AGE_FIELD];
  if (ageValue === undefined || ageValue === null || ageValue === "") return null;
  const actualAge = toFiniteNumber(ageValue);
  if (actualAge === null) return null;
  const birthValue = answers[WQ_BIRTH_MONTH_YEAR_FIELD];
  const month = birthValue && typeof birthValue === "object" ? birthValue.month : undefined;
  const year = birthValue && typeof birthValue === "object" ? birthValue.year : undefined;
  const ages = calculateWqAgesFromBirthDate({ month, year, referenceDate });
  if (ages === null || ages.includes(actualAge)) return null;
  const birthLabel = formatWqBirthMonthYear(month, year);
  return `Q10 gives ${formatWqAgeList(ages)} years (born ${birthLabel}) but Q11 says ${actualAge}. Compare and correct 10 and/or 11.`;
}

// Q9 (years living continuously here; 95 always, 96 visitor) cannot exceed
// Q11 (age in completed years). Checked once Q11 is answered.
export function calculateWqResidenceAgeMessage(answers = {}) {
  const ageValue = answers[WQ_AGE_FIELD];
  if (ageValue === undefined || ageValue === null || ageValue === "") return null;
  const age = toFiniteNumber(ageValue);
  const residence = toFiniteNumber(answers[WQ_RESIDENCE_YEARS_FIELD]);
  if (age === null || residence === null) return null;
  if (WQ_RESIDENCE_SPECIAL_CODES.includes(residence)) return null;
  if (residence <= age) return null;
  return `Q9 says ${residence} years living here but Q11 age is ${age}. Compare and correct 9 and/or 11.`;
}

// Everything that ends up as a blocking error on Q11.
export function calculateWqQ11ConsistencyMessage(answers = {}, referenceDate) {
  const messages = [
    calculateWqAgeConsistencyMessage(answers, referenceDate),
    calculateWqResidenceAgeMessage(answers),
  ].filter(Boolean);
  return messages.length ? messages.join(" ") : null;
}

function getWqAgeConsistencyAnswers(model) {
  return {
    [WQ_BIRTH_MONTH_YEAR_FIELD]: model?.getValue?.(WQ_BIRTH_MONTH_YEAR_FIELD),
    [WQ_AGE_FIELD]: model?.getValue?.(WQ_AGE_FIELD),
    [WQ_RESIDENCE_YEARS_FIELD]: model?.getValue?.(WQ_RESIDENCE_YEARS_FIELD),
  };
}

const wqAgeConsistencyMessages = new WeakMap();

export function applyWqAgeConsistencyCheck(model) {
  const question = model?.getQuestionByName?.(WQ_AGE_FIELD);
  if (!question) return null;
  const referenceDate = wqReferenceDate(model?.getValue?.(WQ_INTERVIEW_DATE_FIELD));
  const message = calculateWqQ11ConsistencyMessage(getWqAgeConsistencyAnswers(model), referenceDate);
  const previous = wqAgeConsistencyMessages.get(question);
  if (previous && previous !== message) removeQuestionMessage(question, previous);
  if (message) {
    addQuestionMessage(question, message);
    wqAgeConsistencyMessages.set(question, message);
  } else {
    wqAgeConsistencyMessages.delete(question);
  }
  return message;
}

export const WQ_CHECK8_CONFIRMATION_MESSAGE =
  "Probe and correct Q1 to Q8, then confirm the total again.";

const wqCheck8ConfirmationMessages = new WeakMap();

// Q9 re-confirms the Q8 total births count. A "no" means the interviewer must
// go back, probe, and correct Q1-Q8 before the total can be trusted, so it
// blocks progress the same way the Q10/Q11 age mismatch does.
export function applyWqCheck8Confirmation(model) {
  const question = model?.getQuestionByName?.(WQ_CHECK8_CONFIRMATION_FIELD);
  if (!question) return null;
  const message =
    Number(model?.getValue?.(WQ_CHECK8_CONFIRMATION_FIELD)) === 2
      ? WQ_CHECK8_CONFIRMATION_MESSAGE
      : null;
  const previous = wqCheck8ConfirmationMessages.get(question);
  if (previous && previous !== message) removeQuestionMessage(question, previous);
  if (message) {
    addQuestionMessage(question, message);
    wqCheck8ConfirmationMessages.set(question, message);
  } else {
    wqCheck8ConfirmationMessages.delete(question);
  }
  return message;
}

export const WQ_TRANSFUSION_TIMING_FIELD =
  "wq_03_other_health_issues_in_which_month_and_year_did_you_have_the_l";

export function validateWqTransfusionTiming(value, referenceDate = new Date()) {
  if (value === undefined || value === null || value === "" || value === 98 || value === "98") return null;
  const month = String(value?.month ?? "");
  const year = String(value?.year ?? "");
  if (!/^\d{1,2}$/.test(month) || Number(month) < 1 || Number(month) > 12 ||
      !/^\d{4}$/.test(year) || Number(year) < 1) return "transfusion_date_invalid";
  if (Number(year) > referenceDate.getFullYear() ||
      (Number(year) === referenceDate.getFullYear() && Number(month) > referenceDate.getMonth() + 1)) {
    return "transfusion_date_future";
  }
  return null;
}

// SurveyJS discards question.addError() messages on re-validation triggered by
// page navigation, so blocking must happen here via options.error; addError
// above only produces the immediate inline display while the interviewer types.
export function attachWqValidation(model) {
  model?.onValidateQuestion?.add((sender, options) => {
    if (options.name === WQ_LMP_FIELD) {
      const message = getWqPregnancyLmpMessage(sender, options.value);
      if (message) options.error = message;
    }
    if (options.name === WQ_TRANSFUSION_TIMING_FIELD) {
      const key = validateWqTransfusionTiming(options.value, wqReferenceDate(sender.getValue(WQ_INTERVIEW_DATE_FIELD)));
      if (key) options.error = getNativeFormText(sender, key,
        key === "transfusion_date_future"
          ? "The last transfusion cannot be later than the interview month."
          : "Enter a valid month and four-digit year, or select Do not remember.");
    }
    if (
      options.name === WQ_AGE_FIELD ||
      options.name === WQ_BIRTH_MONTH_YEAR_FIELD ||
      options.name === WQ_RESIDENCE_YEARS_FIELD
    ) {
      const referenceDate = wqReferenceDate(sender.getValue(WQ_INTERVIEW_DATE_FIELD));
      const answers = getWqAgeConsistencyAnswers(sender);
      const message =
        options.name === WQ_RESIDENCE_YEARS_FIELD
          ? calculateWqResidenceAgeMessage(answers)
          : calculateWqQ11ConsistencyMessage(answers, referenceDate);
      if (message) options.error = message;
    }
    if (options.name === WQ_BIRTH_MONTH_YEAR_FIELD) {
      const message = validateWqProgressiveDob(sender.getValue(WQ_BIRTH_MONTH_YEAR_FIELD));
      if (message) options.error = message;
    }
    if (
      options.name === WQ_CHECK8_CONFIRMATION_FIELD &&
      Number(sender.getValue(WQ_CHECK8_CONFIRMATION_FIELD)) === 2
    ) {
      options.error = WQ_CHECK8_CONFIRMATION_MESSAGE;
    }
    // These questions repeat inside dynamic panels (pregnancy history, and
    // the born-alive child follow-ups), so sibling/linked values must be
    // read off the panel the validated question belongs to, not the model
    // top-level (which only ever holds the hidden template duplicate).
    if (options.name === WQ_PREGNANCY_DURATION_FIELD) {
      const panel = options.question?.parent;
      const answers = {
        [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
        [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
        [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_DURATION_FIELD),
      };
      const message = calculateWqPregnancyDurationMessage(answers);
      if (message) options.error = message;
    }
    if (options.name === WQ_PREGNANCY_BIRTH_DATE_FIELD) {
      const panel = options.question?.parent;
      const birthDate = getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_DATE_FIELD);
      const referenceDate = wqReferenceDate(sender.getValue(WQ_INTERVIEW_DATE_FIELD));
      const motherBirthYear = getWqMotherBirthYear(sender);
      const message = calculateWqPregnancyBirthDateMessage(birthDate, referenceDate, motherBirthYear);
      if (message) options.error = message;
    }
    if (options.name === WQ_PREGNANCY_CHILD_AGE_FIELD) {
      const panel = options.question?.parent;
      const rowId = getPanelQuestionValue(panel, WQ_PREGNANCY_ROW_ID_FIELD);
      const historyPanel = findWqPregnancyHistoryPanelByRowId(sender, rowId);
      const birthDate = historyPanel
        ? getPanelQuestionValue(historyPanel, WQ_PREGNANCY_BIRTH_DATE_FIELD)
        : null;
      const ageValue = getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_AGE_FIELD);
      const referenceDate = wqReferenceDate(sender.getValue(WQ_INTERVIEW_DATE_FIELD));
      const message = calculateWqChildAgeAtLastBirthdayMessage(birthDate, ageValue, referenceDate);
      if (message) options.error = message;
    }
    if (options.name === WQ_PREGNANCY_DEATH_AGE_FIELD) {
      const panel = options.question?.parent;
      const rowId = getPanelQuestionValue(panel, WQ_PREGNANCY_ROW_ID_FIELD);
      const historyPanel = findWqPregnancyHistoryPanelByRowId(sender, rowId);
      const birthDate = historyPanel
        ? getPanelQuestionValue(historyPanel, WQ_PREGNANCY_BIRTH_DATE_FIELD)
        : null;
      const deathAgeValue = getPanelQuestionValue(panel, WQ_PREGNANCY_DEATH_AGE_FIELD);
      const referenceDate = wqReferenceDate(sender.getValue(WQ_INTERVIEW_DATE_FIELD));
      const message = calculateWqDeathAgeMessage(deathAgeValue, birthDate, referenceDate);
      if (message) options.error = message;
    }
  });
}

export function shouldRecalculateWqAgeConsistency(fieldName) {
  return (
    fieldName === WQ_BIRTH_MONTH_YEAR_FIELD ||
    fieldName === WQ_AGE_FIELD ||
    fieldName === WQ_RESIDENCE_YEARS_FIELD ||
    fieldName === WQ_INTERVIEW_DATE_FIELD
  );
}

function setOrClearQuestionMessage(map, question, message) {
  if (!question) return;
  const previous = map.get(question);
  if (previous && previous !== message) removeQuestionMessage(question, previous);
  if (message) {
    addQuestionMessage(question, message);
    map.set(question, message);
  } else {
    map.delete(question);
  }
}

// Q21_i's acceptable weeks/months range narrows once the pregnancy is known
// to be a born-alive outcome (calculateWqPregnancyHistoryOutcomeValue === 1),
// since a live birth cannot be recorded as a pre-viability duration.
export function calculateWqPregnancyDurationMessage(answers = {}) {
  const duration = answers[WQ_PREGNANCY_DURATION_FIELD];
  const weeks = getMultipleTextNumber(duration, "weeks");
  const months = getMultipleTextNumber(duration, "months");
  const isBornAlive = calculateWqPregnancyHistoryOutcomeValue(answers) === 1;
  const subject = isBornAlive ? "A born-alive pregnancy" : "This pregnancy";
  if (weeks !== null) {
    const min = isBornAlive ? 24 : 4;
    const max = 46;
    if (weeks < min || weeks > max) {
      return `${subject} must have lasted ${min} to ${max} weeks (entered ${weeks}).`;
    }
  }
  if (months !== null) {
    const min = isBornAlive ? 6 : 1;
    const max = 10;
    if (months < min || months > max) {
      return `${subject} must have lasted ${min} to ${max} months (entered ${months}).`;
    }
  }
  return null;
}

const wqPregnancyDurationMessages = new WeakMap();

function applyWqPregnancyDurationChecks(model) {
  const panelDynamic = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const panels = Array.isArray(panelDynamic?.panels) ? panelDynamic.panels : [];
  for (const panel of panels) {
    const question = panel?.getQuestionByName?.(WQ_PREGNANCY_DURATION_FIELD);
    if (!question) continue;
    const answers = {
      [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
      [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
      [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_DURATION_FIELD),
    };
    setOrClearQuestionMessage(
      wqPregnancyDurationMessages,
      question,
      calculateWqPregnancyDurationMessage(answers)
    );
  }
}

function isCompleteWqPregnancyBirthDate(birthDate) {
  return (
    birthDate &&
    typeof birthDate === "object" &&
    String(birthDate.day ?? "") !== "" &&
    String(birthDate.month ?? "") !== "" &&
    String(birthDate.year ?? "") !== ""
  );
}

function wqPregnancyBirthDateAsDate(birthDate) {
  const day = toFiniteNumber(birthDate?.day);
  const month = toFiniteNumber(birthDate?.month);
  const year = toFiniteNumber(birthDate?.year);
  if (day === null || month === null || year === null) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function formatWqPregnancyBirthDate(birthDate) {
  const day = String(birthDate?.day ?? "").padStart(2, "0");
  const month = String(birthDate?.month ?? "").padStart(2, "0");
  const year = String(birthDate?.year ?? "");
  return `${day}/${month}/${year}`;
}

function resolveWqReferenceDate(referenceDate) {
  return referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime())
    ? referenceDate
    : new Date();
}

function getWqMotherBirthYear(model) {
  const birthValue = model?.getValue?.(WQ_BIRTH_MONTH_YEAR_FIELD);
  const year = toFiniteNumber(birthValue?.year);
  if (year === null || year === 9998) return null;
  return year;
}

// Q20_i (birth/pregnancy-end date) must be a real calendar date that is not
// in the future relative to Q3, and not earlier than the mother's own birth
// year from Q10 (when that year is known).
export function calculateWqPregnancyBirthDateMessage(birthDate, referenceDate, motherBirthYear) {
  if (!isCompleteWqPregnancyBirthDate(birthDate)) return null;
  const label = formatWqPregnancyBirthDate(birthDate);
  const parsedDate = wqPregnancyBirthDateAsDate(birthDate);
  if (!parsedDate) {
    return `20_i is not a valid calendar date (entered ${label}).`;
  }
  const refDate = resolveWqReferenceDate(referenceDate);
  if (parsedDate.getTime() > refDate.getTime()) {
    return `20_i cannot be after the interview date (entered ${label}).`;
  }
  if (motherBirthYear !== null && motherBirthYear !== undefined) {
    const year = toFiniteNumber(birthDate.year);
    if (year !== null && year < motherBirthYear) {
      return `20_i year cannot be before the mother's own birth year ${motherBirthYear} (entered ${label}).`;
    }
  }
  return null;
}

// Q25_i (completed age at last birthday for a living born-alive child) must
// equal the completed years between Q20_i and the reference date.
export function calculateWqChildAgeAtLastBirthdayMessage(birthDate, ageValue, referenceDate) {
  if (!isCompleteWqPregnancyBirthDate(birthDate)) return null;
  if (ageValue === undefined || ageValue === null || ageValue === "") return null;
  const actualAge = toFiniteNumber(ageValue);
  if (actualAge === null) return null;
  const parsedDate = wqPregnancyBirthDateAsDate(birthDate);
  if (!parsedDate) return null;
  const refDate = resolveWqReferenceDate(referenceDate);
  const birthYear = parsedDate.getUTCFullYear();
  const birthMonth = parsedDate.getUTCMonth();
  const birthDay = parsedDate.getUTCDate();
  const refYear = refDate.getUTCFullYear();
  const refMonth = refDate.getUTCMonth();
  const refDay = refDate.getUTCDate();
  let expectedAge = refYear - birthYear;
  if (refMonth < birthMonth || (refMonth === birthMonth && refDay < birthDay)) {
    expectedAge -= 1;
  }
  expectedAge = Math.max(0, expectedAge);
  if (expectedAge === actualAge) return null;
  return `Born ${formatWqPregnancyBirthDate(birthDate)}, so age at last birthday should be ${expectedAge} (entered ${actualAge}).`;
}

const WQ_DEATH_AGE_UNIT_RANGES = {
  days: { min: 0, max: 30, label: "under 1 month old" },
  months: { min: 1, max: 23, label: "under 2 years old" },
  years: { min: 2, max: Infinity, label: "2 years or older" },
};
const WQ_MONTH_DAYS = 30.44;
const WQ_YEAR_DAYS = 365.25;

function wqFilledDeathAgeUnits(deathAge) {
  if (!deathAge || typeof deathAge !== "object") return [];
  const provided = ["days", "months", "years"].filter((key) => String(deathAge[key] ?? "") !== "");
  if (provided.length <= 1) return provided;
  // applyWqPregnancyHistoryCalculations backfills the units the interviewer
  // did not answer to "00" once any unit has an answer (so the followup row
  // always carries all three keys). Ignore those synthetic zeros so a
  // genuinely single answer is not mistaken for "answered in two units".
  const nonZero = provided.filter((key) => (toFiniteNumber(deathAge[key]) ?? 0) > 0);
  if (nonZero.length === 1) return nonZero;
  if (nonZero.length === 0) return [provided[0]];
  return nonZero;
}

// Q28_i (age at death for a born-alive child who has since died) must record
// exactly one unit following the Excel recording rule (days under 1 month,
// months under 2 years, years otherwise), and the resulting age cannot
// exceed the time elapsed since Q20_i.
export function calculateWqDeathAgeMessage(deathAge, birthDate, referenceDate) {
  if (!isCompleteWqPregnancyBirthDate(birthDate)) return null;
  const filledUnits = wqFilledDeathAgeUnits(deathAge);
  if (filledUnits.length === 0) return null;
  if (filledUnits.length > 1) {
    return `28_i must record only one of days, months, or years (entered ${filledUnits.join(", ")}).`;
  }
  const unit = filledUnits[0];
  const value = toFiniteNumber(deathAge[unit]);
  if (value === null) return null;
  const range = WQ_DEATH_AGE_UNIT_RANGES[unit];
  if (value < range.min || value > range.max) {
    const rangeLabel = range.max === Infinity ? `${range.min} or more` : `${range.min} to ${range.max}`;
    return `28_i ${unit} must be ${rangeLabel} for a death ${range.label} (entered ${value}).`;
  }
  const parsedBirthDate = wqPregnancyBirthDateAsDate(birthDate);
  if (!parsedBirthDate) return null;
  const refDate = resolveWqReferenceDate(referenceDate);
  const daysSinceBirth = Math.floor((refDate.getTime() - parsedBirthDate.getTime()) / WQ_LMP_DAY_MS);
  const ageInDays =
    unit === "days" ? value : unit === "months" ? value * WQ_MONTH_DAYS : value * WQ_YEAR_DAYS;
  if (ageInDays > daysSinceBirth) {
    return `28_i age at death (about ${Math.round(ageInDays)} days) cannot exceed ${daysSinceBirth} days since birth (20_i).`;
  }
  return null;
}

function findWqPregnancyHistoryPanelByRowId(model, rowId) {
  if (!rowId) return null;
  const panelDynamic = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const panels = Array.isArray(panelDynamic?.panels) ? panelDynamic.panels : [];
  return (
    panels.find((panel) => getPanelQuestionValue(panel, WQ_PREGNANCY_ROW_ID_FIELD) === rowId) || null
  );
}

const wqPregnancyBirthDateMessages = new WeakMap();
const wqChildAgeMessages = new WeakMap();
const wqDeathAgeMessages = new WeakMap();

function applyWqPregnancyDateChecks(model) {
  const referenceDate = wqReferenceDate(model?.getValue?.(WQ_INTERVIEW_DATE_FIELD));
  const motherBirthYear = getWqMotherBirthYear(model);
  const panelDynamic = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const historyPanels = Array.isArray(panelDynamic?.panels) ? panelDynamic.panels : [];
  for (const panel of historyPanels) {
    const question = panel?.getQuestionByName?.(WQ_PREGNANCY_BIRTH_DATE_FIELD);
    if (!question) continue;
    const birthDate = getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_DATE_FIELD);
    setOrClearQuestionMessage(
      wqPregnancyBirthDateMessages,
      question,
      calculateWqPregnancyBirthDateMessage(birthDate, referenceDate, motherBirthYear)
    );
  }

  const followupQuestion = model?.getQuestionByName?.(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
  const followupPanels = Array.isArray(followupQuestion?.panels) ? followupQuestion.panels : [];
  for (const panel of followupPanels) {
    const rowId = getPanelQuestionValue(panel, WQ_PREGNANCY_ROW_ID_FIELD);
    const historyPanel = findWqPregnancyHistoryPanelByRowId(model, rowId);
    const birthDate = historyPanel
      ? getPanelQuestionValue(historyPanel, WQ_PREGNANCY_BIRTH_DATE_FIELD)
      : null;

    const ageQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_CHILD_AGE_FIELD);
    if (ageQuestion) {
      const ageValue = getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_AGE_FIELD);
      setOrClearQuestionMessage(
        wqChildAgeMessages,
        ageQuestion,
        calculateWqChildAgeAtLastBirthdayMessage(birthDate, ageValue, referenceDate)
      );
    }

    const deathAgeQuestion = panel?.getQuestionByName?.(WQ_PREGNANCY_DEATH_AGE_FIELD);
    if (deathAgeQuestion) {
      const deathAgeValue = getPanelQuestionValue(panel, WQ_PREGNANCY_DEATH_AGE_FIELD);
      setOrClearQuestionMessage(
        wqDeathAgeMessages,
        deathAgeQuestion,
        calculateWqDeathAgeMessage(deathAgeValue, birthDate, referenceDate)
      );
    }
  }
}

export function applyWqPregnancyHistoryCalculations(model) {
  const panelDynamic = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const panels = Array.isArray(panelDynamic?.panels) ? panelDynamic.panels : [];

  const latestPanel = [...panels].reverse().find((panel) =>
    [WQ_PREGNANCY_BIRTH_RESULT_FIELD, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD, WQ_PREGNANCY_DURATION_FIELD]
      .some((fieldName) => {
        const value = getPanelQuestionValue(panel, fieldName);
        return value !== undefined && value !== null && value !== "";
      })
  );
  const outcomeQuestion = model?.getQuestionByName?.(WQ_PREGNANCY_OUTCOME_FIELD);
  if (outcomeQuestion) outcomeQuestion.readOnly = true;
  const outcome = latestPanel
    ? calculateWqPregnancyHistoryOutcomeValue({
        [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(latestPanel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
        [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(latestPanel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
        [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(latestPanel, WQ_PREGNANCY_DURATION_FIELD),
      })
    : null;
  setModelValueIfChanged(model, WQ_PREGNANCY_OUTCOME_FIELD, outcome === null ? undefined : outcome);

  const followupQuestion = model?.getQuestionByName?.(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
  if (followupQuestion) {
    // The specialized renderer invokes this immediately after committing a
    // child. Nested SurveyJS metadata changes do not always reach the model's
    // top-level onValueChanged handler in time to create the next editor.
    followupQuestion.wqAdvanceToNextChild = () => applyWqPregnancyHistoryCalculations(model);
    const currentRows = Array.isArray(model?.getValue?.(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD))
      ? model.getValue(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD)
      : [];
    const currentByKey = new Map(currentRows.map((row) => [
      row?.[WQ_PREGNANCY_ROW_ID_FIELD] ||
        `${row?.[WQ_FOLLOWUP_PREGNANCY_INDEX_FIELD]}:${row?.[WQ_FOLLOWUP_CHILD_INDEX_FIELD]}:${row?.[WQ_PREGNANCY_BABY_NAME_FIELD] || ""}`,
      row || {},
    ]));
    let livingChildOffset = 0;
    const eligibleRows = panels.flatMap((panel, panelIndex) => {
      const childOutcome = calculateWqPregnancyHistoryOutcomeValue({
        [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
        [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
        [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_DURATION_FIELD),
      });
      if (childOutcome !== 1) return [];

      const pregnancyIndex = Number(getPanelQuestionValue(panel, WQ_PREGNANCY_GROUP_FIELD)) || panelIndex + 1;
      const childIndex = Number(getPanelQuestionValue(panel, WQ_MULTIPLE_BIRTH_INDEX_FIELD)) || 1;
      const babyName = getPanelQuestionValue(panel, WQ_PREGNANCY_BABY_NAME_FIELD);
      const pregnancyRowId = ensureWqPregnancyRowId(panel, panelIndex);
      const previous = currentByKey.get(pregnancyRowId) ||
        currentByKey.get(`${pregnancyIndex}:${childIndex}:${babyName || ""}`) || {};
      const next = {
        [WQ_PREGNANCY_ROW_ID_FIELD]: pregnancyRowId,
        [WQ_FOLLOWUP_PREGNANCY_INDEX_FIELD]: pregnancyIndex,
        [WQ_FOLLOWUP_CHILD_INDEX_FIELD]: childIndex,
        [WQ_PREGNANCY_BABY_NAME_FIELD]: babyName,
        [WQ_PREGNANCY_BABY_SEX_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BABY_SEX_FIELD),
      };
      for (const fieldName of [
        WQ_PREGNANCY_CHILD_ALIVE_FIELD,
        WQ_PREGNANCY_CHILD_AGE_FIELD,
        WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD,
        WQ_PREGNANCY_CHILD_LINE_FIELD,
        WQ_PREGNANCY_DEATH_AGE_FIELD,
        WQ_FOLLOWUP_COMPLETED_FIELD,
      ]) {
        if (previous[fieldName] !== undefined) next[fieldName] = previous[fieldName];
      }
      if (Number(next[WQ_PREGNANCY_CHILD_ALIVE_FIELD]) === 1) {
        delete next[WQ_PREGNANCY_DEATH_AGE_FIELD];
        // Q26_i Yes: the child lives in the household, so Q27_i shows the
        // child's BHQ roster line number. Q26_i No — or a Yes child without a
        // roster match — keeps the generated reverse household line numbers
        // (…99, 98) in pregnancy/child order; only those consume a number.
        const rosterLineNumber =
          Number(next[WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD]) === 1
            ? findWqRosterChildLineNumber(
                model?.wqHouseholdMembers,
                babyName,
                next[WQ_PREGNANCY_BABY_SEX_FIELD]
              )
            : null;
        if (rosterLineNumber) {
          next[WQ_PREGNANCY_CHILD_LINE_FIELD] = rosterLineNumber;
        } else {
          next[WQ_PREGNANCY_CHILD_LINE_FIELD] = nextReverseHouseholdLineNumber(
            model?.getValue?.(WQ_HUSBAND_PARTNER_LINE_NUMBER_FIELD),
            livingChildOffset
          );
          livingChildOffset += 1;
        }
      } else if (Number(next[WQ_PREGNANCY_CHILD_ALIVE_FIELD]) === 2) {
        delete next[WQ_PREGNANCY_CHILD_AGE_FIELD];
        delete next[WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD];
        delete next[WQ_PREGNANCY_CHILD_LINE_FIELD];
        const deathAge = next[WQ_PREGNANCY_DEATH_AGE_FIELD];
        if (deathAge && typeof deathAge === "object") {
          next[WQ_PREGNANCY_DEATH_AGE_FIELD] =
            defaultMultipleTextMissingKeysToZero(deathAge, ["days", "months", "years"]);
        }
      }
      return [next];
    });
    // Keep committed rows as the table and expose only the first unfinished
    // Born Alive child as the active Q24_i-Q28_i editor.  In particular, do
    // not pre-create one visible/editable panel for every eligible child.
    const firstIncompleteIndex = eligibleRows.findIndex(
      (row) => Number(row?.[WQ_FOLLOWUP_COMPLETED_FIELD]) !== 1
    );
    const nextRows = eligibleRows.filter((row, index) =>
      Number(row?.[WQ_FOLLOWUP_COMPLETED_FIELD]) === 1 || index === firstIncompleteIndex
    );
    followupQuestion.wqEligibleChildCount = eligibleRows.length;
    if (JSON.stringify(currentRows) !== JSON.stringify(nextRows)) {
      model.setValue(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD, nextRows);
    }
    for (const followupPanel of followupQuestion.panels || []) {
      const livingWith = Number(getPanelQuestionValue(
        followupPanel,
        WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD
      ));
      const lineQuestion = followupPanel.getQuestionByName?.(WQ_PREGNANCY_CHILD_LINE_FIELD);
      if (lineQuestion) lineQuestion.readOnly = true;
    }
  }

  const childLineQuestion = model?.getQuestionByName?.(WQ_PREGNANCY_CHILD_LINE_FIELD);
  const childLivesWithRespondent = Number(model?.getValue?.(WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD));
  if (childLineQuestion) childLineQuestion.readOnly = childLivesWithRespondent === 2;
  if (childLivesWithRespondent === 2) {
    setModelValueIfChanged(model, WQ_PREGNANCY_CHILD_LINE_FIELD, "00");
  }

  const deathAge = model?.getValue?.(WQ_PREGNANCY_DEATH_AGE_FIELD);
  const normalizedDeathAge = defaultMultipleTextMissingKeysToZero(deathAge, ["days", "months", "years"]);
  if (normalizedDeathAge !== deathAge) {
    setModelValueIfChanged(model, WQ_PREGNANCY_DEATH_AGE_FIELD, normalizedDeathAge);
  }
  applyWqPregnancyDurationChecks(model);
  applyWqPregnancyDateChecks(model);
  applyWqReproductionComparisonResult(model);
}

export function hasIncompleteWqBornAliveChildFollowups(model) {
  const history = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const eligibleCount = (history?.panels || []).filter((panel) =>
    calculateWqPregnancyHistoryOutcomeValue({
      [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
      [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
      [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_DURATION_FIELD),
    }) === 1
  ).length;
  const followups = model?.getValue?.(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD) || [];
  const completedCount = Array.isArray(followups)
    ? followups.filter((row) => Number(row?.[WQ_FOLLOWUP_COMPLETED_FIELD]) === 1).length
    : 0;
  return completedCount < eligibleCount;
}

export function calculateWqReproductionComparison(model) {
  const sum = (fields) => fields.reduce((total, field) => total + toCount(model?.getValue?.(field)), 0);
  const summary = {
    living: sum([WQ_SONS_AT_HOME_FIELD, WQ_DAUGHTERS_AT_HOME_FIELD]),
    elsewhere: sum([WQ_SONS_ELSEWHERE_FIELD, WQ_DAUGHTERS_ELSEWHERE_FIELD]),
    died: sum([WQ_BOYS_DEAD_FIELD, WQ_GIRLS_DEAD_FIELD]),
    losses: sum([WQ_PREGNANCY_LOSSES_FIELD]),
  };
  const followup = model?.getQuestionByName?.(WQ_BORN_ALIVE_CHILD_FOLLOWUPS_FIELD);
  const completed = (followup?.panels || []).filter(
    (panel) => Number(getPanelQuestionValue(panel, WQ_FOLLOWUP_COMPLETED_FIELD)) === 1
  );
  const history = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  const detailed = {
    living: completed.filter((panel) =>
      Number(getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_ALIVE_FIELD)) === 1 &&
      Number(getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD)) === 1
    ).length,
    elsewhere: completed.filter((panel) =>
      Number(getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_ALIVE_FIELD)) === 1 &&
      Number(getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_LIVING_WITH_FIELD)) === 2
    ).length,
    died: completed.filter((panel) =>
      Number(getPanelQuestionValue(panel, WQ_PREGNANCY_CHILD_ALIVE_FIELD)) === 2
    ).length,
    losses: (history?.panels || []).filter((panel) => {
      const outcome = calculateWqPregnancyHistoryOutcomeValue({
        [WQ_PREGNANCY_BIRTH_RESULT_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_BIRTH_RESULT_FIELD),
        [WQ_PREGNANCY_SIGN_OF_LIFE_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_SIGN_OF_LIFE_FIELD),
        [WQ_PREGNANCY_DURATION_FIELD]: getPanelQuestionValue(panel, WQ_PREGNANCY_DURATION_FIELD),
      });
      return [2, 3, 4].includes(outcome);
    }).length,
  };
  return { detailed, summary };
}

export function hasWqReproductionComparisonDeficit(model) {
  const comparison = calculateWqReproductionComparison(model);
  const total = (values) => Object.values(values).reduce((sum, value) => sum + toCount(value), 0);
  return total(comparison.detailed) < total(comparison.summary);
}

export function applyWqReproductionComparisonResult(model) {
  const question = model?.getQuestionByName?.(WQ_REPRODUCTION_COMPARISON_RESULT_FIELD);
  if (!question) return;
  question.readOnly = true;
  if (Number(model?.getValue?.(WQ_PAST_PREGNANCY_CHECK_FIELD)) !== 1) {
    setModelValueIfChanged(model, WQ_REPRODUCTION_COMPARISON_RESULT_FIELD, undefined);
    return;
  }
  setModelValueIfChanged(
    model,
    WQ_REPRODUCTION_COMPARISON_RESULT_FIELD,
    hasWqReproductionComparisonDeficit(model) ? 2 : 1
  );
}

export function requestNextWqPregnancy(model) {
  const pregnancyHistory = model?.getQuestionByName?.(WQ_PREGNANCY_HISTORY_FIELD);
  if (!pregnancyHistory) return false;
  pregnancyHistory.dynamicAddRequestToken = Date.now();
  model.setValue(WQ_OTHER_PREGNANCIES_FIELD, undefined);
  return true;
}

export function applyWqDomesticViolenceCalculations(model) {
  const maritalCheckQuestion = model?.getQuestionByName?.(WQ_DV_MARITAL_STATUS_CHECK_FIELD);
  if (maritalCheckQuestion) {
    maritalCheckQuestion.readOnly = true;
    const maritalCheck = calculateWqDomesticViolenceMaritalStatusCheckValue({
      [WQ_CURRENT_MARITAL_STATUS_FIELD]: model.getValue(WQ_CURRENT_MARITAL_STATUS_FIELD),
    });
    if (maritalCheck !== null) {
      setModelValueIfChanged(model, WQ_DV_MARITAL_STATUS_CHECK_FIELD, maritalCheck);
    }
  }

  const physicalCheckQuestion = model?.getQuestionByName?.(WQ_DV_PHYSICAL_VIOLENCE_CHECK_FIELD);
  if (physicalCheckQuestion) {
    physicalCheckQuestion.readOnly = true;
    const answers = Object.fromEntries(
      WQ_DV_PHYSICAL_VIOLENCE_SOURCE_FIELDS.map((fieldName) => [
        fieldName,
        model.getValue(fieldName),
      ])
    );
    const physicalCheck = calculateWqDomesticViolencePhysicalCheckValue(answers);
    if (physicalCheck !== null) {
      setModelValueIfChanged(model, WQ_DV_PHYSICAL_VIOLENCE_CHECK_FIELD, physicalCheck);
    }
  }
}

export function shouldRecalculateWqPregnancyTrackingEligibility(fieldName) {
  return [
    WQ_AGE_FIELD,
    WQ_CURRENT_MARITAL_STATUS_FIELD,
    WQ_LMP_FIELD,
    WQ_LMP_MORE_THAN_SIX_MONTHS_FIELD,
    WQ_NOT_PREGNANT_OR_UNSURE_FIELD,
    WQ_HYSTERECTOMY_FIELD,
    WQ_STERILIZATION_FIELD,
  ].includes(fieldName);
}

export function shouldRecalculateWqLmpTimingChecks(fieldName) {
  return (
    fieldName === WQ_LMP_FIELD ||
    fieldName === WQ_PREGNANT_FIELD ||
    fieldName === WQ_INTERVIEW_DATE_FIELD
  );
}

export function shouldRecalculateWqReproductionSummary(fieldName) {
  return WQ_REPRODUCTION_SUMMARY_SOURCE_FIELDS.includes(fieldName);
}

export function shouldRecalculateWqPregnancyHistory(fieldName) {
  return WQ_PREGNANCY_HISTORY_SOURCE_FIELDS.includes(fieldName);
}

export function shouldRecalculateWqDomesticViolence(fieldName) {
  return (
    fieldName === WQ_CURRENT_MARITAL_STATUS_FIELD ||
    WQ_DV_PHYSICAL_VIOLENCE_SOURCE_FIELDS.includes(fieldName)
  );
}
