import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const source = fs.readFileSync(new URL("../modules/attachments/attachmentRepository.js", import.meta.url), "utf8");
const body = source.slice(source.indexOf("export async function listPendingAttachmentsForResponses"), source.indexOf("export async function isFinalizedAttachmentUri"));
const rows = [
  { attachment_id: "active", form_response_id: "pef", sync_status: "pending" },
  { attachment_id: "retry", form_response_id: "pef", sync_status: "upload_error" },
  { attachment_id: "removed-by-edit", form_response_id: "pef", sync_status: "superseded" },
  { attachment_id: "uploaded", form_response_id: "pef", sync_status: "synced" },
  { attachment_id: "other-form", form_response_id: "pff", sync_status: "pending" },
];
const database = new DatabaseSync(":memory:");
database.exec("CREATE TABLE form_attachments (attachment_id TEXT, form_response_id TEXT, sync_status TEXT, report_sequence INTEGER, image_sequence INTEGER)");
for (const row of rows) database.prepare("INSERT INTO form_attachments VALUES (?, ?, ?, 1, 1)").run(row.attachment_id, row.form_response_id, row.sync_status);
try {
  for (const web of [true, false]) {
    const list = new Function("webStorage", "webRows", "nativeDb", `${body.replace("export async function", "async function")}; return listPendingAttachmentsForResponses;`)(
      () => web, () => rows, async () => ({ getAllSync: (sql, values) => database.prepare(sql).all(...values) }),
    );
    assert.deepEqual((await list(["pef"])).map(row => row.attachment_id), ["active", "retry"]);
    assert.deepEqual(await list([]), []);
  }
  assert.equal(database.prepare("SELECT count(*) AS n FROM form_attachments").get().n, rows.length);
  assert.equal(rows.find(row => row.attachment_id === "removed-by-edit").sync_status, "superseded");
} finally { database.close(); }

const imageStorage = fs.readFileSync(new URL("../modules/attachments/pefUltrasoundAttachmentStorage.js", import.meta.url), "utf8");
const removeBody = imageStorage.slice(imageStorage.indexOf("export async function removePersistedPefUltrasoundImage"))
  .replaceAll("export async function", "async function");
const removed = [];
let linked = true;
const removers = new Function("FileSystem", "isFinalizedAttachmentUri", "ULTRASOUND_DIRECTORY_NAME", "ANC_DIRECTORY_NAME", `${removeBody}; return [removePersistedPefUltrasoundImage, removePersistedPefAncCardImage];`)(
  { deleteAsync: async uri => removed.push(uri) }, async () => linked, "pef-ultrasound-reports", "pef-anc-card",
);
for (const [index, remove] of removers.entries()) {
  const uri = `file:///documents/${index ? "pef-anc-card" : "pef-ultrasound-reports"}/original.jpg`;
  linked = true;
  await remove(uri);
  assert.equal(removed.length, index);
  linked = false;
  await remove(uri);
  assert.equal(removed.at(-1), uri);
}
console.log("Edited-form attachments: archive retained, obsolete uploads excluded, active/retry and other-form data preserved on web/native.");
