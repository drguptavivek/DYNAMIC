import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import {
  formatHouseholdMemberStatus,
  formatHouseholdRelationship,
} from "../lib/householdMemberLabels";
import styles from "./HouseholdsPage.module.css";

interface Household {
  household_id: string;
  household_head_name?: string;
  contact_mobile?: string;
  cohort_status?: string;
  baseline_completed_date?: string;
  site_id?: number;
  locality_code?: string;
  structure_map_id?: string;
  household_number?: string;
  address?: string;
  household_characteristics?: {
    mapping_frame_comments?: string;
    mapping_frame_source?: string;
    mapping_frame_source_line?: number;
  };
  eligible_women_names?: string[];
  pregnancy_tracking_eligible_names?: string[];
}

interface HouseholdMember {
  household_member_id: string;
  member_number: number;
  name: string;
  sex: number;
  reported_age_years?: number;
  marital_status?: number;
  member_status: string;
  relationship_to_head?: number;
  woman_questionnaire_eligible?: boolean;
}

interface Task {
  task_id: string;
  task_type: string;
  protocol_visit_label?: string;
  status: string;
  target_date?: string;
}

interface Site { site_id: number; site_name: string; }
interface Locality { site_id: number; locality_code: string; locality_name: string; }
const COHORT_STATUSES = ["listed", "enrolled", "active", "empty_at_baseline", "refused", "not_found", "excluded", "closed"] as const;
const PER_PAGE = 50;

export default function HouseholdsPage() {
  const { user } = useAuth();
  const [sites, setSites] = useState<Site[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [mastersLoading, setMastersLoading] = useState(true);
  const [mastersError, setMastersError] = useState("");
  const [households, setHouseholds] = useState<Household[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [siteFilter, setSiteFilter] = useState("");
  const [localityFilter, setLocalityFilter] = useState("");
  const [cohortFilter, setCohortFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedHousehold, setSelectedHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [reopenHousehold, setReopenHousehold] = useState<Household | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenConfirmed, setReopenConfirmed] = useState(false);
  const [reopenPreview, setReopenPreview] = useState<{ preview_token: string; warnings: string[]; can_reopen: boolean; message: string; assigned_workers: number } | null>(null);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [reopenError, setReopenError] = useState("");
  const canReopen = !!user && ["central_admin", "site_data_manager", "site_research_scientist"].includes(user.role);

  useEffect(() => {
    let cancelled = false;
    setMastersLoading(true);
    setMastersError("");
    setSites([]);
    setLocalities([]);
    setSiteFilter("");
    setLocalityFilter("");
    setPage(1);
    const allSites = user && ["central_admin", "central_data_manager", "us_collaborator"].includes(user.role);
    Promise.all([api.get<Site[]>("/masters/sites"), api.get<Locality[]>("/masters/localities")])
      .then(([siteRows, localityRows]) => {
        if (cancelled) return;
        setSites(allSites ? siteRows : siteRows.filter(site => site.site_id === user?.site_id));
        setLocalities(allSites ? localityRows : localityRows.filter(locality => locality.site_id === user?.site_id));
        if (!allSites && user?.site_id) setSiteFilter(String(user.site_id));
      }).catch(err => {
        if (!cancelled) setMastersError(err instanceof Error ? err.message : "Failed to load site and locality filters");
      }).finally(() => { if (!cancelled) setMastersLoading(false); });
    return () => { cancelled = true; };
  }, [user?.user_id, user?.role, user?.site_id]);

  useEffect(() => {
    let cancelled = false;
    async function loadHouseholds() {
      setListLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({
          page: String(page),
          per_page: String(PER_PAGE),
        });
        if (siteFilter) params.set("site_id", siteFilter);
        if (localityFilter) params.set("locality_code", localityFilter);
        if (cohortFilter) params.set("cohort_status", cohortFilter);
        if (search.trim()) params.set("search", search.trim());

        const result = await api.getPage<Household[]>(`/households?${params.toString()}`);
        if (cancelled) return;
        setHouseholds(result.data);
        setTotal(result.meta.total);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load households");
        setHouseholds([]);
        setTotal(0);
      } finally {
        if (!cancelled) setListLoading(false);
      }
    }
    void loadHouseholds();
    return () => { cancelled = true; };
  }, [page, siteFilter, localityFilter, cohortFilter, search, user?.user_id, user?.role, user?.site_id, refreshVersion]);

  async function submitReopen(save: boolean) {
    if (!reopenHousehold) return;
    setReopenBusy(true); setReopenError("");
    try {
      const path = `/households/${encodeURIComponent(reopenHousehold.household_id)}/reopen-${save ? "apply" : "preview"}`;
      const body = { reason: reopenReason, ...(save ? { preview_token: reopenPreview?.preview_token, confirmed: reopenConfirmed } : {}) };
      if (save) { await api.post(path, body); setReopenHousehold(null); setRefreshVersion(value => value + 1); }
      else setReopenPreview(await api.post(path, body));
    } catch (err) { setReopenError(err instanceof Error ? err.message : "Could not reopen this household"); }
    finally { setReopenBusy(false); }
  }

  async function handleViewHousehold(household: Household) {
    setSelectedHousehold(household);
    setLoading(true);
    try {
      const householdId = encodeURIComponent(household.household_id);
      const [memberRows, taskRows] = await Promise.all([
        api.get<HouseholdMember[]>(`/households/${householdId}/members`),
        api.get<Task[]>(`/households/${householdId}/tasks`),
      ]);
      setMembers(memberRows);
      setTasks(taskRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load household detail");
      setMembers([]);
      setTasks([]);
    } finally {
      setLoading(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));

  return (
    <div className={styles.container}>
      <h1>Households</h1>
      {error && <div role="alert" className={styles.error}>{error}</div>}
      {mastersError && <div role="alert" className={styles.error}>{mastersError}</div>}

      <div className={styles.filters}>
        <input
          type="text"
          aria-label="Search households"
          placeholder="Search household ID or head name..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className={styles.searchInput}
        />
        <select
          aria-label="Study site"
          value={siteFilter}
          disabled={mastersLoading || !!mastersError}
          onChange={(e) => { setSiteFilter(e.target.value); setLocalityFilter(""); setPage(1); }}
          className={styles.filterSelect}
        >
          <option value="">All Sites</option>
          {sites.map(site => (
            <option key={site.site_id} value={site.site_id}>
              {site.site_name}
            </option>
          ))}
        </select>
        <select
          aria-label="Village or locality"
          value={localityFilter ? `${siteFilter}:${localityFilter}` : ""}
          disabled={mastersLoading || !!mastersError}
          onChange={(e) => {
            const [siteId, code] = e.target.value.split(":");
            if (code) setSiteFilter(siteId);
            setLocalityFilter(code || "");
            setPage(1);
          }}
          className={styles.filterSelect}
        >
          <option value="">All Localities</option>
          {localities.filter(locality => !siteFilter || String(locality.site_id) === siteFilter).map(locality => (
            <option key={`${locality.site_id}:${locality.locality_code}`} value={`${locality.site_id}:${locality.locality_code}`}>
              {locality.locality_code} - {locality.locality_name}{!siteFilter ? ` (${sites.find(site => site.site_id === locality.site_id)?.site_name || locality.site_id})` : ""}
            </option>
          ))}
        </select>
        <select
          aria-label="Household status"
          value={cohortFilter}
          onChange={(e) => { setCohortFilter(e.target.value); setPage(1); }}
          className={styles.filterSelect}
        >
          <option value="">All Statuses</option>
          {COHORT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </div>

      {listLoading ? (
        <div className={styles.empty}>Loading households...</div>
      ) : households.length === 0 ? (
        <div className={styles.empty}>No households found</div>
      ) : (
        <div className={styles.results}>
          <div className={styles.pagination}>
            <span>
              {`Showing ${(page - 1) * PER_PAGE + 1}-${Math.min(page * PER_PAGE, total)} of ${total}`}
            </span>
            <div className={styles.paginationActions}>
              <button
                className={styles.secondaryBtn}
                disabled={listLoading || page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>
              <span>{`Page ${page} of ${totalPages}`}</span>
              <button
                className={styles.secondaryBtn}
                disabled={listLoading || page >= totalPages}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              >
                Next
              </button>
            </div>
          </div>
          <div className={styles.tableContainer}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>HH ID (HH + Structure)</th>
                  <th>Head Name</th>
                  <th>Address</th>
                  <th>Eligible Women</th>
                  <th>Eligible for Pregnancy Status Tracking</th>
                  <th>View</th>
                </tr>
              </thead>
              <tbody>
                {households.map((household) => (
                  <tr key={household.household_id}>
                    <td>
                      <div className={styles.hhIdCell}>{household.household_id}</div>
                      <div className={styles.hhStructure}>
                        {`${household.structure_map_id || "—"}-${household.household_number || "—"}`}
                      </div>
                    </td>
                    <td>{household.household_head_name || "—"}</td>
                    <td>{household.address || "—"}</td>
                    <td>{formatEligibleWomen(household.eligible_women_names)}</td>
                    <td>{formatEligibleWomen(household.pregnancy_tracking_eligible_names)}</td>
                    <td>
                      <button
                        onClick={() => handleViewHousehold(household)}
                        className={styles.actionBtn}
                      >
                        View
                      </button>
                      {canReopen && household.cohort_status === "excluded" && <button className={styles.actionBtn} onClick={() => {
                        setReopenHousehold(household); setReopenReason(""); setReopenPreview(null); setReopenConfirmed(false); setReopenError("");
                      }}>Reopen BHQ</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reopenHousehold && <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="household-reopen-title">
        <div className={styles.modalContent}>
          <div className={styles.modalHeader}><h2 id="household-reopen-title">Reopen BHQ: {reopenHousehold.household_id}</h2></div>
          <div className={styles.modalBody}>
            <p>Use this only to correct an accidental household exclusion. The original forms and previous work will remain in the history.</p>
            <label htmlFor="household-reopen-reason">Reason and verification details</label>
            <textarea id="household-reopen-reason" maxLength={1000} value={reopenReason} disabled={reopenBusy} style={{ width: "100%", minHeight: 90 }} onChange={event => { setReopenReason(event.target.value); setReopenPreview(null); setReopenConfirmed(false); }} />
            {reopenError && <p role="alert" className={styles.error}>{reopenError}</p>}
            {reopenPreview && <div>
              <p>{reopenPreview.message}</p>
              <p>{reopenPreview.assigned_workers} existing worker allocation(s) will be preserved. An unassigned household can be allocated after reopening.</p>
              {reopenPreview.warnings.map(warning => <p key={warning} role="alert" className={styles.error}>{warning}</p>)}
              {reopenPreview.can_reopen && <label><input type="checkbox" checked={reopenConfirmed} disabled={reopenBusy} onChange={event => setReopenConfirmed(event.target.checked)} /> I verified this exclusion was a mistake and approve a new BHQ interview.</label>}
            </div>}
          </div>
          <div className={styles.modalFooter}>
            <button className={styles.secondaryBtn} disabled={reopenBusy} onClick={() => setReopenHousehold(null)}>Cancel</button>
            {reopenPreview?.can_reopen ? <button className={styles.actionBtn} disabled={reopenBusy || !reopenConfirmed} onClick={() => void submitReopen(true)}>Confirm reopen BHQ</button> : <button className={styles.actionBtn} disabled={reopenBusy || !reopenReason.trim()} onClick={() => void submitReopen(false)}>Preview reopening</button>}
          </div>
        </div>
      </div>}
      {selectedHousehold && (
        <HouseholdDetailModal
          household={selectedHousehold}
          members={members}
          tasks={tasks}
          loading={loading}
          onClose={() => setSelectedHousehold(null)}
        />
      )}
    </div>
  );
}

function HouseholdDetailModal({
  household,
  members,
  tasks,
  loading,
  onClose,
}: {
  household: Household;
  members: HouseholdMember[];
  tasks: Task[];
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <div className={styles.modal}>
      <div className={styles.modalContent}>
        <div className={styles.modalHeader}>
          <h2>Household: {household.household_id}</h2>
          <button onClick={onClose} className={styles.closeBtn}>
            ✕
          </button>
        </div>

        {loading ? (
          <div className={styles.modalBody}>
            <p>Loading...</p>
          </div>
        ) : (
          <div className={styles.modalBody}>
            <div className={styles.section}>
              <h3>Household Information</h3>
              <div className={styles.infoGrid}>
                <div className={styles.infoItem}>
                  <label>Head Name</label>
                  <span>{household.household_head_name || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Household ID</label>
                  <span>{household.household_id}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Site</label>
                  <span>{household.site_id || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Locality</label>
                  <span>{household.locality_code || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Structure Serial No</label>
                  <span>{household.structure_map_id || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Household Number</label>
                  <span>{household.household_number || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Address</label>
                  <span>{household.address || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Comments</label>
                  <span>{household.household_characteristics?.mapping_frame_comments || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Contact</label>
                  <span>{household.contact_mobile || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Cohort Status</label>
                  <span>{household.cohort_status?.replace(/_/g, " ") || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Baseline Date</label>
                  <span>{household.baseline_completed_date || "—"}</span>
                </div>
              </div>
            </div>

            <div className={styles.section}>
              <h3>Members ({members.length})</h3>
              {members.length === 0 ? (
                <p className={styles.empty}>No members found</p>
              ) : (
                <div className={styles.tableContainer}>
                  <table className={styles.miniTable}>
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Age / Sex / Marital</th>
                        <th>Relation to HOH</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((member) => (
                        <tr key={member.household_member_id || member.member_number}>
                          <td>
                            <div className={styles.hhIdCell}>{`${member.name || "—"} [ID: ${member.household_member_id}]`}</div>
                          </td>
                          <td>
                            {`${member.reported_age_years || "—"} years · ${formatSex(member.sex)} · ${formatMaritalStatus(member.marital_status)}`}
                          </td>
                          <td>{formatHouseholdRelationship(member.relationship_to_head, member.name, household.household_head_name)}</td>
                          <td>{formatHouseholdMemberStatus(member, household.household_head_name)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className={styles.section}>
              <h3>Tasks ({tasks.length})</h3>
              {tasks.length === 0 ? (
                <p className={styles.empty}>No tasks found</p>
              ) : (
                <div className={styles.tableContainer}>
                  <table className={styles.miniTable}>
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Visit Label</th>
                        <th>Status</th>
                        <th>Target Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tasks.map((task) => (
                        <tr key={task.task_id}>
                          <td>{task.task_type}</td>
                          <td>{task.protocol_visit_label || "—"}</td>
                          <td>{task.status}</td>
                          <td>{task.target_date || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        <div className={styles.modalFooter}>
          <button onClick={onClose} className={styles.secondaryBtn}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function formatSex(sex: number) {
  if (Number(sex) === 1) return "Male";
  if (Number(sex) === 2) return "Female";
  return "Other";
}

function formatMaritalStatus(status?: number) {
  if (Number(status) === 1) return "Married";
  if (Number(status) === 2) return "Unmarried";
  return "Marital status unknown";
}

function formatEligibleWomen(names?: string[]) {
  if (!names || names.length === 0) return "—";
  return names.join(", ");
}
