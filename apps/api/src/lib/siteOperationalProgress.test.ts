import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { PgDialect } from "drizzle-orm/pg-core";
import { assembleSiteOperationalProgress, emptySiteOperationalProgress, siteOperationalProgressSql } from "./siteOperationalProgress";
import { assembleSiteFormTotals } from "./siteFormTotals";

test("operational progress partitions unique households and tasks without inflated assignments or drafts", (t) => {
  let DatabaseSync;
  try { ({ DatabaseSync } = createRequire(import.meta.url)("node:sqlite")); }
  catch { t.skip("Isolated SQL verification requires Node 22+"); return; }
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`create table study_sites(site_id integer);
    create table households(household_id text,site_id integer,cohort_status text,baseline_enrollment_status text,closed_reason text);
    create table form_responses(household_id text,site_id integer,form_code text,response_status text,answers_json text,task_id text);
    create table questionnaire_drafts(household_id text,site_id integer,form_code text,draft_status text,submitted_form_response_id text,task_id text);
    create table field_worker_household_assignments(household_id text,user_id text);
    create table users(user_id text,site_id integer,role text,active integer);
    create table follow_up_tasks(task_id text,site_id integer,form_code text,task_type text,status text,action_state text,form_availability text,window_start text,target_date text,deadline_date text,household_id text);
    create table eligible_women(site_id integer);
    create table pregnancies(site_id integer,pregnancy_status text);
    insert into study_sites values(1),(2),(9);
    insert into households(household_id,site_id,cohort_status,baseline_enrollment_status) values('done',1,null,'enrolled'),('draft',1,null,'pending'),('left',1,null,'pending'),('excluded',1,'excluded','not_enrolled'),('other',2,null,'pending');
    insert into users values('worker',1,'field_worker',1),('shared',1,'field_worker',1),('inactive',1,'field_worker',0),('wrong-site',2,'field_worker',1),('manager',1,'site_data_manager',1);
    insert into field_worker_household_assignments values('draft','worker'),('draft','shared'),('left','inactive'),('left','wrong-site'),('left','manager');
    insert into form_responses(household_id,site_id,form_code,response_status,answers_json) values('done',1,'HHQ','primary','{"hhq_result_interview":1}'),('left',1,'HHQ','duplicate','{"hhq_result_interview":1}');
    insert into questionnaire_drafts values('done',1,'HHQ','active',null,'completed'),('draft',1,'HHQ','active',null,'draft-task'),('draft',1,'HHQ','active',null,'draft-task'),('excluded',1,'HHQ','active',null,null),('left',1,'HHQ','archived',null,null),('other',1,'HHQ','active',null,null);
    insert into eligible_women values(1),(1),(2);
    insert into pregnancies values(1,'active'),(1,'enrolled'),(1,'closed'),(2,'active');`);
  const task = sqlite.prepare("insert into follow_up_tasks(task_id,site_id,form_code,task_type,status,action_state,form_availability,window_start,target_date,deadline_date) values(?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, code: string, status: string, window = "2026-11-01", deadline = "2026-11-03", action = "enabled", site = 1) => task.run(id, site, code, code, status, action, "available", window, "2026-11-10", deadline);
  add("completed", "HHQ", "completed");
  add("draft-task", "HHQ", "planned");
  add("pending-task", "WQ", "due");
  add("baseline-future-target", "HHQ", "planned", "2027-01-01", "2027-02-01");
  add("upcoming", "PEF", "planned", "2027-01-01", "2027-02-01");
  add("disabled", "PEF", "planned", "2026-11-01", "2026-11-03", "disabled");
  add("cancelled", "NEW_FORM", "cancelled");
  add("unrecognized", "NEW_FORM", "unknown");
  add("other-site", "HHQ", "completed", "2026-11-01", "2026-11-03", "enabled", 2);
  sqlite.exec(`update form_responses set answers_json='{"hhq_result_interview":10}',task_id='completed' where household_id='done';
    update follow_up_tasks set household_id='done' where task_id='completed';`);
  const run = (site: number | null) => {
    const compiled = new PgDialect().sqlToQuery(siteOperationalProgressSql(site, "2026-11-04"));
    const query = compiled.sql.replace(/::integer|::date/g, "")
      .replaceAll("f.answers_json->>'hhq_result_interview'", "cast(json_extract(f.answers_json,'$.hhq_result_interview') as text)")
      .replace(/\$\d+/g, "?");
    return sqlite.prepare(query).all(...compiled.params) as any[];
  };
  try {
    const all = assembleSiteOperationalProgress(run(null));
    const progress = all.get(1)!;
    assert.deepEqual(progress.households, { total: 4, assigned: 1, completed: 1, draft: 1, pending: 1, closed: 1 });
    assert.deepEqual(progress.tasks, { completed: 1, draft: 1, pending: 2, upcoming: 1, closed: 3, overdue: 2 });
    assert.deepEqual(progress.tasks_by_code.PEF, { completed: 0, draft: 0, pending: 0, upcoming: 1, closed: 1, overdue: 0 });
    assert.equal(progress.active_field_workers, 2);
    assert.equal(progress.eligible_women, 2);
    assert.equal(progress.active_pregnancies, 2);
    assert.equal(all.get(2)!.households.pending, 1, "Wrong-site draft cannot color another site household");
    assert.deepEqual([...assembleSiteOperationalProgress(run(2)).keys()], [2], "Manager site filter limits every metric");
    const zero = assembleSiteFormTotals([{ site_id: 9, site_name: "New", form_code: null, count: 0 }], new Date("2026-11-04"), run(9));
    assert.deepEqual(zero.sites[0].progress, emptySiteOperationalProgress());
    sqlite.exec("delete from field_worker_household_assignments");
    const afterDeassign = assembleSiteOperationalProgress(run(1)).get(1)!;
    assert.equal(afterDeassign.households.assigned, 0);
    assert.equal(afterDeassign.households.completed, 1, "Deassignment does not reset completed coverage");
    assert.equal(afterDeassign.tasks.completed, 1);
  } finally { sqlite.close(); }
});


test("scientist operational metrics include only effective assigned villages and their staff", () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`create table study_sites(site_id integer);
    create table users(user_id text,site_id integer,role text,active integer);
    create table user_area_assignments(user_id text,role text,site_id integer,locality_code text,active_from text,active_to text);
    create table households(household_id text,site_id integer,locality_code text,cohort_status text,baseline_enrollment_status text,closed_reason text);
    create table form_responses(household_id text,site_id integer,locality_code text,form_code text,response_status text,answers_json text,task_id text);
    create table questionnaire_drafts(household_id text,site_id integer,locality_code text,form_code text,draft_status text,submitted_form_response_id text,task_id text);
    create table field_worker_household_assignments(household_id text,user_id text);
    create table follow_up_tasks(task_id text,site_id integer,locality_code text,form_code text,task_type text,status text,action_state text,form_availability text,window_start text,target_date text,deadline_date text,household_id text);
    create table eligible_women(site_id integer,locality_code text);
    create table pregnancies(site_id integer,locality_code text,pregnancy_status text);
    insert into study_sites values(1),(2);
    insert into users values('scientist',2,'site_research_scientist',1),('area-worker',2,'field_worker',1),
      ('household-worker',2,'field_worker',1),('hidden-worker',2,'field_worker',1),('old-area-worker',2,'field_worker',1),('inactive',2,'field_worker',0),('wrong-site',1,'field_worker',1);
    insert into user_area_assignments values('scientist','site_research_scientist',2,'11','2026-12-04','2026-12-04'),
      ('scientist','site_research_scientist',2,'12',null,'2026-12-03'),('scientist','site_research_scientist',2,'13','2026-12-05',null),
      ('scientist','site_data_manager',2,'14',null,null),('scientist','site_research_scientist',1,'11',null,null),
      ('area-worker','field_worker',2,'11',null,null),('hidden-worker','field_worker',2,'15',null,null),
      ('old-area-worker','field_worker',2,'11',null,'2026-12-03');
    insert into households values('done',2,'11',null,'enrolled',null),('draft',2,'11',null,'pending',null),('left',2,'11',null,'pending',null),('closed',2,'11','excluded','not_enrolled',null),
      ('hidden',2,'15',null,'enrolled',null),('expired',2,'12',null,'enrolled',null),('future',2,'13',null,'enrolled',null),('wrong-role',2,'14',null,'enrolled',null),('other-site',1,'11',null,'enrolled',null);
    insert into form_responses values('done',2,'11','HHQ','primary','{"hhq_result_interview":1}',null),('hidden',2,'15','HHQ','primary','{"hhq_result_interview":1}',null);
    insert into questionnaire_drafts values('draft',2,'11','HHQ','active',null,'draft-task'),('hidden',2,'15','HHQ','active',null,'hidden-task');
    insert into field_worker_household_assignments values('done','household-worker'),('draft','area-worker'),('hidden','hidden-worker'),('left','inactive'),('left','wrong-site');
    insert into follow_up_tasks values('completed',2,'11','HHQ','HHQ','completed','enabled','available','2026-12-01','2026-12-04','2026-12-05','done'),
      ('draft-task',2,'11','HHQ','HHQ','planned','enabled','available','2026-12-01','2026-12-01','2026-12-03','draft'),
      ('pending',2,'11','WQ','WQ','due','enabled','available','2026-12-01','2026-12-04','2026-12-05','left'),
      ('upcoming',2,'11','PFF','PFF','planned','enabled','available','2026-12-05','2026-12-05','2026-12-06','left'),
      ('closed-task',2,'11','PEF','PEF','cancelled','enabled','available','2026-12-01','2026-12-04','2026-12-05','closed'),
      ('hidden-task',2,'15','HHQ','HHQ','completed','enabled','available','2026-12-01','2026-12-04','2026-12-05','hidden'),
      ('expired-task',2,'12','HHQ','HHQ','completed','enabled','available','2026-12-01','2026-12-04','2026-12-05','expired'),
      ('other-site-task',1,'11','HHQ','HHQ','completed','enabled','available','2026-12-01','2026-12-04','2026-12-05','other-site');
    insert into eligible_women values(2,'11'),(2,'15'),(2,'12'),(2,'13'),(2,'14'),(1,'11');
    insert into pregnancies values(2,'11','active'),(2,'11','closed'),(2,'15','active'),(2,'12','enrolled'),(2,'13','enrolled'),(2,'14','active'),(1,'11','active');`);
  const run = () => {
    const q = new PgDialect().sqlToQuery(siteOperationalProgressSql(2,'2026-12-04',{sub:'scientist',site_id:2}));
    const query = q.sql.replace(/::integer|::date/g,'').replaceAll("f.answers_json->>'hhq_result_interview'", "cast(json_extract(f.answers_json,'$.hhq_result_interview') as text)").replace(/\$\d+/g,'?');
    return assembleSiteOperationalProgress(sqlite.prepare(query).all(...q.params) as any[]);
  };
  try {
    const progress=run().get(2)!;
    assert.deepEqual(progress.households,{total:4,assigned:2,completed:1,draft:1,pending:1,closed:1});
    assert.deepEqual(progress.tasks,{completed:1,draft:1,pending:1,upcoming:1,closed:1,overdue:1});
    assert.equal(progress.tasks_by_code.HHQ.completed,1); assert.equal(progress.tasks_by_code.HHQ.draft,1);
    assert.equal(progress.active_field_workers,2); assert.equal(progress.eligible_women,1); assert.equal(progress.active_pregnancies,1);
    assert.deepEqual([...run().keys()],[2]);
    sqlite.exec("update users set active=0 where user_id='scientist'"); assert.equal(run().size,0);
    sqlite.exec("update users set active=1,site_id=1 where user_id='scientist'"); assert.equal(run().size,0);
    sqlite.exec("update users set site_id=2,role='site_data_manager' where user_id='scientist'"); assert.equal(run().size,0);
    sqlite.exec("update users set role='site_research_scientist' where user_id='scientist'; delete from user_area_assignments where user_id='scientist'"); assert.equal(run().size,0);
  } finally { sqlite.close(); }
});
