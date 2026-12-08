const assert = require('node:assert/strict');
const test = require('node:test');
const { calculatePsfTrackingDisposition, getPsfAnswerConflict } = require('./pregnancySurveillanceRules.cjs');

test('PSF detects conflicting answers in either coded representation without changing evidence', () => {
  for (const pregnant of [1, '1']) for (const lmp of [993, '993', 994, '994']) {
    const answers = { psf_pregnant_now: pregnant, psf_last_menstrual_period: lmp };
    const before = structuredClone(answers);
    assert.match(getPsfAnswerConflict(answers), /correct Q12 or Q13/);
    assert.deepEqual(answers, before);
    for (const corrected of [2, 98]) assert.equal(getPsfAnswerConflict({ ...answers, psf_pregnant_now: corrected }), null);
  }
  for (const lmp of [undefined, '', 995, 996, { mode: 'relative', unit: 'weeks', value: '08' }]) {
    assert.equal(getPsfAnswerConflict({ psf_pregnant_now: 1, psf_last_menstrual_period: lmp }), null);
  }
});

test('all PSF stop options are derived from answers, never an untrusted calculated flag', () => {
  const cases = [
    [{ psf_same_address_status: 3 }, 'shifted_outside_study_area'],
    ...[3, 4, 5, 6].map(value => [{ psf_current_marital_status: value }, 'marital_status']),
    ...[1, 2, 3].map(value => [{ psf_sterilization_status: value }, 'sterilized']),
    [{ psf_hysterectomy_status: 1 }, 'hysterectomy'],
    [{ psf_last_menstrual_period: 993 }, 'hysterectomy'],
    [{ psf_last_menstrual_period: 994 }, 'menopause'],
  ];
  for (const [answers, stopReason] of cases) {
    assert.deepEqual(calculatePsfTrackingDisposition(answers), { disposition: 'stopped', stopReason });
  }
  assert.equal(calculatePsfTrackingDisposition({ psf_tracking_disposition: 'stopped', psf_pregnant_now: 2 }).disposition, 'active');
});
