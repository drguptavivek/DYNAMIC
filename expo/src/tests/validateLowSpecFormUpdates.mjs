/** Exercise actual prepared BWQ and the host update path; host timings are not tablet benchmarks. */
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import { prepareQuestionnaireSurveyJson } from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";
import { addSurveyReviewSections, buildSurveySections, calculateSurveyProgress } from "../modules/questionnaires/surveyNavigation.js";

const json = JSON.parse(fs.readFileSync(new URL("../data/forms/baseline_woman_s_questionnaire_v2026.05.09.json", import.meta.url), "utf8"));
const model = createSurveyModel(prepareQuestionnaireSurveyJson(json));
model.setValue("wq_age_last_birthday", 30);
const repeat = model.getAllQuestions().find(question => question.getType() === "paneldynamic");
if (repeat) repeat.panelCount = 8;
let reads = 0;
for (const page of model.pages) {
  if (typeof page.getAllQuestions === "function") {
    const read = page.getAllQuestions.bind(page);
    page.getAllQuestions = (...args) => { reads++; return read(...args); };
  } else {
    let prototype = page;
    while (prototype && !Object.getOwnPropertyDescriptor(prototype, "questions")) prototype = Object.getPrototypeOf(prototype);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "questions");
    assert.equal(typeof descriptor.get, "function");
    Object.defineProperty(page, "questions", { configurable: true, get() { reads++; return descriptor.get.call(this); } });
  }
}
const source = fs.readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
const functionSource = source.slice(source.indexOf("  function updateSurveyStatus(model) {"), source.indexOf("  function revealValidationError("));
let renderedData, displayedSections, displayedProgress;
const context = {
  buildSurveySections, calculateSurveyProgress, answerSnapshotRef: { current: null },
  setRendererAnswerData: value => { renderedData = value; },
  setSections: value => { displayedSections = value; }, setProgress: value => { displayedProgress = value; },
};
vm.runInNewContext(functionSource + "this.update = updateSurveyStatus;", context);
const measure = update => {
  reads = 0;
  const started = performance.now();
  for (let index = 0; index < 100; index++) update();
  return { reads, milliseconds: performance.now() - started };
};
const before = measure(() => { buildSurveySections(model); calculateSurveyProgress(model); });
const after = measure(() => context.update(model));
assert.ok(after.reads > 0);
assert.ok(after.reads <= 100 * model.pages.length, "Read each page question list at most once per status update");
assert.equal(before.reads, after.reads * 2, "Each status update must traverse current sections once, not twice");
assert.deepEqual(displayedSections, buildSurveySections(model));
assert.deepEqual(displayedProgress, calculateSurveyProgress(model));
const reviewOptions = { includeCompactPreview: true, includeHouseholdMemberSummary: true };
const expectedReview = buildSurveySections(model, reviewOptions);
const readsBeforeReview = reads;
assert.deepEqual(addSurveyReviewSections(model, displayedSections, reviewOptions), expectedReview);
assert.equal(reads, readsBeforeReview);
assert.deepEqual(displayedSections, buildSurveySections(model));
assert.deepEqual(JSON.parse(JSON.stringify(renderedData)), JSON.parse(JSON.stringify(model.data)));
for (const age of [17, 18, 44, 45]) {
  model.setValue("wq_age_last_birthday", age);
  context.update(model);
  assert.deepEqual(displayedProgress, calculateSurveyProgress(model), "Live visibility changes must affect progress immediately");
  assert.deepEqual(displayedSections, buildSurveySections(model));
}
assert.deepEqual(calculateSurveyProgress(null, []), { answered: 0, total: 0, percent: 0 });
console.log(`Prepared BWQ (${model.getAllQuestions().length} questions), 100 status updates: question-list reads ${before.reads} -> ${after.reads}; host ${before.milliseconds.toFixed(1)}ms -> ${after.milliseconds.toFixed(1)}ms. Identical sections/progress; no device-speed claim.`);
model.dispose();

const provider = fs.readFileSync(new URL("../shell/FieldAppProvider.js", import.meta.url), "utf8");
const handler = provider.slice(provider.indexOf("setNavigationHandler((route"), provider.indexOf("return () => setNavigationHandler(null)"));
let navigate, refreshes = 0;
const stack = ["/worklist"];
vm.runInNewContext(handler, {
  setNavigationHandler: fn => { navigate = fn; },
  ROUTES: { worklist: "/worklist" },
  notifyTaskWorklistChanged: () => refreshes++,
  router: {
    dismissTo: path => stack.splice(stack.lastIndexOf(path) + 1),
    replace: path => { stack[stack.length - 1] = path; },
    push: path => stack.push(path),
  },
});
for (let i = 0; i < 50; i++) {
  stack.push("/questionnaires/PFF/new");
  navigate("/worklist", { replace: true });
  assert.deepEqual(stack, ["/worklist"]);
}
assert.equal(refreshes, 50);
