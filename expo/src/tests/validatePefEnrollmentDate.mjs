import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import form from "../data/forms/pregnancy_enrollment_form_v2026.08.25.json" with { type: "json" };
import { createSurveyModel } from "../polyfills/surveyCoreNative.js";
import { applyPefEnrollmentDate } from "../lib/pefPrefillHelpers.js";
import { prepareQuestionnaireSurveyJson, normalizeQuestionnaireSurveyData } from "../modules/questionnaires/questionnaireSurveyJsonTransforms.js";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";

const require = stubOfflineDatabase({ getFirstSync: () => null, getAllSync: () => [] }, import.meta.url);
const { mergePrefillIntoBlankValues } = require("../lib/prefillMapper.js");
const prepared = prepareQuestionnaireSurveyJson(form);
const openingDay = new Date(2026, 11, 13, 23, 55), nextDay = new Date(2026, 11, 14, 9, 0);
const model = () => createSurveyModel(prepared);
const dateQuestion = value => value.getQuestionByName("pef_enrollment_date");
const dateValue = value => value.getValue("pef_enrollment_date");

for (const source of ["BWQ", "PSF", "direct", "missing-roster"]) {
  const interview = model();
  interview.data = { pef_enrollment_date: "2026-01-01", pef_lmp_start: { mode: "date", date: "2026-01-01" }, source_task_anchor: "2026-01-01", source };
  applyPefEnrollmentDate(interview, { today: openingDay, initialize: true });
  assert.equal(dateValue(interview), "2026-12-13", `${source}: new enrollment uses interview day instead of any pregnancy/LMP/task anchor`);
  assert.equal(dateQuestion(interview).readOnly, true);
  interview.locale = "hi";
  applyPefEnrollmentDate(interview, { today: nextDay });
  assert.equal(dateValue(interview), "2026-12-13", "language changes/read-only reapplication do not restart the date");
  assert.deepEqual(interview.getValue("pef_lmp_start"), { mode: "date", date: "2026-01-01" });
}

for (const savedDate of ["2026-12-13", "2026-01-01", "2026-12-10"]) {
  const resumed = model();
  applyPefEnrollmentDate(resumed, { today: nextDay, initialize: true });
  const saved = { pef_enrollment_date: savedDate, pef_woman_name: "Saved woman", pef_current_address: "Unchanged draft work" };
  const restoredData = { ...resumed.data, ...saved };
  resumed.data = normalizeQuestionnaireSurveyData(form, mergePrefillIntoBlankValues(restoredData, resumed.data));
  applyPefEnrollmentDate(resumed);
  assert.equal(dateValue(resumed), savedDate, "later-day draft resume preserves original, legacy incorrect or admin-corrected dates");
  assert.equal(resumed.getValue("pef_current_address"), saved.pef_current_address); assert.equal(dateQuestion(resumed).readOnly, true);
}
{
  const legacyDraft = model(); applyPefEnrollmentDate(legacyDraft, { initialize: true, today: nextDay });
  const saved = { pef_woman_name: "Old draft without an enrollment date", pef_current_address: "Keep existing answers" };
  legacyDraft.data = normalizeQuestionnaireSurveyData(form, mergePrefillIntoBlankValues({ ...legacyDraft.data, ...saved }, legacyDraft.data));
  assert.equal(dateValue(legacyDraft), "2026-12-14", "a draft with no recorded enrollment date receives its current interview-day default");
  assert.equal(legacyDraft.getValue("pef_current_address"), saved.pef_current_address);
}
for (const savedDate of ["2026-01-01", undefined]) {
  const edit = model(); edit.data = savedDate ? { pef_enrollment_date: savedDate, pef_woman_name: "Submitted woman" } : { pef_woman_name: "Legacy submitted woman" };
  const original = structuredClone(edit.data);
  applyPefEnrollmentDate(edit, { initialize: false, today: nextDay });
  assert.deepEqual(edit.data, original, "post-submit edit never changes or fabricates an enrollment date"); assert.equal(dateQuestion(edit).readOnly, true);
}

const fresh = model();
assert.notEqual(dateQuestion(fresh).readOnly, true, "canonical/shared definition remains editable for portal corrections");
const dashboard = readFileSync(new URL("../modules/questionnaires/QuestionnaireDashboard.js", import.meta.url), "utf8");
assert.equal((dashboard.match(/applyPefEnrollmentDate\(model,/g) || []).length, 1, "first-entry initialization occurs once in model construction");
assert.match(dashboard, /applyPefEnrollmentDate\(model, \{ initialize: !isPostSubmitCorrection \}\)/);
assert.ok(dashboard.indexOf("applyPefEnrollmentDate(model,") > dashboard.indexOf("correctionContext.answers || {}"), "submitted source loads before initialization is disabled");
assert.match(dashboard, /const restoredData = \{[\s\S]*?\.\.\.\(survey\.data \|\| \{\}\),[\s\S]*?\.\.\.\(draft\.json_payload \|\| \{\}\),/);
console.log("PEF enrollment date: local first-entry date, field-only read-only control, source-anchor independence, later-day/language stability, saved/admin-corrected drafts and immutable post-submit dates passed.");
