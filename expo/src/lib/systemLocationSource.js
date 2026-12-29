import { MAX_HOUSEHOLD_GPS_ACCURACY_METERS } from "./householdGps.js";

let captureSequence = 0;

/** Android owns provider selection, freshness and sensor teardown even while JS is busy. */
export function createSystemLocationSource(location, nativeModule) {
  return {
    Accuracy: location.Accuracy,
    hasServicesEnabledAsync: location.hasServicesEnabledAsync,
    getForegroundPermissionsAsync: location.getForegroundPermissionsAsync,
    requestForegroundPermissionsAsync: location.requestForegroundPermissionsAsync,
    nativeCapture: true,
    async watchPositionAsync(options, receive, fail) {
      const requestId = `location-${Date.now()}-${++captureSequence}`;
      let stopped = false;
      let progressSubscription;
      const removeProgress = () => {
        try { progressSubscription?.remove(); } catch { /* A disposed bridge cannot retain the capture. */ }
        progressSubscription = null;
      };
      const stop = () => {
        if (stopped) return;
        stopped = true;
        removeProgress();
        try { Promise.resolve(nativeModule?.cancelCapture(requestId)).catch(() => {}); } catch { /* Native deadline remains active. */ }
      };
      const reject = error => {
        if (stopped) return;
        removeProgress();
        fail(error);
      };
      try {
        if (!nativeModule?.captureAsync) throw Object.assign(new Error("Native location module is missing"), { code: "E_LOCATION_NATIVE" });
        progressSubscription = nativeModule.addListener?.("onProgress", progress => {
          if (!stopped && progress?.requestId === requestId && Number.isFinite(progress.accuracy) && progress.accuracy >= 0) {
            options.onProgress?.({ accuracy: progress.accuracy, provider: progress.provider });
          }
        });
        Promise.resolve(nativeModule.captureAsync(requestId, options.timeoutMs || 60000)).then(result => {
          if (stopped) return;
          if (result?.requestId !== requestId || !["gps", "network", "fused"].includes(result.provider) ||
              !Number.isFinite(result.timestamp) || !Number.isFinite(result.coords?.accuracy) ||
              result.coords.accuracy < 0 || result.coords.accuracy > MAX_HOUSEHOLD_GPS_ACCURACY_METERS ||
              !Number.isFinite(result.coords?.latitude) || Math.abs(result.coords.latitude) > 90 ||
              !Number.isFinite(result.coords?.longitude) || Math.abs(result.coords.longitude) > 180) {
            throw Object.assign(new Error("Native location did not confirm this capture"), { code: "E_LOCATION_NATIVE" });
          }
          removeProgress();
          receive({ ...result, nativeFreshnessValidated: true });
        }).catch(reject);
      } catch (error) {
        reject(error);
      }
      return { remove: stop };
    },
  };
}
