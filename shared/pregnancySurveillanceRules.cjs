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

module.exports = { calculatePsfTrackingDisposition, getPsfAnswerConflict, PSF_ANSWER_CONFLICT_MESSAGE };
