import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { PgDialect } from "drizzle-orm/pg-core";
import { db, schema } from "../db";
import router from "./sync";

test("incremental Sync resends reclassified exclusion evidence without changing answers or original submission time", async t => {
  let DatabaseSync: any;
  try { ({ DatabaseSync } = createRequire(import.meta.url)("node:sqlite")); } catch { t.skip("Requires isolated Node SQLite"); return; }
  const sqlite = new DatabaseSync(":memory:"), originalSelect = db.select, originalUpdate = db.update, originalExecute = db.execute;
  // Retirement/projection queries are covered separately; this fixture executes evidence delta predicates.
  (db as any).update = () => ({ set: () => ({ where: async () => [] }) });
  (db as any).execute = async () => ({ rows: [] });
  sqlite.exec("create table form_responses(form_response_id text,created_at text,synced_at text,site_id integer,locality_code text)");
  const created = new Date("2026-12-01T09:00:00.000Z"), revised = new Date("2026-12-12T09:00:00.000Z");
  const raw: any = { form_response_id: "excluded", form_code: "HHQ", form_version: "v1", household_id: "2-11-0001-01", subject_type: "household", subject_id: "2-11-0001-01", site_id: 2, locality_code: "11", response_status: "superseded_revisit", answers_json: { original: "unchanged" }, created_at: created, synced_at: revised, created_offline_at: null, submitted_by_user_id: "worker", device_id: "device" };
  sqlite.prepare("insert into form_responses values(?,?,?,?,?)").run(raw.form_response_id, created.toISOString(), revised.toISOString(), 2, "11");
  const compiled: any[] = [];
  (db as any).select = () => ({ from: (table: unknown) => {
    let condition: any;
    const chain: any = { where: (value: any) => { condition = value; return chain; }, orderBy: () => chain, limit: () => chain, offset: () => chain, innerJoin: () => chain,
      then: (resolve: any, reject: any) => {
        let rows: any[] = [];
        if (table === schema.devices) rows = [{ device_id: "device", user_id: "admin", authorized: true }];
        if (table === schema.formResponses) {
          const query = new PgDialect().sqlToQuery(condition); compiled.push(query);
          const hits = sqlite.prepare(`select form_response_id from form_responses where ${query.sql.replace(/\$\d+/g, "?")}`).all(...query.params.map((value: any) => value instanceof Date ? value.toISOString() : value));
          rows = hits.map(() => raw);
        }
        return Promise.resolve(rows).then(resolve, reject);
      } };
    return chain;
  } });
  const call = async (since: string, site = "2") => {
    const route = (router as any).stack.find((layer: any) => layer.route?.path === "/pull").route;
    let status = 200, body: any;
    const res: any = { status: (value: number) => { status = value; return res; }, json: (value: any) => { body = value; return res; } };
    await route.stack.at(-1).handle({ get: () => undefined, user: { sub: "admin", role: "central_admin", site_id: null }, query: { device_id: "device", site_id: site, locality_codes: "11", since, form_response_since: since } }, res);
    assert.equal(status, 200); return body.data;
  };
  try {
    const data = await call("2026-12-11T00:00:00.000Z");
    assert.equal(data.form_responses.length, 1); assert.equal(data.form_responses[0].server_response_status, "superseded_revisit");
    assert.deepEqual(data.form_responses[0].answers_json, raw.answers_json); assert.deepEqual(data.form_responses[0].submitted_at, created);
    assert.equal((await call(data.sync_cursor)).form_responses.length, 0, "the next cursor does not resend unchanged evidence");
    assert.equal((await call("2026-12-11T00:00:00.000Z", "3")).form_responses.length, 0, "status resends retain site/locality filtering");
    assert.match(compiled[0].sql, /created_at.*or.*synced_at/); assert.ok(compiled[0].params.includes("11"));
    assert.equal(raw.response_status, "superseded_revisit"); assert.deepEqual(raw.answers_json, { original: "unchanged" });
  } finally { (db as any).select = originalSelect; (db as any).update = originalUpdate; (db as any).execute = originalExecute; sqlite.close(); }
});
