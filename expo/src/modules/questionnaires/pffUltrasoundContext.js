import { selectPffUltrasoundContext } from "../../lib/pffUltrasoundEvidence.js";
import { getDb } from "../tasks/taskSchema.js";
import { listFormResponses } from "../tasks/taskRepository.js";
const KEY = "pef_ultrasound_context";
function localEnrollmentReports(db, pregnancyId, authoritative) {
  // The web SQLite shim only understands the generic response list. Native
  // SQLite can discard other pregnancies before transferring large answers.
  if (typeof window === "undefined" || !window.localStorage) {
    try {
      return db.getAllSync(`SELECT id, form_code, answers_json, server_response_status, sync_status
        FROM form_responses WHERE UPPER(form_code) = 'PEF'
        ${authoritative ? "AND sync_status IN ('pending', 'upload_error')" : ""}
        AND CASE WHEN json_valid(answers_json) THEN json_extract(answers_json, '$.pef_pregnancy_id') END = ?
        ORDER BY submitted_at DESC, created_at DESC`, [pregnancyId]);
    } catch (error) {
      if (!/no such function: json_(valid|extract)/i.test(error.message)) throw error;
    }
  }
  return listFormResponses({ form_code: "PEF" });
}

export function getPffUltrasoundContext(pregnancyId) {
  if (!pregnancyId) return { images: [], marked: false };
  const db = getDb();
  let remote = [];
  let authoritative = false;
  try { const saved = db.getFirstSync("SELECT value FROM sync_meta WHERE key = ?", [KEY]); authoritative = !!saved; remote = JSON.parse(saved?.value || "[]"); } catch {}
  const local = localEnrollmentReports(db, pregnancyId, authoritative).filter(row => String(row.form_code).toUpperCase() === "PEF" && !["held", "rejected", "duplicate", "superseded", "invalid_rejected", "held_for_review"].includes(row.server_response_status));
  for (const row of local) {
    if (authoritative && !["pending", "upload_error"].includes(row.sync_status)) continue;
    if (remote.some(item => item.form_response_id === row.id)) continue;
    let answers; try { answers = typeof row.answers_json === "string" ? JSON.parse(row.answers_json) : row.answers_json || {}; } catch { continue; }
    if (answers.pef_pregnancy_id !== pregnancyId) continue;
    const images = (answers.pef_ultrasound_reports?.reports || []).flatMap(report => (report.images || []).filter(image => image.attachment_id).map(image => ({ ...image, ultrasound_date: report.ultrasound_date })));
    remote.push({ form_response_id: row.id, pregnancy_id: pregnancyId, images });
  }
  const result = selectPffUltrasoundContext(remote, pregnancyId);
  result.images = result.images.map(image => ({ ...image, local_uri: db.getFirstSync("SELECT local_uri FROM form_attachments WHERE attachment_id = ?", [image.attachment_id])?.local_uri || image.local_uri }));
  return result;
}

export function attachPffUltrasoundContext(model) {
  let applying = false;
  let cachedPregnancyId, cachedContext;
  const apply = (refresh = false) => {
    if (applying || model.mode === "display") return;
    applying = true;
    try {
      const pregnancyId = model.getValue("pff_pregnancy_id");
      if (refresh === true || pregnancyId !== cachedPregnancyId || !cachedContext) { cachedPregnancyId = pregnancyId; cachedContext = getPffUltrasoundContext(pregnancyId); }
      const context = cachedContext;
      const hasImages = context.images.length > 0;
      model.setVariable("pff_has_pef_images", hasImages);
      const fields = { pff_ultrasound_form_already_been_filled: context.marked ? 1 : 2 };
      if (hasImages) Object.assign(fields, { pff_any_time_during_pregnancy_ultrasound_test: 1, pff_first_ultrasound_report: 1 });
      for (const [name,value] of Object.entries(fields)) {
        const question = model.getQuestionByName(name);
        if (question) { question.readOnly = true; if (model.getValue(name) !== value) model.setValue(name,value); }
      }
      if (!hasImages) for (const name of ["pff_any_time_during_pregnancy_ultrasound_test", "pff_first_ultrasound_report"]) {
        const question = model.getQuestionByName(name); if (question) question.readOnly = false;
      }
    } finally { applying = false; }
  };
  model.refreshPffUltrasoundContext = () => apply(true);
  apply();
  model.onValueChanged.add(apply);
  model.onCurrentPageChanged.add(apply);
}
