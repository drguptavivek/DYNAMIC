import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
import { createBhqPostSubmitRepository } from "../modules/questionnaires/bhqPostSubmitRepository.js";

const householdSchema = fs.readFileSync(new URL("../modules/households/householdRepository.js", import.meta.url), "utf8");
const submittedAt = "2026-12-02T10:00:00.000Z";
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  const db = {
    runSync(sql, params = []) { return sqlite.prepare(sql).run(...params.map(value => value ?? null)); },
    getAllSync(sql, params = []) { return sqlite.prepare(sql).all(...params); },
    getFirstSync(sql, params = []) { return sqlite.prepare(sql).get(...params) || null; },
  };
  for (const table of ["households", "household_members"]) {
    sqlite.exec(householdSchema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\);`))[0]);
  }
  const require = stubOfflineDatabase(db, import.meta.url);
  delete require.cache[require.resolve("../modules/tasks/taskSchema.js")];
  const { getDb } = require("../modules/tasks/taskSchema.js");
  assert.equal(getDb(), db, "Use the actual native task schema and getDb path");
  assert.equal(db.getAllSync("PRAGMA table_info(follow_up_tasks)").some(column => column.name === "completed_at"), false);
  const original = { description: "original" };
  const run = (sql, params) => db.runSync(sql, params);
  run("INSERT INTO follow_up_tasks (id,household_id,subject_type,subject_id,task_type,status) VALUES ('baseline','2-39-0002-01','household','2-39-0002-01','HHQ','completed')");
  run("INSERT INTO form_responses (id,form_code,household_id,site_id,locality_code,task_id,subject_type,subject_id,user_id,submitted_at,answers_json,sync_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    ["bhq-1", "HHQ", "2-39-0002-01", 2, "39", "baseline", "household", "2-39-0002-01", "worker", submittedAt, JSON.stringify(original), "pending"]);
  run("INSERT INTO households (household_id,site_id,locality_code,address) VALUES (?,?,?,?)", ["2-39-0002-01", 2, "39", "original"]);
  run("INSERT INTO households (household_id,site_id,locality_code,address) VALUES (?,?,?,?)", ["other", 2, "39", "untouched"]);
  run("INSERT INTO domain_events_outbox (id,event_type,payload,sync_status) VALUES (?,?,?,?)", ["local-hhq-baseline:2-39-0002-01:bhq-1", "HouseholdBaselineRecorded", "original event", "pending"]);
  const task = { id: "old-wq", task_key: "old-key", household_id: "2-39-0002-01", subject_type: "person", subject_id: "old-woman", woman_id: "old-woman",
    task_type: "WQ", subject_name: "Original woman", status: "open", source_form_response_id: "bhq-1" };
  function writeTask(row) {
    const fields = Object.keys(row);
    run(`INSERT INTO follow_up_tasks (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`, Object.values(row));
  }
  writeTask(task);
  writeTask({ ...task, id: "hrf", task_key: "hrf-key", task_type: "HRF", status: "completed" });
  run("INSERT INTO eligible_women (woman_id,household_member_id,household_id,current_eligibility_status) VALUES (?,?,?,?)", ["old-woman", "old-woman", task.household_id, "eligible"]);
  let eligible = true;
  let owner = "worker";
  let throwWriter = false;
  const newTask = { ...task, id: "new-wq", task_key: "new-key", woman_id: "new-woman", subject_id: "new-woman" };
  const payload = { description: "corrected" };
  let projectionBuilder;
  const repo = createBhqPostSubmitRepository({ db, activeUserId: () => owner,
    now: () => Date.parse(submittedAt) + 30000,
    getEligibility: async () => ({ eligible, expiresAt: Date.parse(submittedAt) + 600000 }),
    buildProjection: projectionBuilder = async (response) => {
      const desiredTask = response.answers_json.description === "restore original" ? task : newTask;
      return ({
      record: { household_id: response.household_id, site_id: 2, locality_code: "39", address: response.answers_json.description,
        members: [{ individual_id: desiredTask.woman_id, household_id: response.household_id, line_number: 1, member_name: "Corrected woman", sex: 2, age_years: 20, woman_questionnaire_eligible: true }] },
      tasks: [{ ...desiredTask, subject_name: "Corrected woman" }, { ...task, id: "hrf", task_key: "hrf-key", task_type: "HRF", subject_name: "Changed household label" }],
      eligibleWomen: [{ woman_id: desiredTask.woman_id, household_member_id: desiredTask.woman_id, household_id: response.household_id }],
      event: { event_id: "local-hhq-baseline:2-39-0002-01:bhq-1", answers_json: response.answers_json },
    }); },
    saveTask: (row) => { if (throwWriter) throw new Error("write failed"); writeTask(row); },
    saveEligibleWoman: (row) => run("INSERT INTO eligible_women (woman_id,household_member_id,household_id) VALUES (?,?,?)", [row.woman_id, row.household_member_id, row.household_id]),
  });
  const input = { responseId: "bhq-1", payload, userId: "worker" };
  return { sqlite, db, repo, input, original, run, require, projectionBuilder, setEligible(value) { eligible = value; }, setOwner(value) { owner = value; }, failWriter(value = true) { throwWriter = value; } };
}
{
  const f = fixture();
  const preview = await f.repo.preview(f.input);
  assert.equal(preview.canApply, true);
  assert.equal(preview.tasksToCreate.length, 1);
  assert.equal(preview.tasksToWithdraw.length, 1);
  await f.repo.preview(f.input);
  assert.equal(f.db.getFirstSync("SELECT name FROM sqlite_master WHERE name='bhq_response_revisions'"), null, "Preview never consumes editing");
  const attempts = await Promise.allSettled([f.repo.save({ ...f.input, previewToken: preview.previewToken }), f.repo.save({ ...f.input, previewToken: preview.previewToken })]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1, "Only one competing BHQ save may commit");
  assert.match(attempts.find(result => result.status === "rejected").reason.message, /already been edited/);
  const result = attempts.find(result => result.status === "fulfilled").value;
  assert.equal(result.response.id, "bhq-1");
  const saved = f.db.getFirstSync("SELECT * FROM form_responses WHERE id='bhq-1'");
  assert.equal(saved.submitted_at, submittedAt);
  assert.deepEqual(JSON.parse(saved.answers_json), f.input.payload);
  const audit = f.db.getFirstSync("SELECT * FROM bhq_response_revisions");
  assert.deepEqual(JSON.parse(audit.original_response_json).answers_json, f.original);
  assert.equal(JSON.parse(audit.original_event_json).payload, "original event");
  assert.deepEqual(JSON.parse(f.db.getFirstSync("SELECT payload FROM domain_events_outbox").payload).answers_json, f.input.payload);
  assert.equal(f.db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='old-wq'").status, "cancelled");
  assert.equal(f.db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='hrf'").status, "completed");
  assert.equal(f.db.getFirstSync("SELECT address FROM households WHERE household_id='other'").address, "untouched");
  assert.equal(Number(f.db.getFirstSync("SELECT sex FROM household_members WHERE individual_id='new-woman'").sex), 2);
  assert.equal(f.db.getFirstSync("SELECT current_eligibility_status FROM eligible_women WHERE woman_id='old-woman'").current_eligibility_status, "ineligible");
  const restoreInput = { ...f.input, payload: { description: "restore original" } };
  await assert.rejects(f.repo.preview(restoreInput), /already been edited/);
  await assert.rejects(f.repo.save({ ...f.input, previewToken: preview.previewToken }), /already been edited/);
  const reopened = createBhqPostSubmitRepository({ db: f.db, activeUserId: () => "worker" });
  await assert.rejects(reopened.preview(f.input), /already been edited/, "Saved revision survives repository recreation");
  assert.equal(f.db.getFirstSync("SELECT COUNT(*) AS count FROM bhq_response_revisions").count, 1);
  assert.equal(f.db.getFirstSync("SELECT submitted_at FROM form_responses WHERE id='bhq-1'").submitted_at, submittedAt);
  assert.equal(f.db.getFirstSync("SELECT subject_name FROM follow_up_tasks WHERE id='hrf'").subject_name, "Original woman");
  f.sqlite.close();
}
{
  const f = fixture();
  const input = { ...f.input, payload: { description: "restore original" } };
  const preview = await f.repo.preview(input);
  assert.equal(preview.tasksToCreate.length, 0);
  assert.equal(preview.tasksToWithdraw.length, 0);
  await f.repo.save({ ...input, previewToken: preview.previewToken });
  assert.equal(f.db.getFirstSync("SELECT subject_name FROM follow_up_tasks WHERE id='old-wq'").subject_name, "Corrected woman");
  assert.equal(f.db.getFirstSync("SELECT subject_name FROM follow_up_tasks WHERE id='hrf'").subject_name, "Original woman");
  f.sqlite.close();
}
for (const change of [
  f => f.setEligible(false),
  f => f.setOwner("other"),
  f => f.run("UPDATE form_responses SET sync_status='synced' WHERE id='bhq-1'"),
  f => f.run("UPDATE domain_events_outbox SET sync_status='synced'"),
  f => f.run("INSERT INTO questionnaire_drafts (draft_id,draft_key,household_id,form_code,draft_status,json_payload,completion_state,created_at,updated_at) VALUES ('started','started','2-39-0002-01','WQ','active','{}','{}','now','now')"),
]) {
  const f = fixture();
  const preview = await f.repo.preview(f.input);
  change(f);
  await assert.rejects(f.repo.save({ ...f.input, previewToken: preview.previewToken }));
  assert.deepEqual(JSON.parse(f.db.getFirstSync("SELECT answers_json FROM form_responses WHERE id='bhq-1'").answers_json), f.original);
  f.sqlite.close();
}
{
  const f = fixture();
  const preview = await f.repo.preview(f.input);
  f.failWriter();
  await assert.rejects(f.repo.save({ ...f.input, previewToken: preview.previewToken }), /write failed/);
  assert.deepEqual(JSON.parse(f.db.getFirstSync("SELECT answers_json FROM form_responses WHERE id='bhq-1'").answers_json), f.original);
  assert.equal(f.db.getFirstSync("SELECT payload FROM domain_events_outbox").payload, "original event");
  assert.equal(f.db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='old-wq'").status, "open");
  assert.equal(f.db.getFirstSync("SELECT name FROM sqlite_master WHERE name='bhq_response_revisions'"), null);
  f.failWriter(false);
  await f.repo.save({ ...f.input, previewToken: preview.previewToken });
  assert.equal(f.db.getFirstSync("SELECT COUNT(*) AS count FROM bhq_response_revisions").count, 1, "A failed save leaves the single successful edit available");
  await assert.rejects(f.repo.preview(f.input), /already been edited/);
  f.sqlite.close();
}
{
  const f = fixture();
  const Module = f.require("module");
  for (const [path, exports] of [
    ["../modules/auth/authStore.js", { getUser: () => ({ id: "worker" }) }],
    ["../modules/questionnaires/questionnaireSubmissionRepository.js", { buildBhqEditProjection: f.projectionBuilder }],
    ["../modules/questionnaires/bhqEditWindow.js", { getBhqEditWindowEligibility: async () => ({ eligible: true, expiresAt: Date.now() + 600000 }) }],
  ]) {
    const filename = f.require.resolve(path);
    const fake = new Module(filename);
    fake.filename = filename;
    fake.loaded = true;
    fake.exports = exports;
    f.require.cache[filename] = fake;
  }
  // Lower lazy imports to require so the native bridge stubs cover the public entry as on Metro.
  const filename = f.require.resolve("../modules/questionnaires/bhqPostSubmitRepository.js");
  const compiled = f.require("esbuild").transformSync(fs.readFileSync(filename, "utf8"),
    { format: "cjs", supported: { "dynamic-import": false } }).code;
  const nativeRepository = new Module(filename);
  nativeRepository.filename = filename;
  nativeRepository.paths = Module._nodeModulePaths(path.dirname(filename));
  nativeRepository._compile(compiled, filename);
  const publicRepository = nativeRepository.exports;
  const preview = await publicRepository.previewBhqPostSubmitCorrection(f.input);
  await publicRepository.saveBhqPostSubmitCorrection({ ...f.input, previewToken: preview.previewToken });
  assert.equal(f.db.getFirstSync("SELECT status FROM follow_up_tasks WHERE id='new-wq'").status, "open",
    "Default public entry uses real getDb/saveTask on the native schema");
  assert.equal(f.db.getFirstSync("SELECT household_member_id FROM eligible_women WHERE woman_id='new-woman'").household_member_id, "new-woman");
  f.sqlite.close();
}
console.log("BHQ correction SQLite checks passed: real native schema/public repository, atomic revision/event/projection/task changes, single successful edit, failed-save retry, labels, stale preview, ownership, expiry and rollback.");
