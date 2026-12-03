const STORAGE_KEY = "dynamic_web_sqlite_v2";

function defaultState() {
  return {
    sync_meta: {},
    follow_up_tasks: [],
    task_attempts: [],
    form_responses: [],
    eligible_women: [],
    pregnancies: [],
    domain_events_outbox: [],
  };
}

function loadState() {
  if (typeof window === "undefined" || !window.localStorage) return defaultState();
  try {
    return { ...defaultState(), ...JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") };
  } catch {
    return defaultState();
  }
}

function saveState(state) {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function rowFromColumns(columns, values) {
  return Object.fromEntries(columns.map((column, index) => [column, values[index] ?? null]));
}

function sortBy(rows, field, direction = "ASC") {
  const multiplier = direction === "DESC" ? -1 : 1;
  return [...rows].sort((a, b) => String(a[field] || "").localeCompare(String(b[field] || "")) * multiplier);
}

class WebDatabase {
  constructor() {
    this.state = loadState();
  }

  persist() {
    saveState(this.state);
  }

  runSync(sql, params = []) {
    const normalized = sql.trim().replace(/\s+/g, " ");

    if (/^(CREATE|PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/i.test(normalized)) {
      return { changes: 0 };
    }

    if (/INSERT OR REPLACE INTO sync_meta/i.test(normalized)) {
      const [key, value] = params;
      this.state.sync_meta[key] = value;
      this.persist();
      return { changes: 1 };
    }

    if (/INSERT OR REPLACE INTO follow_up_tasks/i.test(normalized)) {
      const columns = normalized.match(/follow_up_tasks\s*\(([^)]+)\)/i)[1]
        .split(",").map((column) => column.trim());
      const row = rowFromColumns(columns, params);
      this.state.follow_up_tasks = [
        row,
        ...this.state.follow_up_tasks.filter(
          (task) =>
            task.id !== row.id &&
            !(task.task_key && row.task_key && task.task_key === row.task_key),
        ),
      ];
      this.persist();
      return { changes: 1 };
    }

    if (/INSERT OR REPLACE INTO eligible_women/i.test(normalized)) {
      const columns = [
        "woman_id",
        "household_member_id",
        "household_id",
        "site_id",
        "locality_code",
        "eligibility_start_date",
        "wq_status",
        "tracking_status",
        "current_eligibility_status",
        "eligibility_basis",
        "sync_status",
        "created_at",
        "updated_at",
      ];
      const row = rowFromColumns(columns, params);
      this.state.eligible_women = [
        row,
        ...this.state.eligible_women.filter((woman) => woman.woman_id !== row.woman_id),
      ];
      this.persist();
      return { changes: 1 };
    }

    if (/INSERT OR REPLACE INTO pregnancies/i.test(normalized)) {
      const columns = normalized.match(/pregnancies\s*\(([^)]+)\)/i)[1]
        .split(",").map((column) => column.trim());
      const row = rowFromColumns(columns, params);
      this.state.pregnancies = [row, ...this.state.pregnancies.filter(
        (pregnancy) => pregnancy.pregnancy_id !== row.pregnancy_id)];
      this.persist();
      return { changes: 1 };
    }

    if (/INSERT INTO form_responses/i.test(normalized)) {
      const columns = normalized.match(/form_responses\s*\(([^)]+)\)/i)?.[1]
        .split(",").map((column) => column.trim()) || (/household_id/i.test(normalized)
        ? [
            "id",
            "task_id",
            "form_code",
            "form_version",
            "household_id",
            "site_id",
            "locality_code",
            "subject_type",
            "subject_id",
            "answers_json",
            "submitted_at",
            "sync_status",
            "device_id",
            "created_at",
          ]
        : [
            "id",
            "task_id",
            "form_code",
            "form_version",
            "answers_json",
            "submitted_at",
            "sync_status",
            "device_id",
            "created_at",
          ]);
      const row = rowFromColumns(columns, params);
      if (/ON CONFLICT\(id\) DO UPDATE/i.test(normalized)) {
        const existing = this.state.form_responses.find((item) => item.id === row.id);
        const merged = { ...existing, ...row, task_key: existing?.task_key || row.task_key };
        this.state.form_responses = [merged, ...this.state.form_responses.filter((item) => item.id !== row.id)];
      } else {
        this.state.form_responses.push(row);
      }
      this.persist();
      return { changes: 1 };
    }

    if (/UPDATE form_responses SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL, server_response_status = NULL, updated_at = \? WHERE form_code = 'HHQ' AND sync_status = 'upload_error' AND sync_error = 'Generated task keys do not match server workflow'/i.test(normalized)) {
      let changes = 0;
      this.state.form_responses = this.state.form_responses.map((row) => {
        if (row.form_code !== "HHQ" || row.sync_status !== "upload_error" ||
            row.sync_error !== "Generated task keys do not match server workflow") return row;
        changes += 1;
        return { ...row, sync_status: "pending", sync_error: null, sync_error_at: null,
          server_response_status: null, updated_at: params[0] };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE form_responses SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL, server_response_status = NULL, updated_at = \? WHERE form_code = 'WQ' AND sync_status = 'upload_error' AND sync_error = 'BWQ is waiting for its household baseline to sync; sync the BHQ first and retry'/i.test(normalized)) {
      let changes = 0;
      this.state.form_responses = this.state.form_responses.map((row) => {
        if (row.form_code !== "WQ" || row.sync_status !== "upload_error" ||
            row.sync_error !== "BWQ is waiting for its household baseline to sync; sync the BHQ first and retry") return row;
        changes += 1;
        return { ...row, sync_status: "pending", sync_error: null, sync_error_at: null,
          server_response_status: null, updated_at: params[0] };
      });
      this.persist();
      return { changes };
    }

    if (/INSERT INTO task_attempts/i.test(normalized)) {
      const columns = ["id", "task_id", "attempt_number", "outcome", "notes", "attempted_at"];
      this.state.task_attempts.push(rowFromColumns(columns, params));
      this.persist();
      return { changes: 1 };
    }

    if (/INSERT INTO domain_events_outbox/i.test(normalized)) {
      const columns = ["id", "event_type", "payload", "created_at", "sync_status"];
      this.state.domain_events_outbox.push(rowFromColumns(columns, params));
      this.persist();
      return { changes: 1 };
    }

    if (/UPDATE follow_up_tasks SET status = 'completed', lifecycle_status = 'completed', updated_at = \? WHERE id = \? OR task_key = \?/i.test(normalized)) {
      const [updated_at, id, task_key] = params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map((task) => {
        if (task.id !== id && task.task_key !== task_key) return task;
        changes += 1;
        return { ...task, status: "completed", lifecycle_status: "completed", updated_at };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE follow_up_tasks SET status = 'cancelled', lifecycle_status = 'cancelled', closed_reason = \?, sync_status = 'pending', updated_at = \? WHERE household_id = \?/i.test(normalized)) {
      const [closed_reason, updated_at, householdId, currentTaskId] = params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map(task => {
        if (task.household_id !== householdId || (currentTaskId !== null && task.id === currentTaskId) ||
            !["open", "planned", "pending", "due", "overdue", "in_progress", "disabled"].includes(task.status)) return task;
        changes += 1;
        return { ...task, status: "cancelled", lifecycle_status: "cancelled", closed_reason, sync_status: "pending", updated_at };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE follow_up_tasks SET status = \?, updated_at = \? WHERE id = \?/i.test(normalized)) {
      const [status, updated_at, id] = params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map((task) => {
        if (task.id !== id) return task;
        changes += 1;
        return { ...task, status, updated_at };
      });
      this.persist();
      return { changes };
    }

    if (
      /UPDATE follow_up_tasks SET failed_attempt_count = \?, lifecycle_status = \?, updated_at = \? WHERE id = \?/i.test(
        normalized,
      )
    ) {
      const [failed_attempt_count, lifecycle_status, updated_at, id] = params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map((task) => {
        if (task.id !== id) return task;
        changes += 1;
        return { ...task, failed_attempt_count, lifecycle_status, updated_at };
      });
      this.persist();
      return { changes };
    }

    if (
      /UPDATE follow_up_tasks SET status = \?, lifecycle_status = \?, closed_reason = \?, closed_at = \?, sync_status = \?, updated_at = \? WHERE id = \?/i.test(
        normalized,
      )
    ) {
      const [status, lifecycle_status, closed_reason, closed_at, sync_status, updated_at, id] =
        params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map((task) => {
        if (task.id !== id) return task;
        changes += 1;
        return {
          ...task,
          status,
          lifecycle_status,
          closed_reason,
          closed_at,
          sync_status,
          updated_at,
        };
      });
      this.persist();
      return { changes };
    }

    if (
      /UPDATE follow_up_tasks SET status = 'superseded', lifecycle_status = 'superseded', closed_reason = 'server_workflow_reconciled', closed_at = \?, updated_at = \? WHERE id = \?/i.test(
        normalized,
      )
    ) {
      const [closed_at, updated_at, id] = params;
      let changes = 0;
      this.state.follow_up_tasks = this.state.follow_up_tasks.map((task) => {
        if (task.id !== id) return task;
        changes += 1;
        return {
          ...task,
          status: "superseded",
          lifecycle_status: "superseded",
          closed_reason: "server_workflow_reconciled",
          closed_at,
          updated_at,
        };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE form_responses SET sync_status = 'pending', sync_error = NULL, sync_error_at = NULL WHERE sync_status = 'upload_error' AND sync_error LIKE 'Could not upload %'/i.test(normalized)) {
      let changes = 0;
      this.state.form_responses = this.state.form_responses.map((response) => {
        if (response.sync_status !== "upload_error" || !String(response.sync_error || "").startsWith("Could not upload ")) return response;
        changes += 1;
        return { ...response, sync_status: "pending", sync_error: null, sync_error_at: null };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE form_responses SET sync_status = 'synced' WHERE id = \?/i.test(normalized)) {
      const [id] = params;
      let changes = 0;
      this.state.form_responses = this.state.form_responses.map((response) => {
        if (response.id !== id) return response;
        changes += 1;
        return { ...response, sync_status: "synced" };
      });
      this.persist();
      return { changes };
    }

    if (/UPDATE domain_events_outbox SET sync_status = \?, updated_at = \? WHERE id = \?/i.test(normalized)) {
      const [sync_status, updated_at, id] = params;
      let changes = 0;
      this.state.domain_events_outbox = this.state.domain_events_outbox.map((event) => {
        if (event.id !== id) return event;
        changes += 1;
        return { ...event, sync_status, updated_at };
      });
      this.persist();
      return { changes };
    }

    if (/DELETE FROM domain_events_outbox WHERE sync_status = 'synced'/i.test(normalized)) {
      const before = this.state.domain_events_outbox.length;
      this.state.domain_events_outbox = this.state.domain_events_outbox.filter(
        (event) => event.sync_status !== "synced",
      );
      this.persist();
      return { changes: before - this.state.domain_events_outbox.length };
    }

    if (/DELETE FROM task_attempts WHERE task_id IN/i.test(normalized)) {
      const syncedTaskIds = new Set(
        this.state.follow_up_tasks
          .filter((task) => ["synced", "confirmed"].includes(task.sync_status))
          .map((task) => task.id),
      );
      const before = this.state.task_attempts.length;
      this.state.task_attempts = this.state.task_attempts.filter(
        (attempt) => !syncedTaskIds.has(attempt.task_id),
      );
      this.persist();
      return { changes: before - this.state.task_attempts.length };
    }

    if (/DELETE FROM follow_up_tasks WHERE sync_status IN \('synced', 'confirmed'\)/i.test(normalized)) {
      const before = this.state.follow_up_tasks.length;
      this.state.follow_up_tasks = this.state.follow_up_tasks.filter(
        (task) => !["synced", "confirmed"].includes(task.sync_status),
      );
      this.persist();
      return { changes: before - this.state.follow_up_tasks.length };
    }

    return { changes: 0 };
  }

  getFirstSync(sql, params = []) {
    const normalized = sql.trim().replace(/\s+/g, " ");
    if (/SELECT \* FROM (eligible_women|pregnancies) WHERE (woman_id|pregnancy_id) = \?/i.test(normalized)) {
      return this.getAllSync(sql, params)[0] || null;
    }

    if (/SELECT COUNT\(\*\) AS total FROM form_responses WHERE sync_status = 'pending'/i.test(normalized)) {
      return {
        total: this.state.form_responses.filter((row) => row.sync_status === "pending").length,
      };
    }

    if (/SELECT value FROM sync_meta WHERE key = \?/i.test(normalized)) {
      return { value: this.state.sync_meta[params[0]] ?? null };
    }

    if (/SELECT id, answers_json FROM form_responses WHERE household_id = \? AND form_code = 'HHQ' AND server_response_status = 'household_excluded' LIMIT 1/i.test(normalized)) {
      return this.state.form_responses.find(row => row.household_id === params[0] && row.form_code === "HHQ" && row.server_response_status === "household_excluded") || null;
    }

    if (/SELECT \* FROM form_responses WHERE id = \?/i.test(normalized)) {
      return this.state.form_responses.find((row) => row.id === params[0]) || null;
    }

    if (/SELECT \* FROM follow_up_tasks WHERE id = \?/i.test(normalized)) {
      return this.state.follow_up_tasks.find((task) => task.id === params[0]) || null;
    }

    if (/SELECT \* FROM households WHERE household_id = \?/i.test(normalized)) return null;
    if (/SELECT \* FROM household_members WHERE individual_id = \?/i.test(normalized)) return null;

    return null;
  }

  getAllSync(sql, params = []) {
    const normalized = sql.trim().replace(/\s+/g, " ");
    if (/SELECT payload FROM domain_events_outbox WHERE payload LIKE \?/i.test(normalized)) {
      const needle = params[0].slice(1, -1);
      return this.state.domain_events_outbox.filter((row) => row.payload.includes(needle))
        .map(({ payload }) => ({ payload }));
    }
    if (/SELECT id, task_key FROM follow_up_tasks WHERE source_form_response_id = \?/i.test(normalized)) {
      return sortBy(this.state.follow_up_tasks.filter((task) =>
        task.source_form_response_id === params[0] && task.task_key != null &&
        (!normalized.includes("closed_reason != 'form_corrected'") || task.closed_reason !== "form_corrected")), "task_key")
        .map(({ id, task_key }) => ({ id, task_key }));
    }
    const cohortQuery = normalized.match(/^SELECT \* FROM (eligible_women|pregnancies) WHERE (woman_id|pregnancy_id) = \?/i);
    if (cohortQuery) return this.state[cohortQuery[1]].filter((row) => row[cohortQuery[2]] === params[0]);
    if (/^SELECT \* FROM follow_up_tasks WHERE household_id = \?/i.test(normalized)) {
      return this.state.follow_up_tasks.filter((row) => row.household_id === params[0]);
    }

    if (
      /SELECT id, task_key, status, lifecycle_status, sync_status FROM follow_up_tasks WHERE household_id = \?/i.test(
        normalized,
      )
    ) {
      return this.state.follow_up_tasks
        .filter((task) => task.household_id === params[0])
        .map((task) => ({
          id: task.id,
          task_key: task.task_key,
          status: task.status,
          lifecycle_status: task.lifecycle_status,
          sync_status: task.sync_status,
        }));
    }

    if (/SELECT \* FROM follow_up_tasks WHERE 1=1/i.test(normalized)) {
      let rows = [...this.state.follow_up_tasks];
      let paramIndex = 0;
      if (/status = \?/i.test(normalized)) {
        const status = params[paramIndex++];
        rows = rows.filter((row) => row.status === status);
      }
      if (/task_type = \?/i.test(normalized)) {
        const taskType = params[paramIndex++];
        rows = rows.filter((row) => row.task_type === taskType);
      }
      if (/assigned_locality_code = \?/i.test(normalized)) {
        const assignedLocalityCode = params[paramIndex++];
        rows = rows.filter((row) => row.assigned_locality_code === assignedLocalityCode);
      }
      if (/target_date < \?/i.test(normalized)) {
        const targetDate = params[paramIndex++];
        rows = rows.filter((row) => row.target_date < targetDate);
      }
      return sortBy(rows, "target_date");
    }

    if (/SELECT \* FROM form_responses WHERE sync_status = 'pending'/i.test(normalized)) {
      const rows = sortBy(
        this.state.form_responses.filter((row) => row.sync_status === "pending"),
        "created_at",
      );
      if (/LIMIT \?/i.test(normalized)) return rows.slice(0, Number(params.at(-1)) || rows.length);
      return rows;
    }

    if (/^SELECT id, form_code, form_version, household_id, site_id, locality_code, subject_type, subject_id, submitted_at, sync_status, sync_error, sync_error_at, server_response_status, created_at, updated_at FROM form_responses/i.test(normalized)) {
      let rows = [...this.state.form_responses];
      if (/sync_status = \?/i.test(normalized)) {
        rows = rows.filter((row) => row.sync_status === params[0]);
      }
      return sortBy(rows, "submitted_at", "DESC").map((row) => ({
        id: row.id,
        form_code: row.form_code,
        form_version: row.form_version,
        household_id: row.household_id,
        site_id: row.site_id,
        locality_code: row.locality_code,
        subject_type: row.subject_type,
        subject_id: row.subject_id,
        submitted_at: row.submitted_at,
        sync_status: row.sync_status,
        sync_error: row.sync_error,
        sync_error_at: row.sync_error_at,
        server_response_status: row.server_response_status,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }));
    }

    if (/SELECT \* FROM form_responses WHERE 1=1/i.test(normalized)) {
      let rows = [...this.state.form_responses];
      if (/sync_status = \?/i.test(normalized)) {
        rows = rows.filter((row) => row.sync_status === params[0]);
      }
      return sortBy(rows, "submitted_at", "DESC");
    }

    if (/SELECT \* FROM task_attempts WHERE task_id = \?/i.test(normalized)) {
      return sortBy(
        this.state.task_attempts.filter((row) => row.task_id === params[0]),
        "attempted_at",
        "DESC",
      );
    }

    if (/SELECT \* FROM domain_events_outbox WHERE sync_status = 'pending'/i.test(normalized)) {
      return sortBy(this.state.domain_events_outbox.filter((row) => row.sync_status === "pending"), "created_at");
    }

    if (/SELECT \* FROM domain_events_outbox WHERE sync_status = 'synced'/i.test(normalized)) {
      return sortBy(
        this.state.domain_events_outbox.filter((row) => row.sync_status === "synced"),
        "created_at",
        "DESC",
      );
    }

    return [];
  }
}

const db = new WebDatabase();

export function openDatabaseSync() {
  return db;
}

export async function openDatabaseAsync() {
  return db;
}

/**
 * Drops the in-memory tables and re-persists an empty state. Local device data
 * resets call this so a later persist() cannot resurrect stale rows that were
 * loaded into memory before the reset.
 */
export function resetWebDatabase() {
  db.state = defaultState();
  db.persist();
}
