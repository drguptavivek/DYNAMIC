import { Alert } from "react-native";
import { getRuntimeFormByCode } from "../../data/runtimeFormCatalog.js";
import { formatNativeFormText } from "../../lib/nativeFormText.js";
import { getFormResponseById, listFormResponses } from "../tasks/taskRepository.js";
import { getBhqEditWindowEligibility, lockBhqEditWindow } from "./bhqEditWindow.js";

export function createBhqDownstreamEditGuard({ listResponses, getResponse, getEligibility, lock, alert, text }) {
  const code = value => ({ BHQ: "HHQ", BWQ: "WQ" })[String(value || "").toUpperCase()] || String(value || "").toUpperCase();
  const displayCode = value => ({ HHQ: "BHQ", WQ: "BWQ" })[code(value)] || code(value);
  const sameScope = (response, task) => String(response.household_id) === String(task.household_id)
    && (!task.site_id || !response.site_id || String(response.site_id) === String(task.site_id))
    && (!task.locality_code || !response.locality_code || String(response.locality_code).padStart(2, "0") === String(task.locality_code).padStart(2, "0"));
  function identities(value) {
    let answers = value.answers_json || {};
    if (typeof answers === "string") { try { answers = JSON.parse(answers); } catch { answers = {}; } }
    const formCode = code(value.form_code || value.task_type);
    const prefix = formCode === "WQ" ? "wq" : formCode.toLowerCase();
    const childForm = ["BAF", "SBF", "NFF", "CDF"].includes(formCode);
    const womanForm = !childForm && !["HHQ", "HRF"].includes(formCode);
    const present = values => values.filter(item => typeof item === "string" && item !== "");
    return {
      woman: present([value.woman_id, womanForm ? value.household_member_id : null,
        answers?.[`${prefix}_woman_hh_member_id`], answers?.[`${prefix}_woman_id`],
        formCode === "WQ" ? answers?.wq_enter_structure_id_woman : null,
        womanForm && (["woman", "person", "household_member"].includes(value.subject_type) || ["WQ", "PSF"].includes(formCode)) ? value.subject_id : null]),
      pregnancy: present([value.pregnancy_id, answers?.[`${prefix}_pregnancy_id`],
        value.subject_type === "pregnancy" ? value.subject_id : null]),
      child: present([value.child_id, childForm ? answers?.[`${prefix}_child_id`] : null,
        childForm ? answers?.[`${prefix}_birth_id`] : null,
        value.subject_type === "child" ? value.subject_id : null]),
    };
  }
  function sameParticipant(response, task) {
    const source = identities(response), target = identities(task);
    return Object.keys(source).every(kind => new Set(source[kind]).size <= 1 && new Set(target[kind]).size <= 1 &&
      (!source[kind].length || !target[kind].length || source[kind][0] === target[kind][0]));
  }
  const related = (row, task) => {
    if (row.task_id && String(row.task_id) === String(task.id || task.task_id || "")) return false;
    if (!sameParticipant(row, task)) return false;
    if (task.source_form_response_id && String(row.id) === String(task.source_form_response_id)) return true;
    // Repeated visits can share the original enrollment source but still advance the same participant's pathway.
    if (["HRF", "PFF", "NFF", "PSF"].includes(code(task.task_type)) && code(row.form_code) === code(task.task_type)) {
      const subject = code(task.task_type) === "PFF" ? task.pregnancy_id || task.subject_id
        : code(task.task_type) === "NFF" ? task.child_id || task.subject_id
          : code(task.task_type) === "PSF" ? task.woman_id || task.subject_id : task.household_id;
      if (subject && row.subject_id && String(row.subject_id) === String(subject) && row.task_id && (task.id || task.task_id)) return true;
    }
    if (!task.source_form_response_id && task.generation_source === "contextual_action" && code(task.task_type) === "PEF"
      && code(row.form_code) === "WQ" && row.subject_id && String(row.subject_id) === String(task.subject_id)) return true;
    // Legacy/direct WQ and PEF opportunities may not carry generation provenance yet.
    return !task.source_form_response_id && ["WQ", "PEF"].includes(code(task.task_type)) && code(row.form_code) === "HHQ";
  };
  return async function confirmBhqDownstreamStart({ task, user, locale } = {}) {
    const formCode = code(task?.task_type);
    const userId = user?.user_id || user?.id || user?.username;
    if (!formCode || !task?.household_id || !userId) return true;
    const sources = listResponses({ household_id: task.household_id, sync_status: "pending" })
      .filter((row) => sameScope(row, task) && String(row.user_id) === String(userId) && related(row, task));
    const eligibleSources = [];
    for (const row of sources) {
      const response = getResponse(row.id);
      if (!response || String(response.user_id) !== String(userId) || !sameScope(response, task)
        || response.sync_status !== "pending" || !related(response, task)) continue;
      const values = { sourceForm: displayCode(response.form_code), targetForm: displayCode(formCode) };
      const eligibility = await getEligibility(response, { userId });
      if (eligibility.reason === "storage_unavailable") throw new Error(text(formCode, "form_downstream_check_error", "Could not check the editing period. Please try again.", locale, values));
      if (!eligibility.eligible) continue;
      eligibleSources.push(response);
    }
    if (!eligibleSources.length) return true;
    const values = { sourceForm: [...new Set(eligibleSources.map(response => displayCode(response.form_code)))].join(", "), targetForm: displayCode(formCode) };
    const legacyBhq = eligibleSources.length === 1 && code(eligibleSources[0].form_code) === "HHQ" && ["WQ", "PEF"].includes(formCode);
    const keyPrefix = legacyBhq ? "bhq_downstream" : "form_downstream";
    const confirmed = await new Promise((resolve) => alert(
      text(formCode, `${keyPrefix}_lock_title`, legacyBhq ? "End BHQ editing?" : "End {sourceForm} editing?", locale, values),
      text(formCode, `${keyPrefix}_lock_message`, legacyBhq
        ? "Starting this form permanently ends the household's BHQ editing period, even if time remains. Continue?"
        : "Starting {targetForm} permanently ends editing of its linked {sourceForm}, even if time remains. Continue?", locale, values),
      [
        { text: text(formCode, `${keyPrefix}_cancel`, "Cancel", locale, values), style: "cancel", onPress: () => resolve(false) },
        { text: text(formCode, `${keyPrefix}_continue`, "Continue", locale, values), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ));
    if (!confirmed) return false;
    for (const response of eligibleSources) {
      const locked = await lock(response.id, "downstream_started");
      if (locked.reason === "storage_unavailable") throw new Error(text(formCode, "form_downstream_lock_error", "Could not secure the editing period. Please try again.", locale, values));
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
  text: (code, key, fallback, locale, values) => formatNativeFormText(getRuntimeFormByCode(code === "BWQ" ? "WQ" : code), key, fallback, values, locale),
});

export const confirmFormDownstreamStart = confirmBhqDownstreamStart;
