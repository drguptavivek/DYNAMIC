import { formCatalog } from "../../data/formMetadata.js";
import { getDeviceValue, setDeviceValue } from "../../lib/deviceKeyValueStore.js";
import { loadTrustedClockMark, recordObservedTime } from "../sync/trustedClock.js";
import { hasSavedFormEdit } from "./postSubmitEditUsage.js";

export const FORM_EDIT_WINDOW_MS = 10 * 60 * 1000;
export const BHQ_EDIT_WINDOW_MS = FORM_EDIT_WINDOW_MS;
const editableFormCodes = new Set(formCatalog.map(form => form.form_code));
export const normalizeEditableFormCode = value => ({ BHQ: "HHQ", BWQ: "WQ" })[String(value || "").toUpperCase()] || String(value || "").toUpperCase();
export const supportsFormEditWindow = value => editableFormCodes.has(normalizeEditableFormCode(value));
const CLOCK_TOLERANCE_MS = 2000;
// Keep existing grants and permanent BHQ locks readable after expanding to other forms.
const KEY_PREFIX = "dynamic_bhq_edit_window_v1_";

// A new process cannot prove offline elapsed time across a reboot; close early.
const processSession = `${Date.now()}-${Math.random()}`;

export function createBhqEditWindowStore({
  get = getDeviceValue,
  set = setDeviceValue,
  now = Date.now,
  monotonic = () => globalThis.performance?.now?.() ?? NaN,
  session = processSession,
  trustedMark = loadTrustedClockMark,
  observe = recordObservedTime,
  hasSavedEdit = async () => false,
} = {}) {
  let queue = Promise.resolve();
  const serialized = (action) => {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  };
  const keyFor = (id) => `${KEY_PREFIX}${Array.from(String(id), character => character.codePointAt(0).toString(16)).join("_")}`;
  const denied = (reason) => ({ eligible: false, remainingMs: 0, reason });
  const read = async (id) => {
    const raw = await get(keyFor(id));
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return { closed: true, reason: "invalid_record" }; }
  };
  const close = async (id, record, reason) => {
    const closed = { ...record, closed: true, reason: record?.reason || reason };
    await set(keyFor(id), JSON.stringify(closed));
    return denied(closed.reason);
  };
  const valid = (record) => record?.version === 1 &&
    typeof record.responseId === "string" && typeof record.userId === "string" &&
    Number.isFinite(record.submittedAt) && Number.isFinite(record.expiresAt) &&
    record.expiresAt === record.submittedAt + BHQ_EDIT_WINDOW_MS &&
    Number.isFinite(record.lastWall) && Number.isFinite(record.lastMono) &&
    typeof record.session === "string";

  async function assess(response, { userId = response?.user_id } = {}) {
    const id = response?.id;
    if (!id) return denied("missing_response");
    try {
      const record = await read(id);
      if (await hasSavedEdit(response)) return denied("edit_already_saved");
      if (!record) return denied("missing_record");
      if (record.closed) return denied(record.reason || "closed");
      if (!valid(record)) return close(id, record, "invalid_record");
      if (record.responseId !== String(id) || record.userId !== String(userId || "") ||
        record.submittedAt !== Date.parse(response.submitted_at)) {
        return denied("response_mismatch");
      }
      if (!supportsFormEditWindow(response.form_code)) return denied("unsupported_form");
      if (response.sync_status !== "pending") return close(id, record, "already_uploaded");
      if (record.session !== session) return close(id, record, "clock_continuity_lost");
      const wall = now();
      const mono = monotonic();
      const trusted = await trustedMark();
      if (!Number.isFinite(wall) || !Number.isFinite(mono) ||
        wall < record.lastWall || mono < record.lastMono ||
        (Number.isFinite(trusted) && wall + CLOCK_TOLERANCE_MS < trusted) ||
        Math.abs((wall - record.lastWall) - (mono - record.lastMono)) > CLOCK_TOLERANCE_MS) {
        return close(id, record, "clock_changed");
      }
      const remainingMs = Math.max(0, record.expiresAt - wall);
      if (!remainingMs) return close(id, record, "expired");
      await set(keyFor(id), JSON.stringify({ ...record, lastWall: wall, lastMono: mono }));
      await observe(wall);
      return { eligible: true, remainingMs, expiresAt: record.expiresAt, reason: null };
    } catch {
      return denied("storage_unavailable");
    }
  }

  return {
    // Call only when creating a new final submission, never on restore/edit/pull.
    create: (response, { userId = response?.user_id } = {}) => serialized(async () => {
      const id = response?.id;
      if (!id) return denied("missing_response");
      try {
        if (await hasSavedEdit(response)) return denied("edit_already_saved");
        if (await read(id)) return assess(response, { userId });
        const wall = now();
        const mono = monotonic();
        const submittedAt = Date.parse(response.submitted_at);
        const trusted = await trustedMark();
        if (!userId || !supportsFormEditWindow(response.form_code) ||
          response.sync_status !== "pending" || !Number.isFinite(submittedAt) ||
          !Number.isFinite(wall) || !Number.isFinite(mono) ||
          wall - submittedAt < -CLOCK_TOLERANCE_MS || wall - submittedAt >= FORM_EDIT_WINDOW_MS ||
          (Number.isFinite(trusted) && wall + CLOCK_TOLERANCE_MS < trusted)) {
          return close(id, null, "invalid_initial_submission");
        }
        await set(keyFor(id), JSON.stringify({ version: 1, responseId: String(id), userId: String(userId),
          submittedAt, expiresAt: submittedAt + BHQ_EDIT_WINDOW_MS,
          lastWall: wall, lastMono: mono, session, closed: false }));
        await observe(wall);
        return { eligible: true, remainingMs: BHQ_EDIT_WINDOW_MS - (wall - submittedAt),
          expiresAt: submittedAt + BHQ_EDIT_WINDOW_MS, reason: null };
      } catch { return denied("storage_unavailable"); }
    }),
    getEligibility: (response, options) => serialized(() => assess(response, options)),
    lock: (responseId, reason = "downstream_started") => serialized(async () => {
      if (!responseId) return denied("missing_response");
      try { return await close(responseId, await read(responseId), reason); }
      catch { return denied("storage_unavailable"); }
    }),
  };
}

const windows = createBhqEditWindowStore({ hasSavedEdit: hasSavedFormEdit });
export const createBhqEditWindow = windows.create;
export const getBhqEditWindowEligibility = windows.getEligibility;
export const lockBhqEditWindow = windows.lock;

export const createFormEditWindow = createBhqEditWindow;
export const getFormEditWindowEligibility = getBhqEditWindowEligibility;
export const lockFormEditWindow = lockBhqEditWindow;
