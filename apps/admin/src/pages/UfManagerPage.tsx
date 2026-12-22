import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import styles from "./UfManagerPage.module.css";

type Upload = { attachment_id: string; display_name: string; report_sequence: number; image_sequence: number; ultrasound_date: string | null };
type Row = { form_response_id: string; form_code: string; household_id: string; head_name: string | null; individual_id: string; woman_name: string; site_id: number; site_name: string; locality_code: string; address: string | null; marked_attachment_id: string | null; marked_at: string | null; images: Upload[] };
type Result = { rows: Row[]; page: number; total: number; total_pages: number };
type ImageState = { url?: string; error?: string };
type Filters = { q: string; site_id: string; locality_code: string; form_code: string; period: "all" | "today" | "date" | "range"; date: string; date_from: string; date_to: string };
const EMPTY_FILTERS: Filters = { q: "", site_id: "", locality_code: "", form_code: "", period: "all", date: "", date_from: "", date_to: "" };
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const todayIst = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

export default function UfManagerPage({ kind = "ultrasound" }: { kind?: "ultrasound" | "anc" } = {}) {
  const { user } = useAuth();
  return user?.role === "central_admin" || user?.role === "site_research_scientist"
    ? <Manager kind={kind} key={`${user.user_id}:${user.role}:${user.site_id}:${kind}`} /> : <Navigate to="/dashboard" replace />;
}

function Manager({ kind }: { kind: "ultrasound" | "anc" }) {
  const { user } = useAuth();
  const centralAdmin = user?.role === "central_admin";
  const anc = kind === "anc";
  const apiBase = anc ? "/anc-images" : "/uf-manager";
  const imageKind = anc ? "ANC" : "Ultrasound";
  const [tab, setTab] = useState<"pending" | "marked">("pending");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [imageRevision, setImageRevision] = useState(0);
  const [images, setImages] = useState<Record<string, ImageState>>({});
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filterError, setFilterError] = useState("");
  const [localities, setLocalities] = useState<{ site_id: number; site_name: string; locality_code: string; locality_name: string }[]>([]);
  const [sites, setSites] = useState<{ site_id: number; site_name: string }[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [optionsRevision, setOptionsRevision] = useState(0);
  const [viewer, setViewer] = useState<{ url: string; name: string; zoom: number | null } | null>(null);
  const [handTool, setHandTool] = useState(true);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ canvas: HTMLDivElement; pointerId: number; x: number; y: number; left: number; top: number } | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const savingRef = useRef(false);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setOptionsLoading(true); setOptionsError("");
    api.get<{ sites: typeof sites; localities: typeof localities }>(`${apiBase}/options`).then(data => {
      if (!cancelled) { setLocalities(data.localities); setSites(data.sites || []); }
    }).catch(reason => {
      if (!cancelled) setOptionsError(reason instanceof Error ? reason.message : "Could not load village filters.");
    }).finally(() => { if (!cancelled) setOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [optionsRevision, apiBase]);

  useEffect(() => {
    const id = ++requestId.current;
    setViewer(null); setLoading(true); setError(""); setResult(null);
    const params = new URLSearchParams({ tab, page: String(page), page_size: "20" });
    if (anc) params.delete("tab");
    if (filters.q.trim()) params.set("q", filters.q.trim());
    if (centralAdmin && filters.site_id) params.set("site_id", filters.site_id);
    if (filters.locality_code) params.set("locality_code", filters.locality_code);
    if (filters.form_code) params.set("form_code", filters.form_code);
    if (filters.period === "today") params.set("date", todayIst());
    if (filters.period === "date") params.set("date", filters.date);
    if (filters.period === "range") { params.set("date_from", filters.date_from); params.set("date_to", filters.date_to); }
    api.get<Result>(`${apiBase}?${params}`).then(data => {
      if (id !== requestId.current) return;
      if (data.rows.length === 0 && page > 1 && data.total_pages < page) {
        setPage(Math.max(1, data.total_pages)); return;
      }
      setResult(data);
    }).catch(reason => {
      if (id === requestId.current) setError(reason instanceof Error ? reason.message : `Could not load ${imageKind.toLowerCase()} forms.`);
    }).finally(() => { if (id === requestId.current) setLoading(false); });
    return () => { requestId.current++; };
  }, [tab, page, revision, filters, apiBase, anc, imageKind, centralAdmin]);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    setImages({});
    for (const upload of result?.rows.flatMap(row => row.images) || []) {
      api.download(`${apiBase}/attachments/${encodeURIComponent(upload.attachment_id)}`).then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob); urls.push(url);
        setImages(current => ({ ...current, [upload.attachment_id]: { url } }));
      }).catch(reason => {
        if (!cancelled) setImages(current => ({ ...current, [upload.attachment_id]: { error: reason instanceof Error ? reason.message : "Could not load image." } }));
      });
    }
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [result, imageRevision, apiBase]);

  const viewerUrl = viewer?.url;
  const handActive = handTool && (viewer?.zoom ?? 100) > 100;
  function endDrag(pointerId?: number) {
    const drag = dragRef.current;
    if (!drag || pointerId !== undefined && pointerId !== drag.pointerId) return;
    dragRef.current = null; setDragging(false);
    if (drag.canvas.hasPointerCapture(drag.pointerId)) drag.canvas.releasePointerCapture(drag.pointerId);
  }
  useEffect(() => {
    endDrag(); setDragging(false);
    return () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag?.canvas.hasPointerCapture(drag.pointerId)) drag.canvas.releasePointerCapture(drag.pointerId);
    };
  }, [viewerUrl, viewer?.zoom, handTool]);
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    const canvas = event.currentTarget;
    if (!handActive || dragRef.current || !event.isPrimary || event.button !== 0 || canvas.scrollWidth <= canvas.clientWidth && canvas.scrollHeight <= canvas.clientHeight) return;
    const bounds = canvas.getBoundingClientRect();
    if (event.clientX - bounds.left >= canvas.clientWidth || event.clientY - bounds.top >= canvas.clientHeight) return;
    event.preventDefault(); canvas.focus(); canvas.setPointerCapture(event.pointerId);
    dragRef.current = { canvas, pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: canvas.scrollLeft, top: canvas.scrollTop };
    setDragging(true);
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    drag.canvas.scrollLeft = drag.left - (event.clientX - drag.x);
    drag.canvas.scrollTop = drag.top - (event.clientY - drag.y);
  }
  useEffect(() => {
    if (!viewerUrl) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); setViewer(null); }
      if (event.key !== "Tab") return;
      const controls = Array.from(viewerRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), [tabindex='0']") || []);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [viewerUrl]);

  async function mark(row: Row, upload: Upload) {
    if (anc || savingRef.current || tab !== "pending" || !window.confirm(`Are you sure this is the Dating ultrasound image of ${row.woman_name}?`)) return;
    savingRef.current = true; setSaving(true); setError(""); setMessage("");
    const id = requestId.current;
    try {
      await api.post(`${apiBase}/${encodeURIComponent(row.form_response_id)}/mark`, { attachment_id: upload.attachment_id });
      if (id !== requestId.current) return;
      setMessage(`${row.woman_name}'s ultrasound form moved to UF marked.`);
      setRevision(value => value + 1);
    } catch (reason) {
      if (id === requestId.current) setError(reason instanceof Error ? reason.message : "Could not mark this image. Please retry.");
    } finally { savingRef.current = false; setSaving(false); }
  }

  function changeFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilterError(""); setDraft(current => ({ ...current, [key]: value, ...(key === "site_id" ? { locality_code: "" } : {}) }));
  }
  function applyFilters() {
    if (draft.period === "date" && !validDate(draft.date)) { setFilterError("Choose a valid submission date. Current results still use the previous filters."); return; }
    if (draft.period === "range" && (!validDate(draft.date_from) || !validDate(draft.date_to) || draft.date_from > draft.date_to)) { setFilterError("Choose valid From and To dates, with From no later than To. Current results still use the previous filters."); return; }
    setFilterError(""); setMessage(""); setPage(1); setFilters({ ...draft });
  }

  const villageOptions = new Map<string, string[]>();
  for (const locality of localities) {
    if (centralAdmin && draft.site_id && String(locality.site_id) !== draft.site_id) continue;
    const labels = villageOptions.get(locality.locality_code) || [];
    labels.push(centralAdmin && !draft.site_id ? `${locality.site_name} - ${locality.locality_name}` : locality.locality_name);
    villageOptions.set(locality.locality_code, labels);
  }

  return <div className={styles.page}>
    <header className={styles.header}><div><h1>{anc ? "ANC images" : "UF manager"}</h1><p>{anc ? "View uploaded PEF and PFF ANC card images. This page is view only." : "Review uploaded PEF, PFF and UUF ultrasound images and identify the dating image."}</p></div><button type="button" disabled={loading || saving} onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    {!anc && <div className={styles.tabs} role="tablist" aria-label="Ultrasound review status">
      {(["pending", "marked"] as const).map(value => <button key={value} type="button" role="tab" aria-selected={tab === value} disabled={saving} onClick={() => { setTab(value); setPage(1); setMessage(""); }}>{value === "pending" ? "UF manager" : "UF marked"}</button>)}
    </div>}
    <section className={styles.filters} aria-label={`${imageKind} filters`}>
      <label className={styles.search}>Search<input aria-label={`Search ${imageKind.toLowerCase()} forms`} placeholder="Household, individual, head, woman or address" maxLength={150} value={draft.q} disabled={saving} onChange={event => changeFilter("q", event.target.value)} /></label>
      {centralAdmin && <label>Site<select aria-label="Site" value={draft.site_id} disabled={saving || optionsLoading || !!optionsError} onChange={event => changeFilter("site_id", event.target.value)}><option value="">All sites</option>{sites.map(site => <option key={site.site_id} value={String(site.site_id)}>{site.site_name} ({site.site_id})</option>)}</select></label>}
      <label>Village<select aria-label="Village" value={draft.locality_code} disabled={saving || optionsLoading || !!optionsError} onChange={event => changeFilter("locality_code", event.target.value)}><option value="">All villages</option>{[...villageOptions].map(([code, labels]) => <option key={code} value={code}>{code} - {labels.join(" / ")}</option>)}</select></label>
      <label>Source form<select aria-label="Source form" value={draft.form_code} disabled={saving} onChange={event => changeFilter("form_code", event.target.value)}><option value="">All forms</option><option value="PEF">PEF</option><option value="PFF">PFF</option>{!anc && <option value="UF">UUF</option>}</select></label>
      <label>Submission period (IST)<select aria-label="Submission period" value={draft.period} disabled={saving} onChange={event => changeFilter("period", event.target.value as Filters["period"])}><option value="all">All</option><option value="today">Today</option><option value="date">Date</option><option value="range">Range</option></select></label>
      {draft.period === "date" && <label>Submission date<input type="date" aria-label="Submission date" value={draft.date} disabled={saving} onChange={event => changeFilter("date", event.target.value)} /></label>}
      {draft.period === "range" && <><label>From<input type="date" aria-label="From date" value={draft.date_from} disabled={saving} onChange={event => changeFilter("date_from", event.target.value)} /></label><label>To<input type="date" aria-label="To date" value={draft.date_to} disabled={saving} onChange={event => changeFilter("date_to", event.target.value)} /></label></>}
      <div className={styles.filterActions}><button type="button" disabled={saving} onClick={applyFilters}>Apply filters</button><button type="button" disabled={saving} onClick={() => { setDraft(EMPTY_FILTERS); setFilters(EMPTY_FILTERS); setPage(1); setFilterError(""); setMessage(""); }}>Clear filters</button></div>
      {optionsLoading && <p role="status">Loading villages...</p>}
      {optionsError && <p role="alert">{optionsError} <button type="button" onClick={() => setOptionsRevision(value => value + 1)}>Retry villages</button></p>}
      {filterError ? <p role="alert">{filterError}</p> : JSON.stringify(draft) !== JSON.stringify(filters) && <p role="status">Filter changes are not applied yet. Select Apply filters to update the results.</p>}
    </section>
    {message && <p role="status" className={styles.notice}>{message}</p>}
    {error && <div role="alert" className={styles.error}>{error} {!result && <button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)}>Retry</button>}</div>}
    <div className={styles.tableScroll}>
      {loading ? <p role="status">Loading {imageKind.toLowerCase()} forms...</p> : result?.rows.length === 0 ? <p role="status">{anc ? "No uploaded ANC card images match these filters." : filters.q.trim() || filters.site_id || filters.locality_code || filters.form_code || filters.period !== "all" ? "No ultrasound forms match the selected filters." : tab === "pending" ? "No ultrasound forms awaiting review." : "No dating ultrasound images marked yet."}</p> : result && <table className={styles.table}>
        <thead><tr>{["Household ID", "Head name", "Individual ID", "Woman name", "Site", "Village code", "Address", "Uploads"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.form_response_id}>
          <td>{row.household_id}<span className={styles.badge}>{row.form_code === "UF" ? "UUF" : row.form_code}</span></td><td>{row.head_name || "—"}</td><td>{row.individual_id}</td><td>{row.woman_name}</td><td>{row.site_name} ({row.site_id})</td><td>{row.locality_code}</td><td className={styles.address}>{row.address || "—"}</td>
          <td><div className={styles.uploads}>{row.images.map(upload => {
            const image = images[upload.attachment_id];
            const selected = !anc && row.marked_attachment_id === upload.attachment_id;
            return <figure key={upload.attachment_id} className={selected ? styles.markedImage : undefined}>
              <figcaption>{upload.display_name || `Report ${upload.report_sequence}, image ${upload.image_sequence}`}{upload.ultrasound_date && <span>{upload.ultrasound_date}</span>}</figcaption>
              {image?.error ? <p role="alert">{image.error}<button type="button" onClick={() => { setViewer(null); setImageRevision(value => value + 1); }}>Retry images</button></p> : image?.url ? <button type="button" className={styles.previewButton} aria-label={`Enlarge ${upload.display_name} for ${row.woman_name}`} onClick={() => setViewer({ url: image.url!, name: `${upload.display_name} for ${row.woman_name}`, zoom: null })}><img src={image.url} alt={`${upload.display_name} for ${row.woman_name}`} onError={() => { setViewer(null); setImages(current => ({ ...current, [upload.attachment_id]: { error: "This image could not be displayed." } })); }} /></button> : <p role="status" className={styles.imageLoading}>Loading image...</p>}
              {!anc && <label className={styles.checkbox}><input type="checkbox" aria-label={`Dating ultrasound: ${upload.display_name} for ${row.woman_name}`} checked={selected} disabled={tab === "marked" || saving || !image?.url || !!image.error} onChange={event => { if (event.target.checked) void mark(row, upload); }} />{selected ? "Dating ultrasound image" : "Mark as dating ultrasound"}</label>}
            </figure>;
          })}</div></td>
        </tr>)}</tbody>
      </table>}
    </div>
    <footer className={styles.pagination}><span>{result ? `${result.total} forms · Page ${page} of ${Math.max(1, result.total_pages)}` : ""}</span><button type="button" disabled={loading || saving || !result || page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" disabled={loading || saving || !result || page >= result.total_pages} onClick={() => setPage(value => value + 1)}>Next</button></footer>
    {viewer && <div ref={viewerRef} className={styles.viewer} role="dialog" aria-modal="true" aria-label={`${imageKind} image viewer`}>
      <div className={styles.viewerToolbar}><strong>{viewer.name}</strong><div>
        <button type="button" disabled={viewer.zoom === 50} onClick={() => setViewer(current => current && ({ ...current, zoom: Math.max(50, (current.zoom ?? 100) - 25) }))}>Zoom out</button>
        <span aria-live="polite">{viewer.zoom === null ? "Fit" : `${viewer.zoom}%`}</span>
        <button type="button" disabled={viewer.zoom === 400} onClick={() => setViewer(current => current && ({ ...current, zoom: Math.min(400, (current.zoom ?? 100) + 25) }))}>Zoom in</button>
        <button type="button" onClick={() => setViewer(current => current && ({ ...current, zoom: null }))}>Fit to screen</button>
        <button type="button" aria-pressed={handTool} disabled={(viewer.zoom ?? 100) <= 100} onClick={() => setHandTool(value => !value)}>Hand tool</button>
        <button ref={closeRef} type="button" onClick={() => setViewer(null)}>Close image</button>
      </div></div>
      <div className={`${styles.viewerCanvas} ${handActive ? dragging ? styles.grabbing : styles.grab : ""}`} style={{ touchAction: handActive ? "none" : "auto" }} tabIndex={0} aria-label={`${imageKind} image; scroll or use the hand tool to inspect when zoomed`} onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={event => endDrag(event.pointerId)} onPointerCancel={event => endDrag(event.pointerId)} onLostPointerCapture={event => endDrag(event.pointerId)}><div className={styles.viewerImageFrame} style={{ width: `${viewer.zoom ?? 100}%`, height: `${viewer.zoom ?? 100}%` }}><img draggable={false} src={viewer.url} alt={viewer.name} /></div></div>
    </div>}
  </div>;
}
