import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createSurveyModel } from '../polyfills/surveyCoreNative.js';
import { attachPregnancySurveillanceValidation, getPsfAnswerConflict } from '../lib/pregnancySurveillanceBehaviors.js';
import { NATIVE_FORM_TEXT } from '../lib/nativeFormText.js';
import { showFormAlert } from '../lib/nativeFormPopups.js';
import { findFirstNativeValidationQuestion } from '../components/forms/nativeValidationFocus.js';
import { validateNativeQuestionTree } from '../components/forms/nativeSurveyModel.js';
import translation from '../../../shared/formTranslation.cjs';

const raw = JSON.parse(fs.readFileSync(new URL('../data/forms/pregnancy_surveillance_form_v2026.07.19.json', import.meta.url), 'utf8'));
raw.nativeText = NATIVE_FORM_TEXT.PSF;
const model = createSurveyModel(raw);
attachPregnancySurveillanceValidation(model);
const prefix = { psf_same_address_status: 1, psf_current_marital_status: 1, psf_sterilization_status: 4, psf_sterilization_reconfirmation: 1, psf_hysterectomy_status: 2 };
for (const lmp of [993, 994]) {
  model.data = { ...prefix, psf_pregnant_now: 1, psf_last_menstrual_period: lmp };
  for (const name of ['psf_pregnant_now', 'psf_last_menstrual_period']) {
    const question = model.getQuestionByName(name);
    assert.equal(question.isVisible, true);
    assert.equal(question.validate(), false);
    assert.match(question.errors[0].text, /correct Q12 or Q13/);
  }
  model.setValue('psf_pregnant_now', 2);
  assert.equal(model.getQuestionByName('psf_pregnant_now').validate(), true);
  model.setValue('psf_pregnant_now', 1);
  model.setValue('psf_last_menstrual_period', 995);
  assert.equal(model.getQuestionByName('psf_last_menstrual_period').validate(), true);
}

const dashboard = fs.readFileSync(new URL('../modules/questionnaires/QuestionnaireDashboard.js', import.meta.url), 'utf8');
const blocker = dashboard.slice(dashboard.indexOf('  function blockPsfAnswerConflict('), dashboard.indexOf('  function requestCompleteFromModel('));
const alerts = [];
let focused;
const context = { isPregnancySurveillanceForm: () => true, form: { form_code: 'PSF' }, getPsfAnswerConflict,
  showFormAlert, Alert: { alert: (...args) => alerts.push(args) }, revealValidationError: (_, question) => { focused = question.name; } };
vm.createContext(context);
vm.runInContext(`${blocker}\nthis.block = blockPsfAnswerConflict;`, context);
for (const locale of ['hi', 'kn', 'mr', 'ta', 'te', 'ur', 'en']) {
  const dictionary = {
    '@native:popup_psf_answer_conflict_title': { title: `${locale}: conflict title` },
    '@native:popup_psf_answer_conflict_message': { title: `${locale}: correct Q12 or Q13` },
  };
  const inventory = translation.flattenFormText(raw);
  assert.ok(inventory.some(row => row.name === '@native:popup_psf_answer_conflict_message'));
  const translated = translation.applyFormTextTranslations(raw, locale, dictionary);
  const localized = createSurveyModel(translated);
  localized.locale = locale;
  attachPregnancySurveillanceValidation(localized);
  localized.data = { ...prefix, psf_pregnant_now: 1, psf_last_menstrual_period: 994 };
  assert.equal(context.block(localized), true);
  assert.equal(focused, 'psf_pregnant_now');
  assert.equal(alerts.at(-1)[0], `${locale}: conflict title`);
  assert.equal(alerts.at(-1)[1], `${locale}: correct Q12 or Q13`);
  assert.equal(localized.getQuestionByName('psf_pregnant_now').errors[0].text, `${locale}: correct Q12 or Q13`);
  localized.setValue('psf_pregnant_now', 2);
  assert.equal(context.block(localized), false);
}
for (const locale of ['hi', 'kn', 'mr', 'ta', 'te', 'ur']) {
  const localized = createSurveyModel(raw);
  localized.locale = locale;
  attachPregnancySurveillanceValidation(localized);
  localized.data = { ...prefix, psf_pregnant_now: 1, psf_last_menstrual_period: 994 };
  assert.equal(context.block(localized), true);
  assert.equal(alerts.at(-1)[0], NATIVE_FORM_TEXT.PSF.popup_psf_answer_conflict_title[locale]);
  assert.equal(alerts.at(-1)[1], NATIVE_FORM_TEXT.PSF.popup_psf_answer_conflict_message[locale]);
}

// Exercise the real native Next handler with a restored conflict, before any answer-change callback.
const renderer = fs.readFileSync(new URL('../components/forms/NativeSurveyRenderer.js', import.meta.url), 'utf8');
const nextSource = renderer.slice(renderer.indexOf('  async function next()'), renderer.indexOf('  async function complete()'));
for (const singleQuestion of [true, false, 'unrelated-question']) {
  model.data = { ...prefix, psf_pregnant_now: 1, psf_last_menstrual_period: 994 };
  let advances = 0;
  const before = JSON.stringify(model.data);
  const beforeAlerts = alerts.length;
  const runtime = { model, visibleQuestions: [model.getQuestionByName(singleQuestion === 'unrelated-question' ? 'psf_same_address_status' : 'psf_pregnant_now')], activeQuestionIndex: 0,
    canMoveToNextQuestion: () => singleQuestion, refresh() {},
    onBeforeNext: context.block, requestQuestionFocus() {},
    findFirstNativeValidationQuestion, validateNativeQuestionTree,
    getVisiblePageQuestions: page => page.questions,
    setQuestionIndex: () => { advances++; }, scrollToTop() {}, onSaveDraft: undefined,
    onNextRequested: () => { advances++; },
  };
  vm.createContext(runtime);
  vm.runInContext(`${nextSource}\nthis.next = next;`, runtime);
  await runtime.next();
  assert.equal(advances, 0);
  assert.equal(alerts.length, beforeAlerts + 1, 'Restored conflicts show the popup on both question and page Next');
  assert.equal(JSON.stringify(model.data), before);
}
for (const boundary of ['requestCompleteFromModel', 'openPreviewFromModel']) {
  const start = dashboard.indexOf(`function ${boundary}(`);
  assert.ok(dashboard.slice(start, start + 500).includes('blockPsfAnswerConflict(model)'), boundary);
}
assert.ok(dashboard.includes('if (blockPsfAnswerConflict(activeModel)) return true;'));
console.log('PASS: PSF Q12/Q13 conflict validation, correction by either answer, popup focus, all locale overrides and navigation/save guards.');
