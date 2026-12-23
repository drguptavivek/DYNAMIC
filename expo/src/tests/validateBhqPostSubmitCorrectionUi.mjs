import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSync } from "@babel/core";

const source = fs.readFileSync(new URL("../modules/households/BaselineHouseholdForm.js", import.meta.url), "utf8");
const ast = parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] } });
let submitNode, saveDraftNode;
function visit(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "FunctionDeclaration" && node.id?.name === "submitFinal") submitNode = node;
  if (node.type === "VariableDeclarator" && node.id?.name === "saveDraft") saveDraftNode = node.init.arguments[0];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") visit(value);
  }
}
visit(ast);
assert.ok(submitNode && saveDraftNode);
const handler = (node, context) => vm.runInNewContext(`(${source.slice(node.start, node.end)})`, context);
let draftWrites = 0;
assert.equal((await handler(saveDraftNode, { correctionContext: { responseId: "original" }, saveQuestionnaireDraft: () => draftWrites++ })()).skipped, true);
assert.equal(draftWrites, 0, "BHQ corrections never autosave into an ordinary draft");

async function exercise({ confirm = true, expired = false, blocked = false, correction = true } = {}) {
  const calls = [];
  const data = { hhq_household_id: "2-39-0001-01", hhq_household_members: [{ member_name: "Corrected name" }] };
  const context = {
    previewSignature: JSON.stringify(data), model: { data, validate: () => true },
    correctionContext: correction ? { responseId: "original" } : null,
    user: { user_id: "worker" }, form: { form_code: "HHQ", version: "1" }, taskContext: {},
    draftIdRef: { current: null }, dirtyRef: { current: true },
    finalizedResponseRef: { current: null }, submissionSavingRef: { current: false },
    setSaving: value => calls.push(["saving", value]), setView: value => calls.push(["view", value]), setMessage: value => calls.push(["message", value]),
    saveDraft: async () => ({ skipped: true }), applyHhqVisitNo() {}, revealValidationError() {},
    isHhqAvailabilityStop: () => false,
    extractHouseholdRegistryFields: () => ({ household_id: "2-39-0001-01" }),
    cloneSurveyData: value => JSON.parse(JSON.stringify(value)),
    previewBhqPostSubmitCorrection: async input => {
      calls.push(["preview", input]);
      if (expired) throw new Error("Editing period ended");
      return { canApply: !blocked, warnings: ["Follow-up work already started"], previewToken: "fresh-token",
        tasksToCreate: [{ task_type: "WQ", subject_name: "Corrected name" }], tasksToWithdraw: [] };
    },
    saveBhqPostSubmitCorrection: async input => calls.push(["correctionSave", input]),
    saveQuestionnaireSubmission: async input => { calls.push(["ordinarySave", input]); return { submission_id: "new" }; },
    getNativeFormText: (_model, _key, fallback) => fallback,
    formatNativeFormText: (_model, _key, fallback, values) => fallback.replace(/\{(\w+)\}/g, (_match, key) => String(values[key] ?? "")),
    showFormAlert: (_model, alert, ...args) => alert(...args),
    Alert: { alert: (_title, message, buttons) => { calls.push(["confirm", message]); buttons[confirm ? 1 : 0].onPress(); } },
    waitForSubmissionAcknowledgement: async () => calls.push(["acknowledge"]),
    onSaved: async () => calls.push(["saved"]),
  };
  await handler(submitNode, context)();
  return { calls, context };
}
const saved = await exercise();
assert.deepEqual(saved.calls.filter(row => ["preview", "confirm", "correctionSave", "acknowledge", "saved"].includes(row[0])).map(row => row[0]),
  ["preview", "confirm", "correctionSave", "acknowledge", "saved"]);
assert.match(saved.calls.find(row => row[0] === "confirm")[1], /1 tasks to create or restore: WQ: Corrected name/);
assert.equal(saved.calls.find(row => row[0] === "correctionSave")[1].previewToken, "fresh-token");
assert.equal(saved.calls.some(row => row[0] === "ordinarySave"), false);
assert.equal(saved.context.dirtyRef.current, false);
assert.match(saved.calls.find(row => row[0] === "confirm")[1], /saved successfully.*cannot be edited again.*No draft/);
assert.match(source, /onSaveDraft=\{correctionContext \? undefined : saveDraft\}/);
for (const options of [{ confirm: false }, { expired: true }, { blocked: true }]) {
  const { calls } = await exercise(options);
  assert.equal(calls.some(row => ["correctionSave", "ordinarySave", "saved"].includes(row[0])), false);
}
const normal = await exercise({ correction: false });
assert.equal(normal.calls.some(row => row[0] === "ordinarySave"), true, "Normal BHQ still uses normal final submission");
assert.equal(normal.calls.some(row => row[0] === "preview"), false);
console.log("BHQ correction UI save, confirmation, cancellation and expiry checks passed.");
