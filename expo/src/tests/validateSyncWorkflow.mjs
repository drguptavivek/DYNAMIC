import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const {
  collectAssignedLocalityCodes,
  buildPushRecords,
  buildClockDriftAlert,
  collectAcceptedSyncIds,
  classifyDraftSyncErrors,
  countOpenPulledTasks,
  formatClockDelta,
  getEventFormResponseId,
  partitionDomainEventsForResponses,
  selectChangedFormCodes,
  selectNextPullCursor,
  summarizeClockStatus,
  summarizePendingSyncData,
  formatSyncCompletionMessage,
} = await import("../modules/sync/syncWorkflow.js");

const testRoot = path.dirname(fileURLToPath(import.meta.url));
const syncServiceSource = fs.readFileSync(
  path.resolve(testRoot, "../modules/sync/syncService.js"),
  "utf8",
);
const authStoreSource = fs.readFileSync(
  path.resolve(testRoot, "../modules/auth/authStore.js"),
  "utf8",
);
const syncScreenSource = fs.readFileSync(
  path.resolve(testRoot, "../modules/sync/SyncScreen.js"),
  "utf8",
);
const syncRouteSource = fs.readFileSync(path.resolve(testRoot, "../../app/sync.js"), "utf8");
assert.match(authStoreSource, /export async function refreshStoredSession\(/);
assert.match(syncServiceSource, /response\.status === 401 \|\| response\.status === 403/);
assert.match(syncServiceSource, /await authStore\.refreshStoredSession\(token\)/);
assert.match(syncServiceSource, /getGeneratedTaskKeys\(\s*response\.id, response\.task_id/);
assert.match(syncServiceSource, /completed forms remain saved on this device/);
assert.match(syncServiceSource, /Assignment refresh failed \(\$\{statusLabel\}\)/);
assert.match(syncScreenSource, /SyncScreen\(\{ clockStatus, onClockStatusChange, onSyncComplete \}/);
assert.match(syncRouteSource, /clockStatus=\{app.clockStatus\}/);
assert.match(syncRouteSource, /onClockStatusChange=\{app.setClockStatus\}/);
assert.match(syncScreenSource, /await onSyncComplete\(result\)/);
assert.match(syncScreenSource, /syncService\.syncAll\(\{\s*onProgress:/);
assert.match(syncScreenSource, /accessibilityLiveRegion="polite"[\s\S]*\{syncProgress\}/);
assert.match(syncServiceSource, /pullBlbRegistry\(\{ token: authStore\.getToken\(\), onProgress \}\)/);
assert.match(syncRouteSource, /notifyTaskWorklistChanged\(\)/);
assert.match(syncRouteSource, /await refreshLocalities\(\)/);
assert.match(syncRouteSource, /onSyncComplete=\{handleSyncComplete\}/);

const responseLinkedEvents = [
  { id: "event-1", payload: { form_response_id: "response-1" } },
  { id: "event-2", payload: JSON.stringify({ source_response_id: "response-2" }) },
  { id: "event-standalone", payload: { household_id: "household-1" } },
];
assert.equal(getEventFormResponseId(responseLinkedEvents[0]), "response-1");
assert.equal(getEventFormResponseId(responseLinkedEvents[1]), "response-2");
assert.equal(getEventFormResponseId(responseLinkedEvents[2]), null);
assert.deepEqual(
  partitionDomainEventsForResponses(responseLinkedEvents, [{ id: "response-1" }]),
  {
    matching: [responseLinkedEvents[0]],
    remaining: [responseLinkedEvents[1], responseLinkedEvents[2]],
  },
);

assert.match(
  formatSyncCompletionMessage({ blbRegistrySync: { success: false } }),
  /HDSS lookup was not refreshed; sync again before using it/,
);

const user = {
  site_id: 2,
  area_assignments: [
    { locality_code: "01", active_to: null },
    { locality_code: "02", active_to: "2026-12-31" },
    { locality_code: "01", active_to: null },
    { locality_code: "999", active_to: "2026-01-01" },
  ],
};

assert.match(formatSyncCompletionMessage({ blbRegistrySync: { success: true, counts: { individuals: 164529 } } }), /164529 HDSS people available offline/);
assert.match(formatSyncCompletionMessage({ blbRegistrySync: { success: true, counts: { individuals: 0 } } }), /No HDSS people match your assigned villages/);

assert.deepEqual(collectAssignedLocalityCodes(user, "2026-06-04"), ["01", "02"]);

const records = buildPushRecords({
  formResponses: [{ id: "response-1" }],
  domainEvents: [
    {
      id: "event-1",
      event_type: "household_baseline_confirmed",
      created_at: "2026-06-04T00:00:00.000Z",
      payload: {
        household_id: "1-02-0042-03",
        task_id: "task-1",
        timestamp: "2026-06-04T01:00:00.000Z",
      },
    },
  ],
});

assert.deepEqual(records, [
  { type: "form_response", data: { id: "response-1" } },
  {
    type: "domain_event",
    data: {
      id: "event-1",
      event_type: "household_baseline_confirmed",
      household_id: "1-02-0042-03",
      task_id: "task-1",
      timestamp: "2026-06-04T01:00:00.000Z",
      created_offline_at: "2026-06-04T00:00:00.000Z",
      event_datetime: "2026-06-04T01:00:00.000Z",
    },
  },
]);

assert.deepEqual(
  buildPushRecords({
    formResponses: [{ id: "response-with-tasks", generated_task_keys: ["household|woman|person|PSF|round-1|2026-10-01|v1"] }],
  })[0].data.generated_task_keys,
  ["household|woman|person|PSF|round-1|2026-10-01|v1"],
);

assert.deepEqual(
  [
    ...collectAcceptedSyncIds({
      accepted_records: ["response-1", "event-1"],
      duplicates: ["response-2"],
    }),
  ].sort(),
  ["event-1", "response-1", "response-2"],
);

assert.deepEqual(
  summarizePendingSyncData({
    formResponses: [{ id: "response-1" }, { id: "response-2" }],
    domainEvents: [{ id: "event-1" }],
  }),
  {
    responses: 2,
    events: 1,
    total: 3,
  },
);

assert.deepEqual(
  selectChangedFormCodes(
    [
      { form_code: "HHQ", checksum: "new-hhq" },
      { form_code: "WQ", checksum: "same-wq" },
      { form_code: "PEF", checksum: "new-pef" },
    ],
    [
      { form_code: "HHQ", checksum: "old-hhq" },
      { form_code: "WQ", checksum: "same-wq" },
    ],
  ),
  ["HHQ", "PEF"],
);

assert.equal(
  selectNextPullCursor({ sync_cursor: "2026-06-04T09:29:42.012Z" }, "2026-06-03T00:00:00.000Z"),
  "2026-06-04T09:29:42.012Z",
);
assert.equal(selectNextPullCursor({}, "2026-06-03T00:00:00.000Z"), "2026-06-03T00:00:00.000Z");
assert.equal(selectNextPullCursor({ sync_cursor: "server-cursor" }, "2026-06-03T00:00:00.000Z"), null);

assert.equal(
  countOpenPulledTasks([
    { status: "open", lifecycle_status: "planned" },
    { status: "completed", lifecycle_status: "cancelled" },
    { status: "open", lifecycle_status: "cancelled" },
  ]),
  1,
);

assert.deepEqual(
  classifyDraftSyncErrors([
    {
      id: "stale-draft",
      error: "Draft is outside the user's assigned area scope",
    },
    { id: "invalid-draft", error: "Invalid draft timestamp" },
  ]),
  {
    staleDraftIds: ["stale-draft"],
    blockingErrors: [{ id: "invalid-draft", error: "Invalid draft timestamp" }],
  },
);

assert.equal(
  formatSyncCompletionMessage({
    pulledOpenTasks: 0,
    draftsPushed: 1,
    draftsPulled: 2,
    staleDraftsRemoved: 1,
  }),
  "Sync complete: 0 open tasks available, 1 draft backed up, 2 drafts restored, 1 stale draft removed",
);

assert.equal(
  formatSyncCompletionMessage({
    pulled: 4,
    pulledOpenTasks: 1,
    pulledHouseholds: 500,
    pulledMembers: 500,
    pulledEligibleWomen: 12,
    pushed: 2,
    events: 1,
    uploadErrors: 1,
    formsUpdated: 3,
  }),
  "Sync complete: 1 open task available, 500 households pulled, 500 members pulled, 12 eligible women pulled, 2 responses pushed, 1 event pushed, 1 duplicate or upload error moved to Upload Errors, 3 questionnaires refreshed",
);

assert.deepEqual(
  summarizeClockStatus({
    server_time_utc: "2026-06-10T10:00:00.000Z",
    device_time_utc: "2026-06-10T09:56:00.000Z",
    server_device_delta_ms: 240000,
    clock_status: "ok",
    warning_threshold_ms: 300000,
  }),
  {
    status: "ok",
    deltaMs: 240000,
    shouldWarn: false,
    message: "Device clock is within 4 min of server time.",
  },
);

assert.deepEqual(
  summarizeClockStatus({
    server_time_utc: "2026-06-10T10:00:00.000Z",
    device_time_utc: "2026-06-10T09:54:30.000Z",
    server_device_delta_ms: 330000,
    clock_status: "warning",
    warning_threshold_ms: 300000,
  }),
  {
    status: "warning",
    deltaMs: 330000,
    shouldWarn: true,
    message: "Device clock differs from server by 5 min 30 sec. Sync will continue, but correct the device time before field work.",
  },
);

assert.equal(formatClockDelta(-90500), "1 min 31 sec");
assert.equal(formatClockDelta(0), "0 sec");

assert.equal(
  buildClockDriftAlert({
    shouldWarn: false,
    message: "Device clock is within 4 min of server time.",
  }),
  null,
);

assert.deepEqual(
  buildClockDriftAlert({
    shouldWarn: true,
    message: "Device clock differs from server by 5 min 30 sec. Sync will continue, but correct the device time before field work.",
  }),
  {
    title: "Correct device date and time",
    message: "Device clock differs from server by 5 min 30 sec. Sync will continue, but correct the device time before field work.",
  },
);

const gpsPush = buildPushRecords({ formResponses: [{ id: "gps-legacy", form_code: "HHQ",
  json_payload: { hhq_gps_accuracy_m: 10, hhq_gps_captured_at: "old", hhq_gps_latitude: 28.1 },
  prefill_snapshot_json: JSON.stringify({ hhq_gps_accuracy_m: 10, hhq_gps_captured_at: "old",
    hhq_gps_longitude: 77.2 }),
  answers_json: JSON.stringify({ hhq_gps_latitude: 28.1, hhq_gps_longitude: 77.2,
    hhq_gps_accuracy_m: 12, hhq_gps_captured_at: "old", prefill: { hhq_gps_accuracy_m: 10 } }) }],
  domainEvents: [] });
assert.deepEqual(gpsPush[0].data.answers_json,
  { hhq_gps_latitude: 28.1, hhq_gps_longitude: 77.2, prefill: {} });
assert.deepEqual(gpsPush[0].data.json_payload, { hhq_gps_latitude: 28.1 });
assert.deepEqual(JSON.parse(gpsPush[0].data.prefill_snapshot_json), { hhq_gps_longitude: 77.2 });
const gpsPushWithoutLegacyFields = buildPushRecords({ formResponses: [{ form_code: "HHQ", answers_json: {} }] });
assert.equal(Object.hasOwn(gpsPushWithoutLegacyFields[0].data, "json_payload"), false);
assert.equal(Object.hasOwn(gpsPushWithoutLegacyFields[0].data, "prefill_snapshot_json"), false);
console.log("Validated sync workflow helpers.");
