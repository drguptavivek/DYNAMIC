import assert from "node:assert/strict";
import fs from "node:fs";
import { Model } from "survey-core";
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
