import { useEffect, useState } from "react";
import { ConditionRunner } from "survey-core";
import { api } from "../lib/api";
import styles from "./BhqFormCorrection.module.css";
import CorrectionDraftReview, { type AffectedDraft, type DraftWithdrawal } from "./CorrectionDraftReview";

type Answers = Record<string, unknown>;
type Question = Record<string, any>;
type SavedAttachment = { attachment_id: string; question_name: string; display_name: string; download_path: string };
type Context = { definition_note?: string; attachments?: SavedAttachment[]; form_code?: string; locale?: string; language_options?: { code: string; label: string }[]; conflicts?: { path: (string | number)[]; local_value: unknown; corrected_value: unknown }[]; form_response_id?: string; draft_id?: string; household_id: string; form_version: string; definition: Question; answers: Answers; locked_fields: string[] };
type Preview = { drafts_to_withdraw?: AffectedDraft[]; preview_token: string; can_apply: boolean; changes: { field: string; label: string; old_value: unknown; new_value: unknown }[]; tasks_to_create: { form_code: string; target_date: string }[]; tasks_to_withdraw: { task_id: string; form_code: string }[]; warnings: string[] };
type Path = (string | number)[];
const text = (value: unknown): string => typeof value === "string" ? value : value && typeof value === "object" ? text((value as Question).default || (value as Question).en || Object.values(value).find(entry => typeof entry === "string" && entry)) : "";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const draftLanguages = [{ code: "default", label: "English" }, { code: "hi", label: "Hindi" }, { code: "kn", label: "Kannada" }, { code: "mr", label: "Marathi" }, { code: "ta", label: "Tamil" }, { code: "te", label: "Telugu" }];
const languageLocales: Record<number, string> = { 1: "hi", 2: "kn", 3: "mr", 4: "ta", 5: "te", 7: "default" };
const localeOf = (context: Context) => context.locale === "en" ? "default" : context.locale || languageLocales[Number(context.answers.hhq_language_questionnaire ?? context.answers.wq_language_questionnaire)] || "default";
const formName = (value: string) => value === "WQ" ? "BWQ" : value === "HHQ" ? "BHQ" : value;
const display = (value: unknown): string => value === undefined || value === null || value === "" ? "Not recorded" : Array.isArray(value) ? value.map(display).join("; ") : typeof value === "object" ? Object.entries(value).map(([key, entry]) => `${key}: ${display(entry)}`).join("; ") : String(value);
const hasValue = (value: unknown) => value !== undefined && value !== null && value !== "";
function visible(definition: Question, answers: Answers, row?: Answers): boolean {
  if (definition.visible === false) return false;
  if (!definition.visibleIf) return true;
  try { return !!new ConditionRunner(definition.visibleIf).runValues({ ...answers, ...row, panel: row }); }
  catch { return false; }
}
function atPath(answers: Answers, path: Path): unknown { return path.reduce<any>((value, part) => value?.[part], answers); }
function changedAt(answers: Answers, path: Path, value: unknown): Answers {
  const next = clone(answers);
  let target: any = next;
  for (let index = 0; index < path.length - 1; index++) target = target[path[index]] ??= typeof path[index + 1] === "number" ? [] : {};
  target[path[path.length - 1]] = value;
  return next;
}
function definitionQuestions(definition: Question, questions = new Map<string, Question>()): Map<string, Question> {
  if (definition.name) questions.set(definition.name, definition);
  for (const key of ["pages", "elements", "templateElements", "items"]) for (const child of definition[key] || []) definitionQuestions(child, questions);
  return questions;
}

type Props = { expectedBhqResponseId?: string; responseId?: string; formCode?: string; onClose: () => void; onSaved: (message: string) => void; onBusyChange: (busy: boolean) => void } & (
  { member: { household_member_id: string; household_id: string; name?: string }; draftId?: never; householdId?: never } |
  { member?: never; draftId: string; householdId: string }
);
export default function BhqFormCorrection({ member, draftId, householdId, expectedBhqResponseId, responseId, formCode, onClose, onSaved, onBusyChange }: Props) {
  const [context, setContext] = useState<Context | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [reason, setReason] = useState("");
  const [draftLocale, setDraftLocale] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [verified, setVerified] = useState(false);
  const [affectedDrafts, setAffectedDrafts] = useState<AffectedDraft[]>([]);
  const [draftWithdrawals, setDraftWithdrawals] = useState<DraftWithdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [images, setImages] = useState<Record<string, { url?: string; error?: string }>>({});
  const label = formName(context?.form_code || formCode || "HHQ");
  const clinical = !!responseId || !!draftId && (context?.form_code || formCode || "HHQ") !== "HHQ";
  const draftLanguageField = draftId && context ? [...definitionQuestions(context.definition).keys()].find(name => /_language_questionnaire$/.test(name)) : undefined;
  const expectedHousehold = householdId || member?.household_id;
  const path = draftId ? `/form-drafts/${encodeURIComponent(draftId)}` : `/members/${encodeURIComponent(member!.household_member_id)}${responseId ? `/forms/${encodeURIComponent(responseId)}` : ""}`;
  const endpoint = (action: string) => `${path}/${draftId || responseId ? action : `bhq-${action}`}`;
  const dirty = !!context && (JSON.stringify(answers) !== JSON.stringify(context.answers) || !!draftId && draftLocale !== localeOf(context));

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(""); setContext(null); setPreview(null); setVerified(false); setReason(""); setAffectedDrafts([]); setDraftWithdrawals([]);
    api.get<Context>(endpoint("correction-context")).then(result => {
      if (cancelled) return;
      if (result.household_id !== expectedHousehold || draftId && (result.draft_id !== draftId || !!formCode && result.form_code !== formCode) || responseId && (result.form_response_id !== responseId || result.form_code !== formCode)) throw new Error(`The saved ${label} does not match this household and form.`);
      if (expectedBhqResponseId && result.form_response_id !== expectedBhqResponseId) throw new Error("This household has a different current BHQ. Close the editor and refresh the filled forms list.");
      setContext(result); setAnswers(clone(result.answers)); setDraftLocale(localeOf(result));
    }).catch(value => { if (!cancelled) setError(value instanceof Error ? value.message : `Could not load the saved ${label}.`); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [path, expectedHousehold, expectedBhqResponseId, formCode, revision]);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    setImages({});
    for (const image of context?.attachments || []) {
      if (!image.download_path.startsWith("/")) continue;
      api.download(image.download_path).then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob); urls.push(url);
        setImages(current => ({ ...current, [image.attachment_id]: { url } }));
      }).catch(error => { if (!cancelled) setImages(current => ({ ...current, [image.attachment_id]: { error: error instanceof Error ? error.message : "Could not load image." } })); });
    }
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [context]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.getElementById("bhq-correction-close")?.focus();
    return () => { document.body.style.overflow = previousOverflow; previous?.focus(); };
  }, []);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close(); return; }
      if (event.key !== "Tab") return;
      const dialog = document.getElementById("bhq-correction-dialog");
      const controls = [...(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') || [])];
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [busy, dirty, onClose]);
  useEffect(() => {
    if (!dirty) return;
    const preventLeaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", preventLeaving);
    return () => window.removeEventListener("beforeunload", preventLeaving);
  }, [dirty]);

  function close() {
    if (busy || dirty && !window.confirm(`Discard the unsaved ${label} corrections?`)) return;
    onClose();
  }
  function invalidate() { setPreview(null); setVerified(false); setError(""); setAffectedDrafts([]); setDraftWithdrawals([]); }
  function reviewDrafts(reviews: DraftWithdrawal[]) { setDraftWithdrawals(reviews); setPreview(null); setVerified(false); setError(""); }
  function changeLanguage(locale: string) {
    setDraftLocale(locale);
    if (draftLanguageField) {
      const code = Object.entries(languageLocales).find(([, value]) => value === locale)?.[0];
      if (code) setAnswers(current => changedAt(current, [draftLanguageField], Number(code)));
    }
    invalidate();
  }
  function change(answerPath: Path, value: unknown) {
    if (draftId && answerPath.length === 1 && answerPath[0] === draftLanguageField) setDraftLocale(languageLocales[Number(value)] || "");
    setAnswers(current => {
      let next = changedAt(current, answerPath, value);
      if (answerPath[answerPath.length - 1] === "member_living_since_birth" && Number(value) === 95) next = changedAt(next, [...answerPath.slice(0, -1), "member_residence_duration"], { years: "", months: "" });
      if (answerPath[answerPath.length - 2] === "member_residence_duration" && hasValue(value)) next = changedAt(next, [...answerPath.slice(0, -2), "member_living_since_birth"], "");
      return next;
    });
    invalidate();
  }
  function payload() { return { ...(draftId ? { draft_id: context!.draft_id, locale: draftLocale } : { form_response_id: context!.form_response_id }), answers, reason: reason.trim(), ...(draftWithdrawals.length ? { draft_withdrawals: draftWithdrawals } : {}) }; }
  async function requestPreview(event: React.FormEvent) {
    event.preventDefault();
    if (!context || busy || !dirty || !reason.trim()) return;
    setBusy(true); onBusyChange(true); setPreview(null); setVerified(false); setError("");
    try {
      const result = await api.post<Preview>(endpoint("correction-preview"), payload()), affected = result.drafts_to_withdraw || [];
      const retained = draftWithdrawals.filter(review => affected.some(draft => draft.draft_id === review.draft_id));
      setDraftWithdrawals(retained); setAffectedDrafts(affected); setPreview(retained.length === draftWithdrawals.length ? result : null);
    }
    catch (value) { setError(value instanceof Error ? value.message : `Could not preview the ${label} corrections.`); setDraftWithdrawals([]); setAffectedDrafts([]); }
    finally { setBusy(false); onBusyChange(false); }
  }
  async function save() {
    if (!context || !preview?.can_apply || !verified || busy) return;
    if (!window.confirm(`Apply these verified ${label} corrections for household ${context.household_id}? ${draftId ? "The worker must save and close the draft, sync, then reopen it to continue at the saved section. No tasks are generated until final submission." : "The original submission and completed history will be preserved."}${draftWithdrawals.length ? ` ${draftWithdrawals.length} reviewed saved draft(s) will be withdrawn and preserved for audit.` : ""}`)) return;
    setBusy(true); onBusyChange(true); setError("");
    try {
      const result = await api.post<{ message: string }>(endpoint("corrections"), { ...payload(), preview_token: preview.preview_token });
      onSaved(`${result.message} ${responseId ? "Corrected answers appear in admin views and exports. Ask the worker to sync for updated tasks; unrelated device drafts are preserved." : "Ask the assigned field worker to sync the app."}`);
    } catch (value) { setError(value instanceof Error ? value.message : `Could not save the ${label} corrections. Preview again before retrying.`); setPreview(null); setVerified(false); setDraftWithdrawals([]); setAffectedDrafts([]); }
    finally { setBusy(false); onBusyChange(false); }
  }
  function renderQuestion(question: Question, parent: Path = [], row?: Answers, parentLocked = false): React.ReactNode {
    const name = question.name;
    if (typeof name !== "string") return question.elements?.map((entry: Question) => renderQuestion(entry, parent, row, parentLocked));
    if (name === "member_living_since_birth") return null;
    const answerPath = [...parent, name], value = atPath(answers, answerPath);
    const key = answerPath.join(".");
    const title = (text(question.title) || name).replace(/\{panel\.([^}]+)\}/g, (_, field) => display(row?.[field]));
    const applicable = visible(question, answers, row);
    const locked = busy || parentLocked || !applicable || question.readOnly === true || !!question.expression || !!context?.locked_fields.includes(name) || !!context?.locked_fields.includes(key);
    if (!applicable && !hasValue(value) && !question.elements) return null;
    if (question.type === "html") return <p key={key} className={styles.instruction}>{text(question.html).replace(/<[^>]*>/g, " ")}</p>;
    if (question.type === "panel") return <fieldset key={key}><legend>{title}</legend>{question.elements?.map((entry: Question) => renderQuestion(applicable ? entry : { ...entry, visible: false }, parent, row, locked))}</fieldset>;
    if (question.type === "paneldynamic") {
      const rows = Array.isArray(value) ? value as Answers[] : [];
      const roster = name === "hhq_household_members";
      const contacts = !clinical && name === "hhq_contact_mobile_numbers";
      return <fieldset key={key} className={styles.repeat}><legend>{title}</legend><p>{roster ? "Existing members retain their IDs and order." : contacts ? "Recorded contact numbers" : "Existing recorded entries retain their identity and order."}</p>
        {rows.map((entry, index) => <fieldset key={index} className={styles.repeatRow}><legend>{roster ? `Member ${display(entry.member_line_number || index + 1)}: ${display(entry.member_name)}` : `Entry ${index + 1}`}</legend>{question.templateElements?.map((child: Question) => renderQuestion(applicable ? child : { ...child, visible: false }, [...answerPath, index], entry, locked))}
          {contacts && !locked && <button type="button" onClick={() => change(answerPath, rows.filter((_, rowIndex) => rowIndex !== index))}>Remove contact {index + 1}</button>}
        </fieldset>)}
        {!rows.length && <p>None recorded.</p>}
        {contacts && !locked && <button type="button" onClick={() => change(answerPath, [...rows, {}])}>Add contact number</button>}
      </fieldset>;
    }
    if (question.type === "multipletext") return <fieldset key={key}><legend>{title}</legend>{(question.items || []).map((item: Question) => renderQuestion({ ...item, type: "text", readOnly: locked }, answerPath, row, locked))}
      {(question.specialChoices || []).map((choice: Question) => <label className={styles.verify} key={choice.name}><input type="checkbox" aria-label={`${title}: ${text(choice.text)}`} checked={String(atPath(answers, [...parent, choice.name])) === String(choice.value)} disabled={locked} onChange={event => change([...parent, choice.name], event.target.checked ? choice.value : "")} />{text(choice.text)}</label>)}
    </fieldset>;
    const choices = Array.isArray(question.choices) ? question.choices.map((choice: any) => typeof choice === "object" ? { value: choice.value, label: text(choice.text) || String(choice.value), exclusive: choice.isExclusive } : { value: choice, label: String(choice), exclusive: false }) : [];
    const hint = question.renderAs || (typeof question.renderingHint === "string" ? question.renderingHint : question.renderingHint?.render_as);
    const yearsWithSpecialCodes = question.allowYearsOverrideSpecialCodes || hint === "years_with_special_codes";
    if (clinical && ["wq_lmp_timing", "lmp_timing"].includes(hint)) {
      const interval = value && typeof value === "object" && !Array.isArray(value) ? value as Answers : {};
      const mode = interval.mode || (hasValue(value) ? "special" : "");
      return <fieldset key={key}><legend>{title}</legend><label>Recorded timing<select aria-label={`${title}: timing type`} value={mode === "special" ? `special:${JSON.stringify(value)}` : String(mode)} disabled={locked} onChange={event => change(answerPath, event.target.value === "date" ? { mode: "date", day: "", month: "", year: "" } : event.target.value === "relative" ? { mode: "relative", unit: "days", value: "" } : event.target.value.startsWith("special:") ? JSON.parse(event.target.value.slice(8)) : "")}><option value="">Not recorded</option><option value="date">Date</option><option value="relative">Relative time</option>{choices.map((choice: any) => <option key={String(choice.value)} value={`special:${JSON.stringify(choice.value)}`}>{choice.label}</option>)}</select></label>
        {mode === "date" && ["day", "month", "year"].map(part => <label key={part}>{part}<input aria-label={`${title}: ${part}`} inputMode="numeric" maxLength={part === "year" ? 4 : 2} value={String(interval[part] || "")} disabled={locked} onChange={event => change(answerPath, { ...interval, [part]: event.target.value.replace(/\D/g, "") })} /></label>)}
        {mode === "relative" && <><label>Unit<select aria-label={`${title}: unit`} value={String(interval.unit || "days")} disabled={locked} onChange={event => change(answerPath, { ...interval, unit: event.target.value })}>{["days", "weeks", "months", "years"].map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></label><label>Value<input aria-label={`${title}: relative value`} type="number" min="0" step="1" value={String(interval.value || "")} disabled={locked} onChange={event => change(answerPath, { ...interval, value: event.target.value })} /></label></>}

      </fieldset>;
    }
    const specialNumeric = clinical && (yearsWithSpecialCodes || hint === "days_with_special_codes");
    const description = text(question.description);
    const control = (yearsWithSpecialCodes && question.type === "text" || specialNumeric) ? <div className={styles.specialYears}>
      <label>{specialNumeric ? "Numeric answer" : "Completed years"}<input aria-label={title} type="number" min="0" max={specialNumeric ? hint === "days_with_special_codes" ? 30 : question.validators?.find((item: Question) => item.type === "numeric")?.maxValue : 25} step="1" value={choices.some((choice: any) => String(choice.value) === String(value)) ? "" : typeof value === "number" || typeof value === "string" ? value : ""} disabled={locked} onChange={event => change(answerPath, event.target.value === "" ? "" : specialNumeric && question.preserveString ? event.target.value : Number(event.target.value))} /></label>
      <label>Or select a recorded answer<select aria-label={`${title}: special answer`} value={choices.some((choice: any) => String(choice.value) === String(value)) ? JSON.stringify(choices.find((choice: any) => String(choice.value) === String(value)).value) : ""} disabled={locked} onChange={event => change(answerPath, event.target.value ? JSON.parse(event.target.value) : "")}><option value="">{specialNumeric ? "Enter numeric answer" : "Enter completed years"}</option>{choices.map((choice: any) => <option key={String(choice.value)} value={JSON.stringify(choice.value)} disabled={!!draftId && /_language_questionnaire$/.test(name) && Number(choice.value) === 6}>{choice.label}</option>)}</select></label>
    </div> : question.type === "checkbox" ? <div className={styles.choices}>{choices.map((choice: any) => {
      const selected = Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
      const exclusive = choice.exclusive || name === "hhq_observation_only" && choice.value === "C";
      return <label key={String(choice.value)}><input type="checkbox" aria-label={`${title}: ${choice.label}`} checked={selected.some(entry => String(entry) === String(choice.value))} disabled={locked} onChange={event => {
        const next = event.target.checked ? exclusive ? [choice.value] : [...selected.filter(entry => !choices.some((other: any) => (other.exclusive || name === "hhq_observation_only" && other.value === "C") && String(other.value) === String(entry))), choice.value] : selected.filter(entry => String(entry) !== String(choice.value));
        change(answerPath, next);
      }} />{choice.label}</label>;
    })}</div> : ["radiogroup", "dropdown"].includes(question.type) && choices.length ? <select aria-label={title} value={!hasValue(value) ? "" : JSON.stringify(choices.find((choice: any) => String(choice.value) === String(value))?.value ?? value)} disabled={locked} onChange={event => change(answerPath, event.target.value ? JSON.parse(event.target.value) : "")}>
      <option value="">Not recorded</option>{value !== undefined && value !== null && value !== "" && !choices.some((choice: any) => String(choice.value) === String(value)) && <option value={JSON.stringify(value)}>{display(value)} (recorded value)</option>}
      {choices.map((choice: any) => <option key={String(choice.value)} value={JSON.stringify(choice.value)} disabled={!!draftId && /_language_questionnaire$/.test(name) && Number(choice.value) === 6}>{choice.label}</option>)}
    </select> : question.type === "comment" ? <textarea aria-label={title} value={typeof value === "string" ? value : ""} disabled={locked} maxLength={question.maxLength} onChange={event => change(answerPath, event.target.value)} />
      : (question.type === "text" || question.type === "expression") && (!hasValue(value) || typeof value === "string" || typeof value === "number") ? <input aria-label={title} type={question.type === "expression" ? "text" : question.inputType || "text"} step={question.inputType === "number" ? "any" : undefined} value={typeof value === "string" || typeof value === "number" ? value : ""} disabled={locked || question.type === "expression"} min={question.min ?? question.validators?.find((item: Question) => item.type === "numeric")?.minValue} max={question.max ?? question.validators?.find((item: Question) => item.type === "numeric")?.maxValue} maxLength={question.maxLength} onChange={event => change(answerPath, question.inputType === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value)} />
      : <p className={styles.recorded}>{display(value)}</p>;
    return <div key={key} className={styles.question}><label>{title}</label>{description && <p>{description}</p>}{!draftId && ["hhq_interview_date", "hhq_competent_respondent_available", "hhq_consent_study_provide_pis_explain_study_adult_member", "hhq_result_interview"].includes(name) && <p>Review the task-impact preview before applying changes to this field.</p>}{control}{!applicable ? <span className={styles.readOnly}>Not applicable to current answers. The recorded value is preserved.</span> : locked && <span className={styles.readOnly}>Read only</span>}</div>;
  }
  const questions = context ? definitionQuestions(context.definition) : new Map<string, Question>();
  function previewValue(field: string, value: unknown): string {
    if (!hasValue(value)) return "Not recorded";
    const key = field.split(/[.\[\]]/).filter(Boolean).at(-1) || field;
    if (draftId && key === "locale") return (context?.language_options || draftLanguages).find(language => language.code === value)?.label || String(value);
    const question = questions.get(key) || questions.get(({ sex: "member_sex", reported_age_years: "member_age_years", marital_status: "member_marital_status" } as Record<string, string>)[key]);
    if (Array.isArray(value)) return value.map(entry => previewValue(field, entry)).join("; ");
    if (typeof value === "object") return Object.entries(value as Answers).map(([name, entry]) => `${text(questions.get(name)?.title) || name}: ${previewValue(name, entry)}`).join("; ");
    const choice = question?.choices?.find((entry: any) => String(typeof entry === "object" ? entry.value : entry) === String(value));
    return choice !== undefined ? typeof choice === "object" ? text(choice.text) || String(choice.value) : String(choice) : String(value);
  }
  const additional = Object.entries(answers).filter(([name]) => !questions.has(name));
  return <div className={styles.backdrop}><section id="bhq-correction-dialog" className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="bhq-correction-title">
    <header><div><h2 id="bhq-correction-title">{draftId ? `Edit ${label} draft` : `Edit filled ${label}`}</h2><p>Household {expectedHousehold}{context && ` · Version ${context.form_version}`}</p></div><button id="bhq-correction-close" type="button" disabled={busy} onClick={close}>Close</button></header>
    <div className={styles.content} tabIndex={0} aria-label={draftId ? `${label} draft correction form` : `Filled ${label} correction form`}>
      {loading ? <p role="status">{draftId ? `Loading the ${label} draft…` : `Loading the filled ${label}…`}</p> : context ? <form noValidate onSubmit={requestPreview}>
        <p>{draftId ? "Correct this server-backed draft only after verifying the mistake. The worker should save and close the draft, sync, then reopen it to continue at the saved section. Unrelated answers are preserved; tasks are generated only after final submission. Household and member identities stay fixed." : "Correct verified mistakes only. Original answers and completed history are preserved. Household and member identities stay fixed."}</p>
        {draftId && <label className={styles.draftLanguage}>Questionnaire language<select aria-label="Draft questionnaire language" value={draftLocale} disabled={busy} onChange={event => changeLanguage(event.target.value)}>{(context.language_options || draftLanguages).map(language => <option key={language.code} value={language.code}>{language.label}</option>)}</select></label>}
        {context.definition_note ? <p>{context.definition_note}</p> : null}
        {!!context.conflicts?.length && <details className={styles.additional}><summary>Worker edits that conflicted with earlier corrections</summary>{context.conflicts.map((conflict, index) => <p key={index}><strong>{conflict.path.join(".")}</strong>: worker value {display(conflict.local_value)}; corrected value {display(conflict.corrected_value)}</p>)}</details>}
        {(context.definition.pages || [{ name: "form", title: label, elements: context.definition.elements || [] }]).map((page: Question) => <section key={page.name} className={styles.section}><h3>{text(page.title) || page.name}</h3>{page.elements?.map((question: Question) => renderQuestion(visible(page, answers) ? question : { ...question, visible: false }))}</section>)}
        {!!context.attachments?.length && <section className={styles.section}><h3>Uploaded images (read only)</h3>{context.attachments.map(image => <figure key={image.attachment_id}><figcaption>{image.display_name || "Uploaded image"} - {image.question_name}</figcaption>{images[image.attachment_id]?.url ? <img src={images[image.attachment_id].url} alt={image.display_name || "Uploaded form image"} style={{ maxWidth: "100%", maxHeight: "65vh", objectFit: "contain" }} /> : images[image.attachment_id]?.error ? <p role="alert">{images[image.attachment_id].error}</p> : <p role="status">Loading image...</p>}</figure>)}</section>}
        {!!additional.length && <details className={styles.additional}><summary>Additional recorded fields (read only)</summary>{additional.map(([name, value]) => <p key={name}><strong>{name}</strong>: {display(value)}</p>)}</details>}
        <section className={styles.review}><label htmlFor="bhq-correction-reason">Reason and verification details</label><textarea id="bhq-correction-reason" aria-label={`${label} correction reason`} maxLength={1000} value={reason} disabled={busy} onChange={event => { setReason(event.target.value); invalidate(); }} />
          <button type="submit" disabled={busy || !dirty || !reason.trim()}>{busy ? "Checking…" : `Preview ${label} changes and tasks`}</button>
          {!draftId && member && <CorrectionDraftReview memberId={member.household_member_id} householdId={member.household_id} drafts={affectedDrafts} reviews={draftWithdrawals} onReviewsChange={reviewDrafts} disabled={busy} />}
          {preview && <div aria-label={`${label} correction impact preview`}><h3>Review before saving</h3>{preview.changes.map(change => <p key={change.field}><strong>{change.label}</strong>: {previewValue(change.field, change.old_value)} → {previewValue(change.field, change.new_value)}</p>)}
            <p>{draftId ? "No tasks are generated by a draft correction." : <>{preview.tasks_to_create.length} tasks to create · {preview.tasks_to_withdraw.length} unfinished tasks to withdraw</>}</p>
            {preview.tasks_to_create.map((task, index) => <p key={`create-${index}`}>Create {formName(task.form_code)} · {task.target_date}</p>)}
            {preview.tasks_to_withdraw.map(task => <p key={task.task_id}>Withdraw {formName(task.form_code)} · {task.task_id}</p>)}
            {preview.warnings.map((warning, index) => <p key={index} className={styles.warning}>{warning}</p>)}
            {preview.can_apply && <><label className={styles.verify}><input type="checkbox" aria-label={`Verify ${label} corrections`} checked={verified} disabled={busy} onChange={event => setVerified(event.target.checked)} />I verified these corrections and reviewed their task impact.</label><button type="button" disabled={busy || !verified} onClick={save}>{busy ? "Saving…" : `Confirm ${label} corrections`}</button></>}
          </div>}
        </section>
      </form> : <button type="button" onClick={() => setRevision(value => value + 1)}>{draftId ? `Reload ${label} draft` : `Reload filled ${label}`}</button>}
      {error && <p role="alert" className={styles.warning}>{error}</p>}
    </div>
  </section></div>;
}
