import { useEffect, useState } from "react";
import { api } from "../lib/api";
import styles from "./CorrectionDraftReview.module.css";

export type DraftWithdrawal = { draft_id: string; review_token: string };
export type AffectedDraft = { draft_id: string; form_code: string; task_id: string | null; user_id: string; updated_at: string };
type Answer = { name: string; title: string; value?: unknown };
type DraftReview = { draft_id: string; household_id: string; form_code: string; form_version: string; user_id: string; updated_at: string; review_token: string;
  preview: { name: string; title: string; questions: (Answer & { panelRows?: { index: number; questions: Answer[] }[] })[] }[]; additional_answers?: Record<string, unknown> };
const formName = (code: string) => code === "WQ" ? "BWQ" : code === "HHQ" ? "BHQ" : code;
const display = (value: unknown): string => value == null || value === "" ? "Not recorded" : Array.isArray(value) ? value.map(display).join("; ") : typeof value === "object" ? Object.entries(value).map(([key, item]) => `${key}: ${display(item)}`).join("; ") : String(value);

export default function CorrectionDraftReview({ memberId, householdId, drafts, reviews, onReviewsChange, disabled = false }: {
  memberId: string; householdId: string; drafts: AffectedDraft[]; reviews: DraftWithdrawal[]; onReviewsChange: (reviews: DraftWithdrawal[]) => void; disabled?: boolean;
}) {
  const [loaded, setLoaded] = useState<Record<string, DraftReview>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<string[]>([]);
  useEffect(() => { setLoaded({}); setErrors({}); setLoading([]); }, [memberId, householdId]);
  async function open(draft: AffectedDraft) {
    if (disabled || loading.includes(draft.draft_id)) return;
    onReviewsChange(reviews.filter(item => item.draft_id !== draft.draft_id));
    setLoading(current => [...current, draft.draft_id]);
    setLoaded(current => { const next = { ...current }; delete next[draft.draft_id]; return next; });
    setErrors(current => ({ ...current, [draft.draft_id]: "" }));
    try {
      const result = await api.get<DraftReview>(`/members/${encodeURIComponent(memberId)}/drafts/${encodeURIComponent(draft.draft_id)}/correction-review`);
      if (result.draft_id !== draft.draft_id || result.household_id !== householdId || result.form_code !== draft.form_code || !/^[a-f0-9]{64}$/.test(result.review_token)) throw new Error("The draft changed or does not match this correction. Preview the correction again.");
      setLoaded(current => ({ ...current, [draft.draft_id]: result }));
    } catch (error) { setErrors(current => ({ ...current, [draft.draft_id]: error instanceof Error ? error.message : "Could not load this draft." })); }
    finally { setLoading(current => current.filter(id => id !== draft.draft_id)); }
  }
  if (!drafts.length) return null;
  return <section className={styles.review} aria-label="Drafts affected by this correction">
    <h3>Review saved drafts before withdrawing tasks</h3>
    <p>Open each draft and check its recorded answers. Confirm withdrawal only if this work was started by mistake. The draft will be preserved for audit, and its task will leave the worker's active worklist after sync. Nothing is withdrawn until you preview again and confirm the correction.</p>
    {drafts.map(draft => {
      const data = loaded[draft.draft_id], pending = loading.includes(draft.draft_id);
      return <section key={draft.draft_id} className={styles.draft}>
        <h4>{formName(draft.form_code)} draft · {draft.draft_id}</h4>
        <p>Worker: {draft.user_id} · Last saved: {new Date(draft.updated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>
        <button type="button" disabled={disabled || pending} aria-expanded={!!data} aria-controls={`draft-review-${draft.draft_id}`} onClick={() => open(draft)}>{pending ? "Loading draft…" : data ? "Reload draft" : "Review draft"}</button>
        {errors[draft.draft_id] && <p role="alert">{errors[draft.draft_id]}</p>}
        {data && <div id={`draft-review-${draft.draft_id}`}>
          <p>Household {data.household_id} · Version {data.form_version} · Read only</p>
          <div className={styles.answers} tabIndex={0} aria-label={`${formName(draft.form_code)} saved draft answers`}>
            {data.preview.map(section => <section key={section.name}><h4>{section.title || section.name}</h4>{section.questions.map(question => <div key={question.name} className={styles.answer}>
              <strong>{question.title || question.name}</strong><p>{display(question.value)}</p>
              {question.panelRows?.map(row => <div key={row.index}><h5>Entry {row.index + 1}</h5>{row.questions.map(answer => <p key={answer.name}><strong>{answer.title || answer.name}</strong>: {display(answer.value)}</p>)}</div>)}
            </div>)}</section>)}
            {!!Object.keys(data.additional_answers || {}).length && <section><h4>Additional recorded answers</h4>{Object.entries(data.additional_answers || {}).map(([name, value]) => <p key={name}><strong>{name}</strong>: {display(value)}</p>)}</section>}
          </div>
          <label className={styles.confirm}><input type="checkbox" disabled={disabled} aria-label={`Confirm withdrawal of ${formName(draft.form_code)} draft ${draft.draft_id}`} checked={reviews.some(item => item.draft_id === draft.draft_id && item.review_token === data.review_token)} onChange={event => onReviewsChange([...reviews.filter(item => item.draft_id !== draft.draft_id), ...(event.target.checked ? [{ draft_id: draft.draft_id, review_token: data.review_token }] : [])])} />I reviewed this draft and confirm its withdrawal with this correction.</label>
        </div>}
      </section>;
    })}
    <p>After reviewing the drafts, preview the correction again.</p>
  </section>;
}
