/** UF copies identity from its source pregnancy, never report measurements. */
const text = value => typeof value === "string" ? value.trim() : "";
const present = values => values.map(text).filter(Boolean);

function sourceAnswers(response) {
  try {
    const answers = response?.answers_json ?? response?.json_payload;
    const parsed = typeof answers === "string" ? JSON.parse(answers) : answers;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function inScope(response, task) {
  if (!response || typeof response !== "object") return false;
  if (response.household_id !== task.household_id) return false;
  if (response.site_id != null && task.site_id != null && String(response.site_id) !== String(task.site_id)) return false;
  if (response.sync_status && !["pending", "synced"].includes(response.sync_status)) return false;
  const status = response.server_response_status || response.response_status;
  return !status || ["primary", "accepted"].includes(status);
}

function sourceMatches(response, task) {
  const code = String(response?.form_code || "").toUpperCase();
  if (!["PEF", "PFF"].includes(code) || !inScope(response, task)) return false;
  const answers = sourceAnswers(response);
  const pregnancyIds = present([answers[`${code.toLowerCase()}_pregnancy_id`], response.pregnancy_id,
    response.subject_type === "pregnancy" ? response.subject_id : null]);
  if (!pregnancyIds.length || pregnancyIds.some(id => id !== task.pregnancy_id && id !== task.pefDisplayId)) return false;
  const womanIds = present([answers[`${code.toLowerCase()}_woman_hh_member_id`], response.woman_id,
    ["person", "woman", "household_member"].includes(response.subject_type) ? response.subject_id : null]);
  return !womanIds.some(id => id !== task.woman_id);
}

const husbandName = value => {
  const name = text(value);
  return name.toLowerCase() === "husband not in household" ? "" : name;
};
const recordedAt = response => Date.parse(response?.submitted_at || response?.created_at || "");

const womanNameForms = new Set(["WQ", "BWQ", "PSF", "PEF", "PFF", "POF"]);
function womanSourceMatches(response, context, pregnancyId = "") {
  const code = String(response?.form_code || "").toUpperCase();
  if (!womanNameForms.has(code) || !inScope(response, context)) return false;
  const answers = sourceAnswers(response);
  const prefix = code === "BWQ" ? "wq" : code.toLowerCase();
  const womanIds = present([response.woman_id,
    !response.subject_type || ["woman", "person", "household_member"].includes(response.subject_type) ? response.subject_id : null,
    answers[`${prefix}_woman_hh_member_id`], answers[`${prefix}_woman_id`],
    prefix === "wq" ? answers.wq_enter_structure_id_woman : null]);
  if (!womanIds.length || womanIds.some(id => id !== context.woman_id)) return false;
  if (answers[`${prefix}_household_id`] && answers[`${prefix}_household_id`] !== context.household_id) return false;
  const pregnancies = present([response.pregnancy_id, answers[`${prefix}_pregnancy_id`],
    response.subject_type === "pregnancy" ? response.subject_id : null]);
  if (pregnancies.some(id => id !== pregnancies[0])) return false;
  return !pregnancyId || !pregnancies.some(id => id !== pregnancyId);
}

/** Read the newest eligible BWQ only. Clearing a number must not expose an older one. */
export function resolveBwqWomanMobile(responses, context) {
  if (!context.household_id || !text(context.woman_id).startsWith(`${context.household_id}-`)) return "";
  const row = responses.find(response =>
    ["WQ", "BWQ"].includes(String(response.form_code).toUpperCase()) &&
    womanSourceMatches(response, context, context.pregnancy_id));
  const answers = sourceAnswers(row);
  const numbers = Array.isArray(answers.wq_woman_mobile_numbers)
    ? answers.wq_woman_mobile_numbers.map(entry => entry?.wq_woman_mobile)
    : [answers.wq_woman_mobile];
  return [...new Set(numbers.map(value => String(value ?? "").trim()).filter(value => /^\d{10}$/.test(value)))].join(", ");
}

function womanRecordedName(response) {
  const code = String(response?.form_code || "").toUpperCase();
  const answers = sourceAnswers(response);
  return husbandName(["WQ", "BWQ"].includes(code) ? answers.wq_husband_partner_name : answers[`${code.toLowerCase()}_husband_name`]);
}

/** PSF/PEF use verified recorded spouse answers, never a guessed roster relationship. */
export function resolveWomanHusbandName(responses = [], context = {}, source = null) {
  if (!context.household_id || !text(context.woman_id).startsWith(`${context.household_id}-`)) return "";
  const linkedId = context.source_form_response_id || context.sourceFormResponseId || context.source_response_id;
  const linked = linkedId && responses.find(response =>
    [response?.id, response?.form_response_id, response?.submission_id].includes(linkedId));
  if (linkedId && (!linked || (source && ![source.id, source.form_response_id, source.submission_id].includes(linkedId)))) return "";
  const origin = linked || source;
  if (origin && !womanSourceMatches(origin, context, context.pregnancy_id)) return "";
  const originAnswers = sourceAnswers(origin);
  const originCode = String(origin?.form_code || "").toLowerCase();
  const pregnancyId = context.pregnancy_id || originAnswers[`${originCode}_pregnancy_id`] || origin?.pregnancy_id ||
    (origin?.subject_type === "pregnancy" ? origin.subject_id : "");
  const contextTime = Date.parse(context.created_at || context.as_of || "");
  if (origin && Number.isFinite(contextTime) && Number.isFinite(recordedAt(origin)) && recordedAt(origin) > contextTime) return "";
  if (origin) {
    const name = womanRecordedName(origin);
    if (name) return name;
  }
  const cutoff = origin ? recordedAt(origin) : contextTime;
  if (!Number.isFinite(cutoff)) return "";
  const previous = responses.filter(response => womanSourceMatches(response, context, pregnancyId) &&
    Number.isFinite(recordedAt(response)) && recordedAt(response) <= cutoff &&
    ((origin && pregnancyId) || ["WQ", "BWQ", "PSF"].includes(String(response.form_code || "").toUpperCase())))
    .sort((left, right) => recordedAt(right) - recordedAt(left));
  for (const response of previous) {
    const name = womanRecordedName(response);
    if (name) return name;
  }
  return "";
}

function previousHusbandName(responses, source, task) {
  const cutoff = recordedAt(source);
  if (!Number.isFinite(cutoff)) return "";
  const previous = responses.filter(response => inScope(response, task) &&
    Number.isFinite(recordedAt(response)) && recordedAt(response) <= cutoff)
    .sort((left, right) => recordedAt(right) - recordedAt(left));
  for (const response of previous) {
    if (!sourceMatches(response, task)) continue;
    const code = String(response.form_code).toLowerCase();
    const name = husbandName(sourceAnswers(response)[`${code}_husband_name`]);
    if (name) return name;
  }
  // Older PSF/PEF forms can lack a copied spouse name. Recover only a prior
  // recorded answer for this woman, never a household head or another pregnancy.
  for (const response of previous) {
    const code = String(response.form_code || "").toUpperCase();
    if (!["WQ", "BWQ", "PSF"].includes(code)) continue;
    const answers = sourceAnswers(response);
    const womanIds = present([response.woman_id,
      !response.subject_type || ["person", "woman", "household_member"].includes(response.subject_type) ? response.subject_id : null,
      code === "PSF" ? answers.psf_woman_id : answers.wq_enter_structure_id_woman]);
    if (!womanIds.length || womanIds.some(id => id !== task.woman_id)) continue;
    const pregnancyIds = present([response.pregnancy_id,
      response.subject_type === "pregnancy" ? response.subject_id : null,
      code === "PSF" ? answers.psf_pregnancy_id : answers.wq_pregnancy_id]);
    if (pregnancyIds.some(id => id !== task.pregnancy_id)) continue;
    if (code === "PSF" && answers.psf_household_id && answers.psf_household_id !== task.household_id) continue;
    const name = husbandName(code === "PSF" ? answers.psf_husband_name : answers.wq_husband_partner_name);
    if (name) return name;
  }
  return "";
}

export function findUfSourceResponse(responses = [], task = {}) {
  if (!task.household_id || !task.pregnancy_id || !task.woman_id) return null;
  if (task.subject_type === "pregnancy" && task.subject_id && task.subject_id !== task.pregnancy_id) return null;
  const linkedId = task.source_form_response_id || task.sourceFormResponseId || task.source_response_id;
  const linked = linkedId && responses.find(response =>
    [response.id, response.form_response_id, response.submission_id].includes(linkedId));
  // An explicit conflicting link must not be silently replaced with another interview.
  if (linked) return sourceMatches(linked, task) ? linked : null;
  return responses.filter(response => sourceMatches(response, task)).sort((a, b) =>
    String(b.submitted_at || b.created_at || "").localeCompare(String(a.submitted_at || a.created_at || "")))[0] || null;
}

/** Shared UF/PFF spouse resolution; retained snapshots supply names, never dates. */
export function resolvePregnancyHusbandName(responses, task, source, retainedPefSnapshot = null) {
  if (!task.household_id || !task.pregnancy_id || !task.woman_id) return "";
  if (task.subject_type === "pregnancy" && task.subject_id && task.subject_id !== task.pregnancy_id) return "";
  const linkedId = task.source_form_response_id || task.sourceFormResponseId || task.source_response_id;
  const linked = linkedId && responses.find(response =>
    [response?.id, response?.form_response_id, response?.submission_id].includes(linkedId));
  if (linked && (!source || ![source.id, source.form_response_id, source.submission_id].includes(linkedId))) return "";
  if (source && !sourceMatches(source, task)) return "";
  const answers = sourceAnswers(source);
  const code = String(source?.form_code || "").toLowerCase();
  const recordedName = husbandName(answers[`${code}_husband_name`]);
  if (recordedName) return recordedName;
  if ((retainedPefSnapshot?.pef_pregnancy_id === task.pregnancy_id ||
      (task.pefDisplayId && retainedPefSnapshot?.pef_pregnancy_id === task.pefDisplayId)) &&
      retainedPefSnapshot?.pef_woman_hh_member_id === task.woman_id &&
      text(task.woman_id).startsWith(`${task.household_id}-`) &&
      (!retainedPefSnapshot.household_id || retainedPefSnapshot.household_id === task.household_id) &&
      (retainedPefSnapshot.site_id == null || task.site_id == null || String(retainedPefSnapshot.site_id) === String(task.site_id))) {
    const retainedName = husbandName(retainedPefSnapshot.pef_husband_name);
    if (retainedName) return retainedName;
  }
  return source ? previousHusbandName(responses, source, task) : "";
}

export function buildUfIdentityPrefill(responses, task, member) {
  const source = findUfSourceResponse(responses, task);
  const answers = sourceAnswers(source);
  const sourceCode = String(source?.form_code || "").toLowerCase();
  const sameMember = member && text(member.individual_id) === task.woman_id &&
    (!member.household_id || member.household_id === task.household_id) &&
    (member.site_id == null || task.site_id == null || String(member.site_id) === String(task.site_id));
  const prefill = {
    uf_woman_name: text(answers[`${sourceCode}_woman_name`]) || (sameMember ? text(member.member_name || member.name) : ""),
    uf_husband_name: resolvePregnancyHusbandName(responses, task, source),
    uf_pregnancy_id: task.pregnancy_id || "",
  };
  return { prefill, readOnlyFields: Object.keys(prefill).filter(key => prefill[key] !== "") };
}
