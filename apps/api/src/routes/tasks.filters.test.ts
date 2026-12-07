import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import router from "./tasks";
import { db, schema } from "../db";

test("task list combines form/status/area filters, stable pagination and actionable overdue dates", async () => {
  const original = db.select;
  const predicates: { sql: string; params: unknown[] }[] = [];
  let offset = -1;
  let ordering: unknown[] = [];
  (db as any).select = (fields: any) => ({ from(table: any) {
    if (table === schema.userAreaAssignments) return { where: async () => [
      { site_id: 3, locality_code: "38", active_from: null, active_to: null },
    ] };
    assert.equal(table, schema.followUpTasks);
    return {
      where(condition: any) {
        predicates.push(condition ? new PgDialect().sqlToQuery(condition) : { sql: "", params: [] });
        return fields?.count ? Promise.resolve([{ count: 125 }]) : this;
      },
      orderBy(...columns: unknown[]) { ordering = columns; return this; },
      limit(value: number) { assert.equal(value, 50); return this; },
      offset(value: number) { offset = value; return Promise.resolve([{ task_id: "planned-overdue", status: "planned" }]); },
    };
  } });
  try {
    const handler = (router as any).stack.find((layer: any) => layer.route?.path === "/").route.stack.at(-1).handle;
    for (const role of ["central_admin", "site_data_manager"]) {
      for (const form_code of ["HHQ", "WQ", "PEF", "PFF", "UF", "HRF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"]) {
        predicates.length = 0;
        let body: any;
        await handler({ query: { site_id: "3", locality_code: "38", form_code, status: "planned,in_progress", overdue: "true", page: "3", per_page: "50" },
          user: { sub: "manager", role, site_id: 3 } }, {
          status(code: number) { assert.equal(code, 200); return this; }, json(value: any) { body = value; },
        });
        assert.equal(body.meta.total, 125);
        assert.equal(body.meta.page, 3);
        assert.equal(offset, 100);
        assert.equal(body.data[0].status, "planned", "overdue is a date condition, not a replacement status");
        assert.deepEqual(ordering, [schema.followUpTasks.target_date, schema.followUpTasks.task_id]);
        assert.equal(predicates.length, 2);
        assert.deepEqual(predicates[0], predicates[1]);
        const { sql, params } = predicates[0];
        assert.match(sql, /coalesce\("follow_up_tasks"\."form_code", "follow_up_tasks"\."task_type"\)/);
        assert.ok(params.includes(form_code));
        assert.match(sql, /coalesce\("follow_up_tasks"\."deadline_date", "follow_up_tasks"\."target_date"\) < \(now\(\) at time zone 'Asia\/Kolkata'\)::date/);
        assert.match(sql, /action_state/);
        assert.match(sql, /form_availability/);
        assert.ok(params.includes("planned") && params.includes("in_progress") && params.includes("urgent"));
        for (const terminal of ["completed", "completed_on_time", "completed_late", "closed", "cancelled", "missed", "superseded"]) {
          assert.ok(!params.includes(terminal), `overdue must not include ${terminal}`);
        }
        assert.equal(params.filter(value => value === "38").length, role === "site_data_manager" ? 2 : 1);
      }
    }
    predicates.length = 0;
    await handler({ query: { task_type: "legacy", subject_id: "person", status: ["completed, completed_late", "superseded"], page: "1", per_page: "50" },
      user: { sub: "admin", role: "central_admin" } }, {
      status(code: number) { assert.equal(code, 200); return this; }, json() {},
    });
    assert.deepEqual(predicates[0], predicates[1]);
    assert.deepEqual(predicates[0].params, ["legacy", "person", "completed", "completed_late", "superseded"]);
    assert.ok(!predicates[0].sql.includes("Asia/Kolkata"), "All tasks must not inherit overdue filtering");
  } finally { (db as any).select = original; }
});
