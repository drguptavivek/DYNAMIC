import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import { transformSync } from "esbuild";
import { mergeCorrectedDraftBackup } from "../../../apps/api/src/services/formDraftBackup.ts";

// Execute the unchanged 0.2.33 client: this compatibility check must not use today's merger.
const release = "ce739d2992ae460334cff037a4b3afa2357cb0e1";
const source = file => execFileSync("git", ["show", `${release}:${file}`], { encoding: "utf8" });
assert.equal(JSON.parse(source("expo/app.json")).expo.version, "0.2.33");
const columns = ["draft_id", "draft_key", "form_code", "form_version", "task_id", "subject_type", "subject_id", "device_id", "user_id", "json_payload", "completion_state", "draft_status", "submitted_form_response_id", "created_at", "updated_at", "household_id", "site_id", "locality_code", "woman_id", "structure_map_id", "household_number", "answer_count", "respondent_label"];
const copy = value => JSON.parse(JSON.stringify(value));
function oldClient(native, clock) {
  class DeviceDate extends Date {
    constructor(value) { super(arguments.length ? value : clock.value); }
    static now() { return Date.parse(clock.value); }
  }
  const context = vm.createContext({ Date: DeviceDate, console, crypto: { randomUUID } });
  const modules = new Map();
  const load = file => {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    const require = name => {
      assert.ok(name.startsWith("."), `Unexpected legacy dependency ${name}`);
      return load(path.posix.normalize(path.posix.join(path.posix.dirname(file), name)));
    };
    const compiled = transformSync(source(file), { loader: "js", format: "cjs" }).code;
    vm.runInContext(`(function(require,module,exports){${compiled}\n})`, context)(require, module, module.exports);
    return module.exports;
  };
  const storage = new Map();
  if (!native) context.window = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } };
  const repository = load("expo/src/modules/questionnaires/questionnaireDraftRepository.js");
  const language = load("expo/src/lib/formLanguage.js");
  let database;
  if (native) {
    database = new DatabaseSync(":memory:");
    database.exec(`CREATE TABLE questionnaire_drafts (${columns.map(name => `${name} TEXT${name === "draft_id" ? " PRIMARY KEY" : ""}`).join(",")})`);
    repository.__setNativeDatabaseForTests({ runSync: (sql, params = []) => database.prepare(sql).run(...params), getFirstSync: (sql, params = []) => database.prepare(sql).get(...params), getAllSync: (sql, params = []) => database.prepare(sql).all(...params) });
  }
  return { repository, language, close: () => database?.close() };
}
const forms = ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
let cases = 0;
for (const native of [false, true]) for (const year of [2000, 2070]) for (const code of forms) {
  const clock = { value: `${year}-01-01T10:00:00.000Z` };
  const client = oldClient(native, clock), repo = client.repository;
  try {
    const household = "2-60-9001-01", participant = `${household}-02`;
    const context = { draftId: `${code}-draft`, formCode: code, formVersion: "legacy", taskId: `${code}-task`, subjectType: ["HHQ", "HRF"].includes(code) ? "household" : "woman", subjectId: ["HHQ", "HRF"].includes(code) ? household : participant, householdId: household, userId: "worker", deviceId: "phone" };
    const field = code === "HHQ" ? "hhq_language_questionnaire" : code === "WQ" ? "wq_language_questionnaire" : null;
    const payload = { household_id: household, answer_to_correct: "wrong", unrelated_answer: "original", ...(field ? { [field]: 7 } : {}) };
    const saved = await repo.saveQuestionnaireDraft({ ...context, payload, completionState: { locale: "default", currentPageName: "original_page" } });
    const base = copy(repo.toDraftSyncRecord(saved));
    const history = [{ revision: "verified-1", changes: [{ path: ["answer_to_correct"], before: "wrong", after: "verified" }, ...(field ? [{ path: [field], before: 7, after: 1 }] : [])], locale: { before: "default", after: "hi" } }];
    let server = { ...base, json_payload: { ...base.json_payload, answer_to_correct: "verified", ...(field ? { [field]: 1 } : {}) }, completion_state: { ...base.completion_state, locale: "hi", bhq_admin_corrections: history, bhq_admin_source_updated_at: base.updated_at, bhq_admin_source_device_id: "phone" } };
    clock.value = `${year}-01-01T10:05:00.000Z`;
    await repo.saveQuestionnaireDraft({ ...context, payload: { ...payload, unrelated_answer: "new offline answer" }, completionState: { locale: "default", currentPageName: "offline_page" } });
    let local = await repo.getQuestionnaireDraftById(saved.draft_id);
    const wire = copy(repo.toDraftSyncRecord(local));
    server = mergeCorrectedDraftBackup(wire, server);
    assert.ok(server.updated_at > wire.updated_at, "Old client requires a strictly newer wire timestamp");
    assert.equal(await repo.mergeServerQuestionnaireDrafts([server], { userId: "worker", deviceId: "phone" }), 1);
    local = await repo.getQuestionnaireDraftById(saved.draft_id);
    assert.equal(local.json_payload.answer_to_correct, "verified");
    assert.equal(local.json_payload.unrelated_answer, "new offline answer");
    assert.equal(local.completion_state.currentPageName, "offline_page");
    assert.equal(client.language.getDraftFormLocale(local, { getAllQuestions: () => [] }), "hi");
    if (field) assert.equal(local.json_payload[field], 1);
    clock.value = `${year}-01-01T10:10:00.000Z`;
    await repo.saveQuestionnaireDraft({ ...context, payload: { ...copy(local.json_payload), unrelated_answer: "continued after correction" }, completionState: { locale: "hi", currentPageName: "continued_page" } });
    local = await repo.getQuestionnaireDraftById(saved.draft_id);
    assert.equal(local.completion_state.bhq_admin_corrections, undefined, "0.2.33 autosave drops correction metadata; the server must retain it");
    server = mergeCorrectedDraftBackup(copy(repo.toDraftSyncRecord(local)), server);
    assert.equal(server.json_payload.unrelated_answer, "continued after correction", "Artificial wire clock must not discard later device work");
    assert.equal(server.completion_state.currentPageName, "continued_page");
    const stale = { ...base, device_id: "old-phone", updated_at: `${year}-01-01T10:01:00.000Z` };
    server = mergeCorrectedDraftBackup(stale, server);
    assert.equal(server.json_payload.unrelated_answer, "continued after correction");
    assert.equal(server.completion_state.locale, "hi");
    assert.throws(() => mergeCorrectedDraftBackup(base, { ...server, draft_status: "submitted" }), /cannot become active/);
    assert.equal(mergeCorrectedDraftBackup({ ...base, draft_status: "submitted" }, server).draft_status, "submitted");
    cases++;
  } finally { client.close(); }
}
console.log(`PASS: ${cases} unchanged 0.2.33 web/native draft-sync cases across all 12 forms, language/page recovery, newer offline answers, missing metadata, clock skew and terminal protection.`);
