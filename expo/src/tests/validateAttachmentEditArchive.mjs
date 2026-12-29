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
const store = imageStorage.slice(imageStorage.indexOf("const ULTRASOUND_DIRECTORY_NAME"), imageStorage.indexOf("export async function removePersisted"))
  .replaceAll("export async function", "async function");
const files = new Map([["file:///camera.jpg", 1_000_000], ["file:///gallery.jpg", 10_000_000], ["file:///small.jpg", 20_000]]);
let unique = 0;
let optimizationCalls = 0;
const [report, card] = new Function("FileSystem", "randomUUID", "prepare", "release", store + ";return [persistPefUltrasoundImage,persistPefAncCardImage]")({
  documentDirectory: "file:///documents/", makeDirectoryAsync: async () => {},
  copyAsync: async ({ from, to }) => files.set(to, files.get(from)),
  moveAsync: async ({ from, to }) => { files.set(to, files.get(from)); files.delete(from); },
  getInfoAsync: async uri => ({ exists: files.has(uri), size: files.get(uri) }),
}, () => String(++unique), async uri => {
  optimizationCalls++;
  if (files.get(uri) === 10_000_000) throw Error("unsupported image");
  files.set("file:///cache/copy.jpg", files.get(uri) === 25_000 ? 18_000 : 98_000);
  return "file:///cache/copy.jpg";
}, async uri => files.delete(uri));
for (const persist of [report, card]) {
  const saved = await persist({ uri: "file:///camera.jpg" }, "same-id");
  assert.equal(saved.file_size, 98_000);
  assert.equal(files.get(saved.local_uri), 98_000);
  assert.equal(files.get(saved.local_uri.replace(".report.jpg", "")), 1_000_000);
  const fallback = await persist({ uri: "file:///gallery.jpg" }, "same-id");
  assert.equal(fallback.file_size, 10_000_000);
  assert.notEqual(saved.local_uri, fallback.local_uri);
  const before = optimizationCalls;
  const asset = { uri: "file:///small.jpg", fileName: "scan.jpg", mimeType: "image/jpeg" };
  for (const size of [20_000, 98_000]) {
    files.set(asset.uri, size);
    const unchanged = await persist(asset, "small");
    assert.equal(files.has("file:///cache/copy.jpg"), false);
    assert.equal(unchanged.file_size, size);
    assert.equal(unchanged.original_name, asset.fileName);
    assert.equal(unchanged.mime_type, asset.mimeType);
    assert.equal(files.get(unchanged.local_uri), size);
  }
  for (const [size, expected] of [[25_000, 18_000], [100_000, 98_000], [102_399, 98_000], [102_400, 98_000], [102_401, 98_000]]) {
    files.set(asset.uri, size);
    const reduced = await persist(asset, "scan");
    assert.equal(reduced.file_size, expected);
    assert.equal(files.get(reduced.local_uri), expected);
    assert.equal(files.get(reduced.local_uri.replace(".report.jpg", "")), size);
  }
  assert.equal(optimizationCalls, before + 7);
}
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
