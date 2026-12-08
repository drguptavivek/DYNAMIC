import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
type Row = Record<string, any>;
const household = "2-11-0001-01", woman = `${household}-02`, otherWoman = `${household}-03`;

function fixture() {
  const tables = ["pregnancySurveillanceRecords", "eligibleWomen", "pregnancies", "followUpTasks", "questionnaireDrafts", "domainEvents"];
  const schema = Object.fromEntries(tables.map(name => [name, new Proxy({ name }, { get: (obj, key) => key === "name" ? obj.name : String(key) })]));
  const rows: Record<string, Row[]> = Object.fromEntries(tables.map(name => [name, []]));
  rows.eligibleWomen = [woman, otherWoman].map(woman_id => ({ woman_id, household_id: household, tracking_status: "active", current_eligibility_status: "eligible" }));
  rows.pregnancies = [{ pregnancy_id: "pregnancy", woman_id: woman, household_id: household, pregnancy_status: "active" }];
  const statuses = ["planned", "pending", "open", "due", "urgent", "overdue", "in_progress", "disabled", "completed", "completed_on_time", "completed_late", "cancelled", "missed", "closed", "superseded", "closed_final_reason"];
  rows.followUpTasks = statuses.map(status => ({ task_id: status, task_key: status, household_id: household, woman_id: woman, subject_id: woman, subject_type: "woman", child_id: null, task_type: "PSF", status, completed_at: null }));
  rows.followUpTasks.push(
    { ...rows.followUpTasks[0], task_id: "current" },
    { ...rows.followUpTasks[0], task_id: "legacy-woman", subject_type: null },
    { ...rows.followUpTasks[0], task_id: "pregnancy-only", task_type: "PFF", woman_id: null, subject_type: "pregnancy", subject_id: "pregnancy", pregnancy_id: "pregnancy" },
    { ...rows.followUpTasks[0], task_id: "other-woman", woman_id: otherWoman, subject_id: otherWoman },
    { ...rows.followUpTasks[0], task_id: "other-household", household_id: "2-12-0001-01" },
    { ...rows.followUpTasks[0], task_id: "child", task_type: "NFF", subject_type: "child", subject_id: "child", child_id: "child" },
    { ...rows.followUpTasks[0], task_id: "household", subject_type: "household", subject_id: household },
    { ...rows.followUpTasks[0], task_id: "completion-marker", completed_at: new Date() },
  );
  rows.questionnaireDrafts = rows.followUpTasks.map(task => ({ draft_id: `draft-${task.task_id}`, task_id: task.task_id, household_id: task.household_id, site_id: 2, draft_status: "active", submitted_form_response_id: null }));
  rows.questionnaireDrafts.push({ ...rows.questionnaireDrafts[0], draft_id: "submitted-draft", submitted_form_response_id: "saved-response" }, { ...rows.questionnaireDrafts[0], draft_id: "terminal-draft", draft_status: "submitted" });
  const eq = (key: string, value: unknown) => (row: Row) => row[key] === value;
  const and = (...conditions: any[]) => (row: Row) => conditions.filter(Boolean).every(condition => condition(row));
  const or = (...conditions: any[]) => (row: Row) => conditions.filter(Boolean).some(condition => condition(row));
  const inArray = (key: string, values: unknown[]) => (row: Row) => values.includes(row[key]);
  const db = {
    select() { return { from(table: Row) { return { where(predicate: (row: Row) => boolean) {
      const result = rows[table.name].filter(predicate);
      return Object.assign(Promise.resolve(result), { limit: (n: number) => Promise.resolve(result.slice(0, n)) });
    } }; } }; },
    update(table: Row) { return { set(values: Row) { return { where(predicate: (row: Row) => boolean) {
      const matches = rows[table.name].filter(predicate);
      matches.forEach(row => Object.assign(row, values));
      return Object.assign(Promise.resolve(matches), { returning: () => Promise.resolve(matches) });
    } }; } }; },
    delete(table: Row) { return { async where(predicate: (row: Row) => boolean) { rows[table.name] = rows[table.name].filter(row => !predicate(row)); } }; },
    insert(table: Row) { return { values(values: Row) {
      return { then(resolve: any, reject: any) { rows[table.name].push(values); return Promise.resolve().then(resolve, reject); },
        async onConflictDoUpdate() { rows[table.name].push(values); } };
    } }; },
  };
  let taskWrites = 0;
  const modules: Row = {
    "../db": { schema }, "../lib/dbContext": { getDb: () => db },
    "drizzle-orm": { eq, and, or, inArray, ne: (key: string, value: unknown) => (row: Row) => row[key] !== value, isNull: (key: string) => (row: Row) => row[key] == null, notInArray: (key: string, values: unknown[]) => (row: Row) => !values.includes(row[key]) },
    "crypto": { randomUUID: () => "event" }, "./taskWriter": { writeTasksFromDescriptors: async () => { taskWrites++; } },
    "@dynamic/event-core": { pregnancyDetected: { buildEvent: () => ({ event_id: "event", event_type: "pregnancy_detected" }), planWorkflow: () => [{ task_type: "PEF" }] } },
    "@dynamic/shared-domain": { buildDetectedPregnancyId: () => "detected-pregnancy", nextPregnancySequence: () => 1 },
    "../../../../shared/pregnancySurveillanceRules.cjs": require("../../../../shared/pregnancySurveillanceRules.cjs"),
  };
  const compiled = ts.transpileModule(readFileSync(new URL("./pregnancySurveillancePromotion.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Row = {};
  runInNewContext(compiled, { exports, require: (id: string) => { assert.ok(modules[id], id); return modules[id]; } });
  const response = { form_response_id: "response", household_id: household, subject_id: woman, site_id: 2, locality_code: "11", task_id: "current", created_at: new Date() };
  return { rows, taskWrites: () => taskWrites, promote: (answers: Row) => exports.promotePregnancySurveillance(response, answers) };
}

for (const [label, answers] of [
  ["outside area", { psf_same_address_status: 3 }],
  ...[3, 4, 5, 6].map(value => [`marital ${value}`, { psf_current_marital_status: value }]),
  ...[1, 2, 3].map(value => [`sterilization ${value}`, { psf_sterilization_status: value }]),
  ["hysterectomy", { psf_hysterectomy_status: 1 }],
  ["LMP hysterectomy", { psf_last_menstrual_period: 993 }],
  ["menopause", { psf_last_menstrual_period: 994 }],
] as [string, Row][]) test(`PSF ${label}: cancel woman's unfinished tasks and delete only their active drafts`, async () => {
  const { rows, promote, taskWrites } = fixture();
  const preservedIds = ["current", "other-woman", "other-household", "child", "household", "completion-marker", "completed", "completed_on_time", "completed_late", "cancelled", "missed", "closed", "superseded", "closed_final_reason"];
  const before = JSON.stringify(rows.followUpTasks.filter(task => preservedIds.includes(task.task_id)));
  await promote({ ...answers, psf_tracking_disposition: "active" });
  assert.equal(rows.eligibleWomen[0].tracking_status, "not_tracked");
  assert.equal(rows.eligibleWomen[1].tracking_status, "active");
  const cancelled = rows.followUpTasks.filter(task => !preservedIds.includes(task.task_id));
  assert.ok(cancelled.length > 1);
  assert.ok(cancelled.every(task => task.status === "cancelled" && task.closed_reason.startsWith("psf_tracking_stopped:")));
  assert.equal(JSON.stringify(rows.followUpTasks.filter(task => preservedIds.includes(task.task_id))), before);
  assert.ok(rows.questionnaireDrafts.every(draft => !cancelled.some(task => task.task_id === draft.task_id) || draft.submitted_form_response_id || draft.draft_status !== "active"));
  assert.ok(rows.questionnaireDrafts.some(draft => draft.draft_id === "draft-other-woman"));
  assert.equal(taskWrites(), 0);
});

test("conflicting pregnancy Yes plus hysterectomy/menopause is rejected before writes", async () => {
  for (const value of [993, 994]) {
    const { rows, promote } = fixture();
    const before = JSON.stringify(rows);
    await assert.rejects(promote({ psf_pregnant_now: 1, psf_last_menstrual_period: value }), /correct Q12 or Q13/);
    assert.equal(JSON.stringify(rows), before);
  }
});

test("ordinary non-pregnant PSF and forged stopped flag do not cancel tasks", async () => {
  const { rows, promote } = fixture();
  const before = JSON.stringify(rows.followUpTasks);
  await promote({ psf_pregnant_now: 2, psf_tracking_disposition: "stopped" });
  assert.equal(JSON.stringify(rows.followUpTasks), before);
  assert.equal(rows.pregnancySurveillanceRecords[0].tracking_disposition, "active");
});

test("valid pregnancy Yes still generates PEF", async () => {
  const { taskWrites, promote } = fixture();
  await promote({ psf_pregnant_now: 1, psf_last_menstrual_period: { mode: "relative", unit: "weeks", value: "08" } });
  assert.equal(taskWrites(), 1);
});
