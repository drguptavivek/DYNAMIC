import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { resumableLegacyUufDraftCondition, unusedLegacyUufCondition } from "./legacyUufRetirement";

test("UF retirement preserves the resume path for exact active drafts and started work", () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`create table follow_up_tasks(task_id text,task_type text,status text,completed_at text,subject_id text,household_id text,site_id int,locality_code text);
      create table questionnaire_drafts(task_id text,form_code text,draft_status text,subject_id text,household_id text,site_id int,locality_code text);
      create table form_responses(task_id text,response_status text);`);
    for (const [id,code,status] of [["unused","UF","planned"],["draft","UF","planned"],["started","UF","in_progress"],["wrong-woman","UF","planned"],["submitted-draft","UF","planned"],["complete","UF","completed"],["pff","PFF","planned"]]) {
      db.prepare("insert into follow_up_tasks values(?,?,?,null,'woman-pregnancy','house',1,'01')").run(id,code,status);
    }
    for (const [id,status,subject] of [["draft","active","woman-pregnancy"],["wrong-woman","active","other-pregnancy"],["submitted-draft","submitted","woman-pregnancy"]]) {
      db.prepare("insert into questionnaire_drafts values(?,'UF',?,?, 'house',1,'01')").run(id,status,subject);
    }
    const selected = (condition: ReturnType<typeof unusedLegacyUufCondition>) => {
      const query = new PgDialect().sqlToQuery(condition!);
      return db.prepare("select task_id from follow_up_tasks where " + query.sql.replace(/\$\d+/g,"?") + " order by task_id").all(...query.params).map((r: any) => r.task_id);
    };
    assert.deepEqual(selected(resumableLegacyUufDraftCondition()),["draft"]);
    assert.deepEqual(selected(unusedLegacyUufCondition()),["submitted-draft","unused","wrong-woman"]);
    db.exec("insert into form_responses values('unused','primary')");
    assert.deepEqual(selected(unusedLegacyUufCondition()),["submitted-draft","wrong-woman"]);
  } finally { db.close(); }
});
