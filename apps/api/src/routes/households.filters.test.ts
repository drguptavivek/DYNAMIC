import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import router from "./households";
import { db, schema } from "../db";

test("household filters combine in count and rows and preserve staff area scope", async () => {
  const originalSelect = db.select;
  const predicates: { sql: string; params: unknown[] }[] = [];
  const pages: number[] = [];
  (db as any).select = (fields: any) => ({ from(table: any) {
    if (table === schema.userAreaAssignments) return { where: async () => [
      { site_id: 3, locality_code: "38", active_from: null, active_to: null },
    ] };
    assert.equal(table, schema.households);
    return {
      where(condition: any) {
        predicates.push(condition ? new PgDialect().sqlToQuery(condition) : { sql: "", params: [] });
        if (fields?.count) return Promise.resolve([{ count: 101 }]);
        return this;
      },
      orderBy() { return this; },
      limit(value: number) { assert.equal(value, 50); return this; },
      offset(value: number) { pages.push(value); return Promise.resolve([]); },
    };
  } });
  try {
    const handler = (router as any).stack.find((layer: any) => layer.route?.path === "/").route.stack.at(-1).handle;
    for (const role of ["central_admin", "site_data_manager"]) {
      for (const cohort_status of ["", "listed", "enrolled", "excluded", "closed", "refused", "not_found", "empty_at_baseline", "active"]) {
        predicates.length = 0;
        let body: any;
        await handler({ query: { site_id: "3", locality_code: "38", cohort_status, search: "Example Head", page: "2", per_page: "50" },
          user: { sub: "manager", role, site_id: 3 }, dataAccessProfile: { can_access_pii: true } }, {
          status(code: number) { assert.equal(code, 200); return this; }, json(value: any) { body = value; },
        });
        assert.equal(body.meta.total, 101);
        assert.equal(body.meta.page, 2);
        assert.deepEqual(body.data, []);
        assert.equal(predicates.length, 2);
        assert.deepEqual(predicates[0], predicates[1], "count and rows must use identical filters");
        const { sql, params } = predicates[0];
        assert.match(sql, /site_id/);
        assert.match(sql, /locality_code/);
        assert.match(sql, /household_id.*ilike/);
        assert.match(sql, /household_head_name.*ilike/);
        assert.ok(params.includes(3) && params.includes("38") && params.includes("%Example Head%"));
        assert.equal(sql.includes("cohort_status"), Boolean(cohort_status));
        if (cohort_status) assert.ok(params.includes(cohort_status));
        if (role === "site_data_manager") assert.equal(params.filter(value => value === "38").length, 2,
          "requested village must not replace the account area-scope predicate");
      }
    }
    assert.ok(pages.every(offset => offset === 50));
  } finally { (db as any).select = originalSelect; }
});
