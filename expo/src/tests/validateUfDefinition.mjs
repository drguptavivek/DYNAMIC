import assert from "node:assert/strict";
import fs from "node:fs";
import { Model } from "survey-core";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import * as nativeModel from "../components/forms/nativeSurveyModel.js";
import * as numericInput from "../components/forms/renderers/multipleTextValue.js";
import * as regexValidation from "../components/forms/validators/RegexValidator.js";
import * as mobileConfirmation from "../components/forms/renderers/mobileNumberConfirmation.js";
import * as formPopups from "../lib/nativeFormPopups.js";
import {
  normalizeQuestionnaireSurveyData,
  prepareQuestionnaireSurveyJson,
} from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";

const form = JSON.parse(fs.readFileSync(new URL("../data/forms/ultrasound_form_v2026.05.11.json", import.meta.url), "utf8"));
const abdomenName = "uf_organ_status_abdomen";
const legacyName = `${abdomenName}_2`;
const questions = form.pages.flatMap(page => page.elements);
const abdomen = questions.find(question => question.name === abdomenName);
assert.equal(questions.filter(question => question.sourceCode === "18").length, 1,
  "The PDF's page continuation must not become a second Q18");
assert.deepEqual(abdomen.choices.map(choice => choice.value), [1, 2, 3]);
for (const question of questions.filter(question => question.name.startsWith("uf_organ_status_"))) {
  assert.deepEqual(question.choices.map(choice => choice.value), [1, 2, 3], question.name);
}

const cached = structuredClone(form);
const cachedPage = cached.pages.find(page => page.elements.some(question => question.name === abdomenName));
const cachedAbdomen = cachedPage.elements.find(question => question.name === abdomenName);
const thirdChoice = cachedAbdomen.choices.pop();
thirdChoice.text.kn = "Stored Kannada choice";
cachedPage.elements.push({ ...structuredClone(cachedAbdomen), name: legacyName, choices: [thirdChoice] });
cachedPage.elements.push({ type: "file", name: "uf_upload_photo_pdf_usg_report_ancy", isRequired: true });
const before = structuredClone(cached);
const prepared = prepareQuestionnaireSurveyJson(cached);
assert.deepEqual(cached, before, "Preparation must not rewrite stored definitions");
const model = new Model(prepared);
assert.equal(model.getQuestionByName(legacyName), null);
assert.equal(model.getQuestionByName("uf_upload_photo_pdf_usg_report_ancy"), null);
assert.deepEqual(model.getQuestionByName(abdomenName).choices.map(choice => choice.value), [1, 2, 3]);
model.locale = "kn";
assert.equal(model.getQuestionByName(abdomenName).choices[2].text, "Stored Kannada choice");
assert.deepEqual(prepareQuestionnaireSurveyJson(cached), prepared, "Cached-definition repair is deterministic");
cached.native_form_translations = { kn: { [legacyName]: { choices: { 3: "Saved Kannada override" } } } };
const savedTranslationModel = new Model(prepareQuestionnaireSurveyJson(cached));
savedTranslationModel.locale = "kn";
assert.equal(savedTranslationModel.getQuestionByName(abdomenName).choices[2].text, "Saved Kannada override");

for (const value of [1, 2, 3, "3"]) {
  model.data = normalizeQuestionnaireSurveyData(form, { [abdomenName]: value, uf_organ_status_heart: 2 });
  assert.equal(model.getValue(abdomenName), value);
  assert.equal(model.getValue("uf_organ_status_heart"), 2);
  model.setValue(abdomenName, 2);
  assert.equal(model.getValue(abdomenName), 2, "Q18 remains a single selection");
}
for (const legacyValue of [3, "3"]) {
  const saved = { [legacyName]: legacyValue, uf_organ_status_heart: 1 };
  const normalized = normalizeQuestionnaireSurveyData(form, saved);
  assert.deepEqual(saved, { [legacyName]: legacyValue, uf_organ_status_heart: 1 }, "Saved evidence is not mutated");
  assert.equal(normalized[abdomenName], legacyValue);
  assert.equal(normalized[legacyName], legacyValue, "Retain legacy evidence rather than deleting it");
  model.data = normalized;
  assert.equal(model.getValue(abdomenName), legacyValue, "Old third-option drafts show their saved selection");
}
const conflicting = { [abdomenName]: 1, [legacyName]: 3 };
assert.equal(normalizeQuestionnaireSurveyData(form, conflicting), conflicting,
  "Do not silently overwrite an existing canonical answer when both old controls were answered");
assert.deepEqual(normalizeQuestionnaireSurveyData({ form_code: "PEF" }, { [legacyName]: 3 }), { [legacyName]: 3 });
console.log("UF: one Q18 with three choices, old synced definitions/translations repaired, legacy answers preserved.");

// Exercise the actual numeric renderer and both runtimes: validating only the
// regex would miss number coercion that removes a decimal point while typing.
const measurementNames = ["uf_measurement_crown_rump_length_mm",
  "uf_measurement_bi_parietal_diameter_mm", "uf_measurement_nuchal_translucency_mm"];
const oldMeasurements = structuredClone(form);
for (const question of oldMeasurements.pages.flatMap(page => page.elements)) {
  if (!measurementNames.includes(question.name)) continue;
  question.inputType = "number";
  question.renderingHint.render_as = "fixed_width_numeric_boxes";
  question.validators = question.validators.filter(validator => validator.type !== "regex");
}
const oldMeasurementsBefore = structuredClone(oldMeasurements);
const preparedOldMeasurements = prepareQuestionnaireSurveyJson(oldMeasurements);
assert.deepEqual(oldMeasurements, oldMeasurementsBefore, "Cached source is not mutated by compatibility preparation");
const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useRef: value => ({ current: value }) };
const rendererContext = { module: { exports: {} }, require(name) {
  if (name === "react") return { ...React, default: React, __esModule: true };
  if (name === "react-native") return { Alert: { alert() {} }, TextInput: "TextInput" };
  if (name.endsWith("/QuestionFrame.js")) return { QuestionFrame: "QuestionFrame", controlStyles: {} };
  if (name.endsWith("/nativeSurveyModel.js")) return nativeModel;
  if (name.endsWith("/RegexValidator.js")) return regexValidation;
  if (name.endsWith("/multipleTextValue.js")) return numericInput;
  if (name.endsWith("/mobileNumberConfirmation.js")) return mobileConfirmation;
  if (name.endsWith("/nativeFormPopups.js")) return formPopups;
  throw new Error(name);
} };
vm.runInNewContext(transformSync(fs.readFileSync(new URL("../components/forms/renderers/NumberRenderer.js", import.meta.url), "utf8"),
  { loader: "jsx", format: "cjs" }).code, rendererContext);
const nodes = node => node && typeof node === "object" ? [node, ...node.children.flatMap(nodes)] : [];
createSurveyModel({ elements: [] }); // Apply the supported DOM-free validation patch.
for (const definition of [prepareQuestionnaireSurveyJson(form), preparedOldMeasurements]) {
  for (const name of measurementNames) {
    const field = definition.pages.flatMap(page => page.elements).find(question => question.name === name);
    assert.equal(field.validators.filter(validator => validator.type === "numeric").length, 1);
    assert.equal(field.validators.filter(validator => validator.type === "regex").length, 1);
    assert.equal(field.isRequired, undefined, "Optional measurements stay optional");
    for (const make of [json => new Model(json), createSurveyModel]) {
      const survey = make({ pages: [{ name: "measurement", elements: [field] },
        { name: "next", elements: [{ name: "after_measurement", type: "text" }] }] });
      const question = survey.getQuestionByName(name);
      // Browser Survey Core is tested headlessly; only DOM focus/scroll is stubbed.
      survey.scrollElementToTop = () => {};
      question.focusInputElement = () => {};
      assert.equal(numericInput.getNativeKeyboardType(question), "decimal-pad");
      assert.equal(nativeModel.getNativeRendererKind(question), "number");
      const render = () => nodes(rendererContext.module.exports.NumberRenderer({ question, locale: "en", onChange() {} }))
        .find(node => node.type === "TextInput");
      for (const text of ["16", "16.", "16.2", "16.20"]) {
        render().props.onChangeText(text);
        assert.equal(survey.getValue(name), text, "Keep the dot and entered precision while typing");
      }
      for (const value of [undefined, "", 0, 16, 16.5, 16.25, "0.00", "16.2", "16.20", ".25", "-16.25"]) {
        survey.currentPageNo = 0;
        survey.data = { [name]: value };
        assert.equal(question.validate(), true, `${name} accepts ${String(value)}`);
        assert.equal(survey.nextPage(), true, "Next accepts whole, one/two decimal and optional empty measurements");
        assert.equal(survey.validate(), true, "Final validation accepts valid precision");
        if (value !== undefined && value !== "") assert.equal(survey.getValue(name), value);
      }
      for (const value of [16.251, "16.251", "16.250", "0.001", "16.", "not a number"]) {
        survey.currentPageNo = 0;
        survey.data = { [name]: value };
        assert.equal(question.validate(), false, `${name} rejects ${String(value)}`);
        assert.equal(survey.nextPage(), false, "Next blocks excessive precision restored from a draft too");
        assert.equal(survey.validate(), false, "Final validation blocks excessive precision");
        assert.equal(survey.getValue(name), value, "Do not round, truncate or clear the recorded answer");
      }
      render().props.onChangeText("16.251");
      render().props.onBlur({});
      assert.ok(nativeModel.getNativeQuestionErrors(question).some(message => message.includes("2 decimal places")));
      assert.equal(survey.getValue(name), "16.251", "Blur reports the error rather than changing the measurement");
      survey.dispose();
    }
  }
}
console.log("UF Q11/Q12/Q13: two-decimal precision, native decimal typing, draft restore and navigation/final validation passed.");
