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
