const PSF_ANSWER_CONFLICT_MESSAGE = "Conflict in the answers. Please correct Q12 or Q13: pregnancy cannot be Yes when menopause or hysterectomy is selected.";

function numberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getPsfAnswerConflict(answers = {}) {
  return numberOrNull(answers.psf_pregnant_now) === 1 &&
    [993, 994].includes(numberOrNull(answers.psf_last_menstrual_period))
    ? PSF_ANSWER_CONFLICT_MESSAGE : null;
}

function calculatePsfTrackingDisposition(answers = {}) {
  if (numberOrNull(answers.psf_same_address_status) === 3) {
    return { disposition: "stopped", stopReason: "shifted_outside_study_area" };
  }
  if ([3, 4, 5, 6].includes(numberOrNull(answers.psf_current_marital_status))) {
    return { disposition: "stopped", stopReason: "marital_status" };
  }
  if ([1, 2, 3].includes(numberOrNull(answers.psf_sterilization_status))) {
    return { disposition: "stopped", stopReason: "sterilized" };
  }
  if (numberOrNull(answers.psf_hysterectomy_status) === 1 ||
      numberOrNull(answers.psf_last_menstrual_period) === 993) {
    return { disposition: "stopped", stopReason: "hysterectomy" };
  }
  if (numberOrNull(answers.psf_last_menstrual_period) === 994) {
    return { disposition: "stopped", stopReason: "menopause" };
  }
  return { disposition: "active", stopReason: undefined };
}

function isPregnancySurveillanceAgeEligible(value) {
  const age = numberOrNull(value);
  // Legacy records without age retain their existing pathway until age is known.
  return age === null || (age >= 18 && age <= 44);
}

function isPsfAgeEligibleInState(state, womanId, currentAnswers) {
  const member = (state.household_members || state.members || []).find(row => row.individual_id === womanId || row.household_member_id === womanId);
  if (!isPregnancySurveillanceAgeEligible(member?.age_years)) return false;
  if (currentAnswers && currentAnswers.wq_age_last_birthday != null && currentAnswers.wq_age_last_birthday !== "") return isPregnancySurveillanceAgeEligible(currentAnswers.wq_age_last_birthday);
  const responses = [...(state.form_responses || [])].filter(row => row.form_code === "WQ" && row.subject_id === womanId &&
    !["held", "rejected", "duplicate", "superseded"].includes(row.server_response_status))
    .sort((a, b) => String(b.submitted_at || "").localeCompare(String(a.submitted_at || "")));
  for (const response of responses) {
    const answers = typeof response.answers_json === "string" ? JSON.parse(response.answers_json) : response.answers_json || {};
    if (answers.wq_age_last_birthday != null && answers.wq_age_last_birthday !== "") return isPregnancySurveillanceAgeEligible(answers.wq_age_last_birthday);
  }
  return true;
}

module.exports = { isPsfAgeEligibleInState, isPregnancySurveillanceAgeEligible, calculatePsfTrackingDisposition, getPsfAnswerConflict, PSF_ANSWER_CONFLICT_MESSAGE };
