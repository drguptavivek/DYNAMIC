import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import styles from "./MastersPage.module.css";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_ROLES = ["central_admin", "site_data_manager", "site_research_scientist"];

interface Site {
  site_id: number;
  site_name: string;
}

interface HdssUploadResult {
  imported: number;
  site_id: number;
}

export default function HdssRegistryUploadTab({ sites }: { sites: Site[] }) {
  const { user } = useAuth();
  if (!user || !UPLOAD_ROLES.includes(user.role)) return null;
  return <HdssUploadForm key={`${user.user_id}:${user.role}:${user.site_id}`} sites={sites} ownSite={user.role === "central_admin" ? null : user.site_id ?? 0} />;
}

function HdssUploadForm({ sites, ownSite }: { sites: Site[]; ownSite: number | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const uploadingRef = useRef(false);
  const [selectedSite, setSelectedSite] = useState("");
  const [snapshotDate, setSnapshotDate] = useState("2026-10-14");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const siteId = ownSite ?? Number(selectedSite);
  const selected = sites.find((site) => site.site_id === siteId);
  const currentSiteRef = useRef<number | undefined>(selected?.site_id);
  currentSiteRef.current = selected?.site_id;

  useEffect(() => () => { requestRef.current++; }, []);

  function resetFile() {
    requestRef.current++;
    setFile(null);
    setError("");
    setSuccess("");
    if (inputRef.current) inputRef.current.value = "";
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setError("");
    setSuccess("");
    if (chosen && !chosen.name.toLowerCase().endsWith(".csv")) {
      setFile(null);
      setError("Choose a CSV file.");
      return;
    }
    if (chosen && chosen.size > MAX_UPLOAD_BYTES) {
      setFile(null);
      setError("The CSV file must be 25 MB or smaller.");
      return;
    }
    setFile(chosen);
  }

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !selected || uploadingRef.current) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate) || Number.isNaN(Date.parse(snapshotDate)) || new Date(snapshotDate).toISOString().slice(0, 10) !== snapshotDate) {
      setError("Choose a valid source snapshot date.");
      return;
    }
    const request = ++requestRef.current;
    uploadingRef.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("site_id", String(siteId));
      formData.append("source_age_as_of", snapshotDate);
      const result = await api.upload<HdssUploadResult>("/masters/blb-registry/upload", formData);
      if (request !== requestRef.current || currentSiteRef.current !== siteId) return;
      if (result.site_id !== siteId) throw new Error("The upload result did not match the selected site. Please refresh before retrying.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setSuccess(`Imported ${result.imported} people for ${selected.site_name}.`);
    } catch (err) {
      if (request === requestRef.current && currentSiteRef.current === siteId) setError(err instanceof Error && err.message ? err.message : "Upload failed. Please try again.");
    } finally {
      if (request === requestRef.current) {
        uploadingRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <section>
      <div className={styles.tabHeader}>
        <div>
          <h2>HDSS registry</h2>
          <p className={styles.uploadHelp}>
            Upload the HDSS CSV for the selected site. Re-imports update matching <code>hdss_unique_id</code> values within that site, without removing people absent from the file.
          </p>
        </div>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}
      {success && <div className={styles.success} role="status">{success}</div>}

      <form className={styles.uploadForm} onSubmit={handleUpload}>
        <div className={styles.formGroupInline}>
          <label htmlFor="hdss-registry-site">Study site</label>
          <select id="hdss-registry-site" value={siteId || ""} disabled={busy || ownSite !== null} required onChange={(event) => { resetFile(); setSelectedSite(event.target.value); }}>
            <option value="">Select site</option>
            {sites.filter((site) => ownSite === null || site.site_id === ownSite).map((site) => <option key={site.site_id} value={site.site_id}>{site.site_id} - {site.site_name}</option>)}
          </select>
        </div>
        <label className={styles.fileLabel} htmlFor="hdss-registry-date">
          Source snapshot date (age as of)
          <input id="hdss-registry-date" type="date" value={snapshotDate} disabled={busy} required onChange={(event) => { setSnapshotDate(event.target.value); setError(""); setSuccess(""); }} />
        </label>
        <label className={styles.fileLabel} htmlFor="hdss-registry-file">
          HDSS registry CSV
          <input ref={inputRef} id="hdss-registry-file" type="file" accept=".csv,text/csv" onChange={handleFileChange} disabled={busy || !selected} />
        </label>
        <button type="submit" className={styles.primaryBtn} disabled={!file || !selected || !snapshotDate || busy}>
          {busy ? "Uploading…" : "Upload CSV"}
        </button>
      </form>

      <p className={styles.uploadHelp}>
        Use the same HDSS CSV columns for every site. Village codes must belong to the selected site. Scientists and site data managers may upload only their active allotted villages in their own site.
        Field users receive only their assigned site and villages through Sync Now.
      </p>
      {!selected && ownSite !== null && <p className={styles.uploadHelp}>A valid study site must be allotted to your account before uploading.</p>}
    </section>
  );
}
