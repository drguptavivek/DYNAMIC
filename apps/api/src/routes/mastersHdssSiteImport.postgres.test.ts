import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { is, SQL } from "drizzle-orm";
import { db, schema } from "../db";
import { runWithDb } from "../lib/dbContext";
import router from "./masters";

const url = process.env.HDSS_TEST_DATABASE_URL;
test("all-site HDSS import preserves legacy rows, isolates IDs, and enforces current role/site/villages", { skip: !url }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(url!).hostname));
  const owner = new Pool({ connectionString: url, max: 1 });
  const name = `hdss_${randomUUID().replaceAll("-", "")}`;
  await owner.query(`create schema "${name}"`);
  const pool = new Pool({ connectionString: url, max: 4, options: `-c search_path=${name}` });
  const database = drizzle(pool, { schema }), dialect = new PgDialect();
  const originalMethods = {select: db.select, transaction: db.transaction};
  db.select = database.select.bind(database);
  db.transaction = database.transaction.bind(database);
  const server = createServer(express().use((req, _res, next) => {
    req.user = { sub: String(req.headers["x-test-user"] || "central"), username: "fixture", role: String(req.headers["x-test-role"] || "central_admin") as any,
      site_id: req.headers["x-test-site"] ? Number(req.headers["x-test-site"]) : null, type: "access" };
    void runWithDb(database, async () => { next(); });
  }).use(router));
  try {
    for (const table of [schema.users, schema.studySites, schema.studyLocalities, schema.userAreaAssignments,
      schema.blbRegistryIndividuals, schema.blbRegistrySnapshot, schema.fieldWorkerHouseholdAssignments, schema.households]) {
      const config = getTableConfig(table);
      const columns = config.columns.filter(column => table !== schema.blbRegistryIndividuals || column.name !== "site_id").map(column => {
        let value = `"${column.name}" ${column.getSQLType()}${column.primary || (table === schema.blbRegistryIndividuals && column.name === "uid") ? " primary key" : ""}`;
        if (typeof column.default === "string") value += ` default '${column.default.replaceAll("'", "''")}'`;
        else if (typeof column.default === "number" || typeof column.default === "boolean") value += ` default ${column.default}`;
        else if (is(column.default, SQL)) { const query = dialect.sqlToQuery(column.default); if (!query.params.length) value += ` default ${query.sql}`; }
        return value;
      });
      await pool.query(`create table "${config.name}" (${columns.join(",")})`);
    }
    await pool.query("insert into blb_registry_individuals(uid,village_code,name,hh_list_no) values('SAME-ID','01','Legacy Ballabhgarh','0001')");
    const original = (await pool.query("select to_jsonb(r) data from blb_registry_individuals r")).rows[0].data;
    const migration = readFileSync(new URL("../../../../deploy/sql/2026-12-05-hdss-site-scope.sql", import.meta.url), "utf8")
      .replaceAll("public.", `"${name}".`);
    await pool.query(migration);
    const migrated = (await pool.query("select to_jsonb(r) data from blb_registry_individuals r")).rows[0].data;
    assert.equal(migrated.site_id, 2); delete migrated.site_id;
    assert.deepEqual(migrated, original, "Migration preserves every legacy value");
    await pool.query(migration); // repeatable deployment, no reset/seed
    await database.insert(schema.studySites).values([1, 2, 4, 99].map(site_id => ({site_id, site_code: String(site_id), site_name: `Site ${site_id}`})));
    await database.insert(schema.studyLocalities).values([1, 2, 4, 99].flatMap(site_id => ["01", "02"].map(locality_code => ({site_id, locality_code, locality_name: `Village ${locality_code}`}))));
    await database.insert(schema.users).values([
      {user_id:"central",username:"central",role:"central_admin",active:true,password_hash:"fixture"},
      ...["manager", "scientist", "worker"].map((user_id, i) => ({user_id,username:user_id,role:["site_data_manager","site_research_scientist","field_worker"][i] as any,site_id:4,active:true,password_hash:"fixture"})),
    ]);
    await database.insert(schema.userAreaAssignments).values([
      {assignment_id:"manager-area",user_id:"manager",site_id:4,locality_code:"01",role:"site_data_manager"},
      {assignment_id:"scientist-area",user_id:"scientist",site_id:4,locality_code:"01",role:"site_research_scientist"},
      {assignment_id:"worker-area",user_id:"worker",site_id:4,locality_code:"01",role:"field_worker"},
    ]);
    const protectedState = async () => (await Promise.all([schema.users, schema.userAreaAssignments, schema.studySites, schema.studyLocalities, schema.households, schema.fieldWorkerHouseholdAssignments].map(table => database.select().from(table))))
      .map(rows => rows.map(row => JSON.stringify(row)).sort());
    const allOriginals = await protectedState();
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const header = "hdss_unique_id,village_code,village_name,phc_code,phc_name,name,age,sex,house_no,family_no,ind_no,domicile,curr_status,death_date,migrated_out_date,migration_reason";
    const csv = (uid = "SAME-ID", village = "01", person = "New person") => `${header}\n${uid},${village},Village,01,PHC,${person},25,2,25,01,01,Resident,L,,,`;
    const actors = {central:["central_admin",null],manager:["site_data_manager",4],scientist:["site_research_scientist",4],worker:["field_worker",4]} as const;
    const upload = async (actor: keyof typeof actors, site: string | undefined = "4", source = csv(), date = "2026-12-05", alias = "/blb-registry/upload") => {
      const body = new FormData(); body.append("file", new Blob([source], {type:"text/csv"}), "fixture.csv");
      if (site !== undefined) body.append("site_id", site); body.append("source_age_as_of", date);
      const response = await fetch(base + alias, {method:"POST",body,headers:{"x-test-user":actor,"x-test-role":actors[actor][0],...(actors[actor][1] ? {"x-test-site":String(actors[actor][1])} : {})}});
      return {status:response.status, body:await response.json()};
    };
    assert.equal((await upload("worker")).status,403);
    for (const role of ["field_supervisor","site_investigator","central_data_manager","us_collaborator"]) {
      const denied=await fetch(base+"/blb-registry/upload",{method:"POST",headers:{"x-test-user":"central","x-test-role":role}});
      assert.equal(denied.status,403,role);
    }
    for (const actor of ["manager","scientist"] as const) {
      assert.equal((await upload(actor,"2")).status,403);
      assert.equal((await upload(actor,"4",csv("FORBIDDEN","02"))).status,403);
      assert.equal((await upload(actor,"4",csv()+"\nOTHER,02,Village,01,PHC,Person,25,2,25,01,01,Resident,L,,,")).status,403);
      assert.equal((await upload(actor,"")).status,400);
    }
    assert.equal((await upload("central","777")).status,400);
    assert.equal((await upload("central","4",csv("BAD-DATE"),"2026-02-30")).status,400);
    assert.equal((await upload("central","4",`${header},site_id\nID,01,Village,01,PHC,Person,25,2,25,01,01,Resident,L,,,,2`)).status,400);
    assert.equal((await database.select().from(schema.blbRegistryIndividuals)).length,1,"Rejected batches write nothing");
    assert.equal((await upload("manager")).status,201);
    assert.equal((await upload("scientist","4",csv("SAME-ID","01","Corrected person"),"2026-12-04","/blb-registry/individuals/upload")).status,201);
    assert.equal((await upload("central","99")).status,201,"Future sites supported");
    const imported = await database.select().from(schema.blbRegistryIndividuals);
    assert.equal(imported.length,3);
    assert.equal(imported.find(row => row.site_id===2)?.name,"Legacy Ballabhgarh");
    assert.equal(imported.find(row => row.site_id===4)?.name,"Corrected person");
    assert.equal(imported.find(row => row.site_id===4)?.source_age_as_of,"2026-12-04");
    assert.equal(imported.find(row => row.site_id===4)?.hh_list_no,"0025");
    const registryBeforeFailure = await database.select().from(schema.blbRegistryIndividuals);
    const snapshotBeforeFailure = await database.select().from(schema.blbRegistrySnapshot);
    await pool.query("create function reject_fixture_row() returns trigger language plpgsql as $$ begin if new.uid='TX-FAIL' then raise exception 'fixture write failure'; end if; return new; end $$");
    await pool.query("create trigger reject_fixture_row before insert on blb_registry_individuals for each row execute function reject_fixture_row()");
    const failingBatch = header + "\n" + Array.from({length:1001},(_,i)=>`${i===1000?'TX-FAIL':`TX-${i}`},01,Village,01,PHC,Person,25,2,25,01,01,Resident,L,,,`).join("\n");
    assert.equal((await upload("central","4",failingBatch)).status,500);
    assert.deepEqual(await database.select().from(schema.blbRegistryIndividuals),registryBeforeFailure,"Later batch failure rolls back the whole upload");
    assert.deepEqual(await database.select().from(schema.blbRegistrySnapshot),snapshotBeforeFailure,"Failed uploads preserve the previous snapshot");
    await pool.query("drop trigger reject_fixture_row on blb_registry_individuals");
    await pool.query("update user_area_assignments set active_to='2000-01-01' where user_id='manager'");
    assert.equal((await upload("manager")).status,403);
    await pool.query("update user_area_assignments set active_to=null where user_id='manager'");
    await pool.query("update user_area_assignments set active_from='2999-01-01' where user_id='manager'");
    assert.equal((await upload("manager")).status,403,"Future grants cannot upload");
    await pool.query("update user_area_assignments set active_from=null where user_id='manager'");
    await pool.query("update users set active=false where user_id='manager'");
    assert.equal((await upload("manager")).status,403,"Inactive accounts cannot upload");
    await pool.query("update users set active=true where user_id='manager'");
    await pool.query("update users set site_id=1 where user_id='scientist'");
    assert.equal((await upload("scientist")).status,403,"Stale JWT cannot upload after transfer");
    await pool.query("update users set site_id=4 where user_id='scientist'");
    // Exercise the real download handler and composite cursor, while PII policy is covered separately.
    const route = (router as any).stack.find((layer:any)=>layer.route?.path==="/blb-registry"&&layer.route.methods.get).route;
    const pull = async (actor: keyof typeof actors, query: Record<string,string> = {}) => {
      let status=0, body:any;
      await runWithDb(database,()=>route.stack.at(-1).handle({user:{sub:actor,username:actor,role:actors[actor][0],site_id:actors[actor][1]},query:{limit:"1",...query}},
        {status(value:number){status=value;return this;},json(value:any){body=value;}}));
      return {status,body};
    };
    let cursor:string|undefined, originalCursor:string|undefined; const seen:number[]=[];
    do { const result=await pull("central",cursor?{cursor}:{});assert.equal(result.status,200);seen.push(...result.body.data.individuals.map((row:any)=>row.site_id));cursor=result.body.data.next_cursor;originalCursor??=cursor; } while(cursor);
    assert.deepEqual(seen,[2,4,99],"Same UIDs across sites must not be skipped by pagination");
    const scoped=await pull("worker"); assert.equal(scoped.status,200);assert.equal(scoped.body.data.total_individuals,1);assert.equal(scoped.body.data.individuals[0].site_id,4);
    const beforeVersion=scoped.body.data.registry_version;
    assert.equal((await pull("worker",{known_registry_version:beforeVersion})).body.data.not_modified,true);
    assert.equal((await upload("central","4",csv("THROWBACK"))).status,201);
    assert.equal((await pull("central",{cursor:originalCursor!})).status,409,"Imports invalidate in-flight cursors");
    assert.equal((await pull("worker",{known_registry_version:beforeVersion})).body.data.not_modified,false);
    assert.deepEqual(await protectedState(),allOriginals,"Import does not change users, masters, households or assignments");
  } finally {
    db.select = originalMethods.select; db.transaction = originalMethods.transaction;
    await new Promise<void>(resolve=>server.close(()=>resolve())); await pool.end();
    await owner.query(`drop schema "${name}" cascade`); await owner.end();
  }
});
