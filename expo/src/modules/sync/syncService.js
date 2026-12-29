import { fetchSyncJson } from "./syncHttp.js";
import { selectProtocolFormRefreshCodes, validateProtocolFormRefresh } from "./protocolFormRefresh.js";
import { saveAssignedHouseholdIds } from "./householdAssignmentScope.js";
import { recordServerTime, verifyClockSample } from "./trustedClock.js";
import { lockBhqEditWindow } from "../questionnaires/bhqEditWindow.js";
import { startTiming } from "../../lib/perfLog.js";
import { getDb } from "../tasks/taskSchema.js";
import * as taskRepository from "../tasks/taskRepository.js";
import * as authStore from "../auth/authStore.js";
import { reconcilePulledTasks } from "../worklist/taskWorklistRepository.js";
import {
  clearHouseholdCacheForSync,
  getHouseholdCacheInfo,
  saveSyncedHouseholdsAndMembers,
} from "../households/householdRepository.js";
import { API_BASE_URL } from "./apiConfig.js";
import { CHUNK_SIZE, forEachChunk } from "../../lib/yieldToUi.js";
import {
  buildPushRecords,
  classifyDraftSyncErrors,
  collectAcceptedSyncIds,
  collectAssignedLocalityCodes,
  countOpenPulledTasks,
  getEventFormResponseId,
  partitionDomainEventsForResponses,
  selectNextPullCursor,
  summarizeClockStatus,
} from "./syncWorkflow.js";
import {
  listPendingAttachmentsForResponses,
  markAttachmentSynced,
  markAttachmentUploadError,
} from "../attachments/attachmentRepository.js";
import { resolveAttachmentWomanId, uploadAttachment } from "../attachments/attachmentUploadClient.js";
import { getHhqGeneratedTaskKeys } from "../questionnaires/questionnaireSubmissionRepository.js";
import {
  getBlbRegistryCounts,
  withBlbRegistryDownload,
} from "../households/blbRegistryRepository.js";
import { getRegistrySessionGeneration, getRegistrySessionSignal } from "../storage/registryCacheLifecycle.js";
import {
  getAssignedBlbRegistryVillages as getAssignedBlbRegistryVillagesForUser,
  getBlbRegistryScopeFingerprint,
} from "../households/blbRegistryScope.js";

function unwrapApiData(payload) {
  return payload && Object.prototype.hasOwnProperty.call(payload, "data") ? payload.data : payload;
}

function getMeta(key) {
  const db = getDb();
  try {
    const row = db.getFirstSync("SELECT value FROM sync_meta WHERE key = ?", [key]);
    return row?.value || null;
  } catch (error) {
    console.error("Error getting meta:", error);
    return null;
  }
}

function setMeta(key, value) {
  const db = getDb();
  try {
    db.runSync("INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)", [key, value]);
  } catch (error) {
    console.error("Error setting meta:", error);
    throw error;
  }
}

export function getAssignedLocalities() {
  const value = getMeta("assigned_localities");
  if (!value) return [];
  try {
    return JSON.parse(value);
  } catch (e) {
    console.error("Error parsing assigned_localities:", e);
    return [];
  }
}

export function setAssignedLocalities(codes) {
  try {
    setMeta("assigned_localities", JSON.stringify(codes));
  } catch (error) {
    console.error("Error setting assigned_localities:", error);
    throw error;
  }
}

export function getAssignedBlbRegistryVillages(user = authStore.getUser()) {
  // A site transfer may retain village codes; never browse the previous site's cache.
  try {
    const cached = JSON.parse(getMeta("blb_registry_cache_version"));
    const userId = user?.user_id ?? user?.id ?? null;
    if (!userId || cached?.userId !== userId || cached.scope !== getBlbRegistryScopeFingerprint(user)
      || !/^[a-f0-9]{64}$/.test(cached.version)) return [];
    return getAssignedBlbRegistryVillagesForUser(user);
  } catch {
    return [];
  }
}

export async function refreshAssignments() {
  let token = authStore.getToken();
  if (!token) {
    throw new Error("Not authenticated");
  }

  const requestAssignments = (accessToken) =>
    fetchSyncJson(`${API_BASE_URL}/users/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    });

  let response = await requestAssignments(token);
  if (response.status === 401 || response.status === 403) {
    const refreshed = await authStore.refreshStoredSession(token);
    if (refreshed.ok && refreshed.accessToken) {
      token = refreshed.accessToken;
      response = await requestAssignments(token);
    } else if (refreshed.definitive) {
      throw new Error(
        "Your login session has expired. Sign in again; completed forms remain saved on this device.",
      );
    } else {
      throw new Error(
        "Could not refresh the login session. Check the internet connection and try sync again.",
      );
    }
  }

  if (!response.ok) {
    let serverMessage = "";
    try {
      const payload = await response.json();
      serverMessage = payload?.error?.message || payload?.message || "";
    } catch {
      // Use the HTTP status fallback when the server response is not JSON.
    }
    const statusLabel = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
    throw new Error(
      `Assignment refresh failed (${statusLabel})${serverMessage ? `: ${serverMessage}` : ""}`,
    );
  }

  const user = unwrapApiData(await response.json());
  const userId = user?.user_id || user?.id;
  const current = authStore.getUser();
  const currentId = current?.user_id || current?.id;
  if (!userId || (currentId && userId !== currentId)) {
    throw new Error("Assignment refresh returned an incomplete login identity. Please retry Sync; saved work is preserved.");
  }
  authStore.storeUser(user);
  const localityCodes = collectAssignedLocalityCodes(user);
  setAssignedLocalities(localityCodes);
  return { user, localityCodes };
}

function emitProgress(onProgress, progress) {
  if (typeof onProgress === "function") {
    onProgress(progress);
  }
}

function shouldShowBatchProgress(batch, totalBatches, hasNextBatch = true) {
  return batch === 1 || batch % 5 === 0 || !hasNextBatch || batch === totalBatches;
}

const BLB_REGISTRY_PAGE_SIZE = 1000;

/** Fetch and atomically replace the complete scoped HDSS registry. */
export async function pullBlbRegistry({ fetchImpl = fetch, token = authStore.getToken(), onProgress } = {}) {
  const expectedGeneration = getRegistrySessionGeneration();
  const sessionSignal = getRegistrySessionSignal();
  const expectedScopeFingerprint = getBlbRegistryScopeFingerprint(authStore.getUser());
  const sessionToken = authStore.getToken();
  const sessionUser = authStore.getUser();
  const sessionUserId = sessionUser?.user_id ?? sessionUser?.id ?? null;
  const assertCurrentSession = () => {
    if (authStore.getToken() !== sessionToken
      || (authStore.getUser()?.user_id ?? authStore.getUser()?.id ?? null) !== sessionUserId
      || getRegistrySessionGeneration() !== expectedGeneration) {
      throw new Error("BLB registry session changed during pull");
    }
    if (getBlbRegistryScopeFingerprint(authStore.getUser()) !== expectedScopeFingerprint) {
      throw new Error("BLB registry assignment scope changed during pull");
    }
  };
  let cached = null;
  try {
    cached = JSON.parse(getMeta("blb_registry_cache_version"));
  } catch {
    // An absent or old marker requires a complete download.
  }
  const matchesCache = async () => {
    if (!cached || !/^[a-f0-9]{64}$/.test(cached.version)
      || cached.userId !== sessionUserId || cached.scope !== expectedScopeFingerprint) return false;
    const counts = await getBlbRegistryCounts();
    return cached.households === counts.households && cached.individuals === counts.individuals;
  };
  const canReuseCache = await matchesCache();
  assertCurrentSession();
  let finalProgress = null;
  const result = await withBlbRegistryDownload({
    expectedGeneration,
    expectedScopeFingerprint,
    getCurrentScopeFingerprint: () => getBlbRegistryScopeFingerprint(authStore.getUser()),
    beforeCommit: () => {
      assertCurrentSession();
      setMeta("blb_registry_cache_version", "");
    },
    download: async (savePage) => {
      let cursor = null;
      let registryVersion;
      let totalIndividuals = null;
      let received = 0;
      const seenCursors = new Set();
      let pages = 0;
      while (true) {
        assertCurrentSession();
        const params = new URLSearchParams({ limit: String(BLB_REGISTRY_PAGE_SIZE) });
        if (cursor) params.set("cursor", cursor);
        else if (canReuseCache) params.set("known_registry_version", cached.version);
        const response = await fetchSyncJson(`${API_BASE_URL}/masters/blb-registry?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: sessionSignal,
        }, { fetchImpl });
        if (!response.ok) throw new Error(`BLB registry pull failed: ${response.status}`);
        const payload = unwrapApiData(await response.json());
        if (!payload || !Array.isArray(payload.households) || !Array.isArray(payload.individuals)) {
          throw new Error("BLB registry pull returned an invalid page");
        }
        assertCurrentSession();
        if (payload.not_modified === true) {
          if (pages !== 0 || !canReuseCache || payload.registry_version !== cached.version
            || payload.households.length || payload.individuals.length || payload.next_cursor
            || !await matchesCache()) {
            throw new Error("BLB registry returned an invalid unchanged response");
          }
          assertCurrentSession();
          emitProgress(onProgress, { stage: "pull-blb-registry", message: "HDSS data is already up to date" });
          return { households: cached.households, individuals: cached.individuals, pages: 1, unchanged: true };
        }
        const pageVersion = typeof payload.registry_version === "string" && /^[a-f0-9]{64}$/.test(payload.registry_version)
          ? payload.registry_version : null;
        if (payload.registry_version != null && !pageVersion) throw new Error("BLB registry returned an invalid version");
        if (pages === 0) {
          registryVersion = pageVersion;
          if (Number.isSafeInteger(payload.total_individuals) && payload.total_individuals >= 0) {
            totalIndividuals = payload.total_individuals;
          }
        } else if (registryVersion !== pageVersion) throw new Error("BLB registry changed during download; sync again");
        await savePage(payload);
        assertCurrentSession();
        received += payload.individuals.length;
        // Totals are display metadata; old or inaccurate totals must not stop a valid pull.
        if (totalIndividuals !== null && received > totalIndividuals) totalIndividuals = null;
        pages += 1;
        const nextCursor = payload.next_cursor === null || payload.next_cursor === undefined
          ? null
          : String(payload.next_cursor);
        const progress = {
          stage: "pull-blb-registry",
          message: totalIndividuals === null
            ? `${received.toLocaleString()} HDSS people downloaded`
            : `${received.toLocaleString()} downloaded out of ${totalIndividuals.toLocaleString()}`,
          processed: received,
          total: totalIndividuals,
          pages,
        };
        if (!nextCursor) {
          finalProgress = progress;
          break;
        }
        emitProgress(onProgress, progress);
        if (seenCursors.has(nextCursor) || nextCursor === cursor) {
          throw new Error("BLB registry pull returned a repeated cursor");
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
      assertCurrentSession();
      return { registryVersion, pages };
    },
  });
  assertCurrentSession();
  const { registryVersion, ...counts } = result;
  if (result.unchanged) return counts;
  setMeta("blb_registry_cache_version", registryVersion ? JSON.stringify({
    version: registryVersion, userId: sessionUserId, scope: expectedScopeFingerprint, ...counts,
  }) : "");
  emitProgress(onProgress, finalProgress);
  return counts;
}

export function getLastSyncAt() {
  const value = getMeta("last_sync_at");
  if (!value) return null;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    setMeta("last_sync_at", "");
    return null;
  }

  return value;
}

function getLastFormResponseSyncAt() {
  const value = getMeta("last_form_response_sync_at");
  if (!value) return null;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    setMeta("last_form_response_sync_at", "");
    return null;
  }

  return value;
}

function setLastSyncAt(timestamp) {
  try {
    setMeta("last_sync_at", timestamp);
  } catch (error) {
    console.error("Error setting last_sync_at:", error);
    throw error;
  }
}

function setLastFormResponseSyncAt(timestamp) {
  try {
    setMeta("last_form_response_sync_at", timestamp);
  } catch (error) {
    console.error("Error setting last_form_response_sync_at:", error);
    throw error;
  }
}

function setClockMetadata(clock) {
  if (!clock || typeof clock !== "object") return null;

  const capturedAt = new Date().toISOString();
  const storedClock = {
    ...clock,
    checked_at_utc: capturedAt,
  };

  setMeta("sync_clock_metadata", JSON.stringify(storedClock));
  setMeta("sync_clock_checked_at_utc", capturedAt);

  if (typeof clock.server_time_utc === "string") {
    setMeta("sync_clock_server_time_utc", clock.server_time_utc);
    // Server time is the strongest evidence of "real" time; raise the
    // device's trusted high-water mark so a later rewind is detectable.
    recordServerTime(clock.server_time_utc).catch(() => {});
  }
  if (typeof clock.device_time_utc === "string") {
    setMeta("sync_clock_device_time_utc", clock.device_time_utc);
  }
  if (typeof clock.server_device_delta_ms === "number") {
    setMeta("sync_clock_delta_ms", String(clock.server_device_delta_ms));
  }
  if (typeof clock.clock_status === "string") {
    setMeta("sync_clock_status", clock.clock_status);
  }

  return storedClock;
}

export function getClockStatus() {
  const value = getMeta("sync_clock_metadata");
  if (!value) return null;

  try {
    const clock = JSON.parse(value);
    return {
      ...summarizeClockStatus(clock),
      clock,
      checkedAt: clock.checked_at_utc || null,
      serverTimeUtc: clock.server_time_utc || null,
      deviceTimeUtc: clock.device_time_utc || null,
    };
  } catch (error) {
    console.error("Error parsing sync clock metadata:", error);
    setMeta("sync_clock_metadata", "");
    return null;
  }
}

export async function refreshServerClock({ quick = false } = {}) {
  const token = authStore.getToken();
  if (!token) {
    throw new Error("Not authenticated");
  }

  const clientTimeUtc = new Date().toISOString();
  const params = new URLSearchParams({ device_time_utc: clientTimeUtc });
  const response = await fetchSyncJson(`${API_BASE_URL}/sync/time?${params.toString()}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    },
  }, quick ? { timeoutMs: 5000, retries: 0 } : undefined);

  if (!response.ok) {
    throw new Error(`Time sync check failed: ${response.statusText}`);
  }

  const result = unwrapApiData(await response.json());
  if (authStore.getToken() !== token) throw new Error("Session changed during time check");
  await verifyClockSample(result?.clock, clientTimeUtc);
  setClockMetadata(result.clock);
  return getClockStatus();
}

function getCachedFormVersions() {
  const value = getMeta("form_versions");
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error("Error parsing form_versions:", error);
    return [];
  }
}

function setCachedFormVersions(formVersions) {
  setMeta("form_versions", JSON.stringify(formVersions));
}

function cacheProtocolForms(forms) {
  for (const form of forms) {
    const code = String(form.form_code).toUpperCase();
    setMeta(`form_json_${code}`, JSON.stringify(form.json));
    setMeta(`form_json_checksum_${code}`, form.checksum);
  }
  // Bump the generation so getCachedProtocolForm's stamp check below no
  // longer matches, forcing a fresh SQLite read for whatever codes changed
  // (and, harmlessly, for any code sharing the same checksum-less state).
  protocolFormCacheGeneration += 1;
}

// getCachedProtocolForm reads a 200-350 KB JSON blob from sync_meta. It is
// called on every questionnaire open (often twice - see
// runtimeFormCatalog.getRuntimeFormByCode), so the parsed result is cached
// per form code behind a cheap "stamp": the checksum recorded for that code
// in form_versions plus a module-level generation counter bumped whenever
// cacheProtocolForms() writes new form JSON. SQLite is only touched again
// when the stamp changes (or the cache is empty/cleared).
let protocolFormCacheGeneration = 0;
const protocolFormCache = new Map();

export function getCachedProtocolForm(formCode) {
  const normalizedCode = String(formCode || "").toUpperCase();
  const metaKey = `form_json_${normalizedCode}`;
  const versionEntry = getCachedFormVersions().find(
    (entry) => String(entry?.form_code).toUpperCase() === normalizedCode,
  );
  const checksum = versionEntry?.checksum || null;
  const cached = protocolFormCache.get(metaKey);

  if (checksum) {
    const stamp = `${checksum}:${protocolFormCacheGeneration}`;
    if (cached && cached.stamp === stamp) {
      return cached.parsed;
    }
    const value = getMeta(metaKey);
    if (!value) {
      protocolFormCache.delete(metaKey);
      return null;
    }
    try {
      const parsed = JSON.parse(value);
      protocolFormCache.set(metaKey, { stamp, raw: value, parsed });
      return parsed;
    } catch (error) {
      console.error("Error parsing cached protocol form:", error);
      return null;
    }
  }

  // Legacy fallback: form_versions has no checksum entry for this code (e.g.
  // a form cached before form_versions existed, or synced out of band), so
  // there's no cheap stamp to compare against. Do the old raw-string read
  // and compare only once (a cache miss, i.e. first call or right after
  // clearProtocolFormCache); once resolved, trust the cache without hitting
  // SQLite again until it's explicitly invalidated.
  const legacyStamp = `legacy:${protocolFormCacheGeneration}`;
  if (cached && cached.stamp === legacyStamp) {
    return cached.parsed;
  }
  const value = getMeta(metaKey);
  if (!value) {
    protocolFormCache.delete(metaKey);
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    protocolFormCache.set(metaKey, { stamp: legacyStamp, raw: value, parsed });
    return parsed;
  } catch (error) {
    console.error("Error parsing cached protocol form:", error);
    return null;
  }
}

export function clearProtocolFormCache() {
  protocolFormCache.clear();
  protocolFormCacheGeneration += 1;
}

export async function refreshProtocolForms(formVersions = []) {
  if (!Array.isArray(formVersions) || formVersions.length === 0) {
    return { formsUpdated: 0 };
  }

  const changedCodes = selectProtocolFormRefreshCodes(formVersions, getCachedFormVersions(),
    code => getMeta(`form_json_${code}`), code => getMeta(`form_json_checksum_${code}`));
  if (changedCodes.length === 0) {
    return { formsUpdated: 0 };
  }

  const token = authStore.getToken();
  if (!token) {
    throw new Error("Not authenticated");
  }

  const params = new URLSearchParams({ codes: changedCodes.join(",") });
  const response = await fetchSyncJson(`${API_BASE_URL}/protocol/forms/batch?${params.toString()}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Dynamic-UUF": "1",
    },
  });

  if (!response.ok) {
    throw new Error(`Form refresh failed: ${response.statusText}`);
  }

  const result = unwrapApiData(await response.json());
  const refresh = validateProtocolFormRefresh(changedCodes, formVersions, result.forms);
  cacheProtocolForms(refresh.forms);
  setCachedFormVersions(refresh.formVersions);

  return { formsUpdated: refresh.forms.length };
}

export async function pullSync(options = {}) {
  const { onProgress, authoritativeHouseholdIds = [] } = options;
  const token = authStore.getToken();
  if (!token) {
    throw new Error("Not authenticated");
  }

  const lastSync = getLastSyncAt();
  const responseStatusBackfillNeeded = getMeta("form_response_status_backfill_v1") !== "complete";
  const lastFormResponseSync = responseStatusBackfillNeeded ? null : getLastFormResponseSyncAt();
  const localities = getAssignedLocalities();
  const currentUser = authStore.getUser();
  const isFieldWorker = currentUser?.role === "field_worker";

  const baseParams = new URLSearchParams();
  baseParams.set("device_id", getMeta("device_id") || "unregistered-device");
  if (lastSync) {
    baseParams.append("since", lastSync);
  }
  baseParams.append("form_response_since", lastFormResponseSync || new Date(0).toISOString());
  // Field-worker household assignments are the authoritative scope for pull.
  // Locality assignments are only a legacy fallback and can omit newly
  // assigned households (especially after bulk assignment).
  if (localities.length > 0 && !isFieldWorker) {
    baseParams.append("locality_codes", localities.join(","));
  }
  const workerId = currentUser?.user_id || currentUser?.id;
  const snapshotKey = options.nativeSnapshot && isFieldWorker && workerId
    ? "entity_snapshot_v1:" + JSON.stringify([workerId, currentUser.site_id, baseParams.get("device_id")])
    : null;
  if (snapshotKey) {
    const previous = lastSync && !responseStatusBackfillNeeded && !authoritativeHouseholdIds.length
      ? getMeta(snapshotKey) : null;
    baseParams.set("entity_snapshot", previous || "initial");
    // An interrupted page can leave partial local writes. Recover with a full pull.
    setMeta(snapshotKey, "");
  }
  baseParams.append("include_members", "household_page");
  baseParams.append("page_size", "500");

  try {
    let nextPageToken = null;
    const reopenedBaselineTasks = new Map();
    let pulledTasks = 0;
    let pulledOpenTasks = 0;
    let pulledHouseholds = 0;
    let pulledMembers = 0;
    let pulledEligibleWomen = 0;
    let pulledPregnancies = 0;
    let pulledFormResponses = 0;
    let formsUpdated = 0;
    let verifiedManifest = null;
    let savedProtocolVersion = getMeta("protocol_config_version");
    let lastData = null;
    const pregnantWomen = [];
    let hasPregnantWomen = false;
    const pefUltrasoundContext = [];
    let hasPefUltrasoundContext = false;
    let batch = 0;
    const authoritativeTaskKeysByHousehold = new Map(
      authoritativeHouseholdIds.map((householdId) => [String(householdId), new Set()]),
    );

    do {
      batch += 1;
      if (shouldShowBatchProgress(batch, 0)) {
        emitProgress(onProgress, {
          stage: "pull-households",
          message: `Fetching household batch ${batch}`,
          batch,
        pulledTasks,
        pulledHouseholds,
        pulledMembers,
        pulledEligibleWomen,
        pulledPregnancies,
        pulledFormResponses,
        formsUpdated,
        });
      }
      const params = new URLSearchParams(baseParams);
      if (nextPageToken) {
        params.set("page_token", nextPageToken);
      }

      params.set("client_time_utc", new Date().toISOString());
      const response = await fetchSyncJson(`${API_BASE_URL}/sync/pull?${params.toString()}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
      "X-Dynamic-UUF": "1",
        },
      });

      if (!response.ok) {
        throw new Error(`Pull sync failed: ${response.statusText}`);
      }

      const data = unwrapApiData(await response.json());
      lastData = data;
      if (Array.isArray(data.pregnant_women)) { hasPregnantWomen=true; pregnantWomen.push(...data.pregnant_women); }
      if (Array.isArray(data.pef_ultrasound_context)) {
        hasPefUltrasoundContext = true;
        pefUltrasoundContext.push(...data.pef_ultrasound_context);
      }
      setClockMetadata(data.clock);
      const {
        households = [],
        tasks = [],
        eligible_women: eligibleWomen = [],
        pregnancies = [],
        form_responses: formResponses = [],
        form_versions: formVersions = [],
        protocol_config_version,
        total_households: totalHouseholds = 0,
        total_household_batches: totalHouseholdBatches = 0,
        household_batch_number: householdBatchNumber = batch,
      } = data;

      const showReceivedProgress = shouldShowBatchProgress(
        householdBatchNumber,
        totalHouseholdBatches,
        Boolean(data.next_page_token),
      );

      if (showReceivedProgress) {
        emitProgress(onProgress, {
          stage: "pull-households-received",
          message: `Fetched household batch ${householdBatchNumber} of ${totalHouseholdBatches || "?"}`,
          batch: householdBatchNumber,
          totalBatches: totalHouseholdBatches,
          totalHouseholds,
          currentHouseholds: households.length,
          pulledTasks,
          pulledHouseholds,
          pulledMembers,
          pulledEligibleWomen,
          pulledPregnancies,
          pulledFormResponses,
          formsUpdated,
        });
      }

      // Older servers page members independently. Only trust a complete
      // household group when the server explicitly confirms that contract.
      const groupedMembers = data.members_by_household_page === true && Array.isArray(data.household_members);
      if (!groupedMembers) baseParams.set("include_members", "false");
      if (households.length > 0) {
        if (!groupedMembers && showReceivedProgress) {
          emitProgress(onProgress, {
            stage: "pull-members",
            message: `Fetching members for batch ${householdBatchNumber} of ${totalHouseholdBatches || "?"}`,
            batch: householdBatchNumber,
            totalBatches: totalHouseholdBatches,
            totalHouseholds,
            currentHouseholds: households.length,
            pulledTasks,
            pulledHouseholds,
            pulledMembers,
            pulledEligibleWomen,
            pulledPregnancies,
            pulledFormResponses,
            formsUpdated,
          });
        }
        const householdMembers = groupedMembers ? data.household_members : await pullMembersForHouseholds(
          token,
          households.map((household) => household.household_id),
        );
        await saveSyncedHouseholdsAndMembers(households, householdMembers);
        pulledHouseholds += households.length;
        pulledMembers += householdMembers.length;
      }

      // Apply reviewed source classifications before task guards inspect prior exclusions.
      if (formResponses.length > 0) {
        await forEachChunk(formResponses, CHUNK_SIZE, async (chunk) => {
          pulledFormResponses += taskRepository.saveSyncedFormResponsesBatch(chunk);
        });
      }

      if (tasks.length > 0) {
        for (const task of tasks) {
          const householdId = String(task?.household_id || "");
          const taskKey = String(task?.task_key || "");
          if (householdId && taskKey && authoritativeTaskKeysByHousehold.has(householdId)) {
            authoritativeTaskKeysByHousehold.get(householdId).add(taskKey);
          }
        }
        const readyTasks = tasks.filter(task => {
          if (task.generation_source !== "admin_household_reopen") return true;
          reopenedBaselineTasks.set(task.id || task.task_id, task);
          return false;
        });
        await forEachChunk(readyTasks, CHUNK_SIZE, async (chunk) => {
          reconcilePulledTasks(chunk);
        });
        pulledTasks += tasks.length;
        pulledOpenTasks += countOpenPulledTasks(tasks);
      }

      if (eligibleWomen.length > 0) {
        await forEachChunk(eligibleWomen, CHUNK_SIZE, async (chunk) => {
          taskRepository.saveEligibleWomenBatch(chunk);
        });
        pulledEligibleWomen += eligibleWomen.length;
      }

      if (pregnancies.length > 0) {
        await forEachChunk(pregnancies, CHUNK_SIZE, async (chunk) => {
          taskRepository.savePregnancyBatch(chunk);
        });
        pulledPregnancies += pregnancies.length;
      }
      // Recheck durable forms once per pull, including when a legacy server
      // repeats the same manifest on every page. Never reuse across syncs.
      if (Array.isArray(formVersions) && formVersions.length) {
        const manifest = JSON.stringify(formVersions);
        if (manifest !== verifiedManifest) {
          const formRefresh = await refreshProtocolForms(formVersions);
          formsUpdated += formRefresh.formsUpdated;
          verifiedManifest = manifest;
        }
      }
      if (protocol_config_version && protocol_config_version !== savedProtocolVersion) {
        setMeta("protocol_config_version", protocol_config_version);
        savedProtocolVersion = protocol_config_version;
      }

      nextPageToken = data.next_page_token || null;
      if (shouldShowBatchProgress(householdBatchNumber, totalHouseholdBatches, Boolean(nextPageToken))) {
        emitProgress(onProgress, {
          stage: nextPageToken ? "pull-next" : "pull-complete",
          message: nextPageToken
            ? `Saved page ${batch} (${pulledTasks} tasks, ${pulledHouseholds} households). Fetching more?`
            : "All pull batches complete",
          batch: householdBatchNumber,
          totalBatches: totalHouseholdBatches,
          totalHouseholds,
          hasNextBatch: Boolean(nextPageToken),
          pulledTasks,
          pulledHouseholds,
          pulledMembers,
          pulledEligibleWomen,
          pulledPregnancies,
          pulledFormResponses,
          formsUpdated,
        });
      }
    } while (nextPageToken);

    // A source reclassification can arrive on a later page than its new BHQ task.
    if (reopenedBaselineTasks.size > 0) {
      await forEachChunk([...reopenedBaselineTasks.values()], CHUNK_SIZE, async (chunk) => {
        reconcilePulledTasks(chunk);
      });
    }

    // Commit a complete review snapshot only after every pull page succeeds.
    if (hasPregnantWomen) setMeta("pregnant_women", JSON.stringify({ user_id: authStore.getUser()?.user_id || authStore.getUser()?.id, rows: pregnantWomen }));
    if (hasPefUltrasoundContext) setMeta("pef_ultrasound_context", JSON.stringify(pefUltrasoundContext));

    // Commit assignment visibility only after every pull page succeeds.
    if (lastData && Object.prototype.hasOwnProperty.call(lastData, "assigned_household_ids")) {
      saveAssignedHouseholdIds(currentUser, lastData.assigned_household_ids);
    }

    let supersededLocalTasks = 0;
    if (authoritativeTaskKeysByHousehold.size > 0) {
      supersededLocalTasks = taskRepository.reconcileAuthoritativeHouseholdTasks?.({
        authoritativeTaskKeysByHousehold,
      }) || 0;
    }
    // Semantic duplicate repair is maintenance work, not a screen-read task.
    // Run it once after a pull that changed tasks so opening Worklist remains
    // bounded even when a field worker has ten thousand assignments.
    if (pulledTasks > 0) {
      taskRepository.deduplicateLocalTasks?.();
    }

    const nextCursor = lastData ? selectNextPullCursor(lastData, lastSync) : null;
    if (nextCursor) {
      setLastSyncAt(nextCursor);
      setLastFormResponseSyncAt(nextCursor);
      if (snapshotKey && typeof lastData.entity_snapshot === "string") {
        setMeta(snapshotKey, lastData.entity_snapshot);
      }
    }
    if (responseStatusBackfillNeeded) {
      setMeta("form_response_status_backfill_v1", "complete");
    }

    return {
      pulled: pulledTasks,
      pulledOpenTasks: lastData?.entity_snapshot ? undefined : pulledOpenTasks,
      pulledHouseholds,
      pulledMembers,
      pulledEligibleWomen,
      pulledPregnancies,
      pulledFormResponses,
      formsUpdated,
      supersededLocalTasks,
    };
  } catch (error) {
    console.error("Pull sync error:", error);
    throw error;
  }
}

async function pullMembersForHouseholds(token, householdIds) {
  if (!Array.isArray(householdIds) || householdIds.length === 0) return [];
  const response = await fetchSyncJson(`${API_BASE_URL}/sync/pull/members`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ household_ids: householdIds }),
  });

  if (!response.ok) {
    throw new Error(`Pull household members failed: ${response.statusText}`);
  }

  const data = unwrapApiData(await response.json());
  return Array.isArray(data.household_members) ? data.household_members : [];
}

const PUSH_FORM_RESPONSE_BATCH_SIZE = 20;

async function pushAttachmentsForResponses({ token, deviceId, formResponses }) {
  const attachments = await listPendingAttachmentsForResponses(formResponses.map((response) => response.id));
  const responseById = new Map(formResponses.map((response) => [response.id, response]));
  const failedResponses = new Map();
  let uploaded = 0;
  async function uploadOne(attachment) {
    try {
      // Repair older PEF/PFF outbox rows that used a pregnancy subject ID.
      const response = responseById.get(attachment.form_response_id);
      const task = response?.task_id ? taskRepository.getTask(response.task_id) : null;
      const pregnancyWomanId = ["PFF", "UF"].includes(response?.form_code)
        ? taskRepository.getLocalPregnancyWomanId(task?.pregnancy_id || response.subject_id) : null;
      const uploadRow = { ...attachment, woman_id: resolveAttachmentWomanId(
        response, pregnancyWomanId || attachment.woman_id, task,
      ), ...(response?.form_code === "UF" ? {
        pregnancy_id: task?.pregnancy_id || response.subject_id,
        ...(response.task_id ? { task_id: response.task_id } : {}),
      } : {}) };
      const payload = await uploadAttachment({
        apiBaseUrl: API_BASE_URL,
        token,
        deviceId,
        attachment: uploadRow,
      });
      const data = unwrapApiData(payload);
      await markAttachmentSynced(attachment.attachment_id, data.relative_path);
      uploaded += 1;
    } catch (error) {
      const message = error?.message || "Attachment upload failed";
      await markAttachmentUploadError(attachment.attachment_id, message);
      if (!failedResponses.has(attachment.form_response_id)) {
        failedResponses.set(
          attachment.form_response_id,
          `Could not upload ${attachment.display_name}: ${message}`,
        );
      }
    }
  }
  // Overlap network waits without decoding clinical images or starting an
  // entire photo set at once. Finish both writes even if local storage fails.
  for (let i = 0; i < attachments.length; i += 2) {
    const results = await Promise.allSettled(attachments.slice(i, i + 2).map(uploadOne));
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  }
  return { uploaded, failedResponses };
}

async function pushRecordBatch({ token, deviceId, formResponses = [], domainEvents = [] }) {
  const attachmentResult = await pushAttachmentsForResponses({ token, deviceId, formResponses });
  const attachmentUploadErrorItems = [...attachmentResult.failedResponses.entries()].map(
    ([id, message]) => ({ id, message }),
  );
  const blockedResponseIds = new Set(attachmentResult.failedResponses.keys());
  const uploadableFormResponses = formResponses.filter((response) => !blockedResponseIds.has(response.id));
  const uploadableDomainEvents = domainEvents.filter(
    (event) => !blockedResponseIds.has(getEventFormResponseId(event)),
  );

  if (attachmentUploadErrorItems.length > 0) {
    taskRepository.markResponsesUploadErrorBatch(attachmentUploadErrorItems);
    const { markQuestionnaireSubmissionUploadError } = await import(
      "../questionnaires/questionnaireSubmissionRepository.js"
    );
    for (const item of attachmentUploadErrorItems) {
      markQuestionnaireSubmissionUploadError(item.id, item.message);
    }
    const { markEventsUploadErrorForResponses } = await import("../events/eventOutbox.js");
    markEventsUploadErrorForResponses([...blockedResponseIds]);
  }

  const responsesWithTaskKeys = uploadableFormResponses.map((response) => {
    const originalTaskKey = taskRepository.recoverFormResponseTaskKey(response);
    const task = !originalTaskKey && response?.task_id
      ? taskRepository.getTask?.(response.task_id)
      : null;
    const generatedTaskKeys = response.form_code === "HHQ" ? getHhqGeneratedTaskKeys(response) : taskRepository.getGeneratedTaskKeys(
      response.id, response.task_id, originalTaskKey || task?.task_key,
    );
    return {
      ...response,
      ...((originalTaskKey || task?.task_key) ? { task_key: originalTaskKey || task.task_key } : {}),
      ...(generatedTaskKeys.length ? { generated_task_keys: generatedTaskKeys } : {}),
    };
  });
  const records = buildPushRecords({
    formResponses: responsesWithTaskKeys,
    domainEvents: uploadableDomainEvents,
  });
  if (records.length === 0) {
    return {
      pushed: 0,
      events: 0,
      uploadErrors: attachmentUploadErrorItems.length,
      attachments: attachmentResult.uploaded,
      conflictHouseholdIds: [],
      conflictNotices: [],
    };
  }

  const response = await fetchSyncJson(`${API_BASE_URL}/sync/push`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      device_id: deviceId,
      client_time_utc: new Date().toISOString(),
      records,
    }),
  });

  if (!response.ok) {
    throw new Error(`Push sync failed: ${response.statusText}`);
  }

  const result = unwrapApiData(await response.json());
  setClockMetadata(result.clock);
  const acceptedIds = collectAcceptedSyncIds(result);
  const serverErrors = Array.isArray(result.errors) ? result.errors : [];
  const serverDuplicates = Array.isArray(result.duplicates) ? result.duplicates : [];
  const classifiedRecords = Array.isArray(result.classified_records) ? result.classified_records : [];
  const uploadErrorById = new Map();
  const duplicateIds = new Set(serverDuplicates);
  const conflictHouseholdIds = new Set();
  const conflictNotices = [];

  for (const id of serverDuplicates) {
    uploadErrorById.set(id, "Record already exists on the server");
  }
  for (const item of classifiedRecords) {
    if (!item?.id) continue;
    const status = item.status || "upload_error";
    if (status === "duplicate" || status === "held_for_review" || status === "invalid_rejected") {
      uploadErrorById.set(item.id, item.error || `Server classified this form as ${status}`);
      if (status === "duplicate") duplicateIds.add(item.id);
      const localResponse = uploadableFormResponses.find((candidate) => candidate.id === item.id);
      const householdId = item.household_id || localResponse?.household_id;
      if (householdId) conflictHouseholdIds.add(String(householdId));
      conflictNotices.push({
        id: item.id,
        formCode: localResponse?.form_code || "Form",
        subjectId: item.subject_id || localResponse?.subject_id || "",
        message: uploadErrorById.get(item.id),
      });
    }
  }
  for (const item of serverErrors) {
    if (item?.id) {
      uploadErrorById.set(item.id, item.error || "Server rejected this form");
    }
  }

  const uploadErrorItems = [];
  const syncedIds = [];
  for (const item of uploadableFormResponses) {
    if (uploadErrorById.has(item.id)) {
      uploadErrorItems.push({ id: item.id, message: uploadErrorById.get(item.id) });
    } else if (acceptedIds.has(item.id)) {
      syncedIds.push(item.id);
    }
  }

  taskRepository.markResponsesUploadErrorBatch(uploadErrorItems);
  taskRepository.markResponsesSyncedBatch(syncedIds);
  const { markQuestionnaireSubmissionSynced, markQuestionnaireSubmissionUploadError } =
    await import("../questionnaires/questionnaireSubmissionRepository.js");
  for (const item of uploadErrorItems) {
    markQuestionnaireSubmissionUploadError(item.id, item.message);
    if (duplicateIds.has(item.id)) {
      const response = uploadableFormResponses.find((candidate) => candidate.id === item.id);
      if (String(response?.form_code || "").toUpperCase() === "PEF") {
        taskRepository.markPefUploadConflict?.({
          taskId: response?.task_id,
          householdId: response?.household_id,
          subjectId: response?.subject_id,
        });
      } else {
        taskRepository.markTaskUploadConflict(response?.task_id);
      }
    }
  }
  for (const id of syncedIds) {
    markQuestionnaireSubmissionSynced(id);
  }

  const { markEventSynced } = await import("../events/eventOutbox.js");
  const pendingEventIds = new Set(uploadableDomainEvents.map((event) => event.id));
  const handledEventErrorIds = new Set();
  for (const event of uploadableDomainEvents) {
    if (acceptedIds.has(event.id)) {
      markEventSynced(event.id);
    }
  }

  for (const item of serverErrors) {
    const message = String(item?.error || "");
    if (
      item?.id &&
      pendingEventIds.has(item.id) &&
      message.includes("Domain event does not match a server-promoted canonical event")
    ) {
      markEventSynced(item.id);
      handledEventErrorIds.add(item.id);
    }
  }

  const unhandledErrors = serverErrors.filter(
    (item) =>
      !formResponses.some((responseItem) => responseItem.id === item.id) &&
      !handledEventErrorIds.has(item.id),
  );
  if (unhandledErrors.length > 0) {
    const errorText = unhandledErrors.map((item) => `${item.id}: ${item.error}`).join("; ");
    throw new Error(`Push sync accepted ${acceptedIds.size} records with errors: ${errorText}`);
  }

  const processedResponseIds = new Set([
    ...attachmentUploadErrorItems.map((item) => item.id),
    ...syncedIds,
    ...uploadErrorItems.map((item) => item.id),
  ]);
  const processedEventIds = new Set([
    ...domainEvents.filter((event) => acceptedIds.has(event.id)).map((event) => event.id),
    ...handledEventErrorIds,
  ]);
  if (
    processedResponseIds.size < formResponses.length ||
    processedEventIds.size < uploadableDomainEvents.length
  ) {
    throw new Error("Push sync made no progress for one or more records; pending records were not classified by the server");
  }

  return {
    pushed: syncedIds.length,
    events: processedEventIds.size,
    uploadErrors: attachmentUploadErrorItems.length + uploadErrorItems.length,
    duplicateErrors: uploadErrorItems.filter((item) => duplicateIds.has(item.id)).length,
    attachments: attachmentResult.uploaded,
    conflictHouseholdIds: [...conflictHouseholdIds],
    conflictNotices,
  };
}

async function freezePendingBhqEdits() {
  for (const response of await taskRepository.listFormResponseSummaries({ sync_status: "pending" })) {
    const lock = await lockBhqEditWindow(response.id, "manual_sync");
    if (lock.reason === "storage_unavailable") throw new Error("Could not lock form editing before upload. Please retry Sync.");
  }
}

export async function pushSync({ onProgress } = {}) {
  const token = authStore.getToken();
  if (!token) {
    throw new Error("Not authenticated");
  }

  // Requeue once per sync, so a failed image remains retryable without a
  // tight retry loop or re-submitting duplicate/held evidence.
  taskRepository.retryAttachmentUploadErrors();
  taskRepository.retryHhqTaskPlanErrors();
  taskRepository.retryMissingHhqResponses();
  const pendingResponseCount = await taskRepository.countPendingResponses();
  // Freeze edits before reading the response/event snapshots sent by this manual sync.
  await freezePendingBhqEdits();
  const { getPendingEvents } = await import("../events/eventOutbox.js");
  const pendingEvents = getPendingEvents();

  const {
    listQuestionnaireDraftsForSync,
    recordDraftBackups,
    removeConfirmedDraftCopy,
    toDraftSyncRecord,
    reconcileFinalizedQuestionnaireDrafts,
  } = await import("../questionnaires/questionnaireDraftRepository.js");
  const user = authStore.getUser();
  const userId = user?.user_id || user?.id;
  const deviceId = getMeta("device_id") || "unregistered-device";
  const drafts = await listQuestionnaireDraftsForSync(userId, deviceId);

  if (pendingResponseCount === 0 && pendingEvents.length === 0 && drafts.length === 0) {
    return { pushed: 0, events: 0, drafts: 0, staleDraftsRemoved: 0 };
  }

  try {
    let syncedDrafts = 0;
    let staleDraftsRemoved = 0;
    let draftSyncErrors = [];
    const syncDraftBatch = async (allDrafts) => {
      for (let offset = 0; offset < allDrafts.length; offset += 25) {
      const draftsToPush = allDrafts.slice(offset, offset + 25);
      emitProgress(onProgress, { stage: "push-drafts", message: `Backing up drafts ${offset + 1}-${offset + draftsToPush.length} of ${allDrafts.length}` });
      const draftResponse = await fetchSyncJson(`${API_BASE_URL}/sync/drafts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          device_id: deviceId,
          drafts: draftsToPush.map((draft) => toDraftSyncRecord(
            draft,
            draft.task_id ? taskRepository.getTask?.(draft.task_id) : null,
          )),
        }),
      });
      if (!draftResponse.ok) {
        throw new Error(`Draft sync failed: ${draftResponse.statusText}`);
      }
      const draftResult = unwrapApiData(await draftResponse.json());
      await reconcileFinalizedQuestionnaireDrafts(draftResult.finalized_drafts, { userId });
      try {
        await recordDraftBackups(draftsToPush, draftResult, userId, deviceId);
      } catch {
        // A failed optimization must not hold back pending submissions.
        console.warn("Draft backup receipts unavailable. Drafts will retry on next sync.");
      }
      const draftErrors = Array.isArray(draftResult.errors) ? draftResult.errors : [];
      const { staleDraftIds } = classifyDraftSyncErrors(draftErrors);
      const blockingErrors = [];
      for (const item of draftErrors) {
        const stale = staleDraftIds.includes(item?.id) ||
          item?.error === "Draft identity belongs to a different workflow context" ||
          item?.error === "A finalized or discarded draft cannot become active again";
        const draft = draftsToPush.find(row => row.draft_id === item?.id);
        if (stale && await removeConfirmedDraftCopy(draft, userId)) {
          staleDraftsRemoved += 1;
        } else {
          blockingErrors.push(item);
        }
      }
      if (blockingErrors.length > 0) {
        // A draft write failure must not prevent the pull phase. The draft is
        // intentionally retained locally for retry, while newly assigned
        // households and tasks can still be downloaded in this sync.
        draftSyncErrors.push(...blockingErrors);
      }
      syncedDrafts += Number(draftResult.synced || 0);
      }
    };
    const uufDrafts = drafts.filter(draft => String(draft.form_code).toUpperCase() === "UF");
    await syncDraftBatch(drafts.filter(draft => String(draft.form_code).toUpperCase() !== "UF"));

    let pushed = 0;
    let events = 0;
    let uploadErrors = 0;
    let duplicateErrors = 0;
    let attachments = 0;
    const conflictHouseholdIds = new Set();
    const conflictNotices = [];
    let remainingPendingEvents = pendingEvents;
    while (true) {
      const pendingBatch = await taskRepository.getPendingResponseBatch(PUSH_FORM_RESPONSE_BATCH_SIZE);
      if (pendingBatch.length === 0) {
        if (remainingPendingEvents.length > 0) {
          const eventResult = await pushRecordBatch({
            token,
            deviceId,
            formResponses: [],
            domainEvents: remainingPendingEvents,
          });
          pushed += eventResult.pushed;
          events += eventResult.events;
          uploadErrors += eventResult.uploadErrors;
          duplicateErrors += eventResult.duplicateErrors || 0;
          attachments += eventResult.attachments || 0;
          for (const householdId of eventResult.conflictHouseholdIds || []) {
            conflictHouseholdIds.add(householdId);
          }
          conflictNotices.push(...(eventResult.conflictNotices || []));
          remainingPendingEvents = [];
        }
        break;
      }

      // HHQ promotes household members on the server. Send it before later
      // forms in the same local batch so their attachment ownership check
      // can see the woman even when every form was completed offline.
      const hhqResponses = [];
      for (const item of pendingBatch.filter(response => response.form_code === "HHQ")) {
        const lock = await lockBhqEditWindow(item.id, "manual_sync");
        if (lock.reason === "storage_unavailable") throw new Error("Could not lock form editing before upload. Please retry Sync.");
        hhqResponses.push(taskRepository.getFormResponseById(item.id) || item);
      }
      // Contextual UUF uploads require the worker's PEF to be accepted first.
      const parentResponses = pendingBatch.filter(response => String(response.form_code).toUpperCase() !== "UF");
      const responsesToPush = hhqResponses.length > 0 ? hhqResponses : parentResponses.length > 0 ? parentResponses : pendingBatch;
      const eventPartition = partitionDomainEventsForResponses(remainingPendingEvents, responsesToPush);
      remainingPendingEvents = eventPartition.remaining;

      emitProgress(onProgress, { stage: "push-forms", message: `Uploading ${responsesToPush.length} forms (${pushed} confirmed)` });
      const batchResult = await pushRecordBatch({
        token,
        deviceId,
        formResponses: responsesToPush,
        domainEvents: eventPartition.matching,
      });
      pushed += batchResult.pushed;
      events += batchResult.events;
      uploadErrors += batchResult.uploadErrors;
      duplicateErrors += batchResult.duplicateErrors || 0;
      attachments += batchResult.attachments || 0;
      for (const householdId of batchResult.conflictHouseholdIds || []) {
        conflictHouseholdIds.add(householdId);
      }
      conflictNotices.push(...(batchResult.conflictNotices || []));
    }

    // Offline PEF + UUF drafts can be backed up in the same manual Sync.
    await syncDraftBatch(uufDrafts);

    return {
      pushed,
      events,
      uploadErrors,
      duplicateErrors,
      attachments,
      drafts: syncedDrafts,
      staleDraftsRemoved,
      draftSyncErrors,
      conflictHouseholdIds: [...conflictHouseholdIds],
      conflictNotices,
    };
  } catch (error) {
    console.error("Push sync error:", error);
    throw error;
  }
}

export async function syncAll(options = {}) {
  const { onProgress } = options;
  await freezePendingBhqEdits();
  const endSync = startTiming("sync.all");
  try {
    // Renew an expired access token before any authenticated Sync request.
    emitProgress(onProgress, { stage: "assignments", message: "Refreshing login and assigned localities" });
    const assignmentResult = await refreshAssignments();
    emitProgress(onProgress, { stage: "clock-check", message: "Checking server time" });
    const clockStatus = await refreshServerClock();
    emitProgress(onProgress, {
      stage: "push",
      message: "Checking pending forms and drafts",
      localities: assignmentResult.localityCodes.length,
      clockStatus,
    });
    const pushResult = await pushSync({ onProgress });
    emitProgress(onProgress, {
      stage: "pull-start",
      message: "Starting household sync batches",
      localities: assignmentResult.localityCodes.length,
      pushed: pushResult.pushed,
      events: pushResult.events,
      uploadErrors: pushResult.uploadErrors,
      duplicateErrors: pushResult.duplicateErrors,
      staleDraftsRemoved: pushResult.staleDraftsRemoved,
      draftSyncErrors: pushResult.draftSyncErrors,
      clockStatus: getClockStatus(),
    });
    const { isWebStorage } = getHouseholdCacheInfo();
    if (isWebStorage) {
      emitProgress(onProgress, {
        stage: "clear-household-cache",
        message: "Clearing browser household cache",
        localities: assignmentResult.localityCodes.length,
        pushed: pushResult.pushed,
        events: pushResult.events,
        uploadErrors: pushResult.uploadErrors,
      });
      clearHouseholdCacheForSync();
    }
    const pullResult = await pullSync({
      onProgress,
      nativeSnapshot: !isWebStorage,
      authoritativeHouseholdIds: pushResult.conflictHouseholdIds || [],
    });
    emitProgress(onProgress, {
      stage: "pull-blb-registry",
      message: "Fetching HDSS master registry",
    });
    // Non-fatal to the ordinary household sync, but expose a warning: a
    // failed page or cache write must never be reported as a registry success.
    let blbRegistrySync = null;
    try {
      const pulledRegistry = await pullBlbRegistry({ token: authStore.getToken(), onProgress });
      blbRegistrySync = { success: true, ...pulledRegistry, counts: await getBlbRegistryCounts() };
    } catch (error) {
      blbRegistrySync = { success: false, warning: error?.message || "BLB registry sync failed" };
      emitProgress(onProgress, {
        stage: "pull-blb-registry-warning",
        message: blbRegistrySync.warning,
      });
      console.warn("BLB registry sync skipped:", error);
    }
    const draftParams = new URLSearchParams({
      device_id: getMeta("device_id") || "unregistered-device",
    });
    emitProgress(onProgress, { stage: "pull-drafts", message: "Restoring backed-up drafts" });
    const draftResponse = await fetchSyncJson(`${API_BASE_URL}/sync/drafts?${draftParams.toString()}`, {
      headers: { Authorization: `Bearer ${authStore.getToken()}` },
    });
    if (!draftResponse.ok) {
      throw new Error(`Draft pull failed: ${draftResponse.statusText}`);
    }
    const pulledDraftData = unwrapApiData(await draftResponse.json());
    const { mergeServerQuestionnaireDrafts } = await import(
      "../questionnaires/questionnaireDraftRepository.js"
    );
    const currentUser = authStore.getUser();
    const pulledDrafts = await mergeServerQuestionnaireDrafts(pulledDraftData.drafts, {
      userId: currentUser?.user_id || currentUser?.id,
      deviceId: getMeta("device_id"),
    });
    emitProgress(onProgress, {
      stage: "complete",
      message: "Sync complete",
      localities: assignmentResult.localityCodes.length,
      pushed: pushResult.pushed,
      events: pushResult.events,
      uploadErrors: pushResult.uploadErrors,
      duplicateErrors: pushResult.duplicateErrors,
      conflictNotices: pushResult.conflictNotices || [],
      pulled: pullResult.pulled,
      pulledOpenTasks: pullResult.pulledOpenTasks,
      pulledHouseholds: pullResult.pulledHouseholds,
      pulledMembers: pullResult.pulledMembers,
      pulledFormResponses: pullResult.pulledFormResponses,
      supersededLocalTasks: pullResult.supersededLocalTasks || 0,
      formsUpdated: pullResult.formsUpdated,
      draftsPushed: pushResult.drafts || 0,
      draftsPulled: pulledDrafts,
      staleDraftsRemoved: pushResult.staleDraftsRemoved || 0,
      draftSyncErrors: pushResult.draftSyncErrors || [],
      blbRegistrySync,
      clockStatus: getClockStatus(),
    });
    const result = {
      success: true,
      clockStatus: getClockStatus(),
      localities: assignmentResult.localityCodes.length,
      pulled: pullResult.pulled,
      pulledOpenTasks: pullResult.pulledOpenTasks,
      pulledHouseholds: pullResult.pulledHouseholds,
      pulledMembers: pullResult.pulledMembers,
      pulledFormResponses: pullResult.pulledFormResponses,
      supersededLocalTasks: pullResult.supersededLocalTasks || 0,
      pushed: pushResult.pushed,
      events: pushResult.events,
      uploadErrors: pushResult.uploadErrors,
      duplicateErrors: pushResult.duplicateErrors,
      conflictNotices: pushResult.conflictNotices || [],
      formsUpdated: pullResult.formsUpdated,
      draftsPushed: pushResult.drafts || 0,
      draftsPulled: pulledDrafts,
      staleDraftsRemoved: pushResult.staleDraftsRemoved || 0,
      draftSyncErrors: pushResult.draftSyncErrors || [],
      blbRegistrySync,
    };
    endSync({
      ok: true,
      pulled: pullResult.pulled,
      pushed: pushResult.pushed,
      households: pullResult.pulledHouseholds,
      formsUpdated: pullResult.formsUpdated,
    });
    return result;
  } catch (error) {
    endSync({ ok: false, error: error?.name || "Error" });
    console.error("Sync all error:", error);
    throw error;
  }
}
