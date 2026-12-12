import { selectChangedFormCodes } from "./syncWorkflow.js";

const normalize = code => String(code || "").trim().toUpperCase();
const isDefinition = (json, code) => json && typeof json === "object" && !Array.isArray(json) && normalize(json.form_code) === code && Array.isArray(json.pages) && json.pages.length > 0;

/** Check durable rows during manual Sync, without changing the per-open cache. */
export function selectProtocolFormRefreshCodes(remoteVersions, cachedVersions, readCachedJson, readCachedChecksum) {
  const changed = new Set(selectChangedFormCodes(remoteVersions, cachedVersions));
  for (const metadata of remoteVersions) {
    const code = normalize(metadata?.form_code);
    if (!code || !metadata?.checksum || changed.has(code)) continue;
    try {
      if (readCachedChecksum(code) !== metadata.checksum || !isDefinition(JSON.parse(readCachedJson(code)), code)) changed.add(code);
    } catch (_error) {
      changed.add(code);
    }
  }
  return [...changed];
}

/** Validate the whole download before changing any cached definitions or manifest. */
export function validateProtocolFormRefresh(changedCodes, remoteVersions, downloadedForms) {
  const requested = new Set(changedCodes.map(normalize));
  const expected = new Map(remoteVersions.map(entry => [normalize(entry?.form_code), entry]));
  const received = new Map();
  if (!Array.isArray(downloadedForms)) throw new Error("Form refresh was incomplete. Please retry Sync.");
  for (const form of downloadedForms) {
    const code = normalize(form?.form_code), version = expected.get(code);
    if (!requested.has(code) || received.has(code) || !version || !isDefinition(form?.json, code)) {
      throw new Error("Form refresh contained an incomplete or unexpected questionnaire. Please retry Sync.");
    }
    if (!form.checksum || form.checksum !== version.checksum || form.version !== version.version) {
      throw new Error("Form translations changed during Sync. Please retry Sync to download the current questionnaires.");
    }
    received.set(code, form);
  }
  if (received.size !== requested.size) throw new Error("Form refresh was incomplete. Please retry Sync.");
  return {
    forms: [...received.values()],
    formVersions: remoteVersions.map(entry => {
      const form = received.get(normalize(entry.form_code));
      return form ? { form_code: normalize(form.form_code), version: form.version, checksum: form.checksum } : entry;
    }),
  };
}
