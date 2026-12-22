import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

type Row = Record<string, any>;
function fixture() {
  const names = ["domainEvents", "pregnancies", "adminCorrectionEvents", "formResponses", "followUpTasks", "households"];
  const schema = Object.fromEntries(names.map(name => [name, new Proxy({ name }, { get: (obj, key) => key === "name" ? obj.name : String(key) })]));
  const rows: Record<string, Row[]> = Object.fromEntries(names.map(name => [name, []]));
  rows.pregnancies = [{ pregnancy_id: "preg", woman_id: "woman", household_member_id: "member", household_id: "house", site_id: 2, locality_code: "11", pregnancy_status: "active", enrollment_date: "2026-01-01" }];
  rows.formResponses = [{ form_response_id: "pef", form_code: "PEF", subject_type: "pregnancy", subject_id: "preg", household_id: "house", site_id: 2, locality_code: "11", response_status: "primary", answers_json: {} }];
  rows.domainEvents = [{ event_id: "enrolled", event_type: "pregnancy_enrolled", subject_type: "pregnancy", subject_id: "preg", form_response_id: "pef", apply_status: "applied", event_datetime: new Date("2026-01-01") }];
  const eq = (key: string, value: unknown) => (row: Row) => row[key] === value;
  const and = (...predicates: any[]) => (row: Row) => predicates.filter(Boolean).every(predicate => predicate(row));
  const inArray = (key: string, values: unknown[]) => (row: Row) => values.includes(row[key]);
  let projection: Row | null = { pregnancy_id: "preg", enrollment_date: "2026-01-01", pregnancy_status: "enrolled", source_event_id: "enrolled" };
  let terminated = false, writes = 0;
  const db = {
    select() { return { from(table: Row) { return { where(predicate: any) {
      const result = rows[table.name].filter(predicate);
      return Object.assign(Promise.resolve(result), { limit: (count: number) => Promise.resolve(result.slice(0, count)) });
    } }; } }; },
    update(table: Row) { assert.ok(["pregnancies", "households"].includes(table.name)); return { set(values: Row) { return { async where(predicate: any) {
      writes++; rows[table.name].filter(predicate).forEach(row => Object.assign(row, values));
    } }; } }; },
  };
  const modules: Row = {
    "drizzle-orm": { eq, and, inArray }, "../db": { schema }, "../lib/dbContext": { getDb: () => db },
    "@dynamic/shared-domain": { buildDetectedPregnancyId: (woman: string, response: string) => `${woman}:${response}` },
    "@dynamic/event-core": { promoteFormSubmission: () => ({ event: {} }), reducePregnancyProjectionEvents: () => projection,
      reduceHouseholdProjectionEvents: () => ({ household_id: "house", site_id: 2, locality_code: "11", enrollment_status: "enrolled", source_response_id: "pef" }) },
    "./taskWriter": { isWomanTerminated: async () => terminated },
    "./householdReopenEvidence": { householdReopenEvidence: async () => null },
    "./effectiveFormAnswers": { getEffectiveFormAnswers: async (source: Row) => source.answers_json },
    "./effectiveBhqAnswers": { getEffectiveBhqAnswers: async (source: Row) => source.answers_json },
    "./promotionEventBridge": { toHhqProjectionEvent: () => ({}) },
    "../../../../shared/householdDwellingOutcome.cjs": { getHhqDwellingExclusion: () => null },
  };
  const compiled = ts.transpileModule(readFileSync(new URL("./projectionReplay.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Row = {};
  runInNewContext(compiled, { exports, require: (id: string) => { assert.ok(modules[id], id); return modules[id]; } });
  function correction(field: string, value: unknown, extras: Row = {}) {
    rows.adminCorrectionEvents.push({ correction_event_id: `c${rows.adminCorrectionEvents.length}`, subject_type: "pregnancy", subject_id: "preg", site_id: 2,
      field_name: field, new_value: JSON.stringify(value), reason_code: "clinical_form_correction", source_reference: "form_responses:pef", corrected_at: new Date("2026-02-01"), ...extras });
  }
  return { rows, correction, rebuild: (id = "preg") => exports.rebuildPregnancyProjection(id), rebuildHousehold: () => exports.rebuildHhqHouseholdProjection("house"), writes: () => writes,
    projection: (value: Row | null) => { projection = value; }, terminated: () => { terminated = true; } };
}

test("pregnancy replay preserves typed corrected enrollment after canonical reduction and is idempotent", async () => {
  const f = fixture(); f.correction("enrollment_date", "2026-02-01");
  const immutable = JSON.stringify(f.rows.formResponses);
  await f.rebuild(); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-02-01");
  assert.equal(f.rows.pregnancies[0].source_event_id, "enrolled");
  assert.equal(JSON.stringify(f.rows.formResponses), immutable);
});

for (const kind of ["PFF", "POF"]) test(`later accepted ${kind} closure wins over historical enrollment correction`, async () => {
  const f = fixture(); f.correction("enrollment_date", "2026-02-01"); f.correction("pregnancy_status", "enrolled");
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "later", form_code: kind,
    answers_json: kind === "PFF" ? { pff_pregnancy_status: 3, pff_visit_date: "2026-03-01" } : { pof_delivery_date: "2026-03-01" } });
  f.rows.domainEvents.push({ ...f.rows.domainEvents[0], event_id: "later", form_response_id: "later",
    event_type: kind === "PFF" ? "pregnancy_followup_completed" : "pregnancy_outcome_recorded",
    event_datetime: new Date("2026-01-20"), created_at: new Date("2026-03-01") });
  await f.rebuild(); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].pregnancy_status, "closed");
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-02-01");
  if (kind === "POF") assert.equal(f.rows.pregnancies[0].outcome_recorded_date, "2026-03-01");
});

test("later accepted outcome reporting supersedes an older corrected outcome-date clear", async () => {
  const f = fixture(); f.rows.formResponses[0].form_code = "PFF";
  f.correction("outcome_recorded_date", null);
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "later", answers_json: { pff_pregnancy_status: 2, pff_visit_date: "2026-03-01" } });
  f.rows.domainEvents.push({ ...f.rows.domainEvents[0], event_id: "later", form_response_id: "later", event_type: "pregnancy_followup_completed", created_at: new Date("2026-03-01") });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].outcome_recorded_date, "2026-03-01");
  f.correction("outcome_recorded_date", null, { corrected_at: new Date("2026-04-01") });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].outcome_recorded_date, null, "newer reviewed correction still takes precedence");
});

test("later accepted PEF supersedes old enrollment correction but not a newer reviewed correction", async () => {
  const f = fixture(); f.correction("enrollment_date", "2026-02-01");
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "later-pef", answers_json: { pef_enrollment_date: "2026-03-01" } });
  f.rows.domainEvents.push({ ...f.rows.domainEvents[0], event_id: "later-pef", form_response_id: "later-pef", created_at: new Date("2026-03-01") });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-03-01");
  f.correction("enrollment_date", "2026-03-02", { source_reference: "form_responses:later-pef", corrected_at: new Date("2026-04-01") });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-03-02");
});

for (const answers of [{ hhq_consent_study_provide_pis_explain_study_adult_member: 2, hhq_result_interview: 6 },
  { hhq_consent_study_provide_pis_explain_study_adult_member: 1, hhq_result_interview: 6 }]) test("BHQ refusal replay preserves excluded household despite enrolled canonical projection", async () => {
  const f = fixture(); f.rows.formResponses[0].answers_json = answers;
  f.rows.domainEvents = [{ ...f.rows.domainEvents[0], household_id: "house", event_type: "household_baseline_confirmed" }];
  f.rows.households = [{ household_id: "house", consent_status: "Yes", baseline_enrollment_status: "enrolled" }];
  await f.rebuildHousehold();
  assert.equal(f.rows.households[0].baseline_enrollment_status, "not_enrolled");
  assert.equal(f.rows.households[0].cohort_status, "excluded");
  assert.equal(f.rows.households[0].closed_reason, "consent_refused");
  assert.equal(f.rows.households[0].consent_status, "No");
});

test("BHQ replay does not clear an independent household closure", async () => {
  const f = fixture(); f.rows.formResponses[0].answers_json = { hhq_consent_study_provide_pis_explain_study_adult_member: 1, hhq_result_interview: 1 };
  f.rows.domainEvents = [{ ...f.rows.domainEvents[0], household_id: "house", event_type: "household_baseline_confirmed" }];
  f.rows.households = [{ household_id: "house", cohort_status: "excluded", closed_reason: "independent_review" }];
  await f.rebuildHousehold(); assert.equal(f.rows.households[0].closed_reason, "independent_review");
  assert.equal(f.rows.households[0].cohort_status, "excluded");
});

test("valid PFF correction applies with no canonical projection and preserves null clears", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  f.rows.formResponses[0].form_code = "PFF";
  f.correction("pregnancy_status", "closed"); f.correction("outcome_recorded_date", null);
  await f.rebuild();
  assert.equal(f.rows.pregnancies[0].pregnancy_status, "closed");
  assert.equal(f.rows.pregnancies[0].outcome_recorded_date, null);
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-01-01");
});

test("corrections replay chronologically and cannot override terminal woman protection", async () => {
  const f = fixture();
  f.correction("enrollment_date", "2026-03-01", { corrected_at: new Date("2026-03-01") });
  f.correction("enrollment_date", "2026-02-01");
  f.correction("pregnancy_status", "enrolled"); f.terminated(); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-03-01");
  assert.equal(f.rows.pregnancies[0].pregnancy_status, "closed");
});

for (const [name, change] of Object.entries({
  site: { site_id: 3 }, village: { locality_code: "12" }, household: { household_id: "other" },
  duplicate: { response_status: "duplicate" }, form: { form_code: "HHQ" },
  pregnancy: { subject_id: "other" }, explicitPregnancy: { answers_json: { pef_pregnancy_id: "other" } },
})) test(`replay rejects ${name} source mismatch`, async () => {
  const f = fixture(); f.projection(null); Object.assign(f.rows.formResponses[0], change);
  f.correction("enrollment_date", "2026-02-01"); await f.rebuild();
  assert.equal(f.writes(), 0);
});

test("malformed/unknown correction fields and invalid dates cannot alter projections", async () => {
  const f = fixture(); f.projection(null);
  f.correction("household_id", "other"); f.correction("enrollment_date", "2026-02-30");
  f.correction("pregnancy_status", "anything"); f.correction("detected_date", "2026-02-01", { new_value: "{" });
  f.correction("outcome_recorded_date", "2026-02-01", { source_reference: "other:pef" });
  await f.rebuild(); assert.equal(f.writes(), 0);
});

test("normal replay without correction evidence retains canonical behavior", async () => {
  const f = fixture(); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].pregnancy_status, "enrolled");
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-01-01");
});

test("correction-created BWQ pregnancy replays detection without enrollment evidence", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  f.rows.pregnancies[0].pregnancy_id = "woman:pef";
  Object.assign(f.rows.formResponses[0], { form_code: "WQ", subject_type: "woman", subject_id: "woman" });
  f.correction("detected_date", "2026-02-01", { subject_id: "woman:pef" });
  f.correction("pregnancy_status", "active", { subject_id: "woman:pef" });
  f.correction("enrollment_date", "2026-03-01", { subject_id: "woman:pef" });
  const pregnancy = f.rows.pregnancies[0];
  await f.rebuild("woman:pef");
  assert.equal(pregnancy.detected_date, "2026-02-01");
  assert.equal(pregnancy.pregnancy_status, "active");
  assert.equal(pregnancy.enrollment_date, "2026-01-01", "BWQ cannot rewrite enrollment state");
});

test("member-subject legacy PEF needs exact pregnancy event or scoped linked task", async () => {
  const f = fixture(); f.rows.formResponses[0].subject_type = "woman"; f.rows.formResponses[0].subject_id = "woman";
  f.correction("enrollment_date", "2026-02-01"); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-02-01");
  f.rows.domainEvents = []; f.projection(null); f.rows.formResponses[0].task_id = "task";
  f.rows.followUpTasks = [{ task_id: "task", pregnancy_id: "preg", site_id: 2, locality_code: "11", household_id: "house" }];
  f.correction("enrollment_date", "2026-04-01", { corrected_at: new Date("2026-04-01") }); await f.rebuild();
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-04-01");
});

for (const form of ["PSF", "POF", "UF"]) test(`${form} typed pregnancy corrections replay only their permitted projection fields`, async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  f.rows.formResponses[0].form_code = form;
  const field = form === "PSF" ? "detected_date" : form === "POF" ? "outcome_recorded_date" : "edd_date";
  f.correction(field, "2026-05-01");
  f.correction("enrollment_date", "2026-06-01");
  if (form !== "UF") f.correction("pregnancy_status", form === "POF" ? "closed" : "active");
  else f.correction("pregnancy_status", "closed");
  const originalAnswers = JSON.stringify(f.rows.formResponses[0].answers_json);
  await f.rebuild(); await f.rebuild();
  assert.equal(f.rows.pregnancies[0][field], "2026-05-01");
  assert.equal(f.rows.pregnancies[0].enrollment_date, "2026-01-01");
  assert.equal(f.rows.pregnancies[0].pregnancy_status, form === "POF" ? "closed" : "active");
  assert.equal(JSON.stringify(f.rows.formResponses[0].answers_json), originalAnswers);
});

test("PSF correction-created pregnancy accepts exact deterministic woman/source lineage without enrollment event", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  Object.assign(f.rows.pregnancies[0], { pregnancy_id: "woman:pef" });
  Object.assign(f.rows.formResponses[0], { form_code: "PSF", subject_type: "woman", subject_id: "woman" });
  f.correction("detected_date", "2026-05-01", { subject_id: "woman:pef" });
  f.correction("pregnancy_status", "active", { subject_id: "woman:pef" });
  await f.rebuild("woman:pef"); assert.equal(f.rows.pregnancies[0].detected_date, "2026-05-01");
});

for (const form of ["PSF", "POF", "UF"]) test(`${form} explicit wrong pregnancy cannot bypass direct subject or linked-task lineage`, async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  Object.assign(f.rows.formResponses[0], { form_code: form, answers_json: { [`${form.toLowerCase()}_pregnancy_id`]: "another" } });
  f.correction(form === "UF" ? "edd_date" : form === "PSF" ? "detected_date" : "outcome_recorded_date", "2026-05-01");
  await f.rebuild(); assert.equal(f.writes(), 0);
});

test("UF EDD corrections reject malformed dates and support an audited null clear", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  f.rows.formResponses[0].form_code = "UF";
  f.rows.pregnancies[0].edd_date = "2026-08-01";
  f.correction("edd_date", "2026-02-30"); await f.rebuild(); assert.equal(f.writes(), 0);
  f.correction("edd_date", null); await f.rebuild(); assert.equal(f.rows.pregnancies[0].edd_date, null);
});

test("a later accepted same-pregnancy ultrasound supersedes historical EDD correction without a domain event", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  Object.assign(f.rows.formResponses[0], { form_code: "UF", created_at: new Date("2026-01-01") });
  f.correction("edd_date", "2026-08-01");
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "later-uf", created_at: new Date("2026-03-01"), answers_json: { uf_edd_by_ultrasound: "2026-09-01", uf_edd: "2026-10-01" } });
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "other-uf", created_at: new Date("2026-04-01"), answers_json: { uf_pregnancy_id: "other", uf_edd_by_ultrasound: "2026-12-01" } });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].edd_date, "2026-09-01");
  f.correction("edd_date", "2026-09-02", { corrected_at: new Date("2026-05-01"), source_reference: "form_responses:later-uf" });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].edd_date, "2026-09-02");
});

test("UF replay supports legacy EDD only when the current questionnaire field is absent", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  Object.assign(f.rows.formResponses[0], { form_code: "UF", created_at: new Date("2026-01-01") });
  f.correction("edd_date", "2026-08-01");
  const later = { ...f.rows.formResponses[0], form_response_id: "later-uf", created_at: new Date("2026-03-01"), answers_json: { uf_edd: "2026-09-01" } as Row };
  f.rows.formResponses.push(later); await f.rebuild(); assert.equal(f.rows.pregnancies[0].edd_date, "2026-09-01");
  later.answers_json.uf_edd_by_ultrasound = ""; await f.rebuild();
  assert.equal(f.rows.pregnancies[0].edd_date, "2026-08-01", "an explicitly empty current answer never restores a stale legacy EDD");
});


test("upload-only UUF with old clinical draft fields never changes EDD during replay", async () => {
  const f = fixture(); f.projection(null); f.rows.domainEvents = [];
  Object.assign(f.rows.formResponses[0], { form_code: "UF", created_at: new Date("2026-01-01") });
  f.correction("edd_date", "2026-08-01");
  f.rows.formResponses.push({ ...f.rows.formResponses[0], form_response_id: "upload-only-uf", created_at: new Date("2026-03-01"),
    answers_json: { uf_ultrasound_reports: { report_count: 1, reports: [] }, uf_edd_by_ultrasound: "2026-12-01" } });
  await f.rebuild(); assert.equal(f.rows.pregnancies[0].edd_date, "2026-08-01");
});
