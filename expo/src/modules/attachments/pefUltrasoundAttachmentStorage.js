/** Copies selected PEF ultrasound images into durable app-owned storage. */
import * as FileSystem from "expo-file-system/legacy";
import { randomUUID } from "expo-crypto";
import { prepare, release } from "./reportImageAdapter.js";
import { isFinalizedAttachmentUri } from "./attachmentRepository.js";

const ULTRASOUND_DIRECTORY_NAME = "pef-ultrasound-reports";
const ANC_DIRECTORY_NAME = "pef-anc-card";

function extensionFor(asset) {
  const name = String(asset?.fileName || asset?.uri || "");
  const match = name.match(/\.([a-zA-Z0-9]{2,5})(?:\?|$)/);
  if (match) return match[1].toLowerCase();
  if (asset?.mimeType === "image/png") return "png";
  if (asset?.mimeType === "image/webp") return "webp";
  return "jpg";
}

async function persistPefImage(asset, attachmentId, directoryName, defaultPrefix) {
  if (!FileSystem.documentDirectory) {
    throw new Error("Durable device storage is unavailable.");
  }
  const directory = `${FileSystem.documentDirectory}${directoryName}/`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  // Retakes must not overwrite a pending or previously finalized file.
  const destination = `${directory}${randomUUID()}.${extensionFor(asset)}`;
  await FileSystem.copyAsync({ from: asset.uri, to: destination });
  const info = await FileSystem.getInfoAsync(destination, { size: true });
  if (!info.exists || info.size === 0) throw new Error("The selected image could not be saved.");
  if (info.size > 0) {
    let temporary;
    try {
      temporary = await prepare(destination);
      if (temporary && temporary !== destination) {
        const copy = await FileSystem.getInfoAsync(temporary, { size: true });
        if (copy.exists && copy.size > 0 && copy.size < info.size) {
          const local_uri = destination + ".report.jpg";
          await FileSystem.moveAsync({ from: temporary, to: local_uri });
          temporary = null;
          return { local_uri, original_name: (asset.fileName || defaultPrefix + "-" + attachmentId).replace(/\.[^.]+$/, "") + ".jpg",
            mime_type: "image/jpeg", file_size: copy.size };
        }
      }
    } catch {
      // Unsupported devices and low storage must not lose the original.
    } finally {
      if (temporary && temporary !== destination) await release(temporary).catch(() => {});
    }
  }
  return {
    local_uri: destination,
    original_name: asset.fileName || `${defaultPrefix}-${attachmentId}.${extensionFor(asset)}`,
    mime_type: asset.mimeType || "image/jpeg",
    file_size: info.exists && Number.isFinite(info.size) ? info.size : null,
  };
}

export async function persistPefUltrasoundImage(asset, attachmentId) {
  return persistPefImage(asset, attachmentId, ULTRASOUND_DIRECTORY_NAME, "ultrasound-report");
}

export async function persistPefAncCardImage(asset, attachmentId) {
  return persistPefImage(asset, attachmentId, ANC_DIRECTORY_NAME, "anc-card");
}

export async function removePersistedPefUltrasoundImage(uri) {
  if (!uri || !String(uri).includes(`/${ULTRASOUND_DIRECTORY_NAME}/`)) return;
  if (await isFinalizedAttachmentUri(uri)) return;
  await removeUnsubmittedImage(uri);
}

export async function removePersistedPefAncCardImage(uri) {
  if (!uri || !String(uri).includes(`/${ANC_DIRECTORY_NAME}/`)) return;
  if (await isFinalizedAttachmentUri(uri)) return;
  await removeUnsubmittedImage(uri);
}

async function removeUnsubmittedImage(uri) {
  await FileSystem.deleteAsync(uri, { idempotent: true });
  if (/\/[0-9a-f-]{36}\.[a-z0-9]{2,5}\.report\.jpg$/i.test(uri)) {
    const source = uri.slice(0, -".report.jpg".length);
    if (!await isFinalizedAttachmentUri(source)) await FileSystem.deleteAsync(source, { idempotent: true });
  }
}
