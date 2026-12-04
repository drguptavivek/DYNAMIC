import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createBhqEditWindowStore } from "../modules/questionnaires/bhqEditWindow.js";
import { hasSavedPostSubmitEdit } from "../modules/questionnaires/postSubmitEditUsage.js";

const sqlite = new DatabaseSync(":memory:");
const db = { getFirstSync: (sql, params) => sqlite.prepare(sql).get(...params) };
const time = Date.parse("2026-12-04T10:00:00Z");
for (const code of ["HHQ", "WQ", "PEF", "PFF", "HRF", "UF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"]) {
  const data = new Map();
  const response = { id: `response-${code}`, form_code: code, user_id: "worker", sync_status: "pending", submitted_at: new Date(time).toISOString() };
  const options = { get: async key => data.get(key), set: async (key, value) => data.set(key, value), now: () => time,
    monotonic: () => 100, session: "same-process", trustedMark: async () => null, observe: async () => {},
    hasSavedEdit: async row => hasSavedPostSubmitEdit(db, row.id, row.form_code) };
  const store = createBhqEditWindowStore(options);
  assert.equal((await store.create(response)).eligible, true);
  for (let open = 0; open < 3; open++) assert.equal((await store.getEligibility(response)).eligible, true,
    `${code}: opening, closing and cancelling do not spend the opportunity`);
  const table = code === "HHQ" ? "bhq_response_revisions" : "form_response_revisions";
  sqlite.exec(`CREATE TABLE IF NOT EXISTS ${table} (response_id TEXT, revision INTEGER)`);
  sqlite.exec("BEGIN");
  sqlite.prepare(`INSERT INTO ${table} VALUES (?, 1)`).run(response.id);
  sqlite.exec("ROLLBACK");
  assert.equal((await store.getEligibility(response)).eligible, true, `${code}: failed save can retry`);
  sqlite.exec("BEGIN");
  sqlite.prepare(`INSERT INTO ${table} VALUES (?, 1)`).run(response.id);
  sqlite.exec("COMMIT");
  assert.equal((await store.getEligibility(response)).reason, "edit_already_saved");
  assert.equal((await store.create(response)).reason, "edit_already_saved", `${code}: no replacement grant`);
  assert.equal((await createBhqEditWindowStore(options).getEligibility(response)).reason, "edit_already_saved");
  data.clear();
  assert.equal((await createBhqEditWindowStore(options).getEligibility(response)).reason, "edit_already_saved",
    `${code}: missing grant must not enable the legacy visitor fallback`);
  assert.equal(hasSavedPostSubmitEdit(db, "another-response", code), false);
  assert.equal(hasSavedPostSubmitEdit({ state: { [table]: [{ response_id: response.id }] } }, response.id, code), true);
}
sqlite.close();
console.log("All 12 forms: opening/canceling keeps the edit, failed saves retry, committed revision permanently consumes it on native/web and after grant recreation.");
