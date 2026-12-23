import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSync } from "@babel/core";
import { normalizeFormResponse } from "../modules/questionnaires/formSubmissionHistory.js";
import { canCorrectExcludedWqResponse, buildWqVisitorCorrectionDraftId, getWqVisitorCorrectionDraftId } from "../modules/questionnaires/wqVisitorExclusion.js";
import { NATIVE_FORM_TEXT, formatNativeFormText } from "../lib/nativeFormText.js";
import { getTaskOpenBlockReason } from "../modules/worklist/taskOpenPolicy.js";
import { createRequire } from "node:module";
const { flattenFormText, applyFormTextTranslations } = createRequire(import.meta.url)("../../../shared/formTranslation.cjs");
const normalizeEditableFormCode = value => ({ BHQ: "HHQ", BWQ: "WQ" })[value] || value;
const codes = ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
function find(source, name) {
  let result;
  const ast = parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ["jsx"] } });
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "FunctionDeclaration" && node.id?.name === name) result = node;
    if (node.type === "VariableDeclarator" && node.id?.name === name) result = node.init.arguments?.[0];
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === "object") walk(value);
  }
  walk(ast);
  assert.ok(result, name);
  return source.slice(result.start, result.end);
}
const route = fs.readFileSync(new URL("../shell/QuestionnaireRouteScreen.js", import.meta.url), "utf8");
const check = find(route, "checkCorrection");
async function contextFor({ code = "PEF", sourceChanges = {}, taskChanges = {}, owner = "worker", eligibility = { eligible: true } } = {}) {
  const now = new Date().toISOString();
  const response = { id: "original", form_code: code, user_id: owner, task_id: "source-task", site_id: 2, locality_code: "39", household_id: "2-39-0002-01", subject_id: "woman-1", sync_status: "pending", submitted_at: now, answers_json: { example: "saved answer" }, ...sourceChanges };
  let access, checks = 0;
  const host = { app: { user: { user_id: "worker", site_id: 2 } }, normalizedCorrectionResponseId: "original", normalizedFormCode: code,
    getFormResponseById: () => response, normalizeEditableFormCode, taskContext: { id: "source-task", task_type: code, household_id: response.household_id, subject_id: "woman-1", assigned_locality_code: "39", ...taskChanges },
    getBhqEditWindowEligibility: async () => { checks++; return eligibility; }, canCorrectExcludedWqResponse,
    buildWqVisitorCorrectionDraftId, getWqVisitorCorrectionDraftId,
    correctionKey: "key", isBhqCorrection: code === "HHQ", active: true, setCorrectionAccess: value => { access = value; },
  };
  await vm.runInNewContext(`(${check})`, host)();
  return { access, checks };
}
for (const code of codes) {
  const { access, checks } = await contextFor({ code });
  assert.equal(checks, 1);
  assert.equal(access.context.responseId, "original");
  assert.equal(access.context.answers.example, "saved answer");
  assert.equal(access.context.kind, code === "HHQ" ? undefined : "post_submit");
}
for (const options of [
  { owner: "someone-else" }, { sourceChanges: { form_code: "WQ" } }, { sourceChanges: { site_id: 1 } },
  { sourceChanges: { task_id: "someone-elses-task" } }, { sourceChanges: { subject_id: "woman-2" } },
  { taskChanges: { household_id: "other-household" } }, { taskChanges: { assigned_locality_code: "40" } }, { taskChanges: { task_type: "PFF" } },
]) {
  const { access, checks } = await contextFor(options);
  assert.equal(access.context, null, JSON.stringify(options));
  assert.equal(checks, 0, "Foreign source identities must be rejected before reading grants");
}
for (const reason of ["expired", "clock_changed", "downstream_started", "manual_sync", "already_uploaded", "storage_unavailable"]) {
  const { access } = await contextFor({ code: "WQ", sourceChanges: { server_response_status: "wq_visitor_excluded" }, eligibility: { eligible: false, reason } });
  assert.equal(access.context, null, `Visitor exception must not bypass ${reason}`);
}
const legacy = await contextFor({ code: "WQ", sourceChanges: { server_response_status: "wq_visitor_excluded" }, eligibility: { eligible: false, reason: "missing_record" } });
assert.equal(legacy.access.context.kind, undefined);
assert.equal(legacy.access.context.draftId, "WQ-correction-original");
assert.match(route, /isEntryRoute && !normalizedCorrectionResponseId && hasValidTaskContext/);
const listSource = fs.readFileSync(new URL("../modules/questionnaires/FormSubmissionListScreen.js", import.meta.url), "utf8");
const load = find(listSource, "loadResponses");
const inspected = [];
let windows;
await vm.runInNewContext(`(${load})`, {
  loadRequestRef: { current: 0 }, listFormResponseSummaries: async () => codes.map(form_code => ({ id: form_code, form_code, submitted_at: new Date().toISOString() })),
  normalizeFormResponse, syncStatus: "pending", uploaded: false, uploadErrors: false, BHQ_EDIT_WINDOW_MS: 600000, userId: "worker",
  getBhqEditWindowEligibility: async response => { inspected.push(response.form_code); return { eligible: true }; },
  setBhqWindows: value => { windows = value; }, setNowMs() {}, setResponses() {},
})();
assert.deepEqual(inspected, codes);
assert.equal(Object.keys(windows).length, 12);
assert.match(listSource, /ROUTES\.questionnaireNew\(response\.form_code\)/);
assert.match(listSource, /Edit \$\{getFormDisplayCode\(response\.form_code\)\}/);
const keys = ["form_downstream_lock_title", "form_downstream_lock_message", "form_downstream_cancel", "form_downstream_continue", "form_edit_tasks_create", "form_edit_tasks_withdraw", "form_edit_preserve_completed", "form_edit_review_title", "form_edit_save", "form_edit_preview", "form_edit_single_use"];
for (const code of codes) {
  const form = { name: code, form_code: code, pages: [], nativeText: NATIVE_FORM_TEXT[code] };
  const rows = flattenFormText(form);
  for (const key of keys) assert.ok(rows.some(row => row.name === `@native:${key}`), `${code} exposes ${key} for admin translation`);
  for (const locale of ["en", "hi", "kn", "mr", "ta", "te"]) {
    const translated = applyFormTextTranslations(form, locale, { "@native:form_downstream_lock_message": { title: `${locale}: {sourceForm} -> {targetForm}` }, "@native:form_edit_single_use": { title: `${locale}: one successful save; no draft` } });
    assert.equal(formatNativeFormText(translated, "form_downstream_lock_message", "fallback", { sourceForm: "BWQ", targetForm: "PEF" }, locale), `${locale}: BWQ -> PEF`);
    assert.equal(formatNativeFormText(translated, "form_edit_single_use", "fallback", {}, locale), `${locale}: one successful save; no draft`);
  }
}
console.log("All-form completed edit entry: 12 forms, exact identities, locked visitor exceptions, actual form routes and six-language warning inventory passed.");

{
  const directSource = fs.readFileSync(new URL("../modules/pregnancy/directPef.js", import.meta.url), "utf8");
  const create = find(directSource, "createDirectPefTask");
  let saved;
  const task = await vm.runInNewContext(`(${create})`, {
    getDirectPefEligibility: async () => ({ eligible: true, wqResponse: { id: "bwq-source" } }),
    getLocalCalendarDate: () => "2026-12-03", listTasksForSubject: () => [], isActiveTask: () => true,
    saveTask: value => { saved = value; },
  })({ member: { individual_id: "woman-1", household_id: "2-39-0002-01", member_name: "Woman" }, household: { household_id: "2-39-0002-01", locality_code: "39" } });
  assert.equal(task.created, true);
  assert.equal(saved.source_form_response_id, "bwq-source", "Direct PEF preserves the actual BWQ source for downstream edit locks");
  const householdScreen = fs.readFileSync(new URL("../modules/households/HouseholdModule.js", import.meta.url), "utf8");
  assert.match(householdScreen, /source_form_response_id: eligibility\.existingTask\?\.source_form_response_id \|\| eligibility\.wqResponse\?\.id/);
}
console.log("Direct PEF creation retains BWQ source provenance before opening the next form.");

// A rejected target must never consume the source form's remaining edit window.
const checkDownstream = find(route, "checkDownstream");
const providerSource = fs.readFileSync(new URL("../shell/FieldAppProvider.js", import.meta.url), "utf8");
const openFormFromTask = find(providerSource, "openFormFromTask");
const openTask = { id: "next-task", task_type: "PEF", status: "open", lifecycle_status: "open",
  household_id: "2-39-0002-01", subject_type: "woman", subject_id: "woman-1" };
for (const taskChanges of [null, { status: "completed" }, { status: "closed" },
  { lifecycle_status: "planned", window_start: "9999-01-01" },
  { form_availability: "disabled" }, { task_type: "VA", va_json_available: true }]) {
  const task = { ...openTask, ...taskChanges };
  const supported = codes.includes(task.task_type);
  let routeWarnings = 0, providerWarnings = 0, routeAccess;
  const alerts = [];
  const routeContext = { form: supported ? {} : null, taskContext: openTask, getTask: () => task,
    normalizedFormCode: task.task_type, normalizeEditableFormCode, getTaskOpenBlockReason,
    active: true, downstreamGuardKey: "key", app: { user: { user_id: "worker" }, locale: "default" },
    setDownstreamAccess: value => { routeAccess = value; },
    confirmBhqDownstreamStart: async () => { routeWarnings++; return false; } };
  await vm.runInNewContext(`(${checkDownstream})`, routeContext)();
  await vm.runInNewContext(`(${openFormFromTask})`, {
    openingTaskFormRef: { current: false }, startTiming: () => () => {},
    refreshClockGuard: async () => ({ status: "ok" }), getTask: () => task,
    getTaskOpenBlockReason, normalizeEditableFormCode,
    getRuntimeFormByCode: code => codes.includes(code) ? {} : null,
    Alert: { alert: (_title, message) => alerts.push(message) }, user: { user_id: "worker" }, locale: "default",
    confirmBhqDownstreamStart: async () => { providerWarnings++; return false; },
  })(task);
  const expectedWarnings = taskChanges === null ? 1 : 0;
  assert.equal(routeWarnings, expectedWarnings, `Route warning count for ${JSON.stringify(taskChanges)}`);
  assert.equal(providerWarnings, expectedWarnings, `Provider warning count for ${JSON.stringify(taskChanges)}`);
  assert.equal(routeAccess.allowed, false);
  assert.equal(alerts.length, taskChanges === null ? 0 : 1);
}
let mismatchWarnings = 0, mismatchAccess;
await vm.runInNewContext(`(${checkDownstream})`, {
  form: {}, taskContext: openTask, getTask: () => ({ ...openTask, task_type: "WQ" }),
  normalizedFormCode: "PEF", normalizeEditableFormCode, getTaskOpenBlockReason,
  active: true, downstreamGuardKey: "key", app: { user: { user_id: "worker" }, locale: "default" },
  setDownstreamAccess: value => { mismatchAccess = value; },
  confirmBhqDownstreamStart: async () => { mismatchWarnings++; return true; },
})();
assert.equal(mismatchWarnings, 0, "A route cannot rewrite a different task's form type before locking its parent");
assert.match(mismatchAccess.error, /different form/);
assert.match(route, /hasValidTaskContext && form/);
console.log("Downstream entry checks reject closed, planned, disabled, unsupported and mismatched tasks before ending parent editing.");

const householdSource = fs.readFileSync(new URL("../modules/households/HouseholdModule.js", import.meta.url), "utf8");
const handleDirectPef = find(householdSource, "handleDirectPef");
for (const existingTask of [null, openTask, { ...openTask, status: "closed" },
  { ...openTask, lifecycle_status: "planned", window_start: "9999-01-01" },
  { ...openTask, form_availability: "disabled" }]) {
  let warnings = 0, created = 0, opened = 0;
  const messages = [];
  await vm.runInNewContext(`(${handleDirectPef})`, {
    getDirectPefEligibility: async () => ({ eligible: true, existingTask, wqResponse: { id: "bwq-source" } }),
    selectedHousehold: { household_id: openTask.household_id }, user: { user_id: "worker" }, locale: "default",
    getTaskOpenBlockReason, setSaveMessage: value => messages.push(value),
    confirmBhqDownstreamStart: async () => { warnings++; return true; },
    createDirectPefTask: async () => { created++; return { task: existingTask || openTask }; },
    onOpenTask: async () => { opened++; }, console,
  })({ individual_id: "woman-1", household_id: openTask.household_id });
  const allowed = !existingTask || existingTask === openTask;
  assert.equal(warnings, allowed ? 1 : 0);
  assert.equal(created, allowed ? 1 : 0);
  assert.equal(opened, allowed ? 1 : 0);
  assert.equal(messages.length, allowed ? 0 : 1);
}
console.log("Direct PEF checks an existing task before locking parents; new task creation without a status remains available.");
