import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../db";
import router, { ancImagesRouter, markUltrasoundImage, ufManagerActorSql, ufManagerFilters, ufManagerImagesSql, ufManagerListSql, ufManagerOptionsSql, ufManagerPagination } from "./uf-manager";

const dialect = new PgDialect();
const actor = { sub: "scientist", site_id: 2 };
const centralActor = { sub: "central", site_id: null, role: "central_admin" as const };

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

test("ANC image routes allow central admins and scoped scientists through GET endpoints with server-selected ANC category", async () => {
  const routes=(ancImagesRouter as any).stack.filter((layer:any)=>layer.route).map((layer:any)=>layer.route);
  assert.deepEqual(routes.map((route:any)=>route.path),["/","/options","/attachments/:id"]);
  assert.ok(routes.every((route:any)=>route.methods.get&&!route.methods.post&&!route.methods.put&&!route.methods.delete),"No ANC marking or mutation route exists");
  const original=db.execute;
  let allowed=false;
  const queries:string[]=[];
  (db as any).execute=async(query:any)=>{
    const compiled=dialect.sqlToQuery(query);queries.push(compiled.sql);
    if(compiled.sql.startsWith("select u.user_id"))return {rows:allowed?[actor]:[]};
    assert.match(compiled.sql,/pef_anc_card_image|study_localities/);
    assert.doesNotMatch(compiled.sql,/pef_ultrasound_reports|pff_additional_ultrasound_reports|ultrasound_image_reviews/);
    return {rows:[]};
  };
  async function get(path:string,role="site_research_scientist",site_id:number|null=2) {
    let status=0;
    await routes.find((route:any)=>route.path===path).stack.at(-1).handle({user:{...actor,role,site_id},params:{id:"ultrasound-or-foreign"},query:{kind:"ultrasound"}},{setHeader(){},status(code:number){status=code;return this;},json(){}});
    return status;
  }
  try {
    for(const role of ["field_worker","field_supervisor","site_data_manager"]) for(const path of ["/","/options","/attachments/:id"])assert.equal(await get(path,role),403);
    assert.equal(queries.length,0);
    assert.equal(await get("/","site_research_scientist",null),403);
    assert.equal(await get("/"),403,"Stale or inactive scientist is denied");
    allowed=true;
    assert.equal(await get("/"),200);
    assert.equal(await get("/options"),200);
    assert.equal(await get("/","central_admin",null),200,"Central admin needs no site assignment");
    assert.equal(await get("/options","central_admin",null),200);
    assert.equal(await get("/attachments/:id"),404,"UF or foreign attachments are not exposed through ANC endpoint");
  } finally {(db as any).execute=original;}
});

test("UF manager validates composed filters, real calendar days and exclusive date modes", () => {
  assert.equal(ufManagerFilters({q:"  Woman  "}).q,"Woman");
  assert.equal(ufManagerFilters({site_id:"3"}).site_id,3);
  assert.equal(ufManagerFilters({form_code:"UF"}).form_code,"UF");
  assert.deepEqual(ufManagerFilters({date:"2026-12-01"}),{q:undefined,site_id:undefined,locality_code:undefined,form_code:undefined,date_from:"2026-12-01",date_to:"2026-12-01"});
  assert.equal(ufManagerFilters({date_from:"2024-02-29",date_to:"2026-12-01"}).date_from,"2024-02-29");
  for(const query of [{site_id:"0"},{site_id:"-2"},{site_id:"2x"},{site_id:"2.5"},{site_id:["2"]},{site_id:2},{site_id:"9007199254740992"},{q:["woman"]},{q:"x".repeat(151)},{q:"bad\nquery"},{locality_code:["60"]},{form_code:["PEF"]},{form_code:"UUF"},
    {date:"2026-02-29"},{date:"2026-11-31"},{date:"0000-01-01"},{date:"2026-1-01"},{date:["2026-12-01"]},
    {date_from:"2026-12-01"},{date_to:"2026-12-01"},{date_from:"2026-12-02",date_to:"2026-12-01"},
    {date:"2026-12-01",date_from:"2026-12-01",date_to:"2026-12-02"}]) assert.throws(()=>ufManagerFilters(query),/INVALID_/);
});

test("UF routes permit central admins and scientists, rejecting stale or unauthorized actors and images", async () => {
  const original = db.execute;
  const originalTransaction = db.transaction;
  let markTransactions = 0;
  (db as any).transaction = async () => { markTransactions++; return {status:"marked",marked_at:"2026-12-01T00:00:00Z"}; };
  let reads = 0;
  let allowed = false;
  (db as any).execute = async (query: any) => {
    reads++;
    const compiled=dialect.sqlToQuery(query).sql;
    if(compiled.startsWith("select u.user_id"))return {rows:allowed?[actor]:[]};
    if(compiled.includes("study_localities"))return {rows:[{site_id:2,site_name:"Ballabhgarh",locality_code:"60",locality_name:"Naryala"},{site_id:2,site_name:"Ballabhgarh",locality_code:"61",locality_name:"Jaya"},{site_id:3,site_name:"Belagavi",locality_code:"60",locality_name:"Other village"}]};
    return {rows:[]};
  };
  const handler = (path: string) => (router as any).stack.find((layer: any) => layer.route?.path === path).route.stack.at(-1).handle;
  async function request(path: string, role: string, site_id: number | null = 2, params = {}, query = {}) {
    let status = 0, body: any;
    await handler(path)({ user: { ...actor, role, site_id }, query, params, body:{attachment_id:"a1"} }, {
      setHeader() {}, status(value: number) { status = value; return this; }, json(value: any) { body = value; },
    });
    return { status, body };
  }
  try {
    for (const role of ["site_data_manager", "field_supervisor", "field_worker"]) {
      assert.equal((await request("/", role)).status, 403);
      assert.equal((await request("/options", role)).status, 403);
    }
    assert.equal((await request("/", "site_research_scientist", null)).status, 403);
    assert.equal(reads, 0);
    assert.equal((await request("/", "site_research_scientist")).status, 403);
    assert.equal((await request("/options", "site_research_scientist")).status, 403);
    allowed = true;
    assert.equal((await request("/", "site_research_scientist",2,{}, {date_from:"2026-12-01"})).status,400);
    assert.equal((await request("/options", "site_research_scientist")).status,200);
    assert.equal((await request("/", "central_admin",null)).status,200);
    const centralOptions=await request("/options", "central_admin",null);
    assert.equal(centralOptions.status,200);
    assert.deepEqual(centralOptions.body.data.sites,[{site_id:2,site_name:"Ballabhgarh"},{site_id:3,site_name:"Belagavi"}],"Options deduplicate sites while retaining per-site villages");
    assert.equal(centralOptions.body.data.localities.length,3);
    assert.equal((await request("/:responseId/mark","central_admin",null,{responseId:"f1"})).status,200,"Central admin can reach UF marking without site assignment");
    assert.equal(markTransactions,1);
    assert.equal((await request("/attachments/:id", "site_research_scientist", 2, { id: "../image" })).status, 404);
    assert.equal((await request("/attachments/:id", "site_research_scientist", 2, { id: "foreign" })).status, 404);
  } finally { (db as any).execute = original; (db as any).transaction = originalTransaction; }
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
      create table user_area_assignments(user_id text,site_id int,locality_code text,active_from date,active_to date,role text default 'site_research_scientist');
      create table data_access_profiles(profile_id text,staff_id text,can_access_pii boolean,can_access_raw_crfs boolean);
      create table study_sites(site_id int,site_name text);
      create table study_localities(site_id int,locality_code text,locality_name text);
      create table households(household_id text,site_id int,locality_code text,household_head_name text,address text);
      create table household_members(household_member_id text,household_id text,site_id int,locality_code text,name text);
      create table eligible_women(woman_id text,household_member_id text,household_id text,site_id int,locality_code text);
      create table pregnancies(pregnancy_id text,household_member_id text,household_id text,site_id int,locality_code text);
      create table form_responses(form_response_id text primary key,form_code text,household_id text,site_id int,locality_code text,subject_id text,response_status text,submitted_by_user_id text,answers_json jsonb);
      create table form_attachments(attachment_id text primary key,form_response_id text,form_code text,household_id text,woman_id text,question_name text,uploaded_by_user_id text,display_name text,report_sequence int,image_sequence int,ultrasound_date date,relative_path text,mime_type text);
      insert into users values('scientist',2,'site_research_scientist',true,'s'),('other-scientist',2,'site_research_scientist',true,'s2'),('foreign-scientist',3,'site_research_scientist',true,'s3'),('central',null,'central_admin',true,'central-staff');
      insert into user_area_assignments values('scientist',2,'60',null,null);
      insert into study_sites values(2,'Ballabhgarh'),(3,'Belagavi');
      insert into study_localities values(2,'60','Naryala'),(2,'61','Jaya'),(3,'03','Foreign village');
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
        ('foreign-image','foreign','PEF','h2','m3','pef_ultrasound_reports','worker3','Foreign',1,1,null,'imageuploads/foreign.jpg','image/jpeg');
      alter table form_responses add column created_offline_at timestamptz,add column synced_at timestamptz,add column created_at timestamptz;
      update form_responses set created_at='2026-12-03 12:00Z',synced_at='2026-12-02 12:00Z';
      update form_responses set created_offline_at='2026-11-30 18:30Z' where form_response_id='f1';
      update form_responses set synced_at='2026-12-01 18:29:59.999Z' where form_response_id='f2';`);
    await client.query(`insert into form_attachments select 'anc2',form_response_id,form_code,household_id,woman_id,'pef_anc_card_image',uploaded_by_user_id,'ANC second image',report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='a2';
      insert into form_attachments select 'pff-anc',form_response_id,form_code,household_id,woman_id,'pff_anc_card_image',uploaded_by_user_id,'PFF ANC',report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='pff';
      insert into form_attachments select 'wrong-woman-anc',form_response_id,form_code,household_id,woman_id,'pef_anc_card_image',uploaded_by_user_id,display_name,report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='wrong-woman';
      insert into form_attachments select 'wrong-uploader-anc',form_response_id,form_code,household_id,woman_id,'pef_anc_card_image',uploaded_by_user_id,display_name,report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='wrong-uploader';
      insert into form_attachments select 'wrong-household-anc',form_response_id,form_code,household_id,woman_id,'pef_anc_card_image',uploaded_by_user_id,display_name,report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='wrong-household';
      insert into form_attachments select 'foreign-anc',form_response_id,form_code,household_id,woman_id,'pef_anc_card_image',uploaded_by_user_id,display_name,report_sequence,image_sequence,ultrasound_date,relative_path,mime_type from form_attachments where attachment_id='foreign-image';`);
    const ancList = async (query = {}, scientist: Parameters<typeof ufManagerListSql>[0]=actor) => (await run.execute(ufManagerListSql(scientist,ufManagerPagination(query),ufManagerFilters(query),"anc"))).rows[0];
    assert.equal((await ancList({},centralActor)).total,3,"Central admin sees ANC cards across all sites");
    assert.deepEqual((await run.execute(ufManagerOptionsSql(centralActor))).rows.map(row=>row.locality_code),["60","61","03"]);
    assert.deepEqual((await run.execute(ufManagerOptionsSql(centralActor))).rows.map(row=>row.site_id),[2,2,3]);
    assert.equal((await run.execute(ufManagerOptionsSql(centralActor))).rows[2].site_name,"Belagavi");
    assert.equal((await ancList({site_id:"3"},centralActor)).total,1,"Central ANC site filter selects foreign site exactly");
    assert.equal((await ancList({site_id:"2",locality_code:"03"},centralActor)).total,0,"Site and village filters intersect");
    assert.equal((await ancList({site_id:"3"})).total,0,"Forged scientist site filter never broadens scope");
    assert.deepEqual((await run.execute(ufManagerOptionsSql(actor))).rows.map(row=>row.locality_code),["60"],"Scientist ANC options contain only assigned village");
    await client.query("update user_area_assignments set active_to=current_date-1 where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Expired village allocation cannot expose ANC cards");
    assert.equal((await run.execute(ufManagerImagesSql(actor))).rows.length,0,"Expired allocation also denies ultrasound reads");
    assert.equal((await run.execute(ufManagerImagesSql(actor,"anc"))).rows.length,0,"Expired allocation denies direct image reads too");
    assert.deepEqual((await run.execute(ufManagerOptionsSql(actor))).rows,[]);
    assert.equal((await ancList({},centralActor)).total,3,"Central access does not require village allocations");
    await client.query("update user_area_assignments set active_to=null,active_from=current_date+1 where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Future village allocation cannot expose ANC cards");
    await client.query("update user_area_assignments set active_from=null,role='field_worker' where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Previous role allocation cannot grant scientist access");
    await client.query("update user_area_assignments set role='site_research_scientist',locality_code='61' where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Unassigned same-site village is denied");
    await client.query("update user_area_assignments set site_id=3,locality_code='03' where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Foreign-site allocation cannot override current scientist site");
    await client.query("delete from user_area_assignments where user_id='scientist'");
    assert.equal((await ancList()).total,0,"Scientist with no village allocations sees no ANC cards");
    assert.deepEqual((await run.execute(ufManagerOptionsSql(actor))).rows,[]);
    await client.query("insert into user_area_assignments values('scientist',2,'60',null,null)");
    const ancBeforeReviewTable=await ancList();
    assert.equal(ancBeforeReviewTable.total,2,"ANC display has no review-table dependency");
    assert.deepEqual(ancBeforeReviewTable.rows[0].images.map((image:any)=>image.attachment_id),["anc","anc2"]);
    assert.equal(ancBeforeReviewTable.rows[1].images[0].attachment_id,"pff-anc");
    assert.equal(ancBeforeReviewTable.rows[0].marked_attachment_id,null);
    assert.equal(ancBeforeReviewTable.rows[0].images[0].relative_path,undefined);
    assert.equal((await ancList({q:"head 1",locality_code:"60",form_code:"PEF",date:"2026-12-01"})).rows[0].images.length,2);
    assert.equal((await ancList({date_from:"2026-11-30",date_to:"2026-12-01",form_code:"PFF"})).total,1);
    assert.equal((await ancList({locality_code:"03"})).total,0);
    assert.equal((await ancList({page_size:"1",page:"2"})).rows[0].form_response_id,"f2");
    assert.equal((await ancList({}, {sub:"scientist",site_id:3})).total,0);
    assert.deepEqual((await run.execute(ufManagerImagesSql(actor,"anc"))).rows.map(row=>row.attachment_id).sort(),["anc","anc2","pff-anc"],"ANC image authorization excludes ultrasound, foreign and mismatched attachments");
    const migration = await readFile(new URL("../../../../deploy/sql/2026-12-01-ultrasound-image-reviews.sql", import.meta.url), "utf8");
    await client.query(migration);
    await client.query(migration); // Additive application is repeatable.
    await second.query(`set search_path to ${schemaName}`);
    const list = async (query = {}) => (await run.execute(ufManagerListSql(actor, ufManagerPagination(query),ufManagerFilters(query)))).rows[0];
    assert.equal((await run.execute(ufManagerListSql(centralActor,ufManagerPagination({})))).rows[0].total,3,"Central admin sees ultrasound forms across sites");
    await client.query("insert into data_access_profiles values('central-denied','central-staff',false,false)");
    assert.equal((await ancList({},centralActor)).total,3,"Central admin retains full access independent of restricted staff profiles");
    await client.query("update users set active=false where user_id='central'");
    assert.equal((await ancList({},centralActor)).total,0,"Disabled central admin is denied");
    await client.query("update users set active=true,role='site_research_scientist',site_id=2 where user_id='central'");
    assert.equal((await ancList({},centralActor)).total,0,"Stale central JWT cannot elevate a now-scientist actor");
    await client.query("update users set role='central_admin',site_id=null where user_id='central'");
    const centralSiteList=async (query={})=>(await run.execute(ufManagerListSql(centralActor,ufManagerPagination(query),ufManagerFilters(query)))).rows[0];
    assert.equal((await centralSiteList({site_id:"2"})).total,2);
    assert.equal((await centralSiteList({site_id:"3",locality_code:"03",form_code:"PEF"})).total,1);
    assert.equal((await centralSiteList({site_id:"99"})).total,0);
    assert.equal((await centralSiteList({site_id:"9007199254740991"})).total,0,"Safe integer site IDs beyond DB int range return empty results without SQL overflow");
    assert.equal((await run.execute(ufManagerListSql(actor,ufManagerPagination({}),ufManagerFilters({site_id:"3"})))).rows[0].total,0,"Scientist cannot forge cross-site UF filter");
    const pending = await list();
    assert.equal(pending.total, 2);
    assert.deepEqual(pending.rows[0].images.map((image: any) => image.attachment_id), ["a1", "a2", "a3"]);
    assert.equal(pending.rows[0].individual_id, "m1");
    assert.equal(pending.rows[1].woman_name, "Woman 1");
    assert.equal(pending.rows[0].images[0].relative_path, undefined);
    assert.equal((await list({ page: "99" })).total, 2);
    assert.deepEqual((await list({ page: "99" })).rows, []);
    assert.deepEqual((await run.execute(ufManagerOptionsSql(actor))).rows.map(row=>row.locality_code),["60"],"Options include only actively assigned own-site villages");
    assert.deepEqual((await run.execute(ufManagerOptionsSql({sub:"scientist",site_id:3}))).rows,[],"Stale site claim cannot leak locality options");
    assert.equal((await list({locality_code:"03"})).total,0,"Foreign locality cannot return uploads");
    assert.equal((await list({locality_code:"6"})).total,0,"Village matching is exact");
    assert.equal((await list({locality_code:"60",form_code:"PEF",q:"  wOMAN 1  ",date:"2026-12-01"})).total,1);
    assert.equal((await list({locality_code:"60",form_code:"PEF",q:"Woman 1",date:"2026-12-01"})).rows[0].images.length,3,"Filters retain all images within the matched form");
    for(const q of ["h1","m1","head 1","Woman 1","Address 1"]) assert.equal((await list({q})).total,2,`Search includes ${q}`);
    for(const q of ["%","_","a%","a_","\\"]) assert.equal((await list({q})).total,0,"Search punctuation is literal, never SQL wildcards");
    await client.query("update households set address=$1 where household_id='h1'",["Address 1 100%_ready\\cabinet"]);
    assert.equal((await list({q:"100%_ready\\cabinet"})).total,2,"Literal punctuation can still find stored text");
    assert.equal((await list({date:"2026-12-01"})).total,2,"Includes both endpoint instants in IST using offline timestamp precedence");
    assert.equal((await list({date:"2026-11-30"})).total,0);
    assert.equal((await list({date_from:"2026-11-30",date_to:"2026-12-01"})).total,2);
    await client.query("update form_responses set synced_at='2026-12-01 18:30Z' where form_response_id='f2'");
    assert.equal((await list({date:"2026-12-01"})).total,1,"Exact next-day midnight is excluded");
    assert.equal((await list({date:"2026-12-02"})).total,1);
    await client.query("update form_responses set synced_at=null,created_at='2026-12-01 18:29:59.999Z' where form_response_id='f2'");
    assert.equal((await list({date:"2026-12-01"})).total,2,"Receipt fallback uses created_at only when other timestamps are missing");
    const one=await list({page_size:"1",locality_code:"60",date:"2026-12-01"});
    assert.equal(one.total,2);assert.equal(one.rows.length,1);
    assert.equal((await list({page_size:"1",page:"2",date:"2026-12-01"})).rows[0].form_response_id,"f2");
    for (const stale of [{ sub: "scientist", site_id: 3 }, { sub: "missing", site_id: 2 }]) {
      assert.equal((await run.execute(ufManagerListSql(stale, ufManagerPagination({})))).rows[0].total, 0);
    }
    await client.query("insert into data_access_profiles values('denied','s',true,false)");
    assert.equal((await list()).total, 0, "Fresh raw CRF capability is enforced");
    assert.equal((await ancList()).total,0,"ANC requires fresh PII/raw access too");
    assert.deepEqual((await run.execute(ufManagerOptionsSql(actor))).rows,[],"Options enforce fresh capabilities too");
    await client.query("delete from data_access_profiles where profile_id='denied'");
    await client.query("update users set active=false where user_id='scientist'");
    assert.equal((await list()).total, 0);
    assert.equal((await ancList()).total,0,"Disabled scientist cannot view ANC cards");
    await client.query("update users set active=true where user_id='scientist'");
    const before = (await client.query("select jsonb_agg(to_jsonb(f) order by form_response_id) data from form_responses f")).rows[0].data;
    async function mark(connection: Client, scientist: Parameters<typeof markUltrasoundImage>[1], image: string, response = "f1") {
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
    assert.equal((await mark(client,{sub:"other-scientist",site_id:2},"a1")).status,"missing","Unassigned scientist cannot mark ultrasound");
    await client.query("insert into user_area_assignments values('other-scientist',2,'60',null,null)");
    const raced = await Promise.all([mark(client, actor, "a1"), mark(second, { sub: "other-scientist", site_id: 2 }, "a2")]);
    assert.deepEqual(raced.map(result => result.status).sort(), ["conflict", "marked"]);
    const winner = (await client.query("select * from ultrasound_image_reviews where form_response_id='f1'")).rows[0];
    assert.equal((await mark(client, actor, winner.attachment_id)).status, "marked", "Same selection is idempotent");
    assert.equal((await client.query("select * from ultrasound_image_reviews")).rows.length, 1);
    assert.equal((await list()).total, 1);
    assert.equal((await list({ tab: "marked" })).rows[0].marked_attachment_id, winner.attachment_id);
    assert.equal((await list({tab:"marked",form_code:"PEF",locality_code:"60",date:"2026-12-01",q:"Woman 1"})).total,1);
    assert.equal((await list({tab:"marked",form_code:"PFF"})).total,0);
    assert.equal((await list({tab:"pending",form_code:"PFF",date:"2026-12-01"})).total,1);
    assert.equal((await list({tab:"marked",page:"2",page_size:"1",date:"2026-12-01"})).total,1);
    assert.deepEqual((await list({tab:"marked",page:"2",page_size:"1",date:"2026-12-01"})).rows,[]);
    assert.equal((await ancList()).total,2,"Marking an ultrasound never moves or hides ANC rows");
    assert.equal((await ancList({tab:"marked"})).total,2,"ANC has no mark-state filter even if a caller supplies one");
    assert.equal((await ancList()).rows[0].marked_attachment_id,null,"ANC never exposes ultrasound review selection");
    assert.equal((await mark(client,centralActor,"foreign-image","foreign")).status,"marked","Central admin can mark a dating image across sites");
    assert.equal((await mark(client,centralActor,"foreign-anc","foreign")).status,"missing","Central admin cannot mark ANC cards as ultrasound");
    assert.equal((await run.execute(ufManagerListSql(centralActor,ufManagerPagination({tab:"marked"})))).rows[0].total,2);
    assert.equal((await centralSiteList({tab:"marked",site_id:"3"})).total,1,"Site filter also selects marked ultrasound rows");
    assert.equal((await centralSiteList({tab:"pending",site_id:"3"})).total,0);
    await assert.rejects(client.query("insert into ultrasound_image_reviews values('f2','a1','scientist',now())"), /foreign key/);
    assert.deepEqual((await client.query("select jsonb_agg(to_jsonb(f) order by form_response_id) data from form_responses f")).rows[0].data, before);
  } finally {
    await client.query("rollback");
    await client.query(`drop schema if exists ${schemaName} cascade`);
    await Promise.all([client.end(), second.end()]);
  }
});


test("upload-only UUF reports participate in ultrasound review, never ANC review", () => {
  const ultrasound = dialect.sqlToQuery(ufManagerImagesSql(actor)).sql;
  const anc = dialect.sqlToQuery(ufManagerImagesSql(actor, "anc")).sql;
  assert.ok(ultrasound.includes("f.form_code='UF' and a.question_name='uf_ultrasound_reports'"));
  assert.ok(!anc.includes("uf_ultrasound_reports"));
  assert.ok(ultrasound.includes("a.uploaded_by_user_id=f.submitted_by_user_id"));
  assert.ok(ultrasound.includes("p.household_member_id=m.household_member_id"));
});
