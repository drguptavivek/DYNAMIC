import { resolveAttachmentWomanId } from "../attachments/attachmentUploadClient.js";
import { sanitizePefAncCardImage, validatePefAncCardImage } from "../attachments/pefAncCardImage.js";
import { normalizePefUltrasoundReports, sanitizePefUltrasoundReports, validatePefUltrasoundReports } from "../attachments/pefUltrasoundReports.js";

// Original files and removed rows remain available in local revision history.
export function preparePostSubmitAttachments({ response, payload, attachments = [], taskContext, timestamp }) {
  const nextPayload = JSON.parse(JSON.stringify(payload || {}));
  const code = String(response.form_code).toUpperCase();
  const existing = new Map();
  for (const row of attachments) {
    if (row.form_response_id !== response.id || row.household_id !== response.household_id || row.form_code !== code) {
      throw new Error("An image does not belong to this original submission.");
    }
    if (["synced", "uploading"].includes(row.sync_status) || row.server_path) {
      throw new Error("Images have started uploading. Ask the data manager or scientist to correct this form.");
    }
    existing.set(row.attachment_id, row);
  }
  if (!["UF", "PEF", "PFF"].includes(code)) return { payload: nextPayload, attachments };
  const fields = code === "UF"
    ? [[null, "uf_ultrasound_reports", true]]
    : code === "PEF"
    ? [["pef_first_ultrasound_report", "pef_ultrasound_reports", true], ["pef_may_see_anc_card", "pef_anc_card_image", false]]
    : [["pff_first_ultrasound_report", "pff_first_ultrasound_report_image", false], ["pff_other_ultrasound_tests_since_first", "pff_additional_ultrasound_reports", true], ["pff_may_see_anc_card", "pff_anc_card_image", false]];
  if (code === "UF") nextPayload.uf_upload_only = true;
  let hasInheritedPefImages = false;
  if (code === "PFF") {
    try { hasInheritedPefImages = !!nextPayload.pff_pregnancy_id && require("./pffUltrasoundContext.js").getPffUltrasoundContext(nextPayload.pff_pregnancy_id).images.length > 0; } catch { /* Missing trusted context must still require a report. */ }
  }
  const desired = new Map();
  const womanId = resolveAttachmentWomanId({ ...response, answers_json: nextPayload }, taskContext?.woman_id || taskContext?.household_member_id, taskContext);
  function imageValue(image, questionName, reportIndex, imageIndex, ultrasoundDate) {
    const id = image?.attachment_id;
    if (!id || !/^[a-zA-Z0-9_-]+$/.test(String(id)) || desired.has(id)) throw new Error("Each image must have a unique attachment ID.");
    const old = existing.get(id);
    if (old && (old.question_name !== questionName || old.woman_id !== womanId || (image.local_uri && image.local_uri !== old.local_uri))) {
      throw new Error("The original image ownership or file cannot be changed under the same image ID.");
    }
    const uri = old?.local_uri || image.local_uri;
    if (!old) {
      const legacyFirstImage = questionName === "pff_first_ultrasound_report_image" && !Array.isArray(nextPayload[questionName]?.reports);
      const directory = /anc_card/.test(questionName) || legacyFirstImage ? "pef-anc-card" : "pef-ultrasound-reports";
      if (!/^file:\/\/\//.test(String(uri)) || /[?#\\]|(?:^|\/)\.\.(?:\/|$)|%2e|%2f/i.test(String(uri)) ||
        !String(uri).endsWith(`/${directory}/${id}.${String(uri).split(".").at(-1)}`) ||
        !/\.(?:jpg|jpeg|png|webp|heic|heif)$/i.test(String(uri))) {
        throw new Error("Choose a new image through the app camera or gallery.");
      }
    }
    const value = { ...image, local_uri: uri, original_name: old?.original_file_name || old?.display_name || image.original_name,
      mime_type: old?.mime_type || image.mime_type, file_size: old?.file_size ?? image.file_size };
    const validation = validatePefAncCardImage(value);
    if (validation) throw new Error(validation);
    desired.set(id, { ...old, attachment_id: id, form_response_id: response.id, form_code: code,
      question_name: questionName, household_id: response.household_id, woman_id: womanId,
      report_sequence: reportIndex + 1, image_sequence: imageIndex + 1, ultrasound_date: ultrasoundDate || null,
      display_name: value.original_name || `${id}.jpg`, original_file_name: value.original_name || `${id}.jpg`,
      local_uri: uri, mime_type: value.mime_type, file_size: Number.isFinite(Number(value.file_size)) ? Number(value.file_size) : null,
      sync_status: "pending", sync_error: null, server_path: null, created_at: old?.created_at || timestamp, updated_at: timestamp });
    return value;
  }
  for (const [flag, field, multiple] of fields) {
    if ((field === "pff_first_ultrasound_report_image" && hasInheritedPefImages) || (flag && Number(nextPayload[flag]) !== 1)) { delete nextPayload[field]; continue; }
    if (multiple || (field === "pff_first_ultrasound_report_image" && Array.isArray(nextPayload[field]?.reports))) {
      const value = normalizePefUltrasoundReports(nextPayload[field]);
      value.reports = value.reports.map((report, reportIndex) => ({ ...report,
        images: report.images.map((image, imageIndex) => imageValue(image, field, reportIndex, imageIndex, report.ultrasound_date)) }));
      const validation = validatePefUltrasoundReports(value);
      if (validation) throw new Error(validation);
      nextPayload[field] = sanitizePefUltrasoundReports(value);
    } else {
      nextPayload[field] = sanitizePefAncCardImage(imageValue(nextPayload[field], field, 0, 0, null));
    }
  }
  return { payload: nextPayload, attachments: [...desired.values(), ...attachments.filter(row => !desired.has(row.attachment_id))
    .map(row => row.sync_status === "superseded" ? row : { ...row, sync_status: "superseded", updated_at: timestamp })] };
}
