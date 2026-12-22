import assert from "node:assert/strict";
// Exercise trusted inherited evidence through the actual offline SQLite context.
const { DatabaseSync } = await import("node:sqlite");
const { stubOfflineDatabase } = await import("./helpers/stubOfflineDatabase.mjs");
const inheritedSqlite = new DatabaseSync(":memory:");
const inheritedDb = { getFirstSync: (s,p=[]) => inheritedSqlite.prepare(s).get(...p),
  getAllSync: (s,p=[]) => inheritedSqlite.prepare(s).all(...p),
  runSync: (s,p=[]) => inheritedSqlite.prepare(s).run(...p) };
const nativeRequire = stubOfflineDatabase(inheritedDb, import.meta.url);
nativeRequire("../modules/tasks/taskSchema.js").initTaskDb();
const { createRequire } = await import("node:module");
globalThis.require = createRequire(new URL("../modules/questionnaires/questionnaireSubmissionRepository.js", import.meta.url));
const inheritedPregnancy = "1-01-2001-01-03-1";
const inheritedAnswers = { pef_pregnancy_id: inheritedPregnancy, pef_ultrasound_reports:
  { report_count: 1, reports: [{ ultrasound_date: "2026-12-20", images: [{ attachment_id: "pef-inherited" }] }] } };
inheritedDb.runSync("INSERT INTO form_responses(id,form_code,form_version,household_id,subject_id,answers_json,submitted_at,sync_status) VALUES(?,?,?,?,?,?,?,?)",
  ["pef-inherited-response", "PEF", "test", "1-01-2001-01", inheritedPregnancy, JSON.stringify(inheritedAnswers), "2026-12-20", "pending"]);

const fs = nativeRequire("node:fs");
const Module = nativeRequire("node:module");
const householdSchema = fs.readFileSync(new URL("../modules/households/householdRepository.js", import.meta.url), "utf8");
for (const table of ["households", "household_members"]) inheritedSqlite.exec(householdSchema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\);`))[0]);
const captureFilename = nativeRequire.resolve("../modules/questionnaires/formPostSubmitRepository.js");
const captureStub = new Module(captureFilename); captureStub.filename = captureFilename; captureStub.loaded = true;
captureStub.exports = { captureFormPostSubmitBefore: async () => null, captureFormPostSubmitAfter: async () => false };
nativeRequire.cache[captureFilename] = captureStub;
const filename = nativeRequire.resolve("../modules/questionnaires/questionnaireSubmissionRepository.js");
const compiled = nativeRequire("esbuild").transformSync(fs.readFileSync(filename, "utf8"), { format: "cjs", supported: { "dynamic-import": false } }).code;
const nativeSubmission = new Module(filename); nativeSubmission.filename = filename;
nativeSubmission.paths = Module._nodeModulePaths(new URL("../modules/questionnaires", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"));
nativeSubmission._compile(compiled, filename);
const { saveQuestionnaireSubmission } = nativeSubmission.exports;
for (const synced of [false, true]) {
  if (synced) {
    inheritedDb.runSync("UPDATE form_responses SET sync_status='synced' WHERE id='pef-inherited-response'");
    inheritedDb.runSync("INSERT INTO sync_meta(key,value) VALUES(?,?)", ["pef_ultrasound_context", JSON.stringify([
      { pregnancy_id: inheritedPregnancy, form_response_id: "pef-inherited-response", images: [{ attachment_id: "pef-inherited" }] }
    ])]);
  }
  const input = { formCode: "PFF", formVersion: "test", deviceId: "device-1", userId: "fieldworker-1",
    taskContext: { household_id: "1-01-2001-01", subject_type: "pregnancy", subject_id: inheritedPregnancy, woman_id: "1-01-2001-01-03" },
    payload: { pff_visit_date: "2026-12-20", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1, pff_pregnancy_id: inheritedPregnancy, pff_first_ultrasound_report: 1, pff_other_ultrasound_tests_since_first: 2 } };
  await assert.rejects(saveQuestionnaireSubmission({ ...input, payload: { ...input.payload, pff_other_ultrasound_tests_since_first: 1 } }), /report|image/i);
  await assert.rejects(saveQuestionnaireSubmission({ ...input, payload: { ...input.payload, pff_pregnancy_id: "other", pff_has_pef_images: true } }), /image/i);
  const saved = await saveQuestionnaireSubmission(input);
  assert.ok(inheritedDb.getFirstSync("SELECT id FROM form_responses WHERE id=?", [saved.id]), "Final save persists real SQLite evidence");
  assert.equal(saved.answers_json.pff_first_ultrasound_report, 1);
  assert.equal(saved.answers_json.pff_first_ultrasound_report_image, undefined);
  assert.equal(inheritedDb.getFirstSync("SELECT count(*) n FROM form_attachments WHERE form_code='PFF'").n, 0,
    "Inherited PEF images must not create PFF attachment duplicates");
}
console.log("PFF final save accepts trusted inherited PEF images before/after Sync and keeps additional-image requirements.");

delete globalThis.require;
inheritedSqlite.close();
