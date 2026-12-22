import { restorePregnancySurveillanceAfterNeverPregnantPff } from "./pregnancyEnrollmentPromotion";
import { wqCompleted } from "@dynamic/event-core";
import { runWithDb } from "../lib/dbContext";
import { schema, db } from "../db";
import type { TaskDescriptor } from "@dynamic/shared-workflow";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGeneratedTaskKey, withGeneratedTaskKeys, writeTasksFromDescriptors, resolveTaskWomanId } from "./taskWriter";

test("client task keys must exactly match the server workflow for one form", async () => {
  await withGeneratedTaskKeys(["a", "b"], async () => {
    checkGeneratedTaskKey("b");
    checkGeneratedTaskKey("a");
  });
  await withGeneratedTaskKeys([], async () => {});
  await assert.rejects(
    withGeneratedTaskKeys(["a"], async () => checkGeneratedTaskKey("b")),
    /do not match/,
  );
  await assert.rejects(withGeneratedTaskKeys(["a"], async () => {}), /do not match/);
  await assert.rejects(withGeneratedTaskKeys(["a", "a"], async () => {}), /Invalid/);
  await assert.rejects(withGeneratedTaskKeys(null, async () => {}), /Invalid/);
  await Promise.all([
    withGeneratedTaskKeys(["a"], async () => {
      await Promise.resolve();
      checkGeneratedTaskKey("a");
    }),
    withGeneratedTaskKeys(["b"], async () => {
      await Promise.resolve();
      checkGeneratedTaskKey("b");
    }),
  ]);
});

test("legacy PEF obsolete UF key is ignored while PFF keys remain exact",async()=>{
 const pff="h|pregnancy|p|PFF|PFF-M1|2026-12-23|v1",uf="h|pregnancy|p|UF|UF-pregnancy-enrolled|2026-11-23|v1";
 await withGeneratedTaskKeys([pff,uf],async()=>checkGeneratedTaskKey(pff),"PEF");
 await withGeneratedTaskKeys([uf],async()=>{},"PEF",async key=>key===uf);
 await assert.rejects(withGeneratedTaskKeys([uf],async()=>{},"PEF",async()=>false),/do not match/);
 await assert.rejects(withGeneratedTaskKeys([pff,uf],async()=>{},"PEF"),/do not match/);
 await assert.rejects(withGeneratedTaskKeys([pff,uf.replace("pregnancy|p","pregnancy|other")],async()=>checkGeneratedTaskKey(pff),"PEF"),/do not match/);
 await assert.rejects(withGeneratedTaskKeys([pff,uf],async()=>checkGeneratedTaskKey(pff),"PFF"),/do not match/);
});

test("old BWQ age45 mapping PSF plan can retire without weakening any other woman's keys",async()=>{
 const input={event_id:"old-wq",site_id:1,locality_code:"01",household_id:"1-01-0001-01",woman_id:"1-01-0001-01-02",wq_pregnant:false,completed_date:"2026-01-01",recorded_at:"2026-01-01T00:00:00Z"};
 // The old WQ adapter omitted age; the unchanged legacy generator therefore emits PSF.
 const oldKeys=wqCompleted.planWorkflow({event:wqCompleted.buildEvent(input)}).map(t=>t.task_key);
 assert.ok(oldKeys.length);assert.ok(oldKeys.every(k=>k.includes("|PSF|")));
 const current=wqCompleted.planWorkflow({event:wqCompleted.buildEvent({...input,age_years:45})});assert.equal(current.length,0);
 const allowed=async(key:string)=>{const p=key.split("|");return p[0]===input.household_id&&p[2]===input.woman_id;};
 for(const parent of ["WQ","PEF","PFF"])await withGeneratedTaskKeys(oldKeys,async()=>{},parent,undefined,allowed);
 await assert.rejects(withGeneratedTaskKeys(oldKeys,async()=>{},"WQ",undefined,async()=>false),/do not match/);
 await assert.rejects(withGeneratedTaskKeys([...oldKeys,"foreign|woman|other|PSF|PSF-R1|2026-01-01|v1"],async()=>{},"WQ",undefined,allowed),/do not match/);
});


test("terminated woman cannot gain own tasks; household and child work remain independent", async () => {
  const inserted: string[] = [];
  let womanReads = 0;
  let householdReads = 0;
  const fakeDb = {
    execute: async () => {},
    select: () => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => {
      if (table === schema.households) {
        householdReads++;
        return [{ baseline_enrollment_status: "enrolled" }];
      }
      if (table === schema.pregnancies) return [{ woman_id: "woman-1" }];
      assert.equal(table, schema.eligibleWomen);
      womanReads++;
      return [{ tracking_status: "terminated", current_eligibility_status: "deceased" }];
    } }) }) }),
    insert: () => ({ values: (value: { task_key: string }) => ({ onConflictDoNothing: async () => { inserted.push(value.task_key); } }) }),
  };
  const descriptor = { household_id: "1-01-0001-01", target_date: "2026-10-20" };
  const tasks = [
    { ...descriptor, task_key: "woman", subject_type: "woman", subject_id: "woman-1" },
    { ...descriptor, task_key: "pregnancy", subject_type: "pregnancy", subject_id: "pregnancy-1" },
    { ...descriptor, task_key: "child", subject_type: "child", subject_id: "child-1", woman_id: "woman-1" },
    { ...descriptor, task_key: "child-id", subject_type: "pregnancy", subject_id: "pregnancy-1", child_id: "child-1", woman_id: "woman-1" },
    { ...descriptor, task_key: "household", subject_type: "household", subject_id: "1-01-0001-01" },
  ] as TaskDescriptor[];
  await runWithDb(fakeDb as unknown as typeof db, async () => {
    await withGeneratedTaskKeys(tasks.map((task) => task.task_key), () => writeTasksFromDescriptors(tasks));
    assert.equal(await resolveTaskWomanId({ subject_type: "pregnancy", subject_id: "pregnancy-1" }), "woman-1");
  });
  assert.deepEqual(inserted, ["child", "child-id", "household"]);
  assert.equal(womanReads, 2);
  assert.equal(householdReads, 1, "household exclusion is checked once per household in a task batch");
});


test("PSF writer enforces44 inclusive and45 excluded without blocking PEF", async () => {
  for (const age of [44, 45]) {
    const inserted: string[] = [];
    const fakeDb = {
      execute: async () => {},
      select: () => ({from: (table: unknown) => ({where: () => ({
        limit: async () => table === schema.households ? [{baseline_enrollment_status: "enrolled"}] : table === schema.householdMembers ? [{age}] : [{tracking_status: "not_pregnant"}],
        orderBy: () => ({limit: async () => []})
      })})}),
      insert: () => ({values: (value: {task_key: string}) => ({onConflictDoNothing: async () => { inserted.push(value.task_key); }})})
    };
    const tasks = ["PSF", "PEF"].map(code => ({household_id: "1-01-0001-01", woman_id: "woman", subject_id: "woman", subject_type: "woman", task_type: code, form_code: code, task_key: code, target_date: "2026-12-19"})) as TaskDescriptor[];
    await runWithDb(fakeDb as unknown as typeof db, () => writeTasksFromDescriptors(tasks));
    assert.deepEqual(inserted, age === 44 ? ["PSF", "PEF"] : ["PEF"]);
  }
});


test("negative PFF cannot reopen PSF for45-year-old while retaining not-pregnant projection", async () => {
  const updated: unknown[] = [];
  const fakeDb = {
    select: () => ({from: (table: unknown) => ({where: () => ({
      limit: async () => table === schema.householdMembers ? [{age: 45}] : [],
      orderBy: () => ({limit: async () => []}),
      then: (resolve: (value: unknown[]) => unknown) => Promise.resolve([]).then(resolve)
    })})}),
    update: (table: unknown) => ({set: () => ({where: async () => {updated.push(table);}})})
  };
  await runWithDb(fakeDb as unknown as typeof db, () => restorePregnancySurveillanceAfterNeverPregnantPff({womanId: "woman", householdId: "1-01-0001-01", detectedDate: null, visitDate: "2026-12-19", responseId: "response"}));
  assert.deepEqual(updated, [schema.eligibleWomen]);
});
