import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import { prepareQuestionnaireSurveyJson } from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";
import { attachPregnancySurveillanceValidation } from "../lib/pregnancySurveillanceBehaviors.js";
import * as helpers from "../components/forms/nativeSurveyModel.js";
import * as nativeText from "../lib/nativeFormText.js";

const raw = JSON.parse(fs.readFileSync(new URL("../data/forms/pregnancy_surveillance_form_v2026.07.19.json", import.meta.url), "utf8"));
const before = JSON.stringify(raw);
const prepared = prepareQuestionnaireSurveyJson(raw);
assert.equal(JSON.stringify(raw), before, "Preparation preserves the canonical definition");
const definition = prepared.pages[0].elements.find(item => item.name === "psf_last_menstrual_period");
assert.equal(definition.type, "text");
assert.equal(definition.isRequired, true);
const makeModel = () => {
  const model = createSurveyModel({ pages: [
    { name: "lmp", elements: [{ ...definition, visibleIf: "" }] },
    { name: "next", elements: [{ name: "next_answer", type: "text" }] },
  ] });
  attachPregnancySurveillanceValidation(model);
  return model;
};
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState: value => [value, () => {}],
};
const context = { module: { exports: {} }, require(name) {
  if (name === "react") return { ...React, default: React, __esModule: true };
  if (name === "react-native") return { StyleSheet: { create: value => value }, Text: "Text", View: "View", Pressable: "Pressable", TextInput: "TextInput" };
  if (name.endsWith("/nativeSurveyModel.js")) return helpers;
  if (name.endsWith("/QuestionFrame.js")) return { QuestionFrame: "QuestionFrame", controlStyles: {} };
  if (name.endsWith("/nativeFormText.js")) return nativeText;
  throw new Error(name);
} };
const renderer = fs.readFileSync(new URL("../components/forms/renderers/WqLmpTimingRenderer.js", import.meta.url), "utf8");
vm.runInNewContext(transformSync(renderer, { loader: "jsx", format: "cjs" }).code, context);
const nodes = tree => tree && typeof tree === "object" ? [tree, ...tree.children.flatMap(nodes)] : [];
const render = question => context.module.exports.WqLmpTimingRenderer({ question, locale: "en", onChange() {} });
const select = (question, key) => nodes(render(question)).find(node => node.type === "Pressable" && node.props.key === key).props.onPress();
const assertProceed = (model, value) => {
  const question = model.getQuestionByName(definition.name);
  assert.equal(question.validate(), true, `Valid LMP ${JSON.stringify(value)} clears required errors`);
  assert.equal(helpers.hasNativeValidationProblem(question), false);
  assert.equal(model.nextPage(), true, "Next proceeds after a valid LMP");
  assert.equal(model.validate(), true, "Final validation also accepts the answer");
  assert.deepEqual(JSON.parse(JSON.stringify(model.data[definition.name])), value);
};
for (const code of [993, 994, 995, 996]) {
  const model = makeModel();
  const question = model.getQuestionByName(definition.name);
  assert.equal(question.validate(), false);
  assert.equal(model.nextPage(), false);
  select(question, String(code));
  assertProceed(model, code);
}
for (const code of ["993", "994", "995", "996"]) {
  const model = makeModel();
  const question = model.getQuestionByName(definition.name);
  assert.equal(question.validate(), false);
  helpers.setNativeQuestionValue(question, code);
  assertProceed(model, code);
}
for (const mode of ["date", "relative"]) {
  const model = makeModel();
  const question = model.getQuestionByName(definition.name);
  assert.equal(question.validate(), false);
  select(question, mode);
  assert.equal(question.validate(), false, "Selecting an entry mode is incomplete");
  if (mode === "date") {
    for (const [field, value] of [["day", "08"], ["month", "12"], ["year", "2026"]]) {
      nodes(render(question)).find(node => node.type === "TextInput" && node.props.key === field).props.onChangeText(value);
    }
    assertProceed(model, { mode: "date", day: "08", month: "12", year: "2026" });
  } else {
    nodes(render(question)).find(node => node.type === "TextInput").props.onChangeText("02");
    assertProceed(model, { mode: "relative", unit: "days", value: "02" });
  }
}
for (const value of [undefined, "", {}, { mode: "date", day: "08", month: "12", year: "" },
  { mode: "relative", unit: "weeks", value: "" }, { mode: "relative", unit: "", value: "2" }]) {
  const model = makeModel();
  const question = model.getQuestionByName(definition.name);
  helpers.setNativeQuestionValue(question, value);
  assert.equal(question.validate(), false, `Incomplete answer ${JSON.stringify(value)} stays required`);
  assert.equal(model.nextPage(), false);
  assert.equal(model.validate(), false);
}
for (const code of [993, 994, "993", "994"]) {
  const model = makeModel();
  const question = model.getQuestionByName(definition.name);
  model.setValue("psf_pregnant_now", 1);
  helpers.setNativeQuestionValue(question, code);
  assert.equal(question.validate(), false);
  assert.match(question.errors[0].text, /correct Q12 or Q13/);
  assert.equal(model.nextPage(), false);
  model.setValue("psf_pregnant_now", 2);
  assert.equal(question.validate(), true);
  assert.equal(model.nextPage(), true);
}
console.log("PASS: PSF Q13 real date/relative/special controls clear required errors, preserve values and advance; blanks and Q12 conflicts remain blocked.");
