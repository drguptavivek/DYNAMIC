import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import styles from "./UfManagerPage.module.css";

type Upload = { attachment_id: string; display_name: string; report_sequence: number; image_sequence: number; ultrasound_date: string | null };
type Row = { form_response_id: string; form_code: string; household_id: string; head_name: string | null; individual_id: string; woman_name: string; site_id: number; site_name: string; locality_code: string; address: string | null; marked_attachment_id: string | null; marked_at: string | null; images: Upload[] };
type Result = { rows: Row[]; page: number; total: number; total_pages: number };
type ImageState = { url?: string; error?: string };

export default function UfManagerPage() {
  const { user } = useAuth();
  return user?.role === "site_research_scientist"
    ? <Manager key={`${user.user_id}:${user.site_id}`} /> : <Navigate to="/dashboard" replace />;
}

function Manager() {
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
  const [viewer, setViewer] = useState<{ url: string; name: string; zoom: number | null } | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const savingRef = useRef(false);
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    setViewer(null); setLoading(true); setError(""); setResult(null);
    api.get<Result>(`/uf-manager?tab=${tab}&page=${page}&page_size=20`).then(data => {
      if (id !== requestId.current) return;
      if (data.rows.length === 0 && page > 1 && data.total_pages < page) {
        setPage(Math.max(1, data.total_pages)); return;
      }
      setResult(data);
    }).catch(reason => {
      if (id === requestId.current) setError(reason instanceof Error ? reason.message : "Could not load ultrasound forms.");
    }).finally(() => { if (id === requestId.current) setLoading(false); });
    return () => { requestId.current++; };
  }, [tab, page, revision]);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    setImages({});
    for (const upload of result?.rows.flatMap(row => row.images) || []) {
      api.download(`/uf-manager/attachments/${encodeURIComponent(upload.attachment_id)}`).then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob); urls.push(url);
        setImages(current => ({ ...current, [upload.attachment_id]: { url } }));
      }).catch(reason => {
        if (!cancelled) setImages(current => ({ ...current, [upload.attachment_id]: { error: reason instanceof Error ? reason.message : "Could not load image." } }));
      });
    }
    return () => { cancelled = true; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [result, imageRevision]);

  const viewerUrl = viewer?.url;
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
    if (savingRef.current || tab !== "pending" || !window.confirm(`Are you sure this is the Dating ultrasound image of ${row.woman_name}?`)) return;
    savingRef.current = true; setSaving(true); setError(""); setMessage("");
    const id = requestId.current;
    try {
      await api.post(`/uf-manager/${encodeURIComponent(row.form_response_id)}/mark`, { attachment_id: upload.attachment_id });
      if (id !== requestId.current) return;
      setMessage(`${row.woman_name}'s ultrasound form moved to UF marked.`);
      setRevision(value => value + 1);
    } catch (reason) {
      if (id === requestId.current) setError(reason instanceof Error ? reason.message : "Could not mark this image. Please retry.");
    } finally { savingRef.current = false; setSaving(false); }
  }

  return <div className={styles.page}>
    <header className={styles.header}><div><h1>UF manager</h1><p>Review uploaded PEF and PFF ultrasound images and identify the dating image.</p></div><button type="button" disabled={loading || saving} onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    <div className={styles.tabs} role="tablist" aria-label="Ultrasound review status">
      {(["pending", "marked"] as const).map(value => <button key={value} type="button" role="tab" aria-selected={tab === value} disabled={saving} onClick={() => { setTab(value); setPage(1); setMessage(""); }}>{value === "pending" ? "UF manager" : "UF marked"}</button>)}
    </div>
    {message && <p role="status" className={styles.notice}>{message}</p>}
    {error && <div role="alert" className={styles.error}>{error} {!result && <button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)}>Retry</button>}</div>}
    <div className={styles.tableScroll}>
      {loading ? <p role="status">Loading ultrasound forms...</p> : result?.rows.length === 0 ? <p role="status">{tab === "pending" ? "No ultrasound forms awaiting review." : "No dating ultrasound images marked yet."}</p> : result && <table className={styles.table}>
        <thead><tr>{["Household ID", "Head name", "Individual ID", "Woman name", "Site", "Village code", "Address", "Uploads"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.form_response_id}>
          <td>{row.household_id}<span className={styles.badge}>{row.form_code}</span></td><td>{row.head_name || "—"}</td><td>{row.individual_id}</td><td>{row.woman_name}</td><td>{row.site_name} ({row.site_id})</td><td>{row.locality_code}</td><td className={styles.address}>{row.address || "—"}</td>
          <td><div className={styles.uploads}>{row.images.map(upload => {
            const image = images[upload.attachment_id];
            const selected = row.marked_attachment_id === upload.attachment_id;
            return <figure key={upload.attachment_id} className={selected ? styles.markedImage : undefined}>
              <figcaption>{upload.display_name || `Report ${upload.report_sequence}, image ${upload.image_sequence}`}{upload.ultrasound_date && <span>{upload.ultrasound_date}</span>}</figcaption>
              {image?.error ? <p role="alert">{image.error}<button type="button" onClick={() => { setViewer(null); setImageRevision(value => value + 1); }}>Retry images</button></p> : image?.url ? <button type="button" className={styles.previewButton} aria-label={`Enlarge ${upload.display_name} for ${row.woman_name}`} onClick={() => setViewer({ url: image.url!, name: `${upload.display_name} for ${row.woman_name}`, zoom: null })}><img src={image.url} alt={`${upload.display_name} for ${row.woman_name}`} onError={() => { setViewer(null); setImages(current => ({ ...current, [upload.attachment_id]: { error: "This image could not be displayed." } })); }} /></button> : <p role="status" className={styles.imageLoading}>Loading image...</p>}
              <label className={styles.checkbox}><input type="checkbox" aria-label={`Dating ultrasound: ${upload.display_name} for ${row.woman_name}`} checked={selected} disabled={tab === "marked" || saving || !image?.url || !!image.error} onChange={event => { if (event.target.checked) void mark(row, upload); }} />{selected ? "Dating ultrasound image" : "Mark as dating ultrasound"}</label>
            </figure>;
          })}</div></td>
        </tr>)}</tbody>
      </table>}
    </div>
    <footer className={styles.pagination}><span>{result ? `${result.total} forms · Page ${page} of ${Math.max(1, result.total_pages)}` : ""}</span><button type="button" disabled={loading || saving || !result || page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" disabled={loading || saving || !result || page >= result.total_pages} onClick={() => setPage(value => value + 1)}>Next</button></footer>
    {viewer && <div ref={viewerRef} className={styles.viewer} role="dialog" aria-modal="true" aria-label="Ultrasound image viewer">
      <div className={styles.viewerToolbar}><strong>{viewer.name}</strong><div>
        <button type="button" disabled={viewer.zoom === 50} onClick={() => setViewer(current => current && ({ ...current, zoom: Math.max(50, (current.zoom ?? 100) - 25) }))}>Zoom out</button>
        <span aria-live="polite">{viewer.zoom === null ? "Fit" : `${viewer.zoom}%`}</span>
        <button type="button" disabled={viewer.zoom === 400} onClick={() => setViewer(current => current && ({ ...current, zoom: Math.min(400, (current.zoom ?? 100) + 25) }))}>Zoom in</button>
        <button type="button" onClick={() => setViewer(current => current && ({ ...current, zoom: null }))}>Fit to screen</button>
        <button ref={closeRef} type="button" onClick={() => setViewer(null)}>Close image</button>
      </div></div>
      <div className={styles.viewerCanvas} tabIndex={0} aria-label="Ultrasound image; scroll to inspect when zoomed"><div className={styles.viewerImageFrame} style={{ width: `${viewer.zoom ?? 100}%`, height: `${viewer.zoom ?? 100}%` }}><img src={viewer.url} alt={viewer.name} /></div></div>
    </div>}
  </div>;
}
