import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import express from "express";
import { db, schema } from "../db";
import syncRouter, { sendSyncPage } from "../routes/sync";

test("member batch pull intersects requested households with field-worker assignments", async () => {
  const originalSelect = db.select;
  const householdIds = ["2-02-0001-01", "2-02-0001-02", "2-02-0001-03"];
  let assignedIds: string[] = [];
  const dialect = new PgDialect();
  let memberQuery: ReturnType<PgDialect["sqlToQuery"]> | undefined;
  (db as any).select = () => ({ from: (table: unknown) => ({ innerJoin() { return this; }, where: async (condition: SQL) => {
    if (table === schema.fieldWorkerHouseholdAssignments) {
      return assignedIds.map((household_id) => ({ household_id }));
    }
    assert.equal(table, schema.householdMembers);
    memberQuery = dialect.sqlToQuery(condition);
    // Interpret the real SQL's IN predicates against synthetic member rows.
    if (/\bfalse\b/.test(memberQuery.sql)) return [];
    const allowedGroups = [...memberQuery.sql.matchAll(/\bin \(([^)]+)\)/g)].map((match) =>
      [...match[1].matchAll(/\$(\d+)/g)].map((parameter) => memberQuery!.params[Number(parameter[1]) - 1]));
    assert.ok(allowedGroups.length > 0);
    return householdIds.filter((id) => allowedGroups.every((group) => group.includes(id)))
      .map((household_id) => ({ household_id, member_number: "01" }));
  } }) });

  // User/session fixtures are synthetic; Express request parsing and the route handler are real.
  const route = (syncRouter as any).stack.find((layer: any) => layer.route?.path === "/pull/members").route;
  const app = express();
  app.use(express.json());
  app.post("/api/v1/sync/pull/members", (req, res, next) => {
    req.user = { sub: "worker-1", username: "worker", role: "field_worker", site_id: 2, type: "access" };
    route.stack.at(-1).handle(req, res, next);
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const pull = async (ids: string[]) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/sync/pull/members`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ household_ids: ids }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data.household_members;
  };
  try {
    assert.deepEqual(await pull(householdIds), []);
    assert.match(memberQuery!.sql, /\bfalse\b/);
    assignedIds = householdIds.slice(0, 2);
    assert.deepEqual((await pull(householdIds)).map((member: any) => member.household_id), assignedIds);
    assert.equal([...memberQuery!.sql.matchAll(/\bin \(/g)].length, 2);
    assert.deepEqual(memberQuery!.params, [...householdIds, ...assignedIds]);
    assert.deepEqual(await pull([householdIds[2]]), []);
    assert.deepEqual(await pull([]), []);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    db.select = originalSelect;
  }
});

test("household_page returns complete rosters without paging members or repeating form versions", async (t) => {
  const households = ["a", "b"].map(household_id => ({ household_id, site_id: 2, locality_code: "11" }));
  const original = { select: db.select, update: db.update, execute: db.execute };
  t.after(() => { Object.assign(db, original); });
  let repairs = 0;
  (db as any).update = () => ({ set: () => ({ where: async () => { repairs++; return []; } }) });
  (db as any).execute = async () => ({ rows: [] });
  const memberQueries: unknown[][] = [];
  (db as any).select = (fields: any) => ({ from: (table: unknown) => {
    let start = 0, size = Infinity, condition: SQL;
    const query: any = {
      where(value: SQL) { condition = value; return query; },
      orderBy: () => query, innerJoin: () => query,
      limit(value: number) { size = value; return query; },
      offset(value: number) { start = value; return query; },
      then(resolve: any, reject: any) {
        let rows: unknown[] = [];
        if (table === schema.devices) rows = [{ device_id: "device", user_id: "admin", authorized: true }];
        if (table === schema.households) rows = fields?.count ? [{ count: households.length }] : households;
        if (table === schema.householdMembers) {
          const { params } = new PgDialect().sqlToQuery(condition);
          memberQueries.push(params);
          rows = params.flatMap(household_id => ["01", "02"].map(member_number => ({ household_id, member_number })));
        }
        return Promise.resolve(rows.slice(start, start + size)).then(resolve, reject);
      },
    };
    return query;
  } });
  const route = (syncRouter as any).stack.find((layer: any) => layer.route?.path === "/pull").route;
  const pull = async (include_members: string, page_token?: string) => {
    let body: any;
    const res = { status: () => res, json: (value: any) => { body = value; } };
    await route.stack.at(-1).handle({
      get: () => undefined, user: { sub: "admin", role: "central_admin" },
      query: { device_id: "device", page_size: "1", include_members, page_token },
    }, res);
    assert.ok(body.data);
    return body.data;
  };
  const first = await pull("household_page");
  assert.equal(first.members_by_household_page, true);
  assert.ok(first.form_versions.length > 0);
  assert.ok(first.next_page_token);
  assert.deepEqual(first.household_members.map((m: any) => m.household_id), ["a", "a"]);
  const last = await pull("household_page", first.next_page_token);
  assert.deepEqual(last.household_members.map((m: any) => m.household_id), ["b", "b"]);
  assert.deepEqual(last.form_versions, []);
  assert.equal(repairs, 2, "run both full-scope repairs on the initial page only");
  assert.equal(last.next_page_token, undefined);
  households.length = 0;
  assert.deepEqual((await pull("household_page", first.next_page_token)).household_members, []);
  const legacy = await pull("false", first.next_page_token);
  assert.equal(legacy.members_by_household_page, undefined);
  assert.deepEqual(legacy.household_members, []);
  assert.deepEqual(legacy.form_versions, first.form_versions);
  assert.deepEqual(memberQueries, [["a"], ["b"]]);
});

test("Sync compresses large JSON pages only when negotiated and preserves every field", async t => {
  const data = { tasks: Array.from({ length: 500 }, (_, id) => ({
    id, household_id: "2-11-" + id, task_type: "HHQ", status: "planned", subject_type: "household",
  })) };
  const app = express();
  app.get("/", (req, res) => sendSyncPage(req, res, data));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/`;
  const sizes: number[] = [];
  for (const encoding of ["identity", "gzip", "gzip;q=0"]) {
    const response = await fetch(url, { headers: { "Accept-Encoding": encoding } });
    assert.equal(response.headers.get("content-encoding"), encoding === "gzip" ? "gzip" : null);
    assert.deepEqual(await response.json(), { data, meta: {} });
    sizes.push(Number(response.headers.get("content-length")));
  }
  assert.ok(sizes[1] > 0 && sizes[1] < sizes[0]);
  t.diagnostic(`Synthetic 500-task page: ${sizes[0]} bytes raw, ${sizes[1]} bytes gzip`);
});
