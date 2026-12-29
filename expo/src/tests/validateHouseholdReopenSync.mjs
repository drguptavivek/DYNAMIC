import { fetchSyncJson } from "../modules/sync/syncHttp.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { countOpenPulledTasks, selectNextPullCursor } from "../modules/sync/syncWorkflow.js";

const sqlite = new DatabaseSync(":memory:");
const parameters = values => values.map(value => value === undefined ? null : typeof value === "boolean" ? Number(value) : value);
const database = {
  runSync: (sql, values = []) => sqlite.prepare(sql).run(...parameters(values)),
  getFirstSync: (sql, values = []) => sqlite.prepare(sql).get(...parameters(values)),
  getAllSync: (sql, values = []) => sqlite.prepare(sql).all(...parameters(values)),
};
const require = stubOfflineDatabase(database, import.meta.url);
const repository = require("../modules/tasks/taskRepository.js");
const { getDb } = require("../modules/tasks/taskSchema.js");
const { reconcilePulledTasks } = require("../modules/worklist/taskWorklist.js");
getDb();
const household = "2-11-0001-01";
const originalAnswers = { hhq_dwelling_status: 2, hhq_household_id: household };
const excluded = { id: "old-excluded", form_code: "HHQ", household_id: household, subject_type: "household", subject_id: household,
  answers_json: originalAnswers, server_response_status: "household_excluded", sync_status: "synced", submitted_at: "2026-12-01T00:00:00.000Z" };
const reopened = { ...excluded, server_response_status: "superseded_revisit", updated_at: "2026-12-13T09:00:00.000Z" };
const task = { id: "reopened-bhq", task_key: `${household}|household|${household}|HHQ|baseline-reopen-audit|2026-12-13|v1`, household_id: household,
  subject_type: "household", subject_id: household, task_type: "HHQ", protocol_visit_label: "baseline-reopen-audit", status: "open", lifecycle_status: "planned", generation_source: "admin_household_reopen", sync_status: "synced" };
const reset = () => { sqlite.exec("delete from form_responses; delete from follow_up_tasks"); repository.saveSyncedFormResponsesBatch([excluded]); };
const localTask = () => database.getFirstSync("select * from follow_up_tasks where id=?", [task.id]);
const reconcile = tasks => reconcilePulledTasks(tasks, repository);
try {
  const changes = () => database.getFirstSync("SELECT total_changes() AS n").n;
  const repeatPage = Array.from({ length: 500 }, (_, index) => ({
    ...task, id: String(index), task_key: "repeat-" + index, household_id: "hh-" + index,
    subject_id: "hh-" + index, target_date: "2026-12-10",
  }));
  reconcile(repeatPage);
  const beforeRepeat = changes();
  reconcile(repeatPage);
  assert.equal(changes(), beforeRepeat, "unchanged page must not rewrite tasks");
  reconcile([{ ...repeatPage[0], target_date: "2026-12-15" }, ...repeatPage.slice(1)]);
  assert.equal(changes(), beforeRepeat + 1, "only the corrected task is rewritten");
  reset();
  // Released 0.2.42 applies tasks first. Its first pull is cancelled by stale exclusion evidence.
  reconcile([task]);
  assert.equal(localTask().status, "cancelled");
  repository.saveSyncedFormResponsesBatch([reopened]);
  reconcile([task]);
  assert.equal(localTask().status, "open", "a second authoritative task pull restores a locally cancelled task once the status update exists");
  assert.deepEqual(JSON.parse(database.getFirstSync("select answers_json from form_responses where id=?", [excluded.id]).answers_json), originalAnswers);

  reset();
  const source = fs.readFileSync(new URL("../modules/sync/syncService.js", import.meta.url), "utf8");
  const pullSource = source.slice(source.indexOf("export async function pullSync("), source.indexOf("async function pullMembersForHouseholds(")).replace("export ", "");
  const meta = new Map([["device_id", "phone"], ["form_response_status_backfill_v1", "complete"]]);
  const calls = [];
  const dependencies = {
    authStore: { getToken: () => "test-token", getUser: () => ({ user_id: "worker", role: "field_worker" }) },
    getLastSyncAt: () => null, getLastFormResponseSyncAt: () => null, getAssignedLocalities: () => [], getMeta: key => meta.get(key),
    setMeta: (key, value) => meta.set(key, value), setLastSyncAt: value => meta.set("last_sync", value), setLastFormResponseSyncAt: value => meta.set("last_response_sync", value),
    API_BASE_URL: "https://example.invalid/api/v1", fetch: async () => ({ ok: true, json: async () => ({ data: { tasks: [task], form_responses: [reopened], sync_cursor: "2026-12-13T09:00:00.000Z" } }) }),
    shouldShowBatchProgress: () => false, emitProgress: () => {}, unwrapApiData: body => body.data, setClockMetadata: () => {},
    CHUNK_SIZE: 500, forEachChunk: async (rows, size, callback) => { for (let index = 0; index < rows.length; index += size) await callback(rows.slice(index, index + size)); },
    taskRepository: { ...repository, saveSyncedFormResponsesBatch: rows => { calls.push("responses"); return repository.saveSyncedFormResponsesBatch(rows); }, deduplicateLocalTasks: () => 0 },
    reconcilePulledTasks: rows => { calls.push("tasks"); return reconcile(rows); },
    countOpenPulledTasks, selectNextPullCursor, refreshProtocolForms: async () => ({ formsUpdated: 0 }), saveAssignedHouseholdIds: () => {},
  };
  dependencies.fetchSyncJson = (url, options) => fetchSyncJson(url, options, { fetchImpl: dependencies.fetch, retries: 0 });
  const pull = new Function(...Object.keys(dependencies), `return (${pullSource});`)(...Object.values(dependencies));
  const result = await pull();
  assert.deepEqual(calls, ["responses", "tasks"]);
  assert.equal(localTask().status, "open", "one new-app pull applies the status before exclusion guards inspect the new task");
  assert.equal(result.pulledFormResponses, 1); assert.equal(result.pulled, 1); assert.equal(meta.get("last_sync"), "2026-12-13T09:00:00.000Z");
  assert.deepEqual(JSON.parse(database.getFirstSync("select answers_json from form_responses where id=?", [excluded.id]).answers_json), originalAnswers);
  assert.equal(database.getFirstSync("select submitted_at from form_responses where id=?", [excluded.id]).submitted_at, excluded.submitted_at);
  reset();
  let page = 0;
  const splitPages = [
    { tasks: [task], form_responses: [], next_page_token: "second", sync_cursor: "2026-12-13T09:00:00.000Z" },
    { tasks: [], form_responses: [reopened], sync_cursor: "2026-12-13T09:00:00.000Z" },
  ];
  dependencies.fetch = async () => ({ ok: true, json: async () => ({ data: splitPages[page++] }) });
  const pagedPull = new Function(...Object.keys(dependencies), `return (${pullSource});`)(...Object.values(dependencies));
  await pagedPull();
  assert.equal(page, 2);
  const seen = [];
  let pages = [];
  dependencies.getLastSyncAt = () => meta.get("last_sync");
  dependencies.fetch = async url => {
    seen.push(new URL(url).searchParams.get("entity_snapshot"));
    const data = pages.shift();
    if (!data) throw new Error("interrupted page");
    return { ok: true, json: async () => ({ data }) };
  };
  const nativePull = new Function(...Object.keys(dependencies), `return (${pullSource});`)(...Object.values(dependencies));
  const finalPage = { sync_cursor: meta.get("last_sync"), entity_snapshot: "complete" };
  pages = [finalPage, { next_page_token: "second" }, finalPage];
  await nativePull({ nativeSnapshot: true });
  const delta = await nativePull({ nativeSnapshot: true });
  assert.equal(delta.pulledOpenTasks, undefined, "delta counts cannot describe all open tasks");
  assert.deepEqual(seen, ["initial", "complete", "complete"]);
  pages = [{ next_page_token: "interrupted" }];
  await assert.rejects(nativePull({ nativeSnapshot: true }));
  pages = [{ sync_cursor: finalPage.sync_cursor }, finalPage, finalPage];
  await nativePull({ nativeSnapshot: true });
  await nativePull({ nativeSnapshot: true });
  await nativePull({ nativeSnapshot: true, authoritativeHouseholdIds: ["forced"] });
  assert.deepEqual(seen.slice(-3), ["initial", "initial", "initial"], "recover fully after interruption, legacy API or conflict");
  assert.equal(localTask().status, "open", "status updates on later pages must also reopen the task within the same complete Sync");
  console.log("Household reopen Sync: actual pull response-before-task ordering, unchanged evidence, one-pull reopening and old-order second-pull recovery passed against isolated SQLite.");
} finally { sqlite.close(); }
