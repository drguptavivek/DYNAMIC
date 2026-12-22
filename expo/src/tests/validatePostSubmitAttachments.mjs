import assert from "node:assert/strict";
import { preparePostSubmitAttachments } from "../modules/questionnaires/formPostSubmitAttachments.js";

const hh = "2-39-0002-01", woman = `${hh}-02`, timestamp = "2026-12-03T10:01:00.000Z";
for (const [form, flag, field, multiple] of [
  ["PEF", "pef_first_ultrasound_report", "pef_ultrasound_reports", true],
  ["PEF", "pef_may_see_anc_card", "pef_anc_card_image", false],
  ["PFF", "pff_first_ultrasound_report", "pff_first_ultrasound_report_image", false],
  ["PFF", "pff_first_ultrasound_report", "pff_first_ultrasound_report_image", true],
  ["PFF", "pff_other_ultrasound_tests_since_first", "pff_additional_ultrasound_reports", true],
  ["PFF", "pff_may_see_anc_card", "pff_anc_card_image", false],
]) {
  const response = { id: `${form}-response`, form_code: form, household_id: hh, subject_id: form === "PEF" ? woman : `${woman}-1` };
  const row = { attachment_id: "original", form_response_id: response.id, form_code: form, household_id: hh,
    woman_id: woman, question_name: field, local_uri: "file:///documents/original.jpg", mime_type: "image/jpeg", sync_status: "pending", created_at: "original-time" };
  const stored = { attachment_id: "original", mime_type: "image/jpeg" };
  const value = image => multiple ? { report_count: 1, reports: [{ report_id: "report", ultrasound_date: "2026-11-30", images: [image] }] } : image;
  const input = { response, payload: { unrelated: 42, pef_woman_hh_member_id: woman, [flag]: 1, [field]: value(stored) },
    attachments: [row], taskContext: { woman_id: woman }, timestamp };
  const original = JSON.stringify(input);
  const unchanged = preparePostSubmitAttachments(input);
  assert.equal(JSON.stringify(input), original);
  assert.equal(unchanged.attachments[0].local_uri, row.local_uri);
  assert.equal(unchanged.attachments[0].created_at, "original-time");
  assert.equal(unchanged.payload.unrelated, 42);
  assert.equal(JSON.stringify(unchanged.payload).includes("local_uri"), false);
  const removed = preparePostSubmitAttachments({ ...input, payload: { ...input.payload, [flag]: 2 } });
  assert.equal(removed.attachments[0].sync_status, "superseded");
  assert.equal(removed.attachments[0].local_uri, row.local_uri);
  assert.equal(removed.payload[field], undefined);
  assert.equal(preparePostSubmitAttachments({ ...input, attachments: removed.attachments }).attachments[0].sync_status, "pending");
  const directory = multiple ? "pef-ultrasound-reports" : "pef-anc-card";
  const replacement = { attachment_id: "new-image", local_uri: `file:///documents/${directory}/new-image.jpg`, mime_type: "image/jpeg" };
  const changed = preparePostSubmitAttachments({ ...input, payload: { ...input.payload, [field]: value(replacement) } });
  assert.equal(changed.attachments.length, 2);
  assert.equal(changed.attachments[0].attachment_id, "new-image");
  assert.equal(changed.attachments[1].sync_status, "superseded");
  assert.throws(() => preparePostSubmitAttachments({ ...input, attachments: [{ ...row, sync_status: "synced" }] }), /uploading/);
  assert.throws(() => preparePostSubmitAttachments({ ...input, attachments: [{ ...row, form_response_id: "another-response" }] }), /belong/);
  assert.throws(() => preparePostSubmitAttachments({ ...input, payload: { ...input.payload, [field]: value({ ...stored, local_uri: "file:///another.jpg" }) } }), /ownership/);
  for (const local_uri of ["https://example.com/image.jpg", "file:///documents/../../pef-anc-card/new-image.jpg", `file:///documents/${directory}/wrong-id.jpg`]) {
    assert.throws(() => preparePostSubmitAttachments({ ...input, payload: { ...input.payload, [field]: value({ ...replacement, local_uri }) } }), /camera or gallery/);
  }
}
console.log("All five PEF/PFF image questions preserve originals and reconcile pending replacements with ownership, path and upload guards.");

const firstField = "pff_first_ultrasound_report_image";
const response = { id: "PFF-multi", form_code: "PFF", household_id: hh, subject_id: `${woman}-1` };
const reports = { report_count: 2, reports: [0, 1].map(reportIndex => ({
  report_id: `report-${reportIndex}`, ultrasound_date: `2026-11-${20 + reportIndex}`,
  images: [0, 1].map(imageIndex => ({ attachment_id: `image-${reportIndex}-${imageIndex}`,
    local_uri: `file:///documents/pef-ultrasound-reports/image-${reportIndex}-${imageIndex}.jpg`, mime_type: "image/jpeg" })),
})) };
const multiInput = { response, payload: { pff_first_ultrasound_report: 1, [firstField]: reports },
  attachments: [], taskContext: { woman_id: woman }, timestamp };
const multi = preparePostSubmitAttachments(multiInput);
assert.deepEqual(multi.attachments.map(row => [row.report_sequence, row.image_sequence, row.ultrasound_date]),
  [[1, 1, "2026-11-20"], [1, 2, "2026-11-20"], [2, 1, "2026-11-21"], [2, 2, "2026-11-21"]]);
assert.equal(JSON.stringify(multi.payload).includes("local_uri"), false);
const archived = preparePostSubmitAttachments({ ...multiInput, attachments: multi.attachments,
  payload: { ...multiInput.payload, pff_first_ultrasound_report: 2 } });
assert.equal(archived.attachments.every(row => row.sync_status === "superseded"), true);
const restored = preparePostSubmitAttachments({ ...multiInput, payload: multi.payload, attachments: archived.attachments });
assert.equal(restored.attachments.every(row => row.sync_status === "pending"), true);
assert.throws(() => preparePostSubmitAttachments({ ...multiInput, attachments: multi.attachments,
  payload: { ...multiInput.payload, pff_may_see_anc_card: 1,
    pff_anc_card_image: reports.reports[0].images[0] } }), /unique|ownership/);
const wrongDirectory = structuredClone(multiInput);
wrongDirectory.payload[firstField].reports[0].images[0].local_uri = "file:///documents/pef-anc-card/image-0-0.jpg";
assert.throws(() => preparePostSubmitAttachments(wrongDirectory), /camera or gallery/);
console.log("PFF first ultrasound collections preserve all four images, dates, archive/restore and field/path isolation.");

// Exercise trusted inherited evidence through the actual offline SQLite context.
const { DatabaseSync } = await import("node:sqlite");
const { stubOfflineDatabase } = await import("./helpers/stubOfflineDatabase.mjs");
const inheritedSqlite = new DatabaseSync(":memory:");
const inheritedDb = { getFirstSync: (s,p=[]) => inheritedSqlite.prepare(s).get(...p),
  getAllSync: (s,p=[]) => inheritedSqlite.prepare(s).all(...p),
  runSync: (s,p=[]) => inheritedSqlite.prepare(s).run(...p) };
const nativeRequire = stubOfflineDatabase(inheritedDb, import.meta.url);
nativeRequire("../modules/tasks/taskSchema.js").initTaskDb();
const { createRequire } = await import("node:module");
globalThis.require = createRequire(new URL("../modules/questionnaires/questionnaireSubmissionRepository.js", import.meta.url));
const inheritedPregnancy = "1-01-2001-01-03-1";
const inheritedAnswers = { pef_pregnancy_id: inheritedPregnancy, pef_ultrasound_reports:
  { report_count: 1, reports: [{ ultrasound_date: "2026-12-20", images: [{ attachment_id: "pef-inherited" }] }] } };
inheritedDb.runSync("INSERT INTO form_responses(id,form_code,form_version,household_id,subject_id,answers_json,submitted_at,sync_status) VALUES(?,?,?,?,?,?,?,?)",
  ["pef-inherited-response", "PEF", "test", "1-01-2001-01", inheritedPregnancy, JSON.stringify(inheritedAnswers), "2026-12-20", "pending"]);

for (const synced of [false, true]) {
  if (synced) {
    inheritedDb.runSync("UPDATE form_responses SET sync_status='synced' WHERE id='pef-inherited-response'");
    inheritedDb.runSync("INSERT INTO sync_meta(key,value) VALUES(?,?)", ["pef_ultrasound_context", JSON.stringify([
      { pregnancy_id: inheritedPregnancy, form_response_id: "pef-inherited-response", images: [{ attachment_id: "pef-inherited" }] }
    ])]);
  }
  const input = { response: { id: "inherited-pff", form_code: "PFF", household_id: "1-01-2001-01", subject_id: inheritedPregnancy },
    payload: { pff_pregnancy_id: inheritedPregnancy, pff_first_ultrasound_report: 1, pff_other_ultrasound_tests_since_first: 2 },
    attachments: [], taskContext: { woman_id: "1-01-2001-01-03" }, timestamp };
  const result = preparePostSubmitAttachments(input);
  assert.deepEqual(result.attachments, [], "Inherited PEF image is not reassigned or duplicated into edited PFF");
  assert.equal(result.payload.pff_first_ultrasound_report_image, undefined);
  assert.throws(() => preparePostSubmitAttachments({ ...input, payload: { ...input.payload, pff_other_ultrasound_tests_since_first: 1 } }), /report|image/i);
  assert.throws(() => preparePostSubmitAttachments({ ...input, payload: { ...input.payload, pff_pregnancy_id: "other", pff_has_pef_images: true } }), /image/i);
}
console.log("Pending PFF edits accept own-pregnancy PEF evidence before/after Sync; additional uploads and isolation still enforced.");

delete globalThis.require;
inheritedSqlite.close();
