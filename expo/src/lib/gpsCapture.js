import { readHouseholdGps, MAX_HOUSEHOLD_GPS_ACCURACY_METERS } from "./householdGps.js";
import { beginAppLockMediaActivity, endAppLockMediaActivity } from "../modules/auth/appLockMediaActivity.js";

/** One foreground capture accepts only a fresh fix at the required accuracy. */
export function startHouseholdGpsCapture(location, { now = Date.now, elapsedNow = () => globalThis.performance?.now?.() ?? Date.now(), schedule = setTimeout,
  unschedule = clearTimeout, onWaiting = () => {}, onRequestingPermission = () => {}, onCheckingSettings = () => {} } = {}) {
  let finished = false;
  let subscription;
  let resolveResult;
  let rejectResult;
  let systemPromptActive = false;
  let servicesTimer;
  const started = now();
  const elapsedStarted = elapsedNow();
  const promise = new Promise((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  function endSystemPrompt() {
    if (!systemPromptActive) return;
    systemPromptActive = false;
    endAppLockMediaActivity();
  }
  function safelyCleanUp(action) {
    try { action(); } catch { /* Native teardown must never strand the capture promise. */ }
  }
  function removeWatch(watch) { safelyCleanUp(() => watch?.remove()); }
  function captureError(error) {
    const nativeErrors = {
      E_LOCATION_PERMISSION: "location_permission_was_not_granted",
      E_LOCATION_PROVIDERS: "gps_services_disabled",
      E_LOCATION_CANCELLED: "gps_capture_cancelled",
      E_LOCATION_TIMEOUT: "gps_timeout",
      E_LOCATION_ACCURACY: "gps_accuracy_not_reached",
      E_LOCATION_NATIVE: "gps_native_capture_failed",
    };
    if (nativeErrors[error?.code]) return nativeErrors[error.code];
    return error?.code === "ERR_LOCATION_SETTINGS_UNSATISFIED" || /unsatisfied device settings/i.test(String(error?.message || error || ""))
      ? "gps_device_settings_required" : "gps_capture_failed";
  }
  function finish(code, gps) {
    if (finished) return;
    finished = true;
    safelyCleanUp(endSystemPrompt);
    safelyCleanUp(() => unschedule(timer));
    if (servicesTimer !== undefined) safelyCleanUp(() => unschedule(servicesTimer));
    removeWatch(subscription);
    if (code) rejectResult(new Error(code));
    else resolveResult(gps);
  }
  // Android stops sensors at 60s. Allow the bridge to deliver that result on busy tablets.
  const timer = schedule(() => finish("gps_timeout"), location.nativeCapture ? 61500 : 60000);
  async function checkServices() {
    const enabled = await location.hasServicesEnabledAsync();
    if (finished) return;
    if (!enabled) return finish("gps_services_disabled");
    servicesTimer = schedule(() => checkServices().catch(() => finish("gps_capture_failed")), 2000);
  }
  async function ensurePermission() {
    // Android checks both precise access and enabled providers when starting capture.
    if (location.nativeCapture && location.getForegroundPermissionsAsync) {
      const existing = await location.getForegroundPermissionsAsync().catch(() => null);
      if (finished) return;
      if (existing?.granted && existing.android?.accuracy === "fine") return true;
    }
    const enabled = await location.hasServicesEnabledAsync();
    if (finished) return;
    if (!enabled) return finish("gps_services_disabled");
    onRequestingPermission();
    // Android's location permission dialog can temporarily background the app.
    systemPromptActive = true;
    beginAppLockMediaActivity();
    let permission;
    try {
      permission = await location.requestForegroundPermissionsAsync();
    } finally {
      safelyCleanUp(endSystemPrompt);
    }
    if (finished) return;
    if (!permission.granted) return finish("location_permission_was_not_granted");
    if (permission.android?.accuracy === "coarse") return finish("gps_precise_location_required");
    const stillEnabled = await location.hasServicesEnabledAsync();
    if (finished) return;
    if (!stillEnabled) return finish("gps_services_disabled");
    return true;
  }
  (async () => {
    if (!await ensurePermission() || finished) return;
    if (location.nativeCapture && elapsedNow() - elapsedStarted >= 60000) return finish("gps_timeout");
    onCheckingSettings();
    // Location/Precise permission alone can leave Android's fused provider settings unsatisfied.
    systemPromptActive = true;
    beginAppLockMediaActivity();
    let watch;
    try {
      watch = await location.watchPositionAsync({ accuracy: location.Accuracy.BestForNavigation,
      timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: true,
      ...(location.nativeCapture ? { timeoutMs: Math.max(1, 60000 - Math.max(0, elapsedNow() - elapsedStarted)), onProgress: onWaiting } : {}) }, (position) => {
      if (finished || !Number.isFinite(position?.timestamp)) return;
      // Android validates monotonic freshness before settling the matching native request.
      // A busy JS thread must not discard that fix merely because delivery was delayed.
      const nativeFresh = location.nativeCapture && position.nativeFreshnessValidated === true;
      if (!nativeFresh && (position.timestamp < started - 1000 ||
          position.timestamp < now() - 10000 || position.timestamp > now() + 1000)) return;
      const accuracy = position.coords?.accuracy;
      if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_HOUSEHOLD_GPS_ACCURACY_METERS) return;
      const gps = readHouseholdGps({ hhq_gps_latitude: position.coords?.latitude,
        hhq_gps_longitude: position.coords?.longitude });
      if (gps) finish(null, gps);
      }, (error) => finish(captureError(error)));
    } finally {
      safelyCleanUp(endSystemPrompt);
    }
    if (finished) removeWatch(watch);
    else {
      subscription = watch;
      onWaiting();
      if (!location.nativeCapture) servicesTimer = schedule(() => checkServices().catch(() => finish("gps_capture_failed")), 2000);
    }
  })().catch((error) => finish(captureError(error)));
  return { promise, cancel: () => finish("gps_capture_cancelled") };
}
