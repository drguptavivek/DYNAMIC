import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { createSurveyModel } from '../polyfills/surveyCoreNative.js';
import * as surveyHelpers from '../components/forms/nativeSurveyModel.js';
import * as nativeText from '../lib/nativeFormText.js';
import * as popups from '../lib/nativeFormPopups.js';
import translation from '../../../shared/formTranslation.cjs';

const raw = JSON.parse(fs.readFileSync(new URL('../data/forms/pregnancy_surveillance_form_v2026.07.19.json', import.meta.url), 'utf8'));
raw.nativeText = nativeText.NATIVE_FORM_TEXT.PSF;
const alerts = [];
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useCallback: fn => fn, useMemo: fn => fn(), useEffect() {},
  useRef: value => ({ current: value }), useState: value => [value, () => {}],
};
const context = { module: { exports: {} }, require(name) {
  if (name === 'react') return { ...React, default: React, __esModule: true };
  if (name === 'react-native') return { StyleSheet: { create: value => value }, Alert: { alert: (...args) => alerts.push(args) }, Text: 'Text', View: 'View', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput' };
  if (name.endsWith('/nativeSurveyModel.js')) return surveyHelpers;
  if (name.endsWith('/QuestionFrame.js')) return { QuestionFrame: 'QuestionFrame', controlStyles: {} };
  if (name.endsWith('/hhqHighestGrade.js')) return { acceptHhqHighestGradeYearEntry: () => false };
  if (name.endsWith('/nativeFormText.js')) return nativeText;
  if (name.endsWith('/nativeFormPopups.js')) return popups;
  throw new Error(name);
} };
const source = fs.readFileSync(new URL('../components/forms/renderers/SelectOneRenderer.js', import.meta.url), 'utf8');
vm.runInNewContext(transformSync(source, { loader: 'jsx', format: 'cjs' }).code, context);
const render = question => context.module.exports.SelectOneRenderer({ question, locale: question.survey.locale, onChange() {} });
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...tree.children.flatMap(nodes)] : [];
const text = tree => tree && typeof tree === 'object' ? tree.children.map(text).join('') : (typeof tree === 'string' ? tree : '');
const reminder = nativeText.NATIVE_FORM_TEXT.PSF.psf_marital_status_hrf_reminder;
const notice = tree => nodes(tree).find(node => node.type === 'Text' && node.props.style?.color === '#b42318');
const model = createSurveyModel(raw);
const question = model.getQuestionByName('psf_current_marital_status');
assert.ok(translation.flattenFormText(raw).some(row => row.name === '@native:psf_marital_status_hrf_reminder'));
assert.ok(translation.flattenFormText(raw).some(row => row.name === '@native:popup_psf_tracking_will_stop'));
for (const value of [3, 4, 5, 6, '3', '4', '5', '6']) {
  question.value = value;
  const tree = render(question);
  assert.equal(text(notice(tree)), reminder);
  assert.equal(nodes(tree).filter(node => node.type === 'TextInput').length, 0, 'The warning is not an editable answer');
  assert.equal(alerts.length, 0, 'Restoring/rendering an answer does not show a new popup');
}
question.value = 1;
for (const value of [3, 4, 5, 6, '3', '4', '5', '6']) {
  const index = surveyHelpers.getNativeQuestionChoices(question).findIndex(choice => Number(choice.value) === Number(value));
  // Exercise the real accepted-selection callback using numeric and legacy string choice values.
  question.choices[index].value = value;
  const tree = render(question);
  const options = nodes(tree).filter(node => node.type === 'TouchableOpacity');
  const beforeSelection = alerts.length;
  options[index].props.onPress();
  assert.equal(alerts.length, beforeSelection + 1, `Selection ${value} shows exactly one fresh popup`);
  assert.equal(alerts.at(-1)[0], 'Tracking will be stopped.');
  assert.equal(Number(question.value), Number(value));
  assert.equal(text(notice(render(question))), reminder, 'Dismissing the popup leaves the red reminder');
}
const count = alerts.length;
for (const value of [1, 2, 8, undefined]) {
  question.value = value;
  assert.equal(notice(render(question)), undefined);
}
question.readOnly = true;
question.value = 3;
assert.equal(text(notice(render(question))), reminder);
nodes(render(question)).find(node => node.type === 'TouchableOpacity').props.onPress();
assert.equal(Number(question.value), 3);
assert.equal(alerts.length, count, 'Read-only forms cannot change selection or show a selection popup');
const translated = translation.applyFormTextTranslations(raw, 'hi', {
  '@native:psf_marital_status_hrf_reminder': { title: 'HRF reminder translated' },
  '@native:popup_psf_tracking_will_stop': { title: 'Tracking stop translated' },
});
const localized = createSurveyModel(translated);
localized.locale = 'hi';
const localizedQuestion = localized.getQuestionByName('psf_current_marital_status');
localizedQuestion.value = 3;
assert.equal(text(notice(render(localizedQuestion))), 'HRF reminder translated');
nodes(render(localizedQuestion)).filter(node => node.type === 'TouchableOpacity')[3].props.onPress();
assert.equal(alerts.at(-1)[0], 'Tracking stop translated');
const other = model.getQuestionByName('psf_sterilization_status');
other.value = 3;
assert.equal(notice(render(other)), undefined);
const beforeOther = alerts.length;
nodes(render(other)).filter(node => node.type === 'TouchableOpacity')[0].props.onPress();
assert.equal(alerts.length, beforeOther, 'Other stop controls keep their existing popup behavior');
console.log('PASS: PSF Q9 red HRF reminder, all four selection popups, switching, restoration/read-only, translations and unrelated controls.');
