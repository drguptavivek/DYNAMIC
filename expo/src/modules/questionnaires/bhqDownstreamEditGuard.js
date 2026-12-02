import { Alert } from "react-native";
import { getRuntimeFormByCode } from "../../data/runtimeFormCatalog.js";
import { getNativeFormText } from "../../lib/nativeFormText.js";
import { getFormResponseById, listFormResponses } from "../tasks/taskRepository.js";
import { getBhqEditWindowEligibility, lockBhqEditWindow } from "./bhqEditWindow.js";

export function createBhqDownstreamEditGuard({ listResponses, getResponse, getEligibility, lock, alert, text }) {
  return async function confirmBhqDownstreamStart({ task, user, locale } = {}) {
    const formCode = String(task?.task_type || "").toUpperCase();
    const userId = user?.user_id || user?.id || user?.username;
    if (!["WQ", "BWQ", "PEF"].includes(formCode) || !task?.household_id || !userId) return true;
    const sources = listResponses({ household_id: task.household_id, sync_status: "pending" })
      .filter((row) => ["HHQ", "BHQ"].includes(String(row.form_code).toUpperCase())
        && String(row.household_id) === String(task.household_id) && String(row.user_id) === String(userId));
    for (const row of sources) {
      const response = getResponse(row.id);
      if (!response || String(response.user_id) !== String(userId)
        || String(response.household_id) !== String(task.household_id)
        || response.sync_status !== "pending") continue;
      const eligibility = await getEligibility(response, { userId });
      if (eligibility.reason === "storage_unavailable") throw new Error("Could not check the BHQ editing period. Please try again.");
      if (!eligibility.eligible) continue;
      const confirmed = await new Promise((resolve) => alert(
        text(formCode, "bhq_downstream_lock_title", "End BHQ editing?", locale),
        text(formCode, "bhq_downstream_lock_message", "Starting this form permanently ends the household's BHQ editing period, even if time remains. Continue?", locale),
        [
          { text: text(formCode, "bhq_downstream_cancel", "Cancel", locale), style: "cancel", onPress: () => resolve(false) },
          { text: text(formCode, "bhq_downstream_continue", "Continue", locale), onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ));
      if (!confirmed) return false;
      const locked = await lock(response.id, "downstream_started");
      if (locked.reason === "storage_unavailable") throw new Error("Could not secure the BHQ editing period. Please try again.");
    }
    return true;
  };
}

export const confirmBhqDownstreamStart = createBhqDownstreamEditGuard({
  listResponses: listFormResponses,
  getResponse: getFormResponseById,
  getEligibility: getBhqEditWindowEligibility,
  lock: lockBhqEditWindow,
  alert: (...args) => Alert.alert(...args),
  text: (code, key, fallback, locale) => getNativeFormText(getRuntimeFormByCode(code === "BWQ" ? "WQ" : code), key, fallback, locale),
});
