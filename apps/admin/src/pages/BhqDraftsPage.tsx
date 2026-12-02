import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth-context";
import { api } from "../lib/api";
import BhqFormCorrection from "../components/BhqFormCorrection";
import styles from "./BhqDraftsPage.module.css";

type Row = { draft_id: string; household_id: string; household_head_name: string | null; user_id: string; username: string; display_name: string | null; site_id: number; site_name: string; locality_code: string; locality_name: string; updated_at: string };
type Result = { rows: Row[]; total: number; page: number; page_size: number; sites: { site_id: number; site_name: string }[]; villages: { site_id: number; locality_code: string; locality_name: string }[]; users: { user_id: string; username: string; display_name: string | null }[] };
const emptyFilters = { site_id: "", locality_code: "", user_id: "", search: "" };
const time = (value: string) => { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not recorded"; };

export default function BhqDraftsPage() {
  const { user } = useAuth();
  return ["central_admin", "site_data_manager", "site_research_scientist"].includes(user?.role || "")
    ? <Drafts key={`${user?.user_id}:${user?.role}:${user?.site_id}`} /> : <Navigate to="/dashboard" replace />;
}

function Drafts() {
  const { user } = useAuth();
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError("");
    const query = new URLSearchParams({ page: String(page), page_size: "50" });
    for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key, value.trim());
    api.get<Result>(`/bhq-drafts?${query}`).then(data => {
      if (cancelled) return;
      const lastPage = Math.max(1, Math.ceil(data.total / data.page_size));
      if (page > lastPage) { setPage(lastPage); return; }
      setResult(data);
    }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load BHQ drafts."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filters, page, revision]);

  function filter(key: keyof typeof filters, value: string) {
    setFilters(current => ({ ...current, [key]: value, ...(key === "site_id" ? { locality_code: "", user_id: "" } : {}) }));
    setPage(1); setMessage("");
  }
  const villages = result?.villages.filter(village => !filters.site_id || String(village.site_id) === filters.site_id) || [];
  const pages = Math.max(1, Math.ceil((result?.total || 0) / (result?.page_size || 50)));
  return <div className={styles.page}>
    <header><div><h1>BHQ drafts</h1><p>Correct verified mistakes in server-backed drafts. Device-only drafts appear after the worker syncs.</p></div><button type="button" disabled={loading || busy} onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    <div className={styles.filters}>
      <label>Site<select aria-label="Draft site" value={filters.site_id} disabled={busy} onChange={event => filter("site_id", event.target.value)}><option value="">{user?.role === "central_admin" ? "All sites" : "All assigned sites"}</option>{result?.sites.map(site => <option key={site.site_id} value={site.site_id}>{site.site_name}</option>)}</select></label>
      <label>Village<select aria-label="Draft village" value={filters.locality_code} disabled={busy} onChange={event => filter("locality_code", event.target.value)}><option value="">All assigned villages</option>{villages.map(village => <option key={`${village.site_id}:${village.locality_code}`} value={village.locality_code}>{village.locality_name} ({village.locality_code})</option>)}</select></label>
      <label>Field worker<select aria-label="Draft field worker" value={filters.user_id} disabled={busy} onChange={event => filter("user_id", event.target.value)}><option value="">All users</option>{result?.users.map(worker => <option key={worker.user_id} value={worker.user_id}>{worker.display_name || worker.username}{worker.display_name && worker.display_name !== worker.username ? ` (${worker.username})` : ""}</option>)}</select></label>
      <label>Search<input aria-label="Search BHQ drafts" placeholder="Household, head or worker" value={filters.search} disabled={busy} onChange={event => filter("search", event.target.value)} /></label>
      <button type="button" disabled={busy} onClick={() => { setFilters(emptyFilters); setPage(1); }}>Clear filters</button>
    </div>
    <p className={styles.notice}>Corrections keep the saved section and unrelated answers. They do not submit the BHQ or generate tasks. Ask the worker to sync before continuing.</p>
    {message && <p role="status" className={styles.success}>{message}</p>}
    <div className={styles.tableScroll}>
      {loading ? <p role="status">Loading BHQ drafts...</p> : error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision(value => value + 1)}>Retry</button></div> : result?.rows.length ? <table><thead><tr><th>Household ID</th><th>Head name</th><th>Field worker</th><th>Site</th><th>Village</th><th>Last saved (IST)</th><th>Correction</th></tr></thead><tbody>{result.rows.map(row => <tr key={row.draft_id}><td>{row.household_id}</td><td>{row.household_head_name || "Not recorded"}</td><td>{row.display_name || row.username}{row.display_name && row.display_name !== row.username && <small>{row.username}</small>}</td><td>{row.site_name}</td><td>{row.locality_name} ({row.locality_code})</td><td>{time(row.updated_at)}</td><td><button type="button" disabled={busy} aria-label={`Edit BHQ draft ${row.household_id} by ${row.username}`} onClick={() => { setMessage(""); setSelected(row); }}>Edit draft</button></td></tr>)}</tbody></table> : <p role="status">No active server-backed BHQ drafts match these filters.</p>}
    </div>
    <footer><span>{error ? "Count unavailable" : loading ? "Loading..." : `${result?.total || 0} active drafts`} · Page {page} of {pages}</span><div><button type="button" disabled={loading || busy || !!error || page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" disabled={loading || busy || !!error || page >= pages} onClick={() => setPage(value => value + 1)}>Next</button></div></footer>
    {selected && <BhqFormCorrection draftId={selected.draft_id} householdId={selected.household_id} onBusyChange={setBusy} onClose={() => setSelected(null)} onSaved={value => { setMessage(value); setSelected(null); setRevision(current => current + 1); }} />}
  </div>;
}
