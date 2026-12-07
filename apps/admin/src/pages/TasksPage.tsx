import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";

interface Site { site_id: number; site_code: string; site_name: string }
interface Locality { site_id: number; locality_code: string; locality_name: string }
import styles from "./TasksPage.module.css";

interface Task {
  task_id: string;
  household_id?: string;
  form_code?: string;
  subject_id: string;
  task_type: string;
  protocol_visit_label?: string;
  target_date?: string;
  deadline?: string;
  deadline_date?: string;
  status: string;
  failed_attempts?: number;
  failed_attempt_count?: number;
  sequence_number?: number;
}

interface TaskAttempt {
  attempt_number: number;
  status: "completed" | "failed";
  completed_at?: string;
  failed_reason?: string;
}

const TASK_TYPES = ["HHQ", "WQ", "HRF", "PEF", "UF", "PFF", "POF", "BAF", "SBF", "NFF", "CDF", "PSF"];
const formLabel = (code: string) => code === "HHQ" ? "BHQ" : code === "WQ" ? "BWQ" : code;
const STATUSES = ["planned", "due", "urgent", "in_progress", "overdue", "completed", "completed_on_time", "completed_late", "missed", "cancelled", "superseded", "closed", "closed_final_reason", "disabled"] as const;
const PER_PAGE = 50;

export default function TasksPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState("");
  const [mastersLoading, setMastersLoading] = useState(true);
  const [mastersError, setMastersError] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [siteFilter, setSiteFilter] = useState("");
  const [localityFilter, setLocalityFilter] = useState("");
  const [taskTypeFilter, setTaskTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [attempts, setAttempts] = useState<TaskAttempt[]>([]);
  const [loading, setLoading] = useState(false);
  const [sites, setSites] = useState<Site[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);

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
    setListLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
    if (taskTypeFilter) params.set("form_code", taskTypeFilter);
    if (siteFilter) params.set("site_id", siteFilter);
    if (localityFilter) params.set("locality_code", localityFilter);
    if (statusFilter.length) params.set("status", statusFilter.join(","));
    if (overdueOnly) params.set("overdue", "true");
    api.getPage<Task[]>(`/tasks?${params.toString()}`)
      .then(result => { if (!cancelled) { setTasks(result.data); setTotal(result.meta.total); } })
      .catch(err => {
        if (cancelled) return;
        setTasks([]);
        setTotal(0);
        setError(err instanceof Error ? err.message : "Failed to load tasks");
      }).finally(() => { if (!cancelled) setListLoading(false); });
    return () => { cancelled = true; };
  }, [page, siteFilter, localityFilter, taskTypeFilter, statusFilter, overdueOnly, user?.user_id, user?.role, user?.site_id]);

  async function handleViewTask(task: Task) {
    setSelectedTask(task);
    setLoading(true);
    try {
      const attemptsResult = await api.get<TaskAttempt[]>(`/tasks/${encodeURIComponent(task.task_id)}/attempts`);
      setAttempts(attemptsResult);
    } finally {
      setLoading(false);
    }
  }

  function toggleStatusFilter(status: string) {
    setPage(1);
    setStatusFilter((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status],
    );
  }

  const getStatusBadgeClass = (status: string) => {
    return `${styles.badge} ${styles[`status_${status}`]}`;
  };

  return (
    <div className={styles.container}>
      <h1>Tasks</h1>
      {error && <div role="alert" className={styles.error}>{error}</div>}
      {mastersError && <div role="alert" className={styles.error}>{mastersError}</div>}

      <div className={styles.filters}>
        <select
          aria-label="Study site"
          value={siteFilter}
          disabled={mastersLoading || !!mastersError}
          onChange={(e) => { setSiteFilter(e.target.value); setLocalityFilter(""); setPage(1); }}
          className={styles.filterSelect}
        >
          <option value="">All Sites</option>
          {sites.map((site) => <option key={site.site_id} value={site.site_id}>{site.site_name}</option>)}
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
          {localities.filter((locality) => !siteFilter || String(locality.site_id) === siteFilter).map((locality) => (
            <option key={`${locality.site_id}-${locality.locality_code}`} value={`${locality.site_id}:${locality.locality_code}`}>{locality.locality_code} - {locality.locality_name}{!siteFilter ? ` (${sites.find(site => site.site_id === locality.site_id)?.site_name || locality.site_id})` : ""}</option>
          ))}
        </select>

        <select
          aria-label="Form type"
          value={taskTypeFilter}
          onChange={(e) => { setTaskTypeFilter(e.target.value); setPage(1); }}
          className={styles.filterSelect}
        >
          <option value="">All Form Types</option>
          {TASK_TYPES.map((type) => (
            <option key={type} value={type}>
              {formLabel(type)}
            </option>
          ))}
        </select>

        <div className={styles.statusFilter}>
          <label>Status:</label>
          {STATUSES.map((status) => (
            <label key={status} className={styles.checkboxLabel}>
              <input
                type="checkbox"
                aria-label={`Status ${status}`}
                checked={statusFilter.includes(status)}
                onChange={() => toggleStatusFilter(status)}
              />
              {status.replace(/_/g, " ")}
            </label>
          ))}
        </div>

        <label className={styles.checkboxLabel}>
          <input
            type="checkbox"
            aria-label="Overdue only"
            checked={overdueOnly}
            onChange={(e) => { setOverdueOnly(e.target.checked); setPage(1); }}
          />
          Overdue Only
        </label>
      </div>

      <div className={styles.pagination}>
        <span>{listLoading ? "Loading tasks..." : error ? "Count unavailable" : `${total} tasks`}</span>
        <div className={styles.paginationActions}>
          <button className={styles.secondaryBtn} disabled={listLoading || !!error || page <= 1} onClick={() => setPage(current => Math.max(1, current - 1))}>Previous</button>
          <span>Page {page} of {Math.max(1, Math.ceil(total / PER_PAGE))}</span>
          <button className={styles.secondaryBtn} disabled={listLoading || !!error || page >= Math.ceil(total / PER_PAGE)} onClick={() => setPage(current => current + 1)}>Next</button>
        </div>
      </div>
      {listLoading ? (
        <div className={styles.empty}>Loading tasks...</div>
      ) : error ? (
        <div className={styles.empty}>Unable to load tasks. Change a filter or reload to try again.</div>
      ) : tasks.length === 0 ? (
        <div className={styles.empty}>No tasks found</div>
      ) : (
        <div className={styles.tableContainer}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Household / Form ID</th>
                <th>Type</th>
                <th>Visit Label</th>
                <th>Target Date</th>
                <th>Deadline</th>
                <th>Status</th>
                <th>Visit Number</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.task_id}>
                  <td>{task.household_id || task.subject_id} / {formLabel(task.form_code || task.task_type)}</td>
                  <td>{formLabel(task.form_code || task.task_type)}</td>
                  <td>{task.protocol_visit_label || "—"}</td>
                  <td>{task.target_date || "—"}</td>
                  <td>{task.deadline_date || task.deadline || "—"}</td>
                  <td>
                    <span className={getStatusBadgeClass(task.status)}>
                      {task.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>{task.sequence_number ?? (task.protocol_visit_label?.match(/R(\d+)$/)?.[1] || (task.protocol_visit_label === "baseline" ? "1" : "-"))}</td>
                  <td>
                    <button onClick={() => handleViewTask(task)} className={styles.actionBtn}>
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          attempts={attempts}
          loading={loading}
          onClose={() => setSelectedTask(null)}
        />
      )}
    </div>
  );
}

function TaskDetailModal({
  task,
  attempts,
  loading,
  onClose,
}: {
  task: Task;
  attempts: TaskAttempt[];
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <div className={styles.modal}>
      <div className={styles.modalContent}>
        <div className={styles.modalHeader}>
          <h2>Task: {task.task_id}</h2>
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
              <h3>Task Information</h3>
              <div className={styles.infoGrid}>
                <div className={styles.infoItem}>
                  <label>Task ID</label>
                  <span>{task.task_id}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Subject ID</label>
                  <span>{task.subject_id}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Type</label>
                  <span>{task.task_type}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Status</label>
                  <span>{task.status}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Protocol Visit Label</label>
                  <span>{task.protocol_visit_label || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Target Date</label>
                  <span>{task.target_date || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Deadline</label>
                  <span>{task.deadline || "—"}</span>
                </div>
                <div className={styles.infoItem}>
                  <label>Visit Number</label>
                  <span>{task.sequence_number ?? (task.protocol_visit_label?.match(/R(\d+)$/)?.[1] || (task.protocol_visit_label === "baseline" ? "1" : "-"))}</span>
                </div>
              </div>
            </div>

            <div className={styles.section}>
              <h3>Attempts ({attempts.length})</h3>
              {attempts.length === 0 ? (
                <p className={styles.empty}>No attempts recorded</p>
              ) : (
                <div className={styles.tableContainer}>
                  <table className={styles.miniTable}>
                    <thead>
                      <tr>
                        <th>Attempt</th>
                        <th>Status</th>
                        <th>Completed At</th>
                        <th>Failed Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {attempts.map((attempt) => (
                        <tr key={attempt.attempt_number}>
                          <td>{attempt.attempt_number}</td>
                          <td>{attempt.status}</td>
                          <td>{attempt.completed_at || "—"}</td>
                          <td>{attempt.failed_reason || "—"}</td>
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
