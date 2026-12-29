import assert from "node:assert/strict";
import { createSystemLocationSource } from "../lib/systemLocationSource.js";
import { startHouseholdGpsCapture } from "../lib/gpsCapture.js";

const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
const fix = (requestId, changes = {}) => ({ requestId, provider: "gps", timestamp: 1,
  coords: { latitude: 28.4, longitude: 77.3, accuracy: 25 }, ...changes });
function fixture({ missing = false, permissionTime = 0, wallJump = 0, existing } = {}) {
  let resolveNative, rejectNative, listener, id, nativeTimeout, serviceChecks = 0, now = 100000, elapsed = 5000;
  let removed = 0, cancelled = [], progress = [], scheduled = new Map(), sequence = 0;
  const native = {
    addListener(name, receive) {
      assert.equal(name, "onProgress"); listener = receive;
      return { remove() { removed++; } };
    },
    captureAsync(requestId, timeout) {
      id = requestId; nativeTimeout = timeout;
      return new Promise((resolve, reject) => { resolveNative = resolve; rejectNative = reject; });
    },
    cancelCapture(requestId) { cancelled.push(requestId); },
  };
  const expo = {
    getForegroundPermissionsAsync: async () => existing,
    Accuracy: { BestForNavigation: 6 },
    async hasServicesEnabledAsync() { serviceChecks++; return true; },
    async requestForegroundPermissionsAsync() { now += permissionTime + wallJump; elapsed += permissionTime; return { granted: true, android: { accuracy: "fine" } }; },
    watchPositionAsync() { throw new Error("Android must not fall back to the known unreliable fused watch"); },
  };
  const source = createSystemLocationSource(expo, missing ? null : native);
  const operation = startHouseholdGpsCapture(source, {
    now: () => now, elapsedNow: () => elapsed,
    onWaiting: reading => { if (reading) progress.push(reading); },
    schedule(fn, ms) { const key = ++sequence; scheduled.set(key, { fn, ms }); return key; },
    unschedule(key) { scheduled.delete(key); },
  });
  const outcome = operation.promise.then(value => ({ value }), error => ({ error: error.message }));
  return { source, operation, outcome,
    id: () => id, nativeTimeout: () => nativeTimeout, counts: () => ({ removed, cancelled, serviceChecks, pending: scheduled.size }),
    resolve: changes => resolveNative(fix(id, changes)), reject: code => rejectNative(Object.assign(new Error(code), { code })),
    emit: reading => listener(reading), progress,
    expire() { assert.equal(scheduled.size, 1, "Owned native provider must not create JS service polling"); [...scheduled.values()][0].fn(); },
  };
}

{
  const f = fixture({ existing: { granted: true, android: { accuracy: "fine" } }, permissionTime: 7500 });
  await flush();
  assert.equal(f.counts().serviceChecks, 0);
  assert.equal(f.nativeTimeout(), 60000);
  f.resolve({ provider: "fused" });
  assert.ok((await f.outcome).value);
}
{
  const f = fixture({ permissionTime: 7500 }); await flush();
  assert.equal(f.nativeTimeout(), 52500, "Native capture receives only the remaining total deadline");
  assert.equal(f.counts().serviceChecks, 2);
  f.emit({ requestId: "old-request", accuracy: 100, provider: "network" });
  f.emit({ requestId: f.id(), accuracy: -1, provider: "network" });
  f.emit({ requestId: f.id(), accuracy: NaN, provider: "network" });
  assert.deepEqual(f.progress, []);
  f.emit({ requestId: f.id(), accuracy: 80, provider: "network" });
  assert.deepEqual(f.progress, [{ accuracy: 80, provider: "network" }]);
  f.resolve();
  assert.deepEqual((await f.outcome).value, { latitude: 28.4, longitude: 77.3 },
    "Native monotonic freshness allows a valid fix despite an old wall timestamp at JS delivery");
  assert.equal(f.counts().removed, 1);
  assert.deepEqual(f.counts().cancelled, [f.id()]); assert.equal(f.counts().pending, 0);
  f.emit({ requestId: f.id(), accuracy: 50, provider: "network" });
  assert.equal(f.progress.length, 1, "A settled capture cannot emit late progress");
}
for (const wallJump of [-600000, 600000]) {
  const f = fixture({ permissionTime: 7500, wallJump }); await flush();
  assert.equal(f.nativeTimeout(), 52500, "Changing the phone wall clock cannot extend or shorten the native capture deadline");
  f.resolve(); assert.ok((await f.outcome).value);
}
for (const invalid of [
  { requestId: "wrong-request" }, { provider: "passive" }, { timestamp: NaN },
  { coords: { latitude: 91, longitude: 0, accuracy: 1 } },
  { coords: { latitude: 0, longitude: 181, accuracy: 1 } },
  ...[25.01, -1, NaN, undefined, "25"].map(accuracy => ({ coords: { latitude: 0, longitude: 0, accuracy } })),
]) {
  const f = fixture(); await flush(); f.resolve(invalid);
  assert.equal((await f.outcome).error, "gps_native_capture_failed");
  assert.equal(f.counts().pending, 0); assert.deepEqual(f.counts().cancelled, [f.id()]);
}
for (const [code, key] of Object.entries({
  E_LOCATION_PERMISSION: "location_permission_was_not_granted", E_LOCATION_PROVIDERS: "gps_services_disabled",
  E_LOCATION_CANCELLED: "gps_capture_cancelled", E_LOCATION_TIMEOUT: "gps_timeout",
  E_LOCATION_ACCURACY: "gps_accuracy_not_reached", E_LOCATION_NATIVE: "gps_native_capture_failed",
})) {
  const f = fixture(); await flush(); f.reject(code);
  assert.equal((await f.outcome).error, key); assert.equal(f.counts().pending, 0);
}
for (const action of ["cancel", "expire"]) {
  const f = fixture(); await flush();
  if (action === "cancel") f.operation.cancel(); else f.expire();
  assert.equal((await f.outcome).error, action === "cancel" ? "gps_capture_cancelled" : "gps_timeout");
  f.resolve(); await flush(); assert.equal(f.counts().removed, 1);
  assert.deepEqual(f.counts().cancelled, [f.id()]); assert.equal(f.counts().pending, 0);
}
{
  const f = fixture({ missing: true });
  assert.equal((await f.outcome).error, "gps_native_capture_failed", "Missing native module is explicit, without falling back silently");
  assert.equal(f.counts().pending, 0);
}
// Only the owned Android source may assert native freshness; ordinary Expo fixes remain checked in JS.
{
  let receive;
  const operation = startHouseholdGpsCapture({
    Accuracy: { BestForNavigation: 6 }, hasServicesEnabledAsync: async () => true,
    requestForegroundPermissionsAsync: async () => ({ granted: true }),
    watchPositionAsync: async (_options, fn) => { receive = fn; return { remove() {} }; },
  }, { now: () => 100000, schedule: () => 1, unschedule() {} });
  let completed = false; const result = operation.promise.then(() => { completed = true; }, () => {});
  await flush(); receive({ ...fix("ignored"), nativeFreshnessValidated: true }); await flush();
  assert.equal(completed, false, "An ordinary provider cannot bypass freshness using a marker");
  operation.cancel(); await result;
}
console.log("Validated Android location bridge identity, strict accuracy, native freshness, progress, deadline, cancellation, errors and no fused fallback.");
