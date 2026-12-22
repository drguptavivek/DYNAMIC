import { ConditionRunner } from "survey-core";
import { isUploadOnlyUuf, legacyUltrasoundDefinition } from "../lib/ultrasoundFormVariant";
import { getPreparedFormJson } from "../lib/formCatalog";
import { calculatePsfTrackingDisposition, getPsfAnswerConflict } from "../../../../shared/pregnancySurveillanceRules.cjs";
// @ts-expect-error Shared pure JavaScript behavior is covered by HRF correction tests.
import { calculateHrfPregnancyTrackingEligibilityValue } from "../../../../expo/src/lib/householdRoundsSurveyBehaviors.js";

type Answers = Record<string, any>;
type Question = Record<string, any>;
export const submittedClinicalCorrectionCodes = ["WQ", "HRF", "PEF", "PFF", "UF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"] as const;
type Code = typeof submittedClinicalCorrectionCodes[number];
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const empty = (value: unknown) => value === null || value === undefined || value === "" || Array.isArray(value) && value.length === 0;
const title = (q: Question) => typeof q.title === "string" ? q.title : q.title?.default || q.name;
function invalid(q: Question, message: string): never { throw new Error(`${title(q)}: ${message}`); }
const sourceFields: Record<Code, string[]> = {
  WQ: ["wq_enter_structure_id_woman", "wq_household_head_name", "wq_village_study_site", "wq_name_woman", "wq_age_last_birthday", "wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born"],
  PEF: ["pef_woman_hh_member_id", "pef_pregnancy_id"],
  PFF: ["pff_pregnancy_id", "pff_last_contact_date"],
  HRF: ["hrf_household_id", "hrf_household_head_id"],
  UF: ["uf_pregnancy_id"],
  PSF: ["psf_household_id", "psf_woman_line_number", "psf_woman_id"],
  POF: ["pof_woman_hh_member_id", "pof_woman_permanent_id", "pof_pregnancy_id"],
  BAF: ["baf_woman_hh_member_id", "baf_woman_permanent_id", "baf_pregnancy_id", "baf_birth_id", "baf_birth_rank"],
  SBF: ["sbf_woman_hh_member_id", "sbf_woman_permanent_id", "sbf_pregnancy_id", "sbf_birth_id"],
  NFF: ["nff_woman_hh_member_id", "nff_woman_permanent_id", "nff_pregnancy_id", "nff_birth_id", "nff_child_id"],
  CDF: ["cdf_woman_hh_member_id", "cdf_woman_permanent_id", "cdf_pregnancy_id", "cdf_birth_id", "cdf_child_id"],
};
const identity = (q: Question) => /(?:_id|_line_number|_line_no|_registry_uid)$/.test(q.name || "");
function children(q: Question): Question[] { return [...(q.pages || []), ...(q.elements || []), ...(q.templateElements || [])]; }
function flatten(q: Question): Question[] { return [q, ...children(q).flatMap(flatten)]; }
function topLevel(q: Question): Question[] { return [...(q.pages || []), ...(q.elements || [])].flatMap((child: Question)=>[child,...topLevel(child)]); }
function attachment(q: Question) { return q.type === "file" || /(?:image|ultrasound_reports|upload)/.test(q.renderAs || "") || /(?:_image|_attachment)$/.test(q.name || ""); }
export function clinicalCorrectionLockedFields(code: string, answers?: Answers): string[] {
  const definition = getClinicalCorrectionDefinition(code, answers);
  return [...new Set([...sourceFields[code as Code], ...flatten(definition).filter(q => q.readOnly || q.type === "expression" || identity(q) || attachment(q)).map(q => q.name).filter(Boolean)])];
}
export function getClinicalCorrectionDefinition(code: string, answers?: Answers): Question {
  if (!(submittedClinicalCorrectionCodes as readonly string[]).includes(code)) throw new Error("A supported submitted questionnaire is required");
  const definition = code === "UF" && !isUploadOnlyUuf(answers) ? legacyUltrasoundDefinition : getPreparedFormJson(code);
  if (!definition) throw new Error(`${code} definition is unavailable`);
  const result = copy(definition);
  for (const q of flatten(result)) {
    if (q.name === "wq_language_questionnaire") { q.visible = true; q.readOnly = false; delete q.visibleIf; }
    if (sourceFields[code as Code].includes(q.name) || identity(q) || attachment(q)) q.readOnly = true;
  }
  return result;
}
function condition(expression: unknown, answers: Answers, row?: Answers) {
  if (!expression || typeof expression !== "string") return true;
  try { return !!new ConditionRunner(expression).runValues({ ...answers, ...row, panel: row || {} }); }
  catch { throw new Error("The saved form condition cannot be evaluated; review its questionnaire definition"); }
}
function validDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
}
function numericSpecial(q: Question) { return ["years_with_special_codes","days_with_special_codes","drinks_with_special_codes"].includes(q.renderAs) || q.allowYearsOverrideSpecialCodes === true; }
function checkNumericSpecial(q: Question, value: unknown) {
  if (!["string","number"].includes(typeof value) || !/^\d{1,2}$/.test(String(value))) invalid(q,"enter a whole number or a listed special code");
  const special = q.choices?.some((choice: any) => String(choice?.value ?? choice) === String(value));
  const max = q.renderAs === "days_with_special_codes" ? 30 : q.renderAs === "drinks_with_special_codes" || q.entryUnitLabel === "Drinks" ? 5 : /highest_grade/.test(q.name) ? 30 : 95;
  if (!special && Number(value) > max) invalid(q,`enter a value from 0 to ${max}, or a listed special code`);
}
function validateTiming(q: Question, value: any) {
  if (typeof value !== "object" || Array.isArray(value)) {
    if (!q.choices?.some((choice: any) => String(choice?.value ?? choice) === String(value))) invalid(q,"choose a listed timing code or enter a date/interval");
    return;
  }
  if (value.mode === "date") {
    if (Object.keys(value).some(key => !["mode","day","month","year"].includes(key))) invalid(q,"unsupported date value");
    const date = `${String(value.year).padStart(4,"0")}-${String(value.month).padStart(2,"0")}-${String(value.day).padStart(2,"0")}`;
    if (!validDate(date)) invalid(q,"enter a valid date");
  } else if (value.mode === "relative") {
    if (Object.keys(value).some(key => !["mode","unit","value"].includes(key)) || !["days","weeks","months","years"].includes(value.unit) || !/^\d+$/.test(String(value.value)) || Number(value.value) > 1200) invalid(q,"enter a valid relative interval");
  } else invalid(q,"choose a date or relative interval");
}
function check(q: Question, value: any, answers: Answers, row?: Answers) {
  if (empty(value)) { if (q.isRequired || condition(q.requiredIf,answers,row) && q.requiredIf) invalid(q,"enter an answer"); return; }
  if (["wq_lmp_timing","lmp_timing"].includes(q.renderAs)) { validateTiming(q,value); return; }
  if (q.type === "multipletext") {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid(q,"enter the recorded values");
    const items = q.items || [];
    if (Object.keys(value).some(key => !items.some((item: Question) => item.name === key))) invalid(q,"unsupported value");
    for (const item of items) check({ ...item, type:"text" },value[item.name],answers,row);
    return;
  }
  if (numericSpecial(q)) {
    checkNumericSpecial(q,value);
  } else if (Array.isArray(q.choices)) {
    const values = q.type === "checkbox" ? value : [value];
    if (!Array.isArray(values) || values.some((item: any) => !["string","number","boolean"].includes(typeof item) || !q.choices.some((choice: any) => String(choice?.value ?? choice) === String(item)))) invalid(q,"choose a listed option");
    if (new Set(values.map(String)).size !== values.length) invalid(q,"duplicate selections are not permitted");
    const exclusive = q.choices.filter((choice: any) => choice?.isExclusive === true).map((choice: any) => String(choice.value));
    if (values.length > 1 && values.some((item: any) => exclusive.includes(String(item)))) invalid(q,"an exclusive option cannot be combined with other choices");
  } else if (q.type === "text" || q.type === "comment") {
    if (!["string","number"].includes(typeof value) || String(value).length > (q.maxLength || 10000)) invalid(q,"invalid text value");
    if ((q.inputType === "number" || q.renderAs === "numeric_textbox") && (!Number.isFinite(Number(value)) || !String(value).trim())) invalid(q,"enter a valid number");
    if ((q.inputType === "number" || q.renderAs === "numeric_textbox") && (q.min !== undefined && Number(value) < q.min || q.max !== undefined && Number(value) > q.max)) invalid(q,"value is outside the permitted range");
    if (q.inputType === "date" || q.renderAs === "date_picker") if (!validDate(value)) invalid(q,"enter a valid date");
  } else if (q.type === "boolean") {
    if (![true,false,q.valueTrue,q.valueFalse].includes(value) || value === undefined) invalid(q,"choose a valid boolean value");
  } else if (q.type === "rating") {
    if (!["number","string"].includes(typeof value) || !Number.isFinite(Number(value))) invalid(q,"choose a valid rating");
  } else invalid(q,"this answer type requires a verified dedicated correction");
  for (const validator of q.validators || []) {
    if (validator.type === "numeric" && (!Number.isFinite(Number(value)) || validator.minValue !== undefined && Number(value) < validator.minValue || validator.maxValue !== undefined && Number(value) > validator.maxValue)) invalid(q,"value is outside the permitted range");
    if (validator.type === "regex" && !new RegExp(validator.regex).test(String(value))) invalid(q,"invalid format");
    if (validator.type === "expression" && !condition(validator.expression,answers,row)) invalid(q,typeof validator.text === "string" ? validator.text : "invalid answer");
  }
}
export function validateClinicalCorrectionAnswers(code: string, definition: Question, before: Answers, submitted: Answers): Answers {
  if (!(submittedClinicalCorrectionCodes as readonly string[]).includes(code) || !submitted || typeof submitted !== "object" || Array.isArray(submitted)) throw new Error("Provide supported corrected form answers");
  if (JSON.stringify(submitted).length > 500000) throw new Error("The corrected form exceeds the permitted size");
  const next = copy(submitted), locked = new Set(clinicalCorrectionLockedFields(code, before));
  function walk(container: Question, old: Answers, current: Answers, oldVisible: boolean, newVisible: boolean, row?: Answers, oldRow?: Answers) {
    const entries = container.pages || container.elements || container.templateElements || [];
    const named = new Map<string,Question>(entries.filter((q:Question)=>q.name).map((q:Question)=>[q.name,q]));
    if (row && !container.pages) for (const key of Object.keys({ ...old,...current })) if (!same(old[key],current[key]) && !named.has(key)) throw new Error(`${key}: unsupported or read-only saved value`);
    for (const q of entries) {
      const visible = newVisible && q.visible !== false && condition(q.visibleIf,next,row);
      const previouslyVisible = oldVisible && q.visible !== false && condition(q.visibleIf,before,oldRow);
      if (q.elements || q.pages) { walk(q,old,current,previouslyVisible,visible,row,oldRow); continue; }
      const changed = !same(old[q.name],current[q.name]);
      if (changed && (locked.has(q.name) || q.readOnly || q.type === "html" || q.type === "expression" || attachment(q))) invalid(q,"recorded identity, derived value or attachment is read-only");
      if (q.type === "paneldynamic") {
        const oldRows = old[q.name] || [], rows = current[q.name] || [];
        if (!Array.isArray(rows) || !Array.isArray(oldRows) || rows.length !== oldRows.length || rows.length > 200) invalid(q,"keep the existing repeated rows and their order");
        for (let index=0;index<rows.length;index++) {
          if (!rows[index] || typeof rows[index] !== "object" || Array.isArray(rows[index])) invalid(q,"invalid repeated row");
          for (const key of Object.keys({ ...oldRows[index], ...rows[index] })) if (/(?:_id|_line_number|_line_no|_registry_uid)$|^pregnancy_.*(?:group|birth)_index$/.test(key) && !same(oldRows[index][key], rows[index][key])) invalid(q,"repeated participant identity is read-only");
          walk({elements:q.templateElements || []},oldRows[index],rows[index],previouslyVisible,visible,rows[index],oldRows[index]);
        }
      } else if (changed || visible && !previouslyVisible && (q.isRequired || q.requiredIf)) {
        if (changed && numericSpecial(q) && q.preserveString && ["string","number"].includes(typeof current[q.name]) && /^\d{1,2}$/.test(String(current[q.name]))) current[q.name] = String(current[q.name]).padStart(2,"0");
        check(q,current[q.name],next,row);
      }
    }
  }
  // Unknown source metadata is preserved, never treated as an editable question.
  const rootNames = new Set(topLevel(definition).map(q=>q.name));
  for (const key of Object.keys({...before,...next})) if (!same(before[key],next[key]) && !rootNames.has(key)) throw new Error(`${key}: unsupported or read-only saved value`);
  walk(definition,before,next,true,true);
  if (code === "HRF" && Array.isArray(next.hrf_new_women)) {
    for (const [index, row] of next.hrf_new_women.entries()) {
      if (["hrf_new_woman_age_years", "hrf_new_woman_current_marital_status"].some(key => !same(before.hrf_new_women?.[index]?.[key], row[key]))) {
        row.hrf_new_woman_pregnancy_tracking_eligible = calculateHrfPregnancyTrackingEligibilityValue(row);
      }
    }
  }
  if (code === "PSF") {
    const conflict = getPsfAnswerConflict(next);
    if (conflict) throw new Error(conflict);
    const driverFields = ["psf_same_address_status", "psf_current_marital_status", "psf_sterilization_status", "psf_sterilization_reconfirmation", "psf_hysterectomy_status", "psf_pregnant_now", "psf_last_menstrual_period"];
    if (driverFields.some(key => !same(before[key], next[key]))) {
      const tracking = calculatePsfTrackingDisposition(next);
      next.psf_tracking_disposition = tracking.disposition;
      next.psf_stop_reason = tracking.stopReason ?? null;
      next.psf_pregnancy_detected = empty(next.psf_pregnant_now) ? null : Number(next.psf_pregnant_now) === 1 ? 1 : 2;
    }
  }
  const lmpName = "wq_02_reproduction_when_did_your_last_menstrual_period_start", lmp = next[lmpName];
  if (code === "WQ" && Number(next.wq_pregnant) === 1 && (!same(before[lmpName],lmp) || !same(before.wq_pregnant,next.wq_pregnant) || !same(before.wq_interview_date,next.wq_interview_date)) && lmp && typeof lmp === "object") {
    validateTiming({name:lmpName,title:"Last menstrual period"},lmp);
    let days: number | null = null;
    if (lmp.mode === "relative") days = Number(lmp.value) * ({days:1,weeks:7,months:30,years:365} as Record<string,number>)[lmp.unit];
    else if (lmp.mode === "date" && validDate(next.wq_interview_date)) days = Math.floor((Date.parse(`${next.wq_interview_date}T00:00:00Z`) - Date.UTC(Number(lmp.year),Number(lmp.month)-1,Number(lmp.day))) / 86400000);
    if (days === null) throw new Error("Last menstrual period: the recorded interview date needs review before correcting a pregnant woman's LMP");
    if (days !== null && days < 28) throw new Error("Last menstrual period: when currently pregnant it must be at least 28 days before the interview date");
  }
  return next;
}

export function planClinicalProjectionCorrection(code: string, before: Answers, after: Answers, _pregnancy?: unknown, handledFields: readonly string[] = []) {
  const lifecycle: Record<string,string[]> = {
    WQ: ["wq_interview_date","wq_woman_available","wq_consent_study","wq_current_marital_status","wq_result_interview","wq_01_respondent_s_backgr_how_long_have_you_been_living_continuously"],
    PEF: ["pef_enrollment_date","pef_pregnancy_confirmed_upt","pef_on_spot_upt_result","pef_pregnancy_rank_since_baseline","pef_gestation_unit","pef_lmp_start","pef_any_time_during_pregnancy_ultrasound"],
    PFF: ["pff_visit_date","pff_vital_migration_status_woman","pff_pregnancy_status"],
  };
  const changed = (lifecycle[code] || []).filter(key=>!same(before[key],after[key]) && !handledFields.includes(key));
  return { projectionPatch: {} as Record<string,unknown>, reviewWarnings: changed.length ? [`Clinical workflow review is required before changing lifecycle or scheduling answers: ${changed.join(", ")}. Existing completed work will not be reopened or replaced.`] : [] };
}

// Draft corrections share field-value validation without final-submission required gates.
export { check as validateCorrectionValue };
