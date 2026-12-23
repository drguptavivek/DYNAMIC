/** Exercise the real in-form callback against native models and the real icon menu. */
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSync, transformSync } from "@babel/core";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import { prepareQuestionnaireSurveyJson } from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";
import { QUESTIONNAIRE_LANGUAGES } from "../components/forms/questionnaireLanguages.js";
import { applyQuestionnaireLanguageFromLocale, findQuestionnaireLanguageFieldName } from "../lib/questionnaireLanguageField.js";
import { getDraftFormLocale } from "../lib/formLanguage.js";
import { formCatalog } from "../data/formMetadata.js";

const source = fs.readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
const ast = parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] } });
const functions = new Map();
const switchers = [];
function visit(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "FunctionDeclaration" && node.id?.name) functions.set(node.id.name, node);
  if (node.type === "JSXOpeningElement" && node.name?.name === "RendererLanguageSwitcher") switchers.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") visit(value);
  }
}
visit(ast);
function handler(name, context) {
  const node = functions.get(name);
  assert.ok(node, `Actual host function ${name} exists`);
  return vm.runInNewContext(`(${source.slice(node.start, node.end)})`, context);
}
assert.equal(switchers.length, 2, "Compact and desktop headers both expose the language icon");
for (const element of switchers) {
  assert.ok(element.attributes.some(attribute => attribute.name?.name === "iconOnly"));
  assert.ok(element.attributes.some(attribute => attribute.name?.name === "onChange" && attribute.value?.expression?.name === "handleFormLanguageChange"));
}

for (const form of formCatalog) {
  const definition = JSON.parse(fs.readFileSync(new URL(`../data/forms/${form.file_name}`, import.meta.url), "utf8"));
  const model = createSurveyModel(prepareQuestionnaireSurveyJson(definition));
  model.setValue("language_test_answer", "Keep this answer");
  model.setValue("language_test_rows", [{ name: "Asha", sex: 2 }, { name: "Other woman", sex: 2 }]);
  model.setValue("language_test_upload", { reports: [{ images: [{ attachment_id: "original", local_uri: "file:///keep.jpg" }] }] });
  if (model.visiblePages.length > 1) model.currentPage = model.visiblePages[1];
  const page = model.currentPage;
  const saved = [];
  let dirtyMarks = 0, updates = 0;
  const context = {
    showForm: true, survey: model, languageState: "locked", activeLocale: "default",
    form, formLocaleRef: { current: "default" }, QUESTIONNAIRE_LANGUAGES,
    applyQuestionnaireLanguageFromLocale,
    setActiveLocale(value) { context.activeLocale = value; },
    markDirty() { dirtyMarks++; handler("markDirty", context)(); },
    updateSurveyStatus(value) { assert.equal(value, model); updates++; context.answerSnapshotRef.current = { ...model.data }; },
    onLocaleChange(value) { assert.equal(context.formLocaleRef.current, value); },
    isPostSubmitCorrection: false, draftContext: { taskId: "same-task" }, correctionContext: null,
    answerSnapshotRef: { current: { ...model.data } }, setRendererAnswerData() {},
    draftIdRef: { current: "same-draft" }, finalizedResponseRef: { current: null }, startTiming: () => () => {},
    async saveQuestionnaireDraft(input) { saved.push(input); return { draft_id: "same-draft", updated_at: "saved" }; },
    setDraftId() {}, setLastSavedAt() {}, dirtyRef: { current: true }, setDirty() {},
    hasPreviewedRef: { current: true }, setPreviewConfirmed(value) { context.previewConfirmed = value; },
    memberSummaryConfirmedRef: { current: true }, memberSummaryConfirmed: true,
    setMemberSummaryConfirmed(value) { context.memberSummaryConfirmed = value; },
  };
  // Changing the declared language also emits the host's ordinary answer-change event.
  model.onValueChanged.add(() => context.markDirty());
  const change = handler("handleFormLanguageChange", context);
  const save = handler("saveDraftFromModel", context);
  for (const language of QUESTIONNAIRE_LANGUAGES.filter(entry => entry.code !== "default").concat(QUESTIONNAIRE_LANGUAGES[0])) {
    const before = JSON.parse(JSON.stringify(model.data));
    change(language.code);
    assert.equal(model.locale, language.code, `${form.form_code} language updates in the existing model`);
    assert.equal(model.currentPage, page, `${form.form_code} retains its section`);
    assert.equal(context.hasPreviewedRef.current, false, "Changing presentation invalidates the previous final-preview acknowledgement");
    assert.equal(context.previewConfirmed, false);
    assert.equal(context.memberSummaryConfirmedRef.current, true, "A language answer event preserves the confirmed roster ref");
    assert.equal(context.memberSummaryConfirmed, true, "A language change preserves the confirmed roster state");
    const field = findQuestionnaireLanguageFieldName(model);
    const after = JSON.parse(JSON.stringify(model.data));
    if (field) {
      assert.equal(after[field], language.questionnaireCode);
      assert.equal(model.getQuestionByName(field).isReadOnly, true, "Declared language answer follows the icon, not an unrelated question edit");
      delete before[field]; delete after[field];
    }
    assert.deepEqual(after, before, `${form.form_code} retains every other answer, repeat and image`);
    await save(model, { silent: true });
    const draft = saved.at(-1);
    assert.equal(draft.draftId, "same-draft");
    assert.equal(draft.completionState.currentPageName, page?.name || null);
    assert.equal(draft.completionState.locale, language.code);
    assert.equal(getDraftFormLocale({ json_payload: draft.payload, completion_state: draft.completionState }, model, "hi"), language.code,
      "Reopening uses the changed locale even when the device preference differs");
  }
  const beforeNoop = JSON.stringify(model.data), beforeMarks = dirtyMarks, beforeUpdates = updates;
  for (const choice of ["default", "ur", "", null, 7]) change(choice);
  assert.equal(dirtyMarks, beforeMarks, "Same-language and unsupported selections do not alter the interview");
  assert.equal(updates, beforeUpdates);
  assert.equal(JSON.stringify(model.data), beforeNoop);
  change("HI"); change("ta"); change("kn");
  await save(model, { silent: true });
  assert.equal(saved.at(-1).completionState.locale, "kn", "Rapid changes retain the latest locale");
  assert.equal(model.currentPage, page);
  context.memberSummaryConfirmedRef.current = false;
  context.memberSummaryConfirmed = false;
  change("te");
  assert.equal(context.memberSummaryConfirmedRef.current, false, "An unconfirmed roster is never confirmed by changing language");
  assert.equal(context.memberSummaryConfirmed, false);
  const beforeFinalizedSave = saved.length;
  context.finalizedResponseRef.current = "already-finalized";
  await save(model, { silent: true });
  assert.equal(saved.length, beforeFinalizedSave, "Finalized interviews must not create a new active recovery draft");
  context.finalizedResponseRef.current = null;
  context.isPostSubmitCorrection = true;
  const beforeCorrectionSave = saved.length;
  change("mr");
  await save(model, { silent: true });
  assert.equal(saved.length, beforeCorrectionSave, "Changing language during an edit never saves a draft or consumes its edit save");
  assert.equal(model.locale, "mr");
  context.languageState = "select";
  change("te");
  assert.equal(model.locale, "mr", "The initial language declaration gate remains separate");
}

// The actual shared menu must remain an icon on wide web as well as phones.
const menuSource = fs.readFileSync(new URL("../components/forms/RendererLanguageSwitcher.js", import.meta.url), "utf8");
const compiled = transformSync(menuSource, { babelrc: false, configFile: false,
  plugins: ["@babel/plugin-transform-react-jsx", "@babel/plugin-transform-modules-commonjs"] }).code;
function mountMenu(platform, width, iconOnly = true) {
  const slots = []; let cursor = 0; const changes = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: "Fragment",
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = value; }]; },
    useRef(initial) { const index = cursor++; slots[index] ??= { current: initial }; return slots[index]; },
    useMemo(create) { cursor++; return create(); },
  };
  const imports = {
    react, "react-native": { Platform: { OS: platform }, useWindowDimensions: () => ({ width }),
      Modal: "Modal", Pressable: "Pressable", ScrollView: "ScrollView", Text: "Text", View: "View",
      StyleSheet: { create: value => value, absoluteFill: {} } },
    "@expo/vector-icons/MaterialCommunityIcons": "Icon", "../LanguageToggle.js": { LanguageToggle: "LanguageToggle" },
    "./questionnaireLanguages.js": { QUESTIONNAIRE_LANGUAGES },
  };
  const context = { exports: {}, require(id) { assert.ok(id in imports, id); return imports[id]; } };
  vm.runInNewContext(compiled, context);
  return { changes, render() { cursor = 0; return context.exports.RendererLanguageSwitcher({ iconOnly, locale: "default", onChange: value => changes.push(value) }); } };
}
function elements(tree, predicate, result = []) {
  if (Array.isArray(tree)) tree.forEach(child => elements(child, predicate, result));
  else if (tree && typeof tree === "object") {
    if (predicate(tree)) result.push(tree);
    elements(tree.props?.children, predicate, result);
  }
  return result;
}
for (const [platform, width] of [["android", 360], ["web", 400], ["web", 1200]]) {
  const menu = mountMenu(platform, width);
  let tree = menu.render();
  const trigger = elements(tree, node => node.props?.accessibilityLabel?.startsWith("Language:"))[0];
  assert.equal(trigger.props.accessibilityRole, "button");
  assert.equal(elements(trigger, node => node.type === "Icon")[0].props.name, "translate");
  trigger.props.ref.current = { measureInWindow: callback => callback(10, 20, 44, 44) };
  trigger.props.onPress(); tree = menu.render();
  assert.equal(elements(tree, node => node.type === "Modal")[0].props.visible, true);
  elements(tree, node => node.props?.accessibilityLabel === "Close language menu")[0].props.onPress();
  tree = menu.render();
  assert.equal(elements(tree, node => node.type === "Modal")[0].props.visible, false);
  assert.equal(menu.changes.length, 0, "Dismissing the language menu changes nothing");
  elements(tree, node => node.props?.accessibilityLabel?.startsWith("Language:"))[0].props.onPress();
  tree = menu.render();
  const options = elements(tree, node => node.type === "Pressable" && elements(node, child => child.type === "Text").length > 0);
  assert.equal(options.length, QUESTIONNAIRE_LANGUAGES.length);
  options[1].props.onPress();
  assert.equal(menu.changes[0], "hi");
  assert.equal(elements(menu.render(), node => node.type === "Modal")[0].props.visible, false);
}
assert.equal(mountMenu("web", 1200, false).render().type, "LanguageToggle", "Non-icon callers retain the desktop dropdown");
console.log("Live language switching: all 12 native form models, answer/page preservation, draft locale, edit no-draft and phone/desktop menus passed.");
