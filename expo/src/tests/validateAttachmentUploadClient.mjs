import assert from "node:assert/strict";

const {
  buildAttachmentUploadParameters,
  resolveAttachmentWomanId,
  nativeUploadAttachmentFile,
  uploadAttachment,
} = await import("../modules/attachments/attachmentUploadClient.js");

for (const formCode of ["PEF", "PFF"]) {
  const response = { form_code: formCode, household_id: "1-01-0001-01", subject_id: "pregnancy-1",
    answers_json: formCode === "PEF" ? JSON.stringify({ pef_woman_hh_member_id: "1-01-0001-01-02" }) : {} };
  const task = formCode === "PFF" ? { pff_pef_snapshot_json: JSON.stringify({ pef_woman_hh_member_id: "1-01-0001-01-02" }) } : null;
  assert.equal(resolveAttachmentWomanId(response, "pregnancy-1", task), "1-01-0001-01-02");
  assert.equal(resolveAttachmentWomanId({ ...response, answers_json: { pef_woman_hh_member_id: "other-household-02" } }, "valid-woman"), "valid-woman");
  if (task) assert.equal(resolveAttachmentWomanId(response, "pregnancy-1", { woman_id: "1-01-0001-01-02" }), "1-01-0001-01-02");
}

const attachment = {
  attachment_id: "attachment-1",
  form_response_id: "response-1",
  form_code: "PEF",
  question_name: "pef_ultrasound_reports",
  household_id: "1-01-0001-01",
  woman_id: "1-01-0001-01-02",
  report_sequence: 2,
  image_sequence: 1,
  ultrasound_date: "2026-09-18",
  display_name: "scan.jpg",
  local_uri: "file:///documents/scan.jpg",
  mime_type: "image/jpeg",
};

assert.deepEqual(buildAttachmentUploadParameters({ attachment, deviceId: "device-1" }), {
  attachment_id: "attachment-1",
  form_response_id: "response-1",
  form_code: "PEF",
  question_name: "pef_ultrasound_reports",
  household_id: "1-01-0001-01",
  woman_id: "1-01-0001-01-02",
  report_sequence: "2",
  image_sequence: "1",
  display_name: "scan.jpg",
  device_id: "device-1",
  ultrasound_date: "2026-09-18",
});
assert.deepEqual(buildAttachmentUploadParameters({
  attachment: {
    ...attachment,
    attachment_id: "anc-attachment-1",
    question_name: "pef_anc_card_image",
    report_sequence: 1,
    ultrasound_date: null,
    display_name: "anc-card.jpg",
  },
  deviceId: "device-1",
}), {
  attachment_id: "anc-attachment-1",
  form_response_id: "response-1",
  form_code: "PEF",
  question_name: "pef_anc_card_image",
  household_id: "1-01-0001-01",
  woman_id: "1-01-0001-01-02",
  report_sequence: "1",
  image_sequence: "1",
  display_name: "anc-card.jpg",
  device_id: "device-1",
});

let received;
const payload = await uploadAttachment({
  apiBaseUrl: "https://example.test/api/v1",
  token: "token-1",
  deviceId: "device-1",
  attachment,
  uploadFile: async (request) => {
    received = request;
    return {
      status: 200,
      body: JSON.stringify({ data: { relative_path: "household/woman/image.jpg" } }),
    };
  },
});

assert.equal(received.url, "https://example.test/api/v1/sync/attachments");
assert.equal(received.token, "token-1");
assert.equal(received.attachment.local_uri, attachment.local_uri);
assert.deepEqual(received.parameters, buildAttachmentUploadParameters({ attachment, deviceId: "device-1" }));
assert.equal(payload.data.relative_path, "household/woman/image.jpg");

const originalFormData = globalThis.FormData;
const originalXmlHttpRequest = globalThis.XMLHttpRequest;
let sentRequest;
let transportOutcome = "success";
class FakeFormData {
  parts = [];
  append(name, value) {
    this.parts.push([name, value]);
  }
}
class FakeXmlHttpRequest {
  headers = {};
  open(method, url) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name, value) {
    this.headers[name] = value;
  }
  send(body) {
    sentRequest = { method: this.method, url: this.url, headers: this.headers, body, timeout: this.timeout };
    if (transportOutcome === "timeout") { this.ontimeout(); return; }
    if (transportOutcome === "abort") { this.onabort(); return; }
    this.status = 200;
    this.responseText = JSON.stringify({ data: { relative_path: "stored/image.jpg" } });
    this.onload();
  }
}
globalThis.FormData = FakeFormData;
globalThis.XMLHttpRequest = FakeXmlHttpRequest;
try {
  const nativeResult = await nativeUploadAttachmentFile({
    url: "https://example.test/api/v1/sync/attachments",
    token: "token-1",
    attachment,
    parameters: buildAttachmentUploadParameters({ attachment, deviceId: "device-1" }),
  });
  assert.equal(nativeResult.status, 200);
  assert.equal(sentRequest.method, "POST");
  assert.equal(sentRequest.timeout, 120_000, "native uploads have a real bounded timeout rather than only a timeout handler");
  assert.equal(sentRequest.headers.Authorization, "Bearer token-1");
  assert.equal(sentRequest.body.parts.find(([name]) => name === "image_sequence")[1], "1");
  assert.deepEqual(sentRequest.body.parts.find(([name]) => name === "file")[1], {
    uri: "file:///documents/scan.jpg",
    name: "attachment-1.jpg",
    type: "image/jpeg",
  });
  for (const outcome of ["timeout", "abort"]) {
    transportOutcome = outcome;
    await assert.rejects(nativeUploadAttachmentFile({
      url: "https://example.test/api/v1/sync/attachments", token: "token-1", attachment,
      parameters: buildAttachmentUploadParameters({ attachment, deviceId: "device-1" }),
    }), outcome === "timeout" ? /timed out/ : /cancelled.*saved for retry/);
  }
} finally {
  globalThis.FormData = originalFormData;
  globalThis.XMLHttpRequest = originalXmlHttpRequest;
}

await assert.rejects(
  uploadAttachment({
    apiBaseUrl: "https://example.test/api/v1",
    token: "token-1",
    deviceId: "device-1",
    attachment,
    uploadFile: async () => ({
      status: 400,
      body: JSON.stringify({ error: { message: "Invalid image" } }),
    }),
  }),
  /Invalid image/,
);

await assert.rejects(uploadAttachment({
  apiBaseUrl: "https://example.test/api/v1", token: "token-1", deviceId: "device-1", attachment,
  uploadFile: async () => ({ status: 200, body: "<html>Proxy response</html>" }),
}), /not confirmed by the server/);

console.log("Validated native multipart attachment upload client.");

const contextualParameters = buildAttachmentUploadParameters({attachment:{...attachment,form_code:"UF",pregnancy_id:"pregnancy"},deviceId:"device"});
assert.equal(contextualParameters.pregnancy_id,"pregnancy");
assert.equal(contextualParameters.task_id,undefined,"Contextual UUF has no task provenance");
const legacyParameters = buildAttachmentUploadParameters({attachment:{...attachment,form_code:"UF",pregnancy_id:"pregnancy",task_id:"existing-uf-task"},deviceId:"device"});
assert.equal(legacyParameters.task_id,"existing-uf-task","Queued historical UUF images retain their verifiable existing task provenance");
assert.equal(buildAttachmentUploadParameters({attachment:{...attachment,task_id:"other-form-task"},deviceId:"device"}).task_id,undefined);
