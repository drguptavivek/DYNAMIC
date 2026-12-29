import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { db, schema } from "../db";
import router from "./sync";

test("draft Sync canonicalizes verified task keys and repairs only the same legacy BWQ baseline", async () => {
  const original = { select: db.select, transaction: db.transaction, execute: db.execute, update: db.update, insert: db.insert };
  const now = new Date("2026-12-23T09:00Z"), hh = "2-42-0042-01", woman = `${hh}-02`;
  const key = [hh, "person", woman, "WQ", "baseline", "2026-12-01", "v1"].join("|");
  const canonical: any = { task_id: "canonical", task_key: key, task_type: "WQ", form_code: "WQ", subject_type: "person", subject_id: woman,
    household_id: hh, site_id: 2, locality_code: "42", protocol_visit_label: "baseline", generation_source: "event_triggered", status: "in_progress" };
  const source: any = { draft_id: "draft", context_key: `worker|WQ|v1|local-task-uuid|person|${woman}`, form_code: "WQ", form_version: "v1",
    task_id: "local-task-uuid", subject_type: "person", subject_id: woman, household_id: hh, site_id: 2, locality_code: "42", user_id: "worker", device_id: "device",
    draft_status: "active", json_payload: { wq_enter_structure_id_woman: woman, note: "saved" }, completion_state: { locale: "hi" },
    client_created_at: now, client_updated_at: now, server_updated_at: now };
  let stored: any = structuredClone(source), writes = 0, finals: any[] = [], pefContexts: any[] = [], images: any[] = [];
  const dialect = new PgDialect();
  (db as any).select = () => ({ from: (table: unknown) => ({ where: (condition: any) => {
    const params = dialect.sqlToQuery(condition).params;
    const rows = table === schema.devices ? [{ device_id: "device", user_id: "worker", authorized: true }]
      : table === schema.followUpTasks ? params.includes(canonical.task_id) || params.includes(canonical.task_key) ? [canonical] : []
      : table === schema.formResponses ? finals : table === schema.adminCorrectionEvents ? [] : stored ? [stored] : [];
    const result: any = Promise.resolve(rows); result.limit = () => Promise.resolve(rows); result.for = () => Promise.resolve(rows); return result;
  } }) });
  (db as any).execute = async (query: any) => {
    const { sql, params } = dialect.sqlToQuery(query);
    return { rows: sql.includes("form_attachments") ? images : pefContexts.filter(row => params.includes(row.context_pregnancy_id) && params.includes(row.submitted_by_user_id)) };
  };
  (db as any).transaction = async (fn: any) => fn(db);
  (db as any).update = () => ({ set: (values: any) => ({ where: async () => { stored = { ...stored, ...values }; writes++; } }) });
  (db as any).insert = () => ({ values: async (values: any) => { stored = values; writes++; } });
  const call = async (patch: any = {}) => {
    const draft = { ...source, created_at: now.toISOString(), updated_at: "2026-12-23T10:00Z", task_id: "canonical",
      json_payload: { ...source.json_payload, note: "latest offline answer" }, ...patch };
    let result: any;
    const res: any = { status: () => res, json: (value: any) => { result = value; return res; } };
    const route = (router as any).stack.find((layer: any) => layer.route?.path === "/drafts" && layer.route.methods.post).route;
    await route.stack.at(-1).handle({ user: { sub: "worker", role: "central_admin", site_id: 2 }, body: { device_id: "device", drafts: [draft] } }, res);
    return result.data;
  };
  try {
    const first = await call();
    assert.deepEqual(first.errors, []);
    assert.deepEqual(first.acknowledged_draft_ids, [source.draft_id]);
    const unchanged = await call();
    assert.equal(unchanged.synced, 0);
    assert.deepEqual(unchanged.acknowledged_draft_ids, [source.draft_id]);
    assert.equal(stored.task_id, "canonical"); assert.equal(stored.context_key, `worker|WQ|v1|canonical|person|${woman}`);
    assert.equal(stored.json_payload.note, "latest offline answer"); assert.equal(stored.completion_state.locale, "hi");
    stored = null; writes = 0;
    assert.deepEqual((await call({ task_id: "local-task-new", task_key: key })).errors, []);
    assert.equal(stored.task_id, "canonical", "first backup uses the canonical opportunity before computing context_key");
    stored = structuredClone(source); writes = 0;
    assert.match((await call({ subject_id: `${hh}-03` })).errors[0].error, /workflow context/); assert.equal(writes, 0);
    const rejected = await call({ task_key: "wrong-key" });
    assert.match(rejected.errors[0].error, /workflow context/); assert.equal(writes, 0);
    assert.deepEqual(rejected.acknowledged_draft_ids, []);
    stored = { ...source, draft_status: "submitted", submitted_form_response_id: "final" };
    assert.match((await call()).errors[0].error, /workflow context/); assert.equal(writes, 0);
    stored = structuredClone(source); canonical.protocol_visit_label = "revisit";
    assert.match((await call()).errors[0].error, /workflow context/); assert.equal(writes, 0);
    canonical.protocol_visit_label = "baseline"; canonical.status = "completed";
    const final = { form_response_id: "database-final", response_id: "accepted-final", task_id: "canonical", submitted_by_user_id: "worker", response_status: "primary",
      form_code: "WQ", form_version: "v1", subject_type: "person", subject_id: woman, household_id: hh, site_id: 2, locality_code: "42" };
    finals = [final]; stored = structuredClone(source); writes = 0;
    const finished = await call();
    assert.deepEqual(finished.errors, []); assert.equal(finished.synced, 1);
    assert.equal(stored.draft_status, "submitted"); assert.equal(stored.submitted_form_response_id, "accepted-final");
    assert.deepEqual(stored.json_payload, source.json_payload, "server recovery answers remain preserved, not replaced by late autosave");
    assert.deepEqual(stored.completion_state, source.completion_state);
    assert.equal(finished.finalized_drafts[0].draft_id, source.draft_id); assert.equal(finished.finalized_drafts[0].client_task_id, "canonical");
    assert.equal(finished.finalized_drafts[0].submitted_form_response_id, "accepted-final");
    writes = 0;
    const retry = await call(); assert.deepEqual(retry.errors, []); assert.equal(retry.finalized_drafts.length, 1); assert.equal(writes, 0);
    stored = null;
    const oldClient = await call({ task_id: "local-task-uuid", task_key: key });
    assert.deepEqual(oldClient.errors, []); assert.equal(oldClient.finalized_drafts[0].client_task_id, "local-task-uuid");
    assert.equal(stored.draft_status, "submitted"); assert.equal(stored.json_payload.note, "latest offline answer");
    for (const patch of [{ submitted_by_user_id: "other" }, { response_status: "held_for_review" }, { subject_id: `${hh}-03` }, { task_id: "another-round" }]) {
      stored = structuredClone(source); finals = [{ ...final, ...patch }];
      const unrelated = await call(); assert.deepEqual(unrelated.errors, []); assert.deepEqual(unrelated.finalized_drafts, []);
      assert.equal(stored.draft_status, "active", "unrelated/held evidence cannot terminalize the draft");
    }
    Object.assign(canonical, { task_id: "canonical-pef", task_key: `${hh}|woman|${woman}|PEF|PEF-pregnancy-detected|2026-12-01|v1`,
      form_code: "PEF", task_type: "PEF", subject_type: "woman", protocol_visit_label: "PEF-pregnancy-detected" });
    const pef = { ...source, form_code: "PEF", subject_type: "woman", task_id: "canonical-pef",
      context_key: `worker|PEF|v1|canonical-pef|woman|${woman}`, draft_status: "submitted", submitted_form_response_id: "accepted-pef",
      json_payload: { pef_woman_hh_member_id: woman, pef_pregnancy_id: "pregnancy", note: "preserved" } };
    stored = pef; finals = [{ ...final, form_code: "PEF", task_id: "canonical-pef", subject_type: "woman", response_id: "accepted-pef" }]; writes = 0;
    const recoveredPef = await call({ ...pef, task_id: "local-task-no-longer-cached", draft_status: "active" });
    assert.deepEqual(recoveredPef.errors, []); assert.equal(recoveredPef.finalized_drafts[0].client_task_id, "local-task-no-longer-cached");
    assert.equal(recoveredPef.finalized_drafts[0].submitted_form_response_id, "accepted-pef");
    assert.equal(writes, 0); assert.equal(stored.json_payload.note, "preserved");

    const uf = { ...source, form_code: "UF", task_id: "local-task-uf", subject_type: "pregnancy", subject_id: "pregnancy",
      context_key: "worker|UF|v1|local-task-uf|pregnancy|pregnancy", json_payload: { uf_pregnancy_id: "legacy-free-text", note: "saved" } };
    stored = structuredClone(uf); pefContexts = [{ context_pregnancy_id: "pregnancy", context_woman_id: woman,
      context_enrollment_date: "2026-12-01", submitted_by_user_id: "worker", household_id: hh, site_id: 2, locality_code: "42",
      answers_json: { pef_pregnancy_id: "display-pregnancy" } }];
    const ufInput = { ...uf, household_id: null, site_id: null, locality_code: null };
    const recoveredUf = await call(ufInput);
    assert.deepEqual(recoveredUf.errors, []); assert.equal(stored.household_id, hh); assert.equal(stored.site_id, 2);
    assert.equal(stored.json_payload.uf_pregnancy_id, "legacy-free-text", "historical clinical answer is retained, never used as pregnancy identity");
    writes = 0;
    const changedUf = await call({ ...ufInput, json_payload: { uf_pregnancy_id: "different-free-text" } });
    assert.match(changedUf.errors[0].error, /pregnancy mismatch/); assert.equal(writes, 0);
    const uploadOnly = await call({ ...ufInput, json_payload: { uf_pregnancy_id: "legacy-free-text", uf_upload_only: true } });
    assert.match(uploadOnly.errors[0].error, /pregnancy mismatch/); assert.equal(writes, 0);
    stored = { ...uf, user_id: "another-worker" };
    assert.match((await call(ufInput)).errors[0].error, /workflow context/); assert.equal(writes, 0);
    stored = structuredClone(uf); pefContexts = [];
    assert.match((await call(ufInput)).errors[0].error, /accepted PEF/); assert.equal(writes, 0);
    pefContexts = [{ context_pregnancy_id: "pregnancy", context_woman_id: woman, context_enrollment_date: "2026-12-01",
      submitted_by_user_id: "worker", household_id: hh, site_id: 2, locality_code: "42", answers_json: { pef_pregnancy_id: "display-pregnancy" } }];
    Object.assign(canonical, { task_id: "canonical-uf", task_key: `${hh}|pregnancy|pregnancy|UF|UF-pregnancy-enrolled|2026-12-01|v1`,
      form_code: "UF", task_type: "UF", subject_type: "pregnancy", subject_id: "pregnancy", protocol_visit_label: "UF-pregnancy-enrolled", status: "in_progress" });
    stored = structuredClone(uf);
    const canonicalUf = { ...uf, task_id: "canonical-uf", task_key: canonical.task_key, json_payload: { uf_pregnancy_id: "pregnancy", note: "latest canonical" } };
    assert.deepEqual((await call(canonicalUf)).errors, []); assert.equal(stored.task_id, "canonical-uf"); assert.equal(stored.json_payload.note, "latest canonical");
    stored = structuredClone(uf);
    const contextualUf = { ...uf, task_id: null, household_id: null, site_id: null, locality_code: null,
      json_payload: { uf_pregnancy_id: "pregnancy", uf_upload_only: true, uf_ultrasound_reports: { reports: [] }, note: "latest taskless" } };
    assert.deepEqual((await call(contextualUf)).errors, []); assert.equal(stored.task_id, null); assert.equal(stored.household_id, hh);
    assert.equal(stored.json_payload.note, "latest taskless"); assert.equal(stored.completion_state.locale, "hi");
    for (const patch of [{ draft_status: "submitted", submitted_form_response_id: "uf-final" }, { draft_status: "superseded" },
      { completion_state: { admin_workflow_withdrawal: { event_id: "withdrawal" } } }, { user_id: "other" }]) {
      stored = { ...structuredClone(uf), ...patch }; writes = 0;
      assert.match((await call(contextualUf)).errors[0].error, /workflow context/); assert.equal(writes, 0);
    }
    stored = structuredClone(uf); writes = 0;
    assert.match((await call({ ...contextualUf, subject_id: "another-pregnancy" })).errors[0].error, /workflow context/); assert.equal(writes, 0);
    images = [{ form_code: "PEF", form_response_id: "pef-with-image", image_question: "pef_ultrasound_reports", image_attachment_id: "image",
      answers_json: { pef_ultrasound_reports: { reports: [{ images: [{ attachment_id: "image" }] }] } } }];
    assert.match((await call({ ...contextualUf, submitted_form_response_id: "pef-with-image" })).errors[0].error, /already exist/);
    assert.equal(writes, 0, "an active draft cannot bypass existing-image guard using a forged submitted-response ID");
    assert.match((await call({ ...contextualUf, draft_status: "submitted", submitted_form_response_id: "pef-with-image" })).errors[0].error, /already exist/);
    assert.equal(writes, 0, "terminal metadata cannot exclude another form's images either");
    const ownUufFinal = { ...final, form_code: "UF", subject_type: "pregnancy", subject_id: "pregnancy", task_id: null,
      form_response_id: "uuf-db", response_id: "own-uuf-final" };
    finals = [ownUufFinal]; images = [{ ...ownUufFinal, image_question: "uf_ultrasound_reports", image_attachment_id: "uuf-image",
      answers_json: { uf_ultrasound_reports: { reports: [{ images: [{ attachment_id: "uuf-image" }] }] } } }];
    const submittedUuf = await call({ ...contextualUf, draft_status: "submitted", submitted_form_response_id: "own-uuf-final" });
    assert.deepEqual(submittedUuf.errors, []); assert.equal(stored.draft_status, "submitted");
    assert.equal(stored.submitted_form_response_id, "own-uuf-final");
  } finally { Object.assign(db, original); }
});
