import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSync } from "@babel/core";

const source = fs.readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
const ast = parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] } });
const functions = new Map();
function visit(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "FunctionDeclaration" && node.id?.name) functions.set(node.id.name, node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") visit(value);
  }
}
visit(ast);
const handler = (name, context) => {
  const node = functions.get(name);
  assert.ok(node, `Actual host function ${name} exists`);
  return vm.runInNewContext(`(${source.slice(node.start, node.end)})`, context);
};
const clone = value => JSON.parse(JSON.stringify(value));

async function exercise({ code = "WQ", confirm = true, blocked = false, expired = false, stale = false, doubleStart = false } = {}) {
  const calls = [];
  const data = { recorded_answer: "corrected", wq_residence_duration: 1, wq_result_interview: 1 };
  const model = { data, state: "running" };
  const context = {
    correctionSavingRef: { current: false }, correctionContext: { kind: "post_submit", responseId: "original" },
    user: { user_id: "worker" }, form: { form_code: code },
    dirtyRef: { current: true }, setDirty: value => calls.push(["dirty", value]),
    setSaveMessage: value => calls.push(["message", value]),
    previewFormPostSubmitCorrection: async input => {
      calls.push(["preview", input]);
      if (expired) throw new Error("Editing period ended");
      return { canApply: !blocked, warnings: ["Linked form already started"], previewToken: "fresh-token",
        tasksToCreate: [{ task_type: "PEF", subject_name: "Asha" }], tasksToRestore: [],
        tasksToWithdraw: [{ task_type: "PSF", subject_name: "Asha" }] };
    },
    saveFormPostSubmitCorrection: async input => {
      calls.push(["save", input]);
      if (stale) throw new Error("Preview changed");
      return { response: { id: input.responseId, submitted_at: "original-date" } };
    },
    getNativeFormText: (_model, _key, fallback) => fallback,
    formatNativeFormText: (_model, _key, fallback, values) => fallback.replace(/\{(\w+)\}/g, (_match, key) => String(values[key] ?? "")),
    getFormDisplayCode: value => value === "WQ" ? "BWQ" : value,
    showFormAlert: (_model, alert, ...args) => alert(...args),
    Alert: { alert: (title, message, buttons) => {
      calls.push(["confirm", title, message]);
      if (buttons) buttons[confirm ? 1 : 0].onPress();
    } },
    waitForSubmissionAcknowledgement: async () => calls.push(["acknowledge"]),
    navigateTo: route => calls.push(["navigate", route]), ROUTES: { completedForms: "/completed" },
  };
  const save = handler("savePostSubmitCorrectionFromModel", context);
  await Promise.all([save(model), ...(doubleStart ? [save(model)] : [])]);
  assert.deepEqual(model.data, data, "Cancel, stale preview and failed saves keep live answers");
  assert.equal(model.state, "running", "Editing does not complete/create an ordinary submission");
  assert.equal(context.correctionSavingRef.current, false);
  return { calls, context };
}
for (const code of ["WQ", "PEF", "PFF", "HRF", "UF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"]) {
  const { calls, context } = await exercise({ code });
  assert.deepEqual(calls.filter(row => ["preview", "confirm", "save", "acknowledge", "navigate"].includes(row[0])).map(row => row[0]),
    ["preview", "confirm", "save", "acknowledge", "navigate"]);
  assert.match(calls.find(row => row[0] === "confirm")[2], /1 tasks to create or restore: PEF: Asha/);
  assert.match(calls.find(row => row[0] === "confirm")[2], /1 unfinished tasks to withdraw: PSF: Asha/);
  assert.match(calls.find(row => row[0] === "confirm")[2], /saved successfully.*cannot be edited again.*No draft/);
  assert.equal(calls.find(row => row[0] === "save")[1].responseId, "original");
  assert.equal(calls.find(row => row[0] === "save")[1].previewToken, "fresh-token");
  assert.equal(context.dirtyRef.current, false);
}
for (const options of [{ confirm: false }, { blocked: true }, { expired: true }, { stale: true }]) {
  const { calls, context } = await exercise(options);
  assert.equal(calls.some(row => ["acknowledge", "navigate"].includes(row[0])), false);
  if (!options.stale) assert.equal(calls.some(row => row[0] === "save"), false);
  assert.equal(context.dirtyRef.current, true);
}
const duplicated = await exercise({ doubleStart: true });
assert.equal(duplicated.calls.filter(row => row[0] === "preview").length, 1);
assert.equal(duplicated.calls.filter(row => row[0] === "save").length, 1, "Double taps cannot apply the same correction twice");

// Execute the actual navigation/final-submit gate: corrected forms use the edit
// repository; normal submissions retain their existing completion event path.
for (const correcting of [true, false]) {
  const calls = [];
  const model = { state: "running", data: { answer: 1 }, validate: () => true, doComplete: () => calls.push("complete") };
  const context = {
    correctionSavingRef: { current: false }, finalConfirmationPendingRef: { current: false },
    hasPreviewedRef: { current: true }, previewSignatureRef: { current: JSON.stringify(model.data) },
    form: {}, isWomanQuestionnaire: () => false, getDataSignature: JSON.stringify,
    blockPsfAnswerConflict: () => false,
    isPostSubmitCorrection: correcting, savePostSubmitCorrectionFromModel: () => calls.push("correction"),
  };
  handler("requestCompleteFromModel", context)(model, true);
  assert.deepEqual(calls, [correcting ? "correction" : "complete"]);
}
assert.deepEqual(clone(await handler("saveDraftFromModel", { isPostSubmitCorrection: true })({})), { skipped: true });

// Exact completed answers and attachment files are restored without consulting
// or changing the submitted task's ordinary recovery draft.
const answers = { wq_residence_duration: 5, wq_visitor_excluded: true, wq_result_interview: 1,
  reports: [{ images: [{ attachment_id: "photo" }] }] };
const model = { data: {} };
const calls = [];
const context = {
  isPostSubmitCorrection: true, correctionContext: { responseId: "original", answers },
  setDraftCorrection: value => calls.push(["draftCorrection", value]),
  listPendingAttachmentsForResponses: async ids => {
    assert.deepEqual(clone(ids), ["original"]);
    return [{ attachment_id: "photo", local_uri: "file:///original.jpg" }];
  },
  normalizeQuestionnaireSurveyData: (_form, value) => clone(value), form: {}, cancelled: false,
  getDraftFormLocale: () => "hi", locale: "default", survey: model,
  formLocaleRef: {}, setActiveLocale: value => calls.push(["locale", value]),
  answerSnapshotRef: {}, setRendererAnswerData() {}, updateSurveyStatus() {},
  setLanguageState: value => calls.push(["language", value]),
};
context.hydrateCorrectionAttachments = handler("hydrateCorrectionAttachments", {});
await handler("restoreDraft", context)();
assert.equal(model.data.wq_residence_duration, 5);
assert.equal(model.data.wq_visitor_excluded, true);
assert.equal(model.data.wq_result_interview, 1);
assert.equal(model.data.reports[0].images[0].local_uri, "file:///original.jpg");
assert.equal(model.locale, "hi");
assert.deepEqual(calls, [["draftCorrection", null], ["locale", "hi"], ["language", "locked"]], "Post-submit restoration clears any earlier draft-correction notice");
assert.equal(answers.reports[0].images[0].local_uri, undefined, "Source evidence is not mutated for rendering");
console.log("All-form post-submit host: exact answers/photos, no draft writes, validation/preview/task-impact confirmation, cancellation/failure preservation and unchanged normal submit passed.");

assert.match(source, /onSaveDraft=\{isPostSubmitCorrection \? undefined/);
assert.match(source, /!isPostSubmitCorrection && <Pressable\s+onPress=\{\(\) => saveDraftFromModel/);
