import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../db";
import router, { markUltrasoundImage, ufManagerActorSql, ufManagerImagesSql, ufManagerListSql, ufManagerPagination } from "./uf-manager";

const dialect = new PgDialect();
const actor = { sub: "scientist", site_id: 2 };

test("UF manager validates pagination and never accepts arbitrary query modes", () => {
  assert.deepEqual(ufManagerPagination({}), { page: 1, page_size: 20, offset: 0, tab: "pending" });
  assert.equal(ufManagerPagination({ page: "2", page_size: "100", tab: "marked" }).offset, 100);
  for (const query of [{ page: "0" }, { page: "1x" }, { page_size: "101" }, { page: ["1"] }, { tab: "all" }]) {
    assert.throws(() => ufManagerPagination(query), /INVALID_/);
  }
  const query = dialect.sqlToQuery(ufManagerImagesSql(actor));
  assert.match(query.sql, /a\.uploaded_by_user_id=f\.submitted_by_user_id/);
  assert.match(query.sql, /p\.household_member_id=m\.household_member_id/);
  assert.doesNotMatch(query.sql, /anc_card|update |delete /i);
  assert.match(dialect.sqlToQuery(ufManagerActorSql(actor)).sql, /u\.active is true/);
});

test("UF routes reject non-scientists, stale/disabled actors, malformed and foreign images", async () => {
  const original = db.execute;
  let reads = 0;
  let allowed = false;
  (db as any).execute = async (query: any) => {
    reads++;
    return { rows: dialect.sqlToQuery(query).sql.startsWith("select u.user_id") && allowed ? [actor] : [] };
  };
  const handler = (path: string) => (router as any).stack.find((layer: any) => layer.route?.path === path).route.stack.at(-1).handle;
  async function request(path: string, role: string, site_id: number | null = 2, params = {}) {
    let status = 0, body: any;
    await handler(path)({ user: { ...actor, role, site_id }, query: {}, params }, {
      setHeader() {}, status(value: number) { status = value; return this; }, json(value: any) { body = value; },
    });
    return { status, body };
  }
  try {
    for (const role of ["central_admin", "site_data_manager", "field_supervisor", "field_worker"]) {
      assert.equal((await request("/", role)).status, 403);
    }
    assert.equal((await request("/", "site_research_scientist", null)).status, 403);
    assert.equal(reads, 0);
    assert.equal((await request("/", "site_research_scientist")).status, 403);
    allowed = true;
    assert.equal((await request("/attachments/:id", "site_research_scientist", 2, { id: "../image" })).status, 404);
    assert.equal((await request("/attachments/:id", "site_research_scientist", 2, { id: "foreign" })).status, 404);
  } finally { (db as any).execute = original; }
});

const url = process.env.UF_MANAGER_TEST_DATABASE_URL;
test("UF manager PostgreSQL scope, all-image aggregation, immutable review and competing first selections", { skip: !url }, async () => {
  const parsed = new URL(url!);
  assert.ok(["127.0.0.1", "localhost", "::1"].includes(parsed.hostname), "Only an isolated local test database is allowed");
  const schemaName = `uf_manager_test_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const client = new Client({ connectionString: url });
  const second = new Client({ connectionString: url });
  await client.connect();
  await second.connect();
  const execute = (connection: Client) => ({ async execute(query: any) {
    const compiled = dialect.sqlToQuery(query);
    return connection.query(compiled.sql, compiled.params);
  } });
  const run = execute(client);
  try {
    await client.query(`create schema ${schemaName}; set search_path to ${schemaName};
      create table users(user_id text primary key,site_id int,role text,active boolean,staff_id text);
      create table data_access_profiles(profile_id text,staff_id text,can_access_pii boolean,can_access_raw_crfs boolean);
      create table study_sites(site_id int,site_name text);
      create table households(household_id text,site_id int,locality_code text,household_head_name text,address text);
      create table household_members(household_member_id text,household_id text,site_id int,locality_code text,name text);
      create table eligible_women(woman_id text,household_member_id text,household_id text,site_id int,locality_code text);
      create table pregnancies(pregnancy_id text,household_member_id text,household_id text,site_id int,locality_code text);
      create table form_responses(form_response_id text primary key,form_code text,household_id text,site_id int,locality_code text,subject_id text,response_status text,submitted_by_user_id text,answers_json jsonb);
      create table form_attachments(attachment_id text primary key,form_response_id text,form_code text,household_id text,woman_id text,question_name text,uploaded_by_user_id text,display_name text,report_sequence int,image_sequence int,ultrasound_date date,relative_path text,mime_type text);
      insert into users values('scientist',2,'site_research_scientist',true,'s'),('other-scientist',2,'site_research_scientist',true,'s2'),('foreign-scientist',3,'site_research_scientist',true,'s3');
      insert into study_sites values(2,'Ballabhgarh'),(3,'Belagavi');
      insert into households values('h1',2,'60','Head 1','Address 1'),('h2',3,'03','Head 2','Address 2');
      insert into household_members values('m1','h1',2,'60','Woman 1'),('m2','h1',2,'60','Woman 2'),('m3','h2',3,'03','Woman 3');
      insert into eligible_women values('w1','m1','h1',2,'60');
      insert into pregnancies values('preg1','m1','h1',2,'60');
      insert into form_responses values('f1','PEF','h1',2,'60','w1','primary','worker','{"kept":"unchanged"}'),('f2','PFF','h1',2,'60','preg1','primary','worker','{}'),('duplicate','PEF','h1',2,'60','m1','duplicate','worker','{}'),('foreign','PEF','h2',3,'03','m3','primary','worker3','{}');
      insert into form_attachments values
        ('a1','f1','PEF','h1','w1','pef_ultrasound_reports','worker','Report 1 image 1',1,1,'2026-10-01','imageuploads/h1/m1/a1.jpg','image/jpeg'),
        ('a2','f1','PEF','h1','w1','pef_ultrasound_reports','worker','Report 1 image 2',1,2,'2026-10-01','imageuploads/h1/m1/a2.jpg','image/jpeg'),
        ('a3','f1','PEF','h1','w1','pef_ultrasound_reports','worker','Report 2 image 1',2,1,'2026-11-01','imageuploads/h1/m1/a3.jpg','image/jpeg'),
        ('anc','f1','PEF','h1','w1','pef_anc_card_image','worker','ANC',1,1,null,'imageuploads/anc.jpg','image/jpeg'),
        ('wrong-uploader','f1','PEF','h1','w1','pef_ultrasound_reports','another-worker','Wrong',3,1,null,'imageuploads/wrong.jpg','image/jpeg'),
        ('wrong-woman','f1','PEF','h1','m2','pef_ultrasound_reports','worker','Wrong',4,1,null,'imageuploads/wrong.jpg','image/jpeg'),
        ('wrong-household','f1','PEF','h2','w1','pef_ultrasound_reports','worker','Wrong',5,1,null,'imageuploads/wrong.jpg','image/jpeg'),
        ('pff','f2','PFF','h1','m1','pff_first_ultrasound_report_image','worker','First',1,1,null,'imageuploads/pff.jpg','image/jpeg'),
        ('dup','duplicate','PEF','h1','m1','pef_ultrasound_reports','worker','Duplicate',1,1,null,'imageuploads/dup.jpg','image/jpeg'),
        ('foreign-image','foreign','PEF','h2','m3','pef_ultrasound_reports','worker3','Foreign',1,1,null,'imageuploads/foreign.jpg','image/jpeg');`);
    const migration = await readFile(new URL("../../../../deploy/sql/2026-12-01-ultrasound-image-reviews.sql", import.meta.url), "utf8");
    await client.query(migration);
    await client.query(migration); // Additive application is repeatable.
    await second.query(`set search_path to ${schemaName}`);
    const list = async (query = {}) => (await run.execute(ufManagerListSql(actor, ufManagerPagination(query)))).rows[0];
    const pending = await list();
    assert.equal(pending.total, 2);
    assert.deepEqual(pending.rows[0].images.map((image: any) => image.attachment_id), ["a1", "a2", "a3"]);
    assert.equal(pending.rows[0].individual_id, "m1");
    assert.equal(pending.rows[1].woman_name, "Woman 1");
    assert.equal(pending.rows[0].images[0].relative_path, undefined);
    assert.equal((await list({ page: "99" })).total, 2);
    assert.deepEqual((await list({ page: "99" })).rows, []);
    for (const stale of [{ sub: "scientist", site_id: 3 }, { sub: "missing", site_id: 2 }]) {
      assert.equal((await run.execute(ufManagerListSql(stale, ufManagerPagination({})))).rows[0].total, 0);
    }
    await client.query("insert into data_access_profiles values('denied','s',true,false)");
    assert.equal((await list()).total, 0, "Fresh raw CRF capability is enforced");
    await client.query("delete from data_access_profiles where profile_id='denied'");
    await client.query("update users set active=false where user_id='scientist'");
    assert.equal((await list()).total, 0);
    await client.query("update users set active=true where user_id='scientist'");
    const before = (await client.query("select jsonb_agg(to_jsonb(f) order by form_response_id) data from form_responses f")).rows[0].data;
    async function mark(connection: Client, scientist: typeof actor, image: string, response = "f1") {
      await connection.query("begin");
      try {
        const result = await markUltrasoundImage(execute(connection), scientist, response, image);
        await connection.query("commit");
        return result;
      } catch (error) { await connection.query("rollback"); throw error; }
    }
    assert.equal((await mark(client, actor, "foreign-image", "foreign")).status, "missing");
    assert.equal((await mark(client, actor, "anc")).status, "missing");
    assert.equal((await mark(client, actor, "wrong-woman")).status, "missing");
    const raced = await Promise.all([mark(client, actor, "a1"), mark(second, { sub: "other-scientist", site_id: 2 }, "a2")]);
    assert.deepEqual(raced.map(result => result.status).sort(), ["conflict", "marked"]);
    const winner = (await client.query("select * from ultrasound_image_reviews where form_response_id='f1'")).rows[0];
    assert.equal((await mark(client, actor, winner.attachment_id)).status, "marked", "Same selection is idempotent");
    assert.equal((await client.query("select * from ultrasound_image_reviews")).rows.length, 1);
    assert.equal((await list()).total, 1);
    assert.equal((await list({ tab: "marked" })).rows[0].marked_attachment_id, winner.attachment_id);
    await assert.rejects(client.query("insert into ultrasound_image_reviews values('f2','a1','scientist',now())"), /foreign key/);
    assert.deepEqual((await client.query("select jsonb_agg(to_jsonb(f) order by form_response_id) data from form_responses f")).rows[0].data, before);
  } finally {
    await client.query("rollback");
    await client.query(`drop schema if exists ${schemaName} cascade`);
    await Promise.all([client.end(), second.end()]);
  }
});
