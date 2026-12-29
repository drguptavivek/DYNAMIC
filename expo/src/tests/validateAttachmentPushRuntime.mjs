import { fetchSyncJson } from "../modules/sync/syncHttp.js";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { uploadAttachment, resolveAttachmentWomanId } from "../modules/attachments/attachmentUploadClient.js";
import * as workflow from "../modules/sync/syncWorkflow.js";

const root = await mkdtemp(path.join(os.tmpdir(), "dynamic-sync-images-"));
try {
  const localFile = path.join(root, "preserved-camera.png");
  const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await writeFile(localFile, imageBytes);
  const responses = ["HHQ", "PEF", "PFF", "BHQ"].map((form_code) => ({
    id: form_code, form_code, household_id: "2-02-0001-01", subject_id: "pregnancy-1",
    answers_json: { pef_woman_hh_member_id: "2-02-0001-01-02" }, sync_status: "pending",
  }));
  const events = responses.map((response) => ({ id: `event-${response.id}`, payload: { form_response_id: response.id }, sync_status: "pending" }));
  const images = ["PEF", "PFF"].map((form) => ({ attachment_id: `image-${form}`, form_response_id: form,
    form_code: form, question_name: form === "PEF" ? "pef_anc_card_image" : "pff_anc_card_image",
    household_id: "2-02-0001-01", woman_id: "2-02-0001-01-02", report_sequence: 1,
    display_name: `${form}.png`, mime_type: "image/png", local_uri: localFile, sync_status: "pending" }));
  const timeline = [];
  const requests = [];
  let failing = true;
  let retries = 0;
  let lockUnavailable = false;
  let parentUnavailable = false;
  const draftRows = [];
  const editLocks = [];
  const taskRepository = {
    retryAttachmentUploadErrors() {
      retries += 1;
      for (const row of responses) if (row.sync_status === "upload_error" && row.sync_error.startsWith("Could not upload ")) row.sync_status = "pending";
    },
    retryHhqTaskPlanErrors() {}, retryMissingHhqResponses() {},
    countPendingResponses: async () => responses.filter((row) => row.sync_status === "pending").length,
    listFormResponseSummaries: async ({ sync_status } = {}) => responses.filter(row => !sync_status || row.sync_status === sync_status),
    getFormResponseById: id => responses.find(row => row.id === id) || null,
    getPendingResponseBatch: async () => responses.filter((row) => row.sync_status === "pending"),
    getLocalPregnancyWomanId: () => "2-02-0001-01-02",
    recoverFormResponseTaskKey: () => null, getGeneratedTaskKeys: () => [],
    markResponsesUploadErrorBatch(items) {
      for (const item of items) Object.assign(responses.find((row) => row.id === item.id), { sync_status: "upload_error", sync_error: item.message });
    },
    markResponsesSyncedBatch(ids) { for (const id of ids) responses.find((row) => row.id === id).sync_status = "synced"; },
  };
  const modules = {
    "../questionnaires/questionnaireSubmissionRepository.js": { markQuestionnaireSubmissionUploadError() {}, markQuestionnaireSubmissionSynced() {} },
    "../events/eventOutbox.js": {
      getPendingEvents: () => events.filter((row) => row.sync_status === "pending"),
      markEventsUploadErrorForResponses(ids) { for (const event of events) if (ids.includes(event.payload.form_response_id)) event.sync_status = "upload_error"; },
      markEventSynced(id) { events.find((row) => row.id === id).sync_status = "synced"; },
    },
    "../questionnaires/questionnaireDraftRepository.js": { listQuestionnaireDraftsForSync: async () => draftRows, toDraftSyncRecord: draft => draft, reconcileFinalizedQuestionnaireDrafts: async () => 0, recordDraftBackups: async () => {}, removeConfirmedDraftCopy: async () => true },
  };
  const context = vm.createContext({
    console, taskRepository, ...workflow, resolveAttachmentWomanId,
    emitProgress: (fn, p) => fn?.(p),
    lockBhqEditWindow: async (id, reason) => {
      editLocks.push({ id, reason });
      return { eligible: false, reason: lockUnavailable ? "storage_unavailable" : reason };
    },
    API_BASE_URL: "https://fixture.invalid/api/v1", getMeta: () => "device-1", getHhqGeneratedTaskKeys: () => [], setClockMetadata() {},
    authStore: { getToken: () => "fixture", getUser: () => ({ id: "worker-1" }) },
    unwrapApiData: (payload) => payload.data || payload,
    loadFixture: async (name) => { assert.ok(modules[name], name); return modules[name]; },
    listPendingAttachmentsForResponses: async (ids) => images.filter((row) => ids.includes(row.form_response_id) && row.sync_status !== "synced"),
    markAttachmentSynced: async (id, relative_path) => Object.assign(images.find((row) => row.attachment_id === id), { sync_status: "synced", relative_path }),
    markAttachmentUploadError: async (id, error) => Object.assign(images.find((row) => row.attachment_id === id), { sync_status: "upload_error", error }),
    uploadAttachment: (parameters) => uploadAttachment({ ...parameters, uploadFile: async ({ attachment }) => {
      timeline.push(`image:${attachment.form_response_id}`);
      if (attachment.form_code === "UF") assert.equal(responses.find(row => row.id === "PEF-context").sync_status, "synced", "The parent PEF must be accepted before contextual UUF images upload");
      assert.equal(responses.find((row) => row.id === "HHQ").sync_status, "synced", "HHQ must reach the server before image ownership checks");
      assert.deepEqual(await readFile(attachment.local_uri), imageBytes);
      if (failing && attachment.form_code === "PEF") throw new Error("Attachment upload network request failed");
      return { status: 201, body: JSON.stringify({ data: failing ? {} : { relative_path: `imageuploads/${attachment.attachment_id}.png` } }) };
    } }),
    fetch: async (_url, options) => {
      assert.ok(editLocks.some(row => row.id === "HHQ" && row.reason === "manual_sync"), "Pending BHQ edits must lock before its upload snapshot is sent");
      const body = JSON.parse(options.body);
      if (_url.endsWith("/sync/drafts")) {
        assert.equal(responses.find(row => row.id === "PEF-draft-parent").sync_status, "synced", "A pending parent PEF must sync before its contextual UUF draft backup");
        timeline.push(`drafts:${body.drafts.map(row => row.draft_id).join(",")}`);
        return { ok: true, json: async () => ({ data: { synced: body.drafts.length } }) };
      }
      requests.push(body);
      if (parentUnavailable && body.records.some(row => row.data.id === "PEF-context")) return { ok: false, statusText: "Offline" };
      timeline.push(`forms:${body.records.filter((row) => row.type === "form_response").map((row) => row.data.id).join(",")}`);
      return { ok: true, json: async () => ({ data: { accepted_records: body.records.map((row) => row.data.id) } }) };
    },
  });
  context.fetchSyncJson = (url, options) => fetchSyncJson(url, options, { fetchImpl: context.fetch, retries: 0 });
  const source = await readFile(fileURLToPath(new URL("../modules/sync/syncService.js", import.meta.url)), "utf8");
  // Run production push functions unchanged except native-only dynamic imports use fixture modules.
  const pushSource = source.slice(source.indexOf("const PUSH_FORM_RESPONSE_BATCH_SIZE"), source.indexOf("export async function syncAll"))
    .replace("export async function pushSync", "async function pushSync").replace(/\bimport\(/g, "loadFixture(");
  vm.runInContext(`${pushSource}\nthis.runPush = pushSync;`, context);
  const first = await context.runPush();
  assert.ok(editLocks.length > 0);
  assert.deepEqual(editLocks.slice(0, responses.length).map(row => row.id), responses.map(row => row.id), "Every pending form is locked before upload starts");
  assert.ok(editLocks.every(row => responses.some(response => response.id === row.id) && row.reason === "manual_sync"));
  assert.equal(first.uploadErrors, 2);
  assert.equal(first.pushed, 2);
  assert.equal(requests.length, 2);
  assert.equal(timeline[0], "forms:HHQ");
  assert.deepEqual(requests.flatMap((request) => request.records.map((row) => row.data.id)).sort(), ["BHQ", "HHQ", "event-BHQ", "event-HHQ"]);
  for (const row of images) {
    assert.equal(row.sync_status, "upload_error");
    assert.equal(row.local_uri, localFile);
    assert.deepEqual(await readFile(row.local_uri), imageBytes);
  }
  assert.match(responses.find((row) => row.id === "PFF").sync_error, /not confirmed by the server/);
  failing = false;
  const second = await context.runPush();
  assert.equal(second.pushed, 2);
  assert.equal(second.attachments, 2);
  assert.equal(second.uploadErrors, 0);
  assert.equal(retries, 2);
  assert.deepEqual(requests.at(-1).records.map((row) => row.data.id).sort(), ["PEF", "PFF"]);
  assert.ok(responses.every((row) => row.sync_status === "synced"));
  assert.ok(images.every((row) => row.sync_status === "synced" && row.relative_path));
  assert.deepEqual(await readFile(localFile), imageBytes);
  responses.find(row => row.id === "HHQ").sync_status = "pending";
  lockUnavailable = true;
  const requestCount = requests.length;
  await assert.rejects(context.runPush(), /Could not lock form editing before upload/);
  assert.equal(requests.length, requestCount, "A failed durable edit lock aborts before any server request");
  assert.equal(responses.find(row => row.id === "HHQ").sync_status, "pending");
  console.log("Validated actual sync push runtime: HHQ first, image failures block owning forms/events, preserve local bytes, and successful retry permits forms.");
  lockUnavailable = false;
  responses.find(row => row.id === "HHQ").sync_status = "synced";
  const parent = { id: "PEF-context", form_code: "PEF", household_id: "2-02-0001-01", subject_id: "pregnancy-context", answers_json: {}, sync_status: "pending" };
  const uuf = { id: "UF-context", form_code: "UF", household_id: parent.household_id, subject_id: parent.subject_id, answers_json: { uf_upload_only: true }, sync_status: "pending" };
  responses.push(parent, uuf);
  images.push({ ...images[0], attachment_id: "image-UF-context", form_response_id: uuf.id, form_code: "UF", question_name: "uf_ultrasound_reports", sync_status: "pending" });
  parentUnavailable = true;
  await assert.rejects(context.runPush(), /Push sync failed: Offline/);
  assert.equal(uuf.sync_status, "pending");
  assert.ok(!timeline.includes("image:UF-context"), "A failed PEF push must not attempt dependent UUF uploads");
  parentUnavailable = false;
  const contextual = await context.runPush();
  assert.equal(contextual.pushed, 2);
  assert.equal(contextual.attachments, 1);
  assert.ok(timeline.indexOf("forms:PEF-context") < timeline.indexOf("image:UF-context"));
  assert.equal(uuf.task_id, undefined, "Contextual UUF remains taskless");
  responses.push({ ...parent, id: "PEF-draft-parent", subject_id: "pregnancy-draft", sync_status: "pending" });
  draftRows.push({ draft_id: "uuf-draft", form_code: "UF", subject_id: "pregnancy-draft", task_id: null });
  const backup = await context.runPush();
  assert.equal(backup.drafts, 1);
  assert.ok(timeline.indexOf("forms:PEF-draft-parent") < timeline.indexOf("drafts:uuf-draft"));
  console.log("Contextual taskless UUF waits for accepted PEF before image upload/draft backup; failed parent pushes preserve pending work for retry.");

  const report = { ...parent, id: "PEF-many" };
  for (let i = 1; i <= 5; i++) {
    images.push({ ...images[0], attachment_id: `page-${i}`, image_sequence: i,
      form_response_id: report.id, question_name: "pef_ultrasound_reports", sync_status: "pending" });
  }
  let active = 0;
  let peak = 0;
  const attempts = [];
  const send = context.uploadAttachment;
  context.uploadAttachment = async parameters => {
    const id = parameters.attachment.attachment_id;
    attempts.push(id);
    peak = Math.max(peak, ++active);
    try {
      if (id === "page-2" && attempts.length === 2) throw new Error("interrupted");
      return await send(parameters);
    } finally { active--; }
  };
  const uploadReports = () => context.pushAttachmentsForResponses({ token: "fixture", deviceId: "device-1", formResponses: [report] });
  const partial = await uploadReports();
  assert.equal(peak, 2);
  assert.equal(active, 0);
  assert.equal(partial.uploaded, 4);
  assert.match(partial.failedResponses.get(report.id), /interrupted/);
  assert.equal((await uploadReports()).uploaded, 1);
  assert.deepEqual(attempts, ["page-1", "page-2", "page-3", "page-4", "page-5", "page-2"]);
  assert.deepEqual(await readFile(localFile), imageBytes);
  console.log("Five report pages had at most two concurrent uploads and only the failed page retried.");
  const day = Array.from({ length: 10 }, (_, i) => ({ ...parent, id: "offline-day-" + i }));
  for (const form of day) {
    for (let page = 1; page <= 3; page++) {
      images.push({ ...images[0], attachment_id: form.id + "-" + page, form_response_id: form.id,
        image_sequence: page, question_name: "pef_ultrasound_reports", sync_status: "pending" });
    }
  }
  const uploadDay = () => context.pushAttachmentsForResponses({ token: "fixture", deviceId: "device-1", formResponses: day });
  assert.equal((await uploadDay()).uploaded, 30);
  assert.equal((await uploadDay()).uploaded, 0);
  assert.equal(peak, 2);
} finally {
  await rm(root, { recursive: true, force: true });
}
