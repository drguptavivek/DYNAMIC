import { listFilledForms } from "./filledForms";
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
import { getMemberCorrectionContext, getMemberCorrectionDraftReview, previewMemberWorkflowCorrection } from "./memberWorkflowCorrection";
import { generatePregnancyEnrollmentTaskDescriptors } from "@dynamic/event-core";
import { writeTasksFromDescriptors } from "./taskWriter";
import { rebuildPregnancyProjection } from "./projectionReplay";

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
    const listed = await call(() => listFilledForms("central", { form_code: "PEF", search: member }));
    assert.equal(listed.meta.total, 1);
    assert.equal((await call(() => listFilledForms("central", { form_code: "PEF", search: other }))).meta.total, 0);
    assert.equal((await call(() => listFilledForms("central", { form_code: "WQ", search: member }))).meta.total, 1);
    assert.equal((await call(() => listFilledForms("central", { search: "%" }))).meta.total, 0);
    assert.equal(listed.data[0].household_member_id, member);
    assert.equal(listed.data[0].form_response_id, "pef");
    assert.ok(!("answers_json" in listed.data[0]));
    assert.ok("pffs" in listed.data[0]);
    assert.deepEqual(listed.data[0].pffs.map(v => v.form_response_id), ["pff"]);
    assert.equal((await call(() => listFilledForms("scientist", { per_page: "2" }))).data.length, 2);
    await assert.rejects(call(() => listFilledForms("worker", {})), /cannot correct/);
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
    assert.equal((await preview("pff", { ...(await context("pff")).answers, pff_visit_date: "2026-11-02" })).can_apply, true);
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
    assert.equal((await call(() => listFilledForms("manager", {}))).meta.total, 0);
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
    // Enrollment correction replaces only this pregnancy's unfinished canonical schedule.
    const third = `${hh}-03`, scheduleId = "schedule-pregnancy", sourceId = "schedule-pef";
    await database.insert(schema.householdMembers).values({ household_member_id: third, household_id: hh, site_id: 2, locality_code: "39", member_number: 3, name: "Schedule member", sex: 2, reported_age_years: 25, marital_status: 1, member_status: "active", usual_resident: true });
    await database.insert(schema.eligibleWomen).values({ woman_id: third, household_member_id: third, household_id: hh, site_id: 2, locality_code: "39", wq_status: "completed", tracking_status: "enrolled" });
    await database.insert(schema.pregnancies).values({ pregnancy_id: scheduleId, woman_id: third, household_member_id: third, household_id: hh, site_id: 2, locality_code: "39", pregnancy_sequence: 1, pregnancy_status: "enrolled", enrollment_date: "2026-05-12" });
    const pefAnswers = { pef_pregnancy_id: third + "-1", pef_enrollment_date: "2026-05-12", pef_on_spot_upt_result: 1, pef_any_time_during_pregnancy_ultrasound: 2 };
    await database.insert(schema.formResponses).values({ form_response_id: sourceId, response_id: sourceId, household_id: hh, site_id: 2, locality_code: "39", form_code: "PEF", form_version: "fixture", subject_type: "pregnancy", subject_id: scheduleId, answers_json: pefAnswers, created_offline_at: new Date("2026-11-28T08:00Z"), submitted_by_user_id: "worker" });
    await database.insert(schema.domainEvents).values({ event_id: "enrolled", event_type: "pregnancy_enrolled", site_id: 2,
      locality_code: "39", household_id: hh, subject_type: "pregnancy", subject_id: scheduleId, form_response_id: sourceId,
      event_datetime: new Date("2026-11-28T08:00Z"), apply_status: "applied" });
    const findSchedule = () => call(() => listFilledForms("central", { form_code: "PEF", search: sourceId }));
    assert.equal((await findSchedule()).data[0].household_member_id, third);
    assert.equal((await findSchedule()).data[0].enrollment_date, "2026-05-12");
    assert.equal((await call(() => listFilledForms("central", { form_code: "PEF", search: "Schedule member" }))).meta.total, 1);
    const unvisited = (await findSchedule()).data[0];
    assert.ok("pffs" in unvisited && unvisited.pffs.length === 0);
    const descriptors = (enrollment_date: string) => generatePregnancyEnrollmentTaskDescriptors({ household_id: hh, pregnancy_id: scheduleId, woman_id: third, enrollment_date, usg_available: false, source_event_id: sourceId });
    await call(() => writeTasksFromDescriptors(descriptors("2026-05-12")));
    let scheduleReviews: {draft_id:string;review_token:string}[] = [];
    const schedulePreview = (answers: Record<string, any>) => call(() => previewClinicalFormCorrection(third, sourceId, "central", { form_response_id: sourceId, answers, reason: "Verified enrollment date", draft_withdrawals: scheduleReviews }));
    const scheduleApply = (answers: Record<string, any>, preview_token: string) => call(() => applyClinicalFormCorrection(third, sourceId, "central", { form_response_id: sourceId, answers, reason: "Verified enrollment date", draft_withdrawals: scheduleReviews, preview_token }));
    const oldTasks = await database.select().from(schema.followUpTasks);
    assert.ok(oldTasks.length > 1);
    const correctedDate = { ...pefAnswers, pef_enrollment_date: "2026-11-28" };
    const heldTask = oldTasks.find(task => task.form_code === "PFF")!;
    const payload = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 1 };
    await database.insert(schema.questionnaireDrafts).values({ draft_id: "schedule-draft", context_key: "schedule-context", form_code: "PFF", task_id: heldTask.task_id, subject_type: "pregnancy", subject_id: scheduleId, household_id: hh, site_id: 2, locality_code: "39", user_id: "worker", device_id: "device", json_payload: payload, completion_state: { section: 2 }, draft_status: "active", client_created_at: new Date(), client_updated_at: new Date(), server_updated_at: new Date() });
    const draftBlocked = await schedulePreview(correctedDate);
    assert.equal(draftBlocked.can_apply, false); assert.equal(draftBlocked.drafts_to_withdraw[0].draft_id, "schedule-draft");
    const draftReview = await call(() => getMemberCorrectionDraftReview(third, "schedule-draft", "central"));
    assert.deepEqual(draftReview.additional_answers, payload);
    scheduleReviews = [{ draft_id: draftReview.draft_id, review_token: draftReview.review_token }];
    const datePlan = await schedulePreview(correctedDate);
    assert.equal(datePlan.can_apply, true, JSON.stringify(datePlan));
    assert.equal(datePlan.tasks_to_withdraw.length, oldTasks.length);
    assert.equal(datePlan.tasks_to_create.length, descriptors("2026-11-28").length);
    // An audit failure rolls back task withdrawal, new tasks and the typed enrollment date together.
    await pool.query("create trigger fail_audit before insert on admin_correction_events for each row execute function fail_audit()");
    await assert.rejects(scheduleApply(correctedDate, datePlan.preview_token));
    await pool.query("drop trigger fail_audit on admin_correction_events");
    assert.deepEqual(await database.select().from(schema.followUpTasks), oldTasks);
    assert.equal((await database.select().from(schema.questionnaireDrafts))[0].draft_status, "active");
    assert.equal((await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.pregnancy_id, scheduleId)))[0].enrollment_date, "2026-05-12");
    await scheduleApply(correctedDate, (await schedulePreview(correctedDate)).preview_token);
    const archivedDraft = (await database.select().from(schema.questionnaireDrafts))[0];
    assert.equal(archivedDraft.draft_status, "superseded"); assert.deepEqual(archivedDraft.json_payload, payload);
    assert.ok((archivedDraft.completion_state as any).admin_workflow_withdrawal.correction_event_id);
    scheduleReviews = [];
    const replaced = await database.select().from(schema.followUpTasks);
    assert.ok(replaced.filter(task => oldTasks.some(old => old.task_id === task.task_id)).every(task => task.status === "superseded" && task.closed_reason === "clinical_form_correction"));
    assert.deepEqual(replaced.filter(task => task.status === "planned").map(task => task.task_key).sort(), descriptors("2026-11-28").map(task => task.task_key).sort());
    assert.equal((await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.pregnancy_id, scheduleId)))[0].enrollment_date, "2026-11-28");
    assert.deepEqual((await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, sourceId)))[0].answers_json, pefAnswers);
    assert.equal((await findSchedule()).data[0].enrollment_date, "2026-11-28");
    assert.equal((await call(() => getClinicalFormCorrectionContext(third, sourceId, "central"))).answers.pef_enrollment_date, "2026-11-28");
    await database.update(schema.pregnancies).set({ enrollment_date: "2026-05-12" }).where(eq(schema.pregnancies.pregnancy_id, scheduleId));
    await call(() => rebuildPregnancyProjection(scheduleId));
    assert.equal((await database.select().from(schema.pregnancies).where(eq(schema.pregnancies.pregnancy_id, scheduleId)))[0].enrollment_date, "2026-11-28");
    const originalDatePlan = await schedulePreview(pefAnswers);
    assert.equal(originalDatePlan.can_apply, true, JSON.stringify(originalDatePlan));
    await scheduleApply(pefAnswers, originalDatePlan.preview_token);
    const restored = await database.select().from(schema.followUpTasks);
    assert.deepEqual(restored.filter(task => task.status === "planned").map(task => task.task_id).sort(), oldTasks.map(task => task.task_id).sort());
    assert.deepEqual(await database.select().from(schema.fieldWorkerHouseholdAssignments), allocations);
    const completedRound = restored.find(task => task.status === "planned" && task.form_code === "PFF")!;
    await database.update(schema.followUpTasks).set({ status: "completed", completed_at: new Date("2026-11-28T10:00Z") }).where(eq(schema.followUpTasks.task_id, completedRound.task_id));
    await database.insert(schema.formResponses).values({ form_response_id: "mislinked-pff", response_id: "mislinked-pff", household_id: hh, site_id: 2, locality_code: "39", form_code: "PFF", form_version: "fixture", subject_type: "woman", subject_id: other, task_id: completedRound.task_id, answers_json: {}, submitted_by_user_id: "worker" });
    await assert.rejects(call(() => getClinicalFormCorrectionContext(third, "mislinked-pff", "central")), /belongs to this member/);
    const pffAnswers = { pff_visit_date: "2026-11-28", pff_pregnancy_status: 1, pff_vital_migration_status_woman: 1, pff_sought_consultation_past_30_days: 2, pff_hospitalized_past_30_days: 2, pff_additional_symptoms: 2, pff_visit_type: 2, pff_temporarily_away_status: 1, pff_weight_kg_measured_site: "55.0", pff_height_cm_automatically_filled_woman_s_questionnaire: "165", pff_blood_pressure_measured_site: { systolic: "120", diastolic: "080" }, pff_anc_card_related_to_pregnancy: 2 };
    await database.insert(schema.formResponses).values({ form_response_id: "schedule-pff", response_id: "schedule-pff", household_id: hh, site_id: 2, locality_code: "39", form_code: "PFF", form_version: "fixture", subject_type: "pregnancy", subject_id: scheduleId, task_id: completedRound.task_id, answers_json: pffAnswers, created_offline_at: new Date("2026-11-28T10:00Z"), submitted_by_user_id: "worker" });
    const pffPreview = (answers: Record<string, any>) => call(() => previewClinicalFormCorrection(third, "schedule-pff", "central", { form_response_id: "schedule-pff", answers, reason: "Verified pregnancy outcome" }));
    const pffApply = (answers: Record<string, any>, preview_token: string) => call(() => applyClinicalFormCorrection(third, "schedule-pff", "central", { form_response_id: "schedule-pff", answers, reason: "Verified pregnancy outcome", preview_token }));
    const outcomeAnswers = { ...pffAnswers, pff_pregnancy_status: 2 };
    const outcomePlan = await pffPreview(outcomeAnswers);
    assert.equal(outcomePlan.can_apply, true, JSON.stringify(outcomePlan));
    assert.ok(outcomePlan.tasks_to_create.some(task => task.form_code === "POF"));
    await pffApply(outcomeAnswers, outcomePlan.preview_token);
    assert.equal((await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, completedRound.task_id)))[0].status, "completed");
    assert.ok((await database.select().from(schema.followUpTasks)).some(task => task.pregnancy_id === scheduleId && task.form_code === "POF" && task.status === "planned"));
    const undoOutcome = await pffPreview(pffAnswers);
    assert.equal(undoOutcome.can_apply, true, JSON.stringify(undoOutcome));
    assert.ok(undoOutcome.tasks_to_withdraw.some(task => task.form_code === "POF"));
    await pffApply(pffAnswers, undoOutcome.preview_token);
    assert.equal((await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, completedRound.task_id)))[0].status, "completed");
    assert.ok(!(await database.select().from(schema.followUpTasks)).some(task => task.pregnancy_id === scheduleId && task.form_code === "POF" && task.status === "planned"));
    assert.deepEqual((await database.select().from(schema.formResponses).where(eq(schema.formResponses.form_response_id, "schedule-pff")))[0].answers_json, pffAnswers);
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
    const detectedTask = (await database.select().from(schema.followUpTasks)).find(task => task.form_code === "PEF" && task.woman_id === other)!;
    await database.insert(schema.questionnaireDrafts).values({ draft_id: "pef-draft", context_key: "pef-context", form_code: "PEF", task_id: detectedTask.task_id, subject_type: "woman", subject_id: other, household_id: hh, site_id: 2, locality_code: "39", user_id: "worker", device_id: "device", json_payload: { pef_enrollment_date: "2026-12-03" }, completion_state: { section: 1 }, draft_status: "active", client_created_at: new Date(), client_updated_at: new Date(), server_updated_at: new Date() });
    const blocked = await call(() => previewMemberWorkflowCorrection(other, "central", { changes: {wq_pregnant:2}, reason: "Mistaken pregnancy" }));
    assert.equal(blocked.can_apply, false); assert.equal(blocked.drafts_to_withdraw[0].draft_id, "pef-draft");
    await assert.rejects(call(() => getMemberCorrectionDraftReview(other, "pef-draft", "worker")), /cannot correct/);
    const reviewed = await call(() => getMemberCorrectionDraftReview(other, "pef-draft", "central"));
    const reviews = [{draft_id:reviewed.draft_id, review_token:reviewed.review_token}];
    const np = await call(() => previewClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: no, reason: "Verified follow-up correction", draft_withdrawals: reviews }));
    assert.equal(np.can_apply, true, JSON.stringify(np)); assert.ok(np.tasks_to_withdraw.some(task => task.form_code === "PEF"));
    await call(() => applyClinicalFormCorrection(other, "other-bwq", "central", { form_response_id: "other-bwq", answers: no, reason: "Verified follow-up correction", draft_withdrawals: reviews, preview_token: np.preview_token }));
    assert.equal((await call(() => getMemberCorrectionContext(other, "central"))).current.wq_pregnant, 2);
    const retired = (await database.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id, "pef-draft")))[0];
    assert.equal(retired.draft_status, "superseded"); assert.ok((retired.completion_state as any).admin_workflow_withdrawal);
    assert.equal((await database.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id, detectedTask.task_id)))[0].status, "superseded");
  } finally { await pool.end(); await owner.query(`drop schema "${name}" cascade`); await owner.end(); }
});



