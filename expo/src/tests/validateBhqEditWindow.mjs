import assert from "node:assert/strict";
import { createBhqEditWindowStore, BHQ_EDIT_WINDOW_MS } from "../modules/questionnaires/bhqEditWindow.js";

const start = Date.parse("2026-12-02T10:00:00Z");
function fixture(clockScope = "process") {
  let wall = start;
  let mono = 100;
  const data = new Map();
  const options = { get: async (key) => data.get(key), set: async (key, value) => data.set(key, value),
    now: () => wall, monotonic: () => mono, clockScope, session: "first-process",
    trustedMark: async () => null, observe: async () => {} };
  const store = createBhqEditWindowStore(options);
  const response = { id: "response-1", form_code: "HHQ", user_id: "worker-1",
    submitted_at: new Date(start).toISOString(), sync_status: "pending" };
  return { store, options, response, data,
    advance(ms) { wall += ms; mono += ms; }, rewind(ms) { wall -= ms; },
    jump(ms) { wall += ms; }, resetMono(value) { mono = value; },
    elapse(wallMs, monoMs) { wall += wallMs; mono += monoMs; } };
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
for (const change of [(f) => f.rewind(1)]) {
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

for (const formCode of ["HHQ", "WQ", "PEF", "PFF", "HRF", "UF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"]) {
  const f = fixture("device_boot");
  f.response.form_code = formCode;
  await f.store.create(f.response);
  f.advance(120000);
  const restarted = createBhqEditWindowStore({ ...f.options, session: "second-process" });
  assert.equal((await restarted.getEligibility(f.response)).remainingMs, 480000,
    `${formCode}: an ordinary app restart retains only the original remaining eight minutes`);
  assert.equal((await restarted.create(f.response)).remainingMs, 480000, "Restart cannot renew the grant");
  f.advance(480000);
  assert.equal((await restarted.getEligibility(f.response)).reason, "expired");
  const again = createBhqEditWindowStore({ ...f.options, session: "third-process" });
  assert.equal((await again.getEligibility(f.response)).reason, "expired", "An expired grant never reappears on restart");
}
{
  const f = fixture("device_boot");
  await f.store.create(f.response);
  f.elapse(240000, 1000); // Native monotonic time can exclude device deep sleep.
  const restarted = createBhqEditWindowStore({ ...f.options, session: "after-sleep" });
  assert.equal((await restarted.getEligibility(f.response)).remainingMs, 360000,
    "Sleep and process restart count against the original wall deadline without closing early");
  f.advance(1000);
  assert.equal((await restarted.getEligibility(f.response)).remainingMs, 359000);
  f.resetMono(1);
  assert.equal((await restarted.getEligibility(f.response)).reason, "clock_changed", "A native boot-counter reset closes editing");
}
{
  const f = fixture("device_boot");
  await f.store.create(f.response);
  f.jump(60000);
  assert.equal((await f.store.getEligibility(f.response)).remainingMs, 540000, "A forward wall adjustment can only shorten the window");
  f.elapse(1000, 2000);
  assert.equal((await f.store.getEligibility(f.response)).remainingMs, 538000, "Observed elapsed time cannot be recovered by a slowly losing clock");
  f.elapse(1000, 2000);
  assert.equal((await f.store.getEligibility(f.response)).remainingMs, 536000);
  f.elapse(1000, 2000);
  assert.equal((await f.store.getEligibility(f.response)).reason, "clock_changed", "Clock-loss tolerance cannot reset at every check");
}
{
  const f = fixture("device_boot");
  await f.store.create(f.response);
  f.jump(BHQ_EDIT_WINDOW_MS);
  assert.equal((await f.store.getEligibility(f.response)).reason, "expired");
  f.rewind(BHQ_EDIT_WINDOW_MS);
  assert.equal((await createBhqEditWindowStore({ ...f.options, session: "after-expiry" }).create(f.response)).reason,
    "expired", "An observed forward expiry stays closed after rewinding and restarting");
}
{
  const f = fixture("device_boot");
  await f.store.create(f.response);
  const unknownClock = createBhqEditWindowStore({ ...f.options, clockScope: "process", session: "new-process" });
  assert.equal((await unknownClock.getEligibility(f.response)).reason, "clock_continuity_lost",
    "A process-relative or unknown clock cannot reuse a native-boot grant across restart");
}
for (const property of ["elapsedMs", "initialWall", "initialMono"]) {
  const f = fixture("device_boot");
  await f.store.create(f.response);
  const key = [...f.data.keys()][0];
  const record = JSON.parse(f.data.get(key));
  delete record[property];
  f.data.set(key, JSON.stringify(record));
  assert.equal((await f.store.getEligibility(f.response)).reason, "invalid_record",
    `A partly corrupted native grant cannot reset its ${property}`);
}
{
  const f = fixture("device_boot");
  await f.store.create(f.response);
  await f.store.lock(f.response.id, "downstream_started");
  const restarted = createBhqEditWindowStore({ ...f.options, session: "after-next-task" });
  assert.equal((await restarted.create(f.response)).reason, "downstream_started", "Native restart never replaces a downstream lock");
}
{
  const f = fixture();
  await f.store.create(f.response);
  const key = [...f.data.keys()][0];
  const record = JSON.parse(f.data.get(key));
  for (const field of ["clockScope", "initialWall", "initialMono", "elapsedMs"]) delete record[field];
  f.data.set(key, JSON.stringify(record));
  f.advance(1000);
  assert.equal((await f.store.getEligibility(f.response)).remainingMs, 599000, "An existing same-process legacy grant keeps its original deadline");
  const restarted = createBhqEditWindowStore({ ...f.options, session: "legacy-restart" });
  assert.equal((await restarted.getEligibility(f.response)).reason, "clock_continuity_lost", "Legacy/process-relative timing is never guessed across restart");
}
{
  const f = fixture();
  f.response.submitted_at = new Date(start + 1000).toISOString();
  assert.equal((await f.store.create(f.response)).remainingMs, BHQ_EDIT_WINDOW_MS,
    "Initial timestamp tolerance must never display more than ten minutes");
}
{
  const f = fixture();
  const previous = globalThis.nativePerformanceNow;
  try {
    globalThis.nativePerformanceNow = () => f.options.monotonic();
    const { monotonic, clockScope, ...options } = f.options;
    const native = createBhqEditWindowStore(options);
    assert.equal((await native.create(f.response)).eligible, true);
    assert.equal(JSON.parse([...f.data.values()][0]).clockScope, "device_boot", "Production prefers React Native's native boot counter");
    f.advance(30000);
    assert.equal((await createBhqEditWindowStore({ ...options, session: "new-native-process" }).getEligibility(f.response)).remainingMs, 570000);
  } finally {
    if (previous === undefined) delete globalThis.nativePerformanceNow;
    else globalThis.nativePerformanceNow = previous;
  }
}
console.log("Restart-safe native grants preserve original deadlines, count sleep, retain elapsed high-water marks and permanently close on expiry or clock loss.");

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
