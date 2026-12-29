import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";

const source = fs.readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
const effects = source.match(/  useEffect\(\(\) => \{[\s\S]*?\n  \}, \[.*?\]\);/g);
const timers = new Set(), listeners = new Set(), saved = [];
const state = {
  window: {}, // Native can expose window without browser event methods.
  showForm: true, isPostSubmitCorrection: false, surveyRef: { current: null },
  dirtyRef: { current: false }, AUTOSAVE_INTERVAL_MS: 30000,
  AppState: { currentState: "active", addEventListener(_, fn) {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  } },
  setInterval(fn) { timers.add(fn); return fn; },
  clearInterval(fn) { timers.delete(fn); },
  useEffect(setup) { return setup(); },
  draftContext: { userId: "worker" }, correctionContext: null, form: {},
  draftIdRef: { current: "saved" }, finalizedResponseRef: { current: null },
  formLocaleRef: { current: "default" }, answerSnapshotRef: { current: {} },
  startTiming: () => () => {}, setRendererAnswerData() {}, setDraftId() {}, setLastSavedAt() {}, setDirty() {},
  async saveQuestionnaireDraft({ payload }) {
    saved.push(payload.answer);
    return { draft_id: "saved" };
  },
};
vm.createContext(state);
vm.runInContext(source.slice(source.indexOf("async function saveDraftFromModel("), source.indexOf("  async function openPreviewFromModel(")), state);
const mount = target => vm.runInContext(effects.find(effect => effect.includes(target)), state);
const change = next => listeners.forEach(fn => fn(next));

for (let i = 1; i <= 50; i++) {
  const model = state.survey = createSurveyModel({ elements: [{ type: "text", name: "answer" }] });
  model.onValueChanged.add(() => {
    state.dirtyRef.current = true;
    state.answerSnapshotRef.current = model.data;
  });
  const attach = () => mount("surveyRef.current = survey");
  attach()(); // Strict Mode replays the setup and cleanup on the same model.
  const release = attach();
  const unsubscribe = mount("const saveBeforeLeave");
  await Promise.resolve();
  assert.equal(model.isDisposed, false);
  assert.equal(timers.size, 1);
  model.setValue("answer", i);
  change("inactive");
  change("background");
  assert.equal(timers.size, 0);
  assert.equal(saved.at(-1), i);
  change("active");
  model.setValue("answer", i + 100);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.dirtyRef.current, true, "a delayed save cannot mark later edits clean");
  release();
  unsubscribe();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saved.at(-1), i + 100, "snapshot before disposal");
  assert.equal(model.isDisposed, true);
  assert.equal(model.pages.length, 0);
  assert.equal(model.onValueChanged.length, 0);
  assert.equal(timers.size + listeners.size, 0);
}
assert.equal(saved.length, 100);
console.log("50 questionnaire cycles released models, timers and listeners while preserving in-flight edits.");

const household = fs.readFileSync(new URL("../modules/households/BaselineHouseholdForm.js", import.meta.url), "utf8");
const autosave = household.match(/  useEffect\(\(\) => \{\s+if \(!model\) return;\s+const saveDirty =[\s\S]*?\n  \}, \[model\]\);/);
assert.ok(autosave);
state.model = {};
let writes = 0;
state.saveDraftRef = { current({ silent }) {
  assert.ok(silent);
  state.dirtyRef.current = false;
  writes++;
} };
for (let i = 1; i <= 50; i++) {
  const close = vm.runInContext(autosave[0], state);
  state.dirtyRef.current = true;
  change("inactive");
  change("background");
  assert.equal(writes, i);
  assert.equal(timers.size, 0);
  change("active");
  change("active");
  assert.equal(timers.size, 1);
  close();
  assert.equal(timers.size + listeners.size, 0);
  assert.equal(writes, i);
}
console.log("50 BHQ background and resume cycles saved dirty answers once and released autosave timers.");
