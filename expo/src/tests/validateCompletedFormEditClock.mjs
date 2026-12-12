import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSync, transformSync } from "@babel/core";
import { formCatalog } from "../data/formMetadata.js";

const source = fs.readFileSync(new URL("../modules/questionnaires/FormSubmissionListScreen.js", import.meta.url), "utf8");
const ast = parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] } });
const functions = [];
function visit(node) {
  if (!node || typeof node !== "object") return;
  if (["FunctionDeclaration", "ArrowFunctionExpression"].includes(node.type)) functions.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") visit(value);
  }
}
visit(ast);
function callback(marker, context) {
  const node = functions.find(node => node.type === "ArrowFunctionExpression" && /^(?:async )?\(\) => \{/.test(source.slice(node.start, node.end)) &&
    source.slice(node.start, node.end).includes(marker));
  assert.ok(node, `Actual host callback exists: ${marker}`);
  return vm.runInNewContext(`(${source.slice(node.start, node.end)})`, context);
}
const card = functions.find(node => node.id?.name === "FormCard");
const jsx = transformSync(source.slice(card.start, card.end), { babelrc: false, configFile: false,
  plugins: ["@babel/plugin-transform-react-jsx"] }).code;
const cardContext = {
  React: { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }) },
  View: "View", Text: "Text", Pressable: "Pressable", styles: {},
  canCorrectExcludedWqResponse: () => false, getWqVisitorCorrectionDraftId: () => null,
  getFormDisplayCode: value => ({ HHQ: "BHQ", WQ: "BWQ" })[value] || value,
  formatDateTime: value => value,
};
const FormCard = vm.runInNewContext(`${jsx}; FormCard`, cardContext);
function hasEdit(node) {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(hasEdit);
  return node.type === "Pressable" || hasEdit(node.props?.children);
}

for (const { form_code } of formCatalog) {
  const start = 1_000_000;
  let wall = start, mono = 0, tick, nowMs = start, windows;
  const locks = [];
  const response = { id: form_code, form_code, sync_status: "pending", submitted_at: new Date(start).toISOString() };
  windows = { [form_code]: { eligible: true, expiresAt: start + 600_000 } };
  const context = {
    Date: { now: () => wall }, globalThis: { performance: { now: () => mono } },
    hasLiveCorrection: false, bhqWindows: windows, nowMs,
    setInterval(fn) { tick = fn; return 1; }, clearInterval() {},
    setNowMs(update) { nowMs = typeof update === "function" ? update(nowMs) : update; context.nowMs = nowMs; },
    setBhqWindows(update) { windows = update(windows); context.bhqWindows = windows; },
    expiredEditWindowsRef: { current: new Set() },
    async lockBhqEditWindow(id, reason) { locks.push([id, reason]); return { eligible: false, reason }; },
    console,
  };
  const focus = callback("const openedAt", context);
  const expire = callback("const expired = Object.entries", context);
  focus();
  const visible = () => hasEdit(FormCard({ response, nowMs, bhqWindow: windows[form_code] }));
  assert.equal(visible(), true, `${form_code} displays Edit immediately after final submit`);
  wall += 300_000; mono += 300_000; tick();
  assert.equal(windows[form_code].expiresAt - nowMs, 300_000, "The countdown keeps the original deadline");
  wall = start + 660_000; mono += 1000; tick();
  assert.equal(visible(), false, "A passed deadline hides Edit");
  expire(); await Promise.resolve();
  assert.deepEqual(locks, [[form_code, "expired"]], "Observed expiry is persisted, not only hidden");
  wall = start + 302_000; mono += 1000; tick();
  assert.equal(visible(), false, "Clock rollback cannot make Edit reappear");
  focus();
  assert.equal(visible(), false, "Refocusing cannot lower the display clock");
  expire(); await Promise.resolve();
  assert.equal(locks.length, 1, "Expiry does not repeatedly write the same lock");
  windows[form_code] = { eligible: false, expiresAt: start + 900_000 };
  assert.equal(visible(), false, "Consumed or locked grants never expose an edit button");
  windows[form_code] = { eligible: true, expiresAt: start + 900_000, displayExpiresAt: nowMs - 1 };
  assert.equal(visible(), false, "A shorter monotonic deadline cannot be replaced by the later wall deadline");
}

let loadedWindows;
const checkedAt = 2_000_000;
await callback("const requestId = ++loadRequestRef", {
  Date: { now: () => checkedAt, parse: Date.parse }, loadRequestRef: { current: 0 },
  listFormResponseSummaries: async () => formCatalog.map(({ form_code }) => ({
    id: form_code, form_code, submitted_at: new Date(checkedAt).toISOString(),
  })), normalizeFormResponse: row => row, syncStatus: "pending", uploaded: false, uploadErrors: false,
  BHQ_EDIT_WINDOW_MS: 600_000, userId: "worker",
  getBhqEditWindowEligibility: async () => ({ eligible: true, expiresAt: checkedAt + 600_000, remainingMs: 1000 }),
  setBhqWindows(value) { loadedWindows = value; }, setNowMs() {}, setResponses() {},
})();
for (const window of Object.values(loadedWindows)) {
  assert.equal(window.expiresAt, checkedAt + 600_000, "Original expiry stays unchanged");
  assert.equal(window.displayExpiresAt, checkedAt + 1000, "The list honors the grant's smaller remaining time");
}

let loads = 0, onAppState, removed = false;
const resumeContext = {
  setLoading() {}, loadResponses: async () => { loads++; }, loadRequestRef: { current: 0 }, console,
  AppState: { addEventListener(event, listener) { assert.equal(event, "change"); onAppState = listener;
    return { remove() { removed = true; } }; } },
};
const cleanup = callback('AppState.addEventListener("change"', resumeContext)();
await Promise.resolve();
assert.equal(loads, 1);
onAppState("background"); assert.equal(loads, 1);
onAppState("active"); await Promise.resolve(); assert.equal(loads, 2, "Foreground resume rechecks durable eligibility");
cleanup(); assert.equal(removed, true, "Leaving the list removes its foreground subscription");
console.log("Completed Forms: all twelve edit buttons, immutable countdown, durable expiry, rollback/refocus and foreground refresh passed.");
