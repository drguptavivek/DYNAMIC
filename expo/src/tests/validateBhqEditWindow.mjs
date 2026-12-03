import assert from "node:assert/strict";
import { createBhqEditWindowStore, BHQ_EDIT_WINDOW_MS } from "../modules/questionnaires/bhqEditWindow.js";

const start = Date.parse("2026-12-02T10:00:00Z");
function fixture() {
  let wall = start;
  let mono = 100;
  const data = new Map();
  const options = { get: async (key) => data.get(key), set: async (key, value) => data.set(key, value),
    now: () => wall, monotonic: () => mono, session: "first-process",
    trustedMark: async () => null, observe: async () => {} };
  const store = createBhqEditWindowStore(options);
  const response = { id: "response-1", form_code: "HHQ", user_id: "worker-1",
    submitted_at: new Date(start).toISOString(), sync_status: "pending" };
  return { store, options, response, data,
    advance(ms) { wall += ms; mono += ms; }, rewind(ms) { wall -= ms; },
    jump(ms) { wall += ms; } };
}

{
  const f = fixture();
  assert.equal((await f.store.getEligibility(f.response)).reason, "missing_record");
  assert.equal(f.data.size, 0, "Reading eligibility must never grant a window");
  assert.equal((await f.store.create(f.response)).remainingMs, BHQ_EDIT_WINDOW_MS);
  f.advance(300000);
  assert.equal((await f.store.create(f.response)).remainingMs, 300000, "Repeated creation cannot reset deadline");
  assert.equal((await f.store.getEligibility({ ...f.response, submitted_at: new Date(start + 300000).toISOString() })).reason,
    "response_mismatch", "Editing cannot replace original submission time");
  f.advance(300000);
  assert.equal((await f.store.getEligibility(f.response)).reason, "expired");
  f.rewind(600000);
  assert.equal((await f.store.create(f.response)).reason, "expired", "Expiry stays locked after clock rewind");
}
{
  const f = fixture();
  await f.store.create(f.response);
  await f.store.lock(f.response.id, "downstream_started");
  assert.equal((await f.store.create(f.response)).reason, "downstream_started");
}
{
  const f = fixture();
  await f.store.lock(f.response.id, "downstream_started");
  assert.equal((await f.store.create(f.response)).reason, "downstream_started", "Lock is valid before grant creation");
}
for (const change of [(f) => f.rewind(1), (f) => f.jump(60000)]) {
  const f = fixture();
  await f.store.create(f.response);
  change(f);
  assert.equal((await f.store.getEligibility(f.response)).reason, "clock_changed");
}
{
  const f = fixture();
  await f.store.create(f.response);
  const restarted = createBhqEditWindowStore({ ...f.options, session: "new-process" });
  assert.equal((await restarted.getEligibility(f.response)).reason, "clock_continuity_lost");
  assert.equal((await f.store.getEligibility(f.response)).reason, "clock_continuity_lost");
}
{
  const f = fixture();
  await f.store.create(f.response);
  assert.equal((await f.store.getEligibility(f.response, { userId: "other-worker" })).reason, "response_mismatch");
  assert.equal((await f.store.getEligibility(f.response)).eligible, true, "Wrong user cannot corrupt owner's window");
  assert.equal((await f.store.getEligibility({ ...f.response, sync_status: "synced" })).reason, "already_uploaded");
  assert.equal((await f.store.getEligibility(f.response)).reason, "already_uploaded");
}
{
  const f = fixture();
  await f.store.create(f.response);
  const key = [...f.data.keys()][0];
  f.data.set(key, "broken-json");
  assert.equal((await f.store.create(f.response)).reason, "invalid_record");
  f.data.set(key, JSON.stringify({ version: 1 }));
  assert.equal((await f.store.getEligibility(f.response)).reason, "invalid_record");
}
{
  const f = fixture();
  f.response.id = "HHQ-2-39-0002-01-2026-12-02T10:00:00.000Z";
  assert.equal((await f.store.create(f.response)).eligible, true);
  assert.match([...f.data.keys()][0], /^[A-Za-z0-9._-]+$/, "SecureStore keys cannot contain ISO timestamp colons or percent escapes");
  assert.equal((await f.store.getEligibility(f.response)).eligible, true);
}
{
  const f = fixture();
  f.advance(BHQ_EDIT_WINDOW_MS);
  assert.equal((await f.store.create(f.response)).reason, "invalid_initial_submission");
  const unavailable = createBhqEditWindowStore({ ...f.options, get: async () => { throw new Error("Unavailable"); } });
  assert.equal((await unavailable.getEligibility(f.response)).reason, "storage_unavailable");
}
for (const formCode of ["HHQ", "BHQ", "WQ", "BWQ", "PEF", "PFF", "POF", "HRF", "UF", "PSF", "BAF", "SBF", "NFF", "CDF"]) {
  const f = fixture();
  f.response.form_code = formCode;
  assert.equal((await f.store.create(f.response)).eligible, true, `${formCode} receives its original ten-minute grant`);
  f.advance(599999);
  assert.equal((await f.store.getEligibility(f.response)).remainingMs, 1);
  f.advance(1);
  assert.equal((await f.store.getEligibility(f.response)).reason, "expired");
}
{
  const f = fixture();
  f.response.form_code = "UNKNOWN";
  assert.equal((await f.store.create(f.response)).eligible, false, "Unknown forms cannot receive grants");
}
console.log("All-form edit-window checks passed: immutable deadline, expiry, clock changes, restart, ownership and downstream locks.");

{
  const f = fixture();
  f.response.form_code = "PEF";
  f.advance(30000);
  assert.equal((await f.store.create(f.response)).remainingMs, 570000,
    "Attachment finalization time counts against the original window without suppressing a legitimate fresh submission grant");
  f.advance(1000);
  assert.equal((await f.store.create(f.response)).remainingMs, 569000, "Repeated creation never resets the original deadline");
}
{
  const f = fixture();
  f.response.submitted_at = new Date(start + 3000).toISOString();
  assert.equal((await f.store.create(f.response)).reason, "invalid_initial_submission", "A future submission beyond clock tolerance is rejected");
}
