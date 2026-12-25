import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import BhqFormCorrection from "../components/BhqFormCorrection";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import styles from "./BhqDraftsPage.module.css";

type Submission = {
  form_response_id: string;
  form_code: string;
  household_id: string;
  household_member_id: string | null;
  member_name: string | null;
  submitted_at: string;
  site_id: number;
  locality_code: string;
  enrollment_date: string | null;
  visit_number?: number | null;
  pffs?: { form_response_id: string; visit_number: number | null; submitted_at: string }[];
};
const codes = ["HHQ", "WQ", "HRF", "PEF", "PFF", "UF", "PSF", "POF", "BAF", "SBF", "NFF", "CDF"];
const label = (code: string) => code === "HHQ" ? "BHQ" : code === "WQ" ? "BWQ" : code;
const perPage = 20;

export default function FilledFormsPage() {
  const { user } = useAuth();
  return user && ["central_admin", "site_data_manager", "site_research_scientist"].includes(user.role)
    ? <Submissions key={`${user.user_id}:${user.role}:${user.site_id}`} />
    : <Navigate to="/dashboard" replace />;
}

function Submissions() {
  const [form, setForm] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState<{ form: string; search: string; page: number } | null>(null);
  const page = applied?.page ?? 1;
  const [result, setResult] = useState<{ rows: Submission[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Submission | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => setApplied(previous => previous && { ...previous });
  function resetResults() {
    setApplied(null);
    setResult(null);
    setMessage("");
    setError("");
  }
  useEffect(() => {
    if (!applied) return;
    let cancelled = false;
    setResult(null);
    setError("");
    const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
    if (applied.form) query.set("form_code", applied.form);
    if (applied.search) query.set("search", applied.search);
    const timer = setTimeout(() => {
      cancelled = true;
      setError("The search took too long. Try again with an individual ID or household ID.");
    }, 30000);
    api.getPage<Submission[]>(`/corrections/filled-forms?${query}`).then(({ data, meta }) => {
      if (cancelled) return;
      const last = Math.max(1, Math.ceil(meta.total / perPage));
      if (page > last) setApplied({ ...applied, page: last });
      else setResult({ rows: data, total: meta.total });
    }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load filled forms.");
    }).finally(() => clearTimeout(timer));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [applied, page]);

  const pages = Math.max(1, Math.ceil((result?.total || 0) / perPage));
  return <div className={styles.page}>
    <header>
      <div><h1>Filled Forms Correction</h1><p>To correct an enrollment date, select PEF, enter the individual ID and click Search. Open the matching form and review the PFF schedule before saving.</p></div>
      <button disabled={busy || (!result && !error)} onClick={refresh}>Refresh</button>
    </header>
    <div className={`${styles.filters} ${styles.submissions}`}>
      <label>Form<select aria-label="Filled form type" value={form} disabled={busy} onChange={event => {
        setForm(event.target.value); resetResults();
      }}>
        <option value="">All forms</option>
        {codes.map(code => <option key={code} value={code}>{label(code)}{code === "PEF" ? " – Pregnancy enrollment" : ""}</option>)}
      </select></label>
      <label>Individual ID, household ID, member name, subject or response ID<input aria-label="Search filled forms" maxLength={200} value={search} disabled={busy} onChange={event => {
        setSearch(event.target.value); resetResults();
      }} /></label>
      <button className={styles.searchButton} disabled={busy || (!!applied && !result && !error)} onClick={() => {
        setMessage(""); setApplied({ form, search: search.trim(), page: 1 });
      }}>Search</button>
      <button disabled={busy} onClick={() => { setForm(""); setSearch(""); resetResults(); }}>Clear filters</button>
    </div>
    {message && <p role="status" className={styles.success}>{message}</p>}
    <div className={styles.tableScroll}>
      {!applied ? <p role="status">Click Search to list submitted forms matching the filters.</p>
        : error ? <div role="alert">{error} <button onClick={refresh}>Retry</button></div>
        : !result ? <p role="status">Loading filled forms…</p>
        : !result.rows.length ? <p role="status">No submitted forms match these filters.</p>
        : <table>
          <thead><tr><th>Form</th><th>Household ID</th><th>Member</th><th>Site / village code</th><th>Submitted (IST)</th><th>Enrollment date</th><th>Correction</th></tr></thead>
          <tbody>{result.rows.map(row => <tr key={row.form_response_id}>
            <td>{label(row.form_code)}<details><summary>Response ID</summary>{row.form_response_id}</details></td>
            <td>{row.household_id}</td>
            <td>{["HHQ", "HRF"].includes(row.form_code) ? "Household" : <>{row.member_name || "—"}<small>{row.household_member_id}</small></>}</td>
            <td>{row.site_id} / {row.locality_code}</td>
            <td>{new Date(row.submitted_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
            <td>{row.enrollment_date || "—"}</td>
            <td>{row.household_member_id
              ? <button disabled={busy} onClick={() => { setMessage(""); setSelected(row); }}>Edit {label(row.form_code)}{row.visit_number ? " " + row.visit_number : ""}</button>
              : "Member link requires review"}
              {row.pffs && <div><small>{row.pffs.length} PFF submitted</small>
                {row.pffs.map(visit => <button key={visit.form_response_id} disabled={busy}
                  title={new Date(visit.submitted_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                  onClick={() => { setMessage(""); setSelected({ ...row, ...visit, form_code: "PFF" }); }}>
                  Edit PFF {visit.visit_number ?? new Date(visit.submitted_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                </button>)}
              </div>}</td>
          </tr>)}</tbody>
        </table>}
    </div>
    {applied && result && <footer>
      <span>{result.total} submitted forms · Page {page} of {pages}</span>
      <div>
        <button disabled={busy || page <= 1} onClick={() => setApplied({ ...applied, page: page - 1 })}>Previous</button>
        <button disabled={busy || page >= pages} onClick={() => setApplied({ ...applied, page: page + 1 })}>Next</button>
      </div>
    </footer>}
    {selected?.household_member_id && <BhqFormCorrection key={selected.form_response_id}
      member={{ household_member_id: selected.household_member_id, household_id: selected.household_id, name: selected.member_name || undefined }}
      formCode={selected.form_code} responseId={selected.form_code === "HHQ" ? undefined : selected.form_response_id}
      expectedBhqResponseId={selected.form_code === "HHQ" ? selected.form_response_id : undefined}
      onBusyChange={setBusy} onClose={() => setSelected(null)}
      onSaved={value => { setMessage(value); setSelected(null); refresh(); }}
    />}
  </div>;
}
