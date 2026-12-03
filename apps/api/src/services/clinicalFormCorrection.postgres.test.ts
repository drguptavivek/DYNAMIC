import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import { schema } from "../db";
import { runWithDb } from "../lib/dbContext";
import { listMemberFilledForms, getClinicalFormCorrectionContext, previewClinicalFormCorrection, applyClinicalFormCorrection, readClinicalCorrectionImage } from "./clinicalFormCorrection";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";
import { getMemberCorrectionContext } from "./memberWorkflowCorrection";

const url = process.env.CLINICAL_CORRECTION_TEST_DATABASE_URL;
test("submitted clinical corrections are scoped, source-specific, audited and atomic", { skip: !url }, async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(url!).hostname));
  const owner = new Pool({ connectionString: url, max: 1 }), name = `clinical_${randomUUID().replaceAll("-", "")}`;
  await owner.query(`create schema "${name}"`);
  const pool = new Pool({ connectionString: url, max: 4, options: `-c search_path=${name}` }), database = drizzle(pool, { schema }), dialect = new PgDialect();
  const call = <T>(fn: () => Promise<T>) => runWithDb(database, fn);
  try {
    for (const table of Object.values(schema).filter(value => is(value, PgTable))) {
      const config = getTableConfig(table as PgTable);
      const columns = config.columns.map(column => {
        let value = `"${column.name}" ${column.getSQLType()}${column.primary ? " primary key" : ""}`;
        if (typeof column.default === "string") value += ` default '${column.default.replaceAll("'", "''")}'`;
        else if (typeof column.default === "number" || typeof column.default === "boolean") value += ` default ${column.default}`;
        else if (is(column.default, SQL)) { const query = dialect.sqlToQuery(column.default); if (!query.params.length) value += ` default ${query.sql}`; }
        if (column.isUnique && !column.primary) value += " unique";
        return value;
      });
      await pool.query(`create table "${config.name}" (${columns.join(",")})`);
    }
    await pool.query("create unique index fixture_task_key on follow_up_tasks(task_key)");
    const hh = "2-39-9000-01", member = `${hh}-01`, other = `${hh}-02`, pregnancy = "fixture-pregnancy";
    await database.insert(schema.users).values([
      { user_id: "central", username: "central", role: "central_admin", staff_id: "boss", password_hash: "fixture" },
      { user_id: "manager", username: "manager", role: "site_data_manager", site_id: 2, password_hash: "fixture" },
      { user_id: "scientist", username: "scientist", role: "site_research_scientist", site_id: 2, password_hash: "fixture" },
      { user_id: "worker", username: "worker", role: "field_worker", site_id: 2, password_hash: "fixture" },
    ]);
    await database.insert(schema.dataAccessProfiles).values({ profile_id: "boss-profile", staff_id: "boss", can_access_pii: false, can_access_raw_crfs: false });
    await database.insert(schema.userAreaAssignments).values([
      { assignment_id: "manager-area", user_id: "manager", site_id: 2, locality_code: "39", role: "site_data_manager" },
      { assignment_id: "scientist-area", user_id: "scientist", site_id: 2, locality_code: "39", role: "site_research_scientist" },
    ]);
    await database.insert(schema.households).values({ household_id: hh, site_id: 2, locality_code: "39", structure_map_id: "9000", household_number: "01", baseline_completed_date: "2026-11-01", baseline_enrollment_status: "enrolled", cohort_status: "active" });
    for (const [id, number] of [[member, 1], [other, 2]] as const) await database.insert(schema.householdMembers).values({ household_member_id: id, household_id: hh, site_id: 2, locality_code: "39", member_number: number, name: id, sex: 2, reported_age_years: 25, marital_status: 1, member_status: "active", usual_resident: true });
    await database.insert(schema.eligibleWomen).values({ woman_id: member, household_member_id: member, household_id: hh, site_id: 2, locality_code: "39", wq_status: "completed", eligibility_start_date: "2026-11-01" });
    await database.insert(schema.pregnancies).values({ pregnancy_id: pregnancy, woman_id: member, household_member_id: member, household_id: hh, site_id: 2, locality_code: "39", pregnancy_sequence: 1 });
    await database.insert(schema.fieldWorkerHouseholdAssignments).values({ assignment_id: "allocation", household_id: hh, user_id: "worker", assigned_by_user_id: "manager", assigned_at: new Date(), updated_at: new Date() });
    for (const [id, code, subject, answers] of [
      ["bwq", "WQ", member, { wq_pregnant: 2, wq_husband_partner_mobile_holder_name: "Original", wq_interview_date: "2026-11-01" }],
      ["pef", "PEF", pregnancy, { pef_current_address: "Original" }],
      ["pff", "PFF", pregnancy, { pff_current_address: "Original", pff_pregnancy_status: 1 }],
      ["other-bwq", "WQ", other, { wq_husband_partner_mobile_holder_name: "Other member" }],
    ] as const) await database.insert(schema.formResponses).values({ form_response_id: id, response_id: id, household_id: hh, site_id: 2, locality_code: "39", form_code: code, form_version: "fixture", subject_type: code === "WQ" ? "woman" : "pregnancy", subject_id: subject, answers_json: answers, created_offline_at: new Date("2026-11-01T08:00Z"), submitted_by_user_id: "worker" });
    const originals = await database.select().from(schema.formResponses), allocations = await database.select().from(schema.fieldWorkerHouseholdAssignments);
    const context = (id: string, actor = "manager") => call(() => getClinicalFormCorrectionContext(member, id, actor));
    const preview = (id: string, answers: Record<string, any>, actor = "manager") => call(() => previewClinicalFormCorrection(member, id, actor, { form_response_id: id, answers, reason: "Verified correction" }));
    const apply = (id: string, answers: Record<string, any>, token: string, actor = "manager") => call(() => applyClinicalFormCorrection(member, id, actor, { form_response_id: id, answers, reason: "Verified correction", preview_token: token }));
    assert.deepEqual((await call(() => listMemberFilledForms(member, "scientist"))).map(form => form.form_response_id).sort(), ["bwq", "pef", "pff"]);
    await assert.rejects(context("other-bwq"), /belongs to this member/);
    await assert.rejects(context("bwq", "worker"), /cannot correct/);
    for (const [id, field] of [["bwq", "wq_husband_partner_mobile_holder_name"], ["pef", "pef_current_address"], ["pff", "pff_current_address"]]) {
      const before = await context(id), next = { ...before.answers, [field]: "Corrected" };
      assert.ok(JSON.stringify(before.definition).includes(field), `${id}/${before.form_code}: missing ${field}`);
      const plan = await preview(id, next); assert.equal(plan.can_apply, true, JSON.stringify(plan));
      assert.equal((await context(id)).answers[field], "Original");
      await apply(id, next, plan.preview_token);
      assert.equal((await context(id)).answers[field], "Corrected");
      await assert.rejects(apply(id, next, plan.preview_token), /changed/);
    }
    assert.deepEqual(await database.select().from(schema.formResponses), originals);
    assert.deepEqual(await database.select().from(schema.fieldWorkerHouseholdAssignments), allocations);
    assert.equal((await database.select().from(schema.followUpTasks)).length, 0);
    assert.equal((await database.select().from(schema.adminCorrections)).length, 3);
    assert.equal((await database.select().from(schema.adminCorrectionEvents)).length, 3);
    await assert.rejects(preview("pef", { ...(await context("pef")).answers, pef_pregnancy_id: "forged" }), /read-only/);
    assert.equal((await preview("pff", { ...(await context("pff")).answers, pff_visit_date: "2026-11-02" })).can_apply, false);
    const stale = { ...(await context("pef")).answers, pef_current_address: "Again" }, plan = await preview("pef", stale);
    await database.update(schema.householdMembers).set({ name: "Concurrent change" }).where(eq(schema.householdMembers.household_member_id, member));
    await assert.rejects(apply("pef", stale, plan.preview_token), /changed/);
    const failed = await preview("pef", stale);
    await pool.query("create function fail_audit() returns trigger language plpgsql as $$ begin raise exception 'fixture audit failure'; end $$");
    await pool.query("create trigger fail_audit before insert on admin_correction_events for each row execute function fail_audit()");
    await assert.rejects(apply("pef", stale, failed.preview_token));
    await pool.query("drop trigger fail_audit on admin_correction_events");
    assert.equal((await context("pef")).answers.pef_current_address, "Corrected");
    assert.equal((await database.select().from(schema.adminCorrections)).length, 3);
    await database.update(schema.userAreaAssignments).set({ active_to: "2000-01-01" }).where(eq(schema.userAreaAssignments.assignment_id, "manager-area"));
    await assert.rejects(context("bwq"), /outside/);
    await assert.rejects(call(() => listMemberFilledForms(member, "manager")), /outside/);
    await assert.rejects(call(() => readClinicalCorrectionImage(member, "pef", "missing", "manager")), /outside/);
    assert.equal((await context("bwq", "central")).form_code, "WQ");
    await database.update(schema.users).set({ site_id: 3 }).where(eq(schema.users.user_id, "scientist"));
    await assert.rejects(context("pef", "scientist"), /outside/);
    await database.update(schema.users).set({ site_id: 2 }).where(eq(schema.users.user_id, "scientist"));
    await database.update(schema.userAreaAssignments).set({ role: "field_worker" }).where(eq(schema.userAreaAssignments.assignment_id, "scientist-area"));
    await assert.rejects(context("pef", "scientist"), /outside/);
    await assert.rejects(call(() => readClinicalCorrectionImage(member, "pef", "missing", "central")), /Image not found/);
    // A fresh member with no later clinical evidence can safely change the BWQ pregnancy pathway.
    const own = await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, "other-bwq"));
    await database.update(schema.formResponses).set({ answers_json: { ...own[0].answers_json as object, wq_pregnancy_tracking_eligible: 2, wq_pregnant: 2, wq_interview_date: "2026-11-01" } }).where(eq(schema.formResponses.form_response_id, "other-bwq"));
    const raw = (await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, "other-bwq")))[0];
    const next = { ...await call(() => getEffectiveFormAnswers(raw)), wq_pregnant: 1 };
    const wp = await call(() => previewClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: next, reason: "Verified pregnancy" }));
    assert.equal(wp.can_apply, true, JSON.stringify(wp)); assert.ok(wp.tasks_to_create.some(task => task.form_code === "PEF"));
    await call(() => applyClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: next, reason: "Verified pregnancy", preview_token: wp.preview_token }));
    assert.equal((await call(() => getMemberCorrectionContext(other, "central"))).current.wq_pregnant, 1);
    assert.deepEqual((await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, "other-bwq")))[0].answers_json, raw.answers_json);
    const corrected = await call(() => getClinicalFormCorrectionContext(other, "other-bwq", "central"));
    const no = { ...corrected.answers, wq_pregnant: 2 };
    const np = await call(() => previewClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: no, reason: "Verified follow-up correction" }));
    assert.equal(np.can_apply, true, JSON.stringify(np)); assert.ok(np.tasks_to_withdraw.some(task => task.form_code === "PEF"));
    await call(() => applyClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: no, reason: "Verified follow-up correction", preview_token: np.preview_token }));
    assert.equal((await call(() => getMemberCorrectionContext(other, "central"))).current.wq_pregnant, 2);
  } finally { await pool.end(); await owner.query(`drop schema "${name}" cascade`); await owner.end(); }
});



