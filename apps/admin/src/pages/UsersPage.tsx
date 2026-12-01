import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { api } from "../lib/api";
import { useAuth, type UserRole } from "../lib/auth-context";
import { generateStudyPassword } from "../lib/passwordGenerator";
import styles from "./UsersPage.module.css";

interface User {
  user_id: string;
  username: string;
  display_name?: string;
  email?: string;
  role: UserRole;
  site_id?: number | null;
  active: boolean;
  registered_devices?: RegisteredDevice[];
  created_at?: string;
}

interface RegisteredDevice {
  device_id: string;
  device_name?: string | null;
  registered_at?: string | null;
  last_sync_at?: string | null;
  authorized: boolean;
  deauthorized_at?: string | null;
}

interface PasswordLoginQrResponse {
  qr_payload: string;
}

interface PasswordResetResponse {
  user: User;
  email_sent: boolean;
}

interface AreaAssignment {
  assignment_id: string;
  user_id: string;
  site_id: number;
  locality_code: string;
  role: string;
  active_from?: string;
  active_to?: string;
}

interface Locality {
  site_id: number;
  locality_code: string;
  locality_name: string;
}

interface Site {
  site_id: number;
  site_code: string;
  site_name: string;
}

const ROLES: readonly UserRole[] = [
  "field_worker",
  "field_supervisor",
  "site_research_scientist",
  "site_investigator",
  "central_admin",
  "site_data_manager",
  "central_data_manager",
  "us_collaborator",
];

const SITE_ADMIN_ROLES = new Set<UserRole>([
  "field_worker",
  "field_supervisor",
  "site_research_scientist",
  "site_investigator",
  "site_data_manager",
]);

const ROLE_RANK: Record<UserRole, number> = {
  field_worker: 10,
  field_supervisor: 20,
  site_data_manager: 30,
  site_research_scientist: 40,
  site_investigator: 40,
  central_data_manager: 50,
  us_collaborator: 50,
  central_admin: 60,
};

interface CreateUserFormData {
  username: string;
  display_name: string;
  email: string;
  role: UserRole;
  site_id: number | "";
  password: string;
  confirm_password: string;
  staff_full_name: string;
  staff_designation: string;
  staff_country: string;
  institution_name: string;
  institution_country: string;
  institution_type: string;
}

interface EditUserFormData {
  display_name: string;
  email: string;
  role: UserRole;
  site_id: number | "";
  new_password: string;
}

function siteLabel(site: Site): string {
  return `${site.site_name} (${site.site_code} · ID ${site.site_id})`;
}

function activeAssignments(assignments: AreaAssignment[]): AreaAssignment[] {
  const now = new Date();
  return assignments.filter((assignment) => {
    const activeFrom = assignment.active_from ? new Date(assignment.active_from) : null;
    const activeTo = assignment.active_to ? new Date(assignment.active_to) : null;
    return (!activeFrom || activeFrom <= now) && (!activeTo || activeTo >= now);
  });
}

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [assignmentsByUser, setAssignmentsByUser] = useState<Record<string, AreaAssignment[] | undefined>>({});
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingStatusFor, setSavingStatusFor] = useState<string | null>(null);
  const [savingDeviceFor, setSavingDeviceFor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState<boolean | "">("");
  const [siteFilter, setSiteFilter] = useState("");
  const [localityFilter, setLocalityFilter] = useState("");
  const [deviceFilter, setDeviceFilter] = useState("");
  const loadRequestId = useRef(0);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [passwordResetUser, setPasswordResetUser] = useState<User | null>(null);
  const [securityResetFor, setSecurityResetFor] = useState<string | null>(null);

  const sitesById = useMemo(
    () => new Map(sites.map((site) => [site.site_id, site])),
    [sites],
  );
  const localitiesByKey = useMemo(
    () => new Map(localities.map((locality) => [`${locality.site_id}-${locality.locality_code}`, locality])),
    [localities],
  );

  useEffect(() => {
    void loadUsers();
  }, []);

  useEffect(() => {
    void loadMasters();
  }, []);

  async function loadMasters() {
    try {
      const [siteData, localityData] = await Promise.all([
        api.get<Site[]>("/masters/sites"),
        api.get<Locality[]>("/masters/localities"),
      ]);
      setSites(siteData);
      setLocalities(localityData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load site and locality names");
    }
  }

  async function loadUsers() {
    const requestId = ++loadRequestId.current;
    setLoading(true);
    setError("");
    try {
      const data = await api.get<User[]>("/users");
      const entries = await Promise.all(
        data.map(async (listedUser) => {
          try {
            const assignments = await api.get<AreaAssignment[]>(
              `/users/${listedUser.user_id}/area-assignments`,
            );
            return [listedUser.user_id, assignments] as const;
          } catch {
            return [listedUser.user_id, undefined] as const;
          }
        }),
      );
      if (requestId !== loadRequestId.current) return;
      setUsers(data);
      setAssignmentsByUser(Object.fromEntries(entries));
    } catch (err) {
      if (requestId === loadRequestId.current) {
        setError(err instanceof Error ? err.message : "Failed to load users");
      }
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }

  const siteOptions = useMemo(() => {
    const ids = new Set(sites.map((site) => site.site_id));
    for (const listedUser of users) {
      if (listedUser.site_id != null) ids.add(listedUser.site_id);
    }
    return [...ids].sort((a, b) => a - b);
  }, [sites, users]);

  const localityOptions = useMemo(() => {
    const options = new Map(localities.map((locality) => [
      `${locality.site_id}-${locality.locality_code}`, locality,
    ]));
    for (const assignments of Object.values(assignmentsByUser)) {
      for (const assignment of activeAssignments(assignments ?? [])) {
        const key = `${assignment.site_id}-${assignment.locality_code}`;
        if (!options.has(key)) options.set(key, { ...assignment, locality_name: assignment.locality_code });
      }
    }
    return [...options.entries()]
      .filter(([, locality]) => !siteFilter || (siteFilter !== "none" && String(locality.site_id) === siteFilter))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [localities, assignmentsByUser, siteFilter]);

  const visibleUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((listedUser) => {
      if (roleFilter && listedUser.role !== roleFilter) return false;
      if (activeFilter !== "" && listedUser.active !== activeFilter) return false;
      if (siteFilter === "none" ? listedUser.site_id != null : siteFilter && String(listedUser.site_id) !== siteFilter) return false;
      if (localityFilter) {
        const assignments = assignmentsByUser[listedUser.user_id];
        if (!assignments) return false;
        const current = activeAssignments(assignments);
        if (localityFilter === "none" ? current.length > 0 : !current.some((assignment) => `${assignment.site_id}-${assignment.locality_code}` === localityFilter)) return false;
      }
      const devices = listedUser.registered_devices ?? [];
      if (deviceFilter === "unregistered" && devices.length !== 0) return false;
      if (deviceFilter === "registered" && devices.length === 0) return false;
      if (deviceFilter === "authorized" && !devices.some((device) => device.authorized)) return false;
      if (deviceFilter === "deauthorized" && !devices.some((device) => !device.authorized)) return false;
      return !query || [listedUser.username, listedUser.display_name, listedUser.email,
        ...devices.flatMap((device) => [device.device_id, device.device_name]),
      ].some((value) => value?.toLowerCase().includes(query));
    });
  }, [users, search, roleFilter, activeFilter, siteFilter, localityFilter, deviceFilter, assignmentsByUser]);

  const assignmentsUnavailable = users.some((listedUser) => assignmentsByUser[listedUser.user_id] === undefined);
  const hasFilters = Boolean(search || roleFilter || activeFilter !== "" || siteFilter || localityFilter || deviceFilter);

  function clearFilters() {
    setSearch("");
    setRoleFilter("");
    setActiveFilter("");
    setSiteFilter("");
    setLocalityFilter("");
    setDeviceFilter("");
  }

  async function handleCreateUser(formData: CreateUserFormData) {
    if (formData.password.length < 8) throw new Error("Password must be at least 8 characters");
    if (formData.password !== formData.confirm_password) throw new Error("Passwords do not match");
    if (!formData.staff_full_name.trim()) throw new Error("Staff full name is required");
    if (!formData.staff_designation.trim()) throw new Error("Staff designation is required");
    if (!formData.institution_name.trim()) throw new Error("Institution name is required");

    await api.post("/users", {
      username: formData.username,
      display_name: formData.display_name || undefined,
      email: formData.email || undefined,
      role: formData.role,
      site_id: formData.site_id === "" ? null : formData.site_id,
      password: formData.password,
      staff: {
        full_name: formData.staff_full_name,
        email: formData.email || undefined,
        designation: formData.staff_designation,
        country: formData.staff_country || "India",
        institution: {
          institution_name: formData.institution_name,
          country: formData.institution_country || formData.staff_country || "India",
          institution_type: formData.institution_type || "study_site",
        },
      },
    });
    setShowCreateModal(false);
    await loadUsers();
  }

  async function handleEditUser(formData: EditUserFormData, selectedLocalityCodes: string[]) {
    if (!editingUser) return;
    if (formData.new_password && formData.new_password.length < 8) {
      throw new Error("New password must be at least 8 characters");
    }
    const nextSiteId = formData.site_id === "" ? null : formData.site_id;
    const currentSiteId = editingUser.site_id ?? null;
    await api.patch(`/users/${editingUser.user_id}`, {
      display_name: formData.display_name,
      email: formData.email || undefined,
      role: formData.role,
      ...(nextSiteId !== currentSiteId ? { site_id: nextSiteId } : {}),
      ...(formData.new_password && { password: formData.new_password }),
    });
    const existing = assignmentsByUser[editingUser.user_id] ?? [];
    const existingForSite = existing.filter((assignment) => assignment.site_id === nextSiteId);
    await Promise.all(existingForSite
      .filter((assignment) => !selectedLocalityCodes.includes(assignment.locality_code))
      .map((assignment) => api.delete(`/users/${editingUser.user_id}/area-assignments/${assignment.assignment_id}`)));
    if (nextSiteId != null) {
      await Promise.all(selectedLocalityCodes
        .filter((code) => !existingForSite.some((assignment) => assignment.locality_code === code))
        .map((locality_code) => api.post(`/users/${editingUser.user_id}/area-assignments`, { site_id: nextSiteId, locality_code })));
    }
    setEditingUser(null);
    await loadUsers();
  }

  function statusDisabledReason(target: User): string | null {
    if (!currentUser) return "Current user could not be identified";
    if (currentUser.user_id === target.user_id) return "You cannot change your own account status";
    if (ROLE_RANK[target.role] > ROLE_RANK[currentUser.role]) {
      return "You cannot change the status of a higher-level role";
    }
    if (
      currentUser.role === "site_research_scientist" &&
      target.site_id !== currentUser.site_id
    ) {
      return "You can only manage users at your own site";
    }
    return null;
  }

  function canResetSecurity(target: User): boolean {
    if (!currentUser || currentUser.user_id === target.user_id) return false;
    if (currentUser.role === "central_admin") return ROLE_RANK[target.role] < ROLE_RANK.central_admin;
    if (currentUser.role === "central_data_manager") {
      return ["us_collaborator", "site_investigator", "site_research_scientist", "site_data_manager"].includes(target.role);
    }
    return (currentUser.role === "site_data_manager" || currentUser.role === "site_research_scientist") &&
      currentUser.site_id != null &&
      target.site_id === currentUser.site_id &&
      (target.role === "field_worker" || target.role === "field_supervisor" ||
        (currentUser.role === "site_research_scientist" && target.role === "site_data_manager"));
  }

  async function handleStatusToggle(target: User) {
    if (statusDisabledReason(target)) return;
    setSavingStatusFor(target.user_id);
    setError("");
    try {
      await api.patch(`/users/${target.user_id}`, { active: !target.active });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change user status");
    } finally {
      setSavingStatusFor(null);
    }
  }

  async function handlePasswordReset(target: User, newPassword: string): Promise<{ email_sent: boolean }> {
    const result = await api.patch<PasswordResetResponse>(`/users/${target.user_id}`, { password: newPassword });
    await loadUsers();
    return { email_sent: result.email_sent };
  }

  async function handleSecurityReset(target: User) {
    if (!canResetSecurity(target)) return;
    const confirmed = window.confirm(
      `Reset lockout, account status, and authenticator enrollment for ${target.username}?`,
    );
    if (!confirmed) return;
    setSecurityResetFor(target.user_id);
    setError("");
    try {
      await api.post(`/users/${target.user_id}/security-reset`, {
        active: true,
        reset_totp: true,
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset account security");
    } finally {
      setSecurityResetFor(null);
    }
  }

  async function handleDeviceAuthorization(device: RegisteredDevice) {
    const nextAuthorized = !device.authorized;
    if (!nextAuthorized) {
      const confirmed = window.confirm(
        "Deauthorize this device? It will not be able to log in or sync until an administrator authorizes it again.",
      );
      if (!confirmed) return;
    }
    setSavingDeviceFor(device.device_id);
    setError("");
    try {
      await api.patch(`/devices/${encodeURIComponent(device.device_id)}/authorization`, {
        authorized: nextAuthorized,
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change device authorization");
    } finally {
      setSavingDeviceFor(null);
    }
  }

  async function handleDeviceDelete(device: RegisteredDevice) {
    if (device.authorized) return;
    const confirmed = window.confirm(
      "Permanently delete this deauthorized device registration? This cannot be undone. Historical form and sync records will remain.",
    );
    if (!confirmed) return;

    setSavingDeviceFor(device.device_id);
    setError("");
    try {
      await api.delete(`/devices/${encodeURIComponent(device.device_id)}`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete device registration");
    } finally {
      setSavingDeviceFor(null);
    }
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>Users</h1>
        <button onClick={() => setShowCreateModal(true)} className={styles.primaryBtn}>Create User</button>
      </div>

      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.filters}>
        <label className={`${styles.filterField} ${styles.searchField}`}>
          Search users
          <input
            type="search"
            placeholder="Name, username, email or device..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className={styles.searchInput}
          />
        </label>
        <label className={styles.filterField}>
          Site
          <select value={siteFilter} onChange={(event) => { setSiteFilter(event.target.value); setLocalityFilter(""); }} className={styles.filterSelect}>
            <option value="">All sites</option>
            <option value="none">No site assigned</option>
            {siteOptions.map((siteId) => <option key={siteId} value={siteId}>{sitesById.get(siteId)?.site_name ?? `Site ID ${siteId}`}</option>)}
          </select>
        </label>
        <label className={styles.filterField}>
          Assigned locality
          <select value={localityFilter} onChange={(event) => setLocalityFilter(event.target.value)} className={styles.filterSelect}>
            <option value="">All localities</option>
            <option value="none">No assigned locality</option>
            {localityOptions.map(([key, locality]) => <option key={key} value={key}>{locality.locality_name} ({locality.locality_code}) - {sitesById.get(locality.site_id)?.site_name ?? `Site ${locality.site_id}`}</option>)}
          </select>
        </label>
        <label className={styles.filterField}>
          Role
          <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className={styles.filterSelect}>
            <option value="">All Roles</option>
            {ROLES.map((role) => <option key={role} value={role}>{role.replace(/_/g, " ")}</option>)}
          </select>
        </label>
        <label className={styles.filterField}>
          Status
          <select
            value={activeFilter === "" ? "" : String(activeFilter)}
            onChange={(event) => setActiveFilter(event.target.value === "" ? "" : event.target.value === "true")}
            className={styles.filterSelect}
          >
            <option value="">All Statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </label>
        <label className={styles.filterField}>
          Device
          <select value={deviceFilter} onChange={(event) => setDeviceFilter(event.target.value)} className={styles.filterSelect}>
            <option value="">All devices</option>
            <option value="unregistered">No registered device</option>
            <option value="registered">Registered device</option>
            <option value="authorized">Has authorized device</option>
            <option value="deauthorized">Has deauthorized device</option>
          </select>
        </label>
        <button type="button" className={styles.secondaryBtn} onClick={clearFilters} disabled={!hasFilters}>Clear filters</button>
      </div>
      <div className={styles.filterSummary}>
        <span role="status">{loading ? "Loading users..." : `Showing ${visibleUsers.length} of ${users.length} users`}</span>
        {!loading && assignmentsUnavailable && <span className={styles.assignmentWarning}>Some locality assignments could not be loaded; those users are excluded when filtering by locality.</span>}
      </div>

      {loading ? <p>Loading...</p> : (
        <div className={styles.tableContainer}>
          <table className={styles.table}>
            <thead><tr>
              <th>Username</th><th>Display Name</th><th>Role</th><th>Site</th>
              <th>Assigned Localities</th><th>Registered Device</th><th>Status</th><th>Actions</th>
            </tr></thead>
            <tbody>
              {visibleUsers.length === 0 && <tr><td colSpan={8} className={styles.emptyState}>{users.length === 0 ? "No users available." : "No users match these filters. Clear or adjust the filters."}</td></tr>}
              {visibleUsers.map((listedUser) => {
                const disabledReason = statusDisabledReason(listedUser);
                return (
                  <tr key={listedUser.user_id}>
                    <td>{listedUser.username}</td>
                    <td>{listedUser.display_name || "—"}</td>
                    <td>{listedUser.role.replace(/_/g, " ")}</td>
                    <td><SiteName site={listedUser.site_id ? sitesById.get(listedUser.site_id) : undefined} siteId={listedUser.site_id} /></td>
                    <td>{assignmentsByUser[listedUser.user_id] === undefined ? <span className={styles.muted}>Unavailable</span> : <AssignmentBadges assignments={assignmentsByUser[listedUser.user_id]!} localitiesByKey={localitiesByKey} />}</td>
                    <td>
                      <RegisteredDeviceCell
                        devices={listedUser.registered_devices ?? []}
                        savingDeviceFor={savingDeviceFor}
                        onAuthorizationChange={(device) => void handleDeviceAuthorization(device)}
                        onDelete={(device) => void handleDeviceDelete(device)}
                      />
                    </td>
                    <td>
                      <StatusSwitch
                        active={listedUser.active}
                        disabled={Boolean(disabledReason) || savingStatusFor === listedUser.user_id}
                        title={disabledReason ?? `Set ${listedUser.username} ${listedUser.active ? "inactive" : "active"}`}
                        onToggle={() => void handleStatusToggle(listedUser)}
                      />
                    </td>
                    <td>
                      <div className={styles.actionGroup}>
                        <button onClick={() => setEditingUser(listedUser)} className={styles.actionBtn}>Edit</button>
                        <button onClick={() => setPasswordResetUser(listedUser)} className={styles.actionBtn}>Password</button>
                        <button
                          onClick={() => void handleSecurityReset(listedUser)}
                          className={styles.actionBtn}
                          disabled={securityResetFor === listedUser.user_id || !canResetSecurity(listedUser)}
                          title={canResetSecurity(listedUser) ? "Unlock, activate, and reset TOTP" : "You cannot reset this account"}
                        >
                          {securityResetFor === listedUser.user_id ? "Resetting..." : "Security"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showCreateModal && (
        <CreateUserModal
          currentUserRole={currentUser?.role}
          currentUserSiteId={currentUser?.site_id}
          sites={sites}
          onClose={() => setShowCreateModal(false)}
          onSubmit={handleCreateUser}
        />
      )}
      {editingUser && (
        <EditUserModal
          user={editingUser}
          currentUserRole={currentUser?.role}
          currentUserSiteId={currentUser?.site_id}
          sites={sites}
          localities={localities}
          assignments={assignmentsByUser[editingUser.user_id] ?? []}
          onClose={() => setEditingUser(null)}
          onSubmit={handleEditUser}
        />
      )}
      {passwordResetUser && (
        <PasswordResetModal
          user={passwordResetUser}
          site={passwordResetUser.site_id ? sitesById.get(passwordResetUser.site_id) : undefined}
          onClose={() => setPasswordResetUser(null)}
          onSubmit={handlePasswordReset}
        />
      )}
    </div>
  );
}

function RegisteredDeviceCell({
  devices,
  savingDeviceFor,
  onAuthorizationChange,
  onDelete,
}: {
  devices: RegisteredDevice[];
  savingDeviceFor: string | null;
  onAuthorizationChange: (device: RegisteredDevice) => void;
  onDelete: (device: RegisteredDevice) => void;
}) {
  if (!devices.length) return <span className={styles.muted}>Not registered</span>;
  return (
    <div className={styles.deviceList}>
      {devices.map((device) => (
        <div key={device.device_id} className={styles.deviceItem}>
          <code>{device.device_id}</code>
          {device.device_name ? <span className={styles.deviceName}>{device.device_name}</span> : null}
          <div className={styles.deviceAuthorizationRow}>
            <span className={device.authorized ? styles.deviceAuthorized : styles.deviceDeauthorized}>
              {device.authorized ? "Authorized" : "Deauthorized"}
            </span>
            <button
              type="button"
              className={device.authorized ? styles.deviceDeauthorizeBtn : styles.deviceAuthorizeBtn}
              disabled={savingDeviceFor === device.device_id}
              onClick={() => onAuthorizationChange(device)}
            >
              {savingDeviceFor === device.device_id
                ? "Saving..."
                : device.authorized
                  ? "Deauthorize"
                  : "Authorize"}
            </button>
            {!device.authorized ? (
              <button
                type="button"
                className={styles.deviceDeleteBtn}
                disabled={savingDeviceFor === device.device_id}
                onClick={() => onDelete(device)}
              >
                {savingDeviceFor === device.device_id ? "Deleting..." : "Delete"}
              </button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function SiteName({ site, siteId }: { site?: Site; siteId?: number | null }) {
  if (!siteId) return <span className={styles.muted}>—</span>;
  if (!site) return <span>ID {siteId}</span>;
  return <span className={styles.siteName}>{siteLabel(site)}</span>;
}

function AssignmentBadges({
  assignments,
  localitiesByKey,
}: {
  assignments: AreaAssignment[];
  localitiesByKey: Map<string, Locality>;
}) {
  const currentAssignments = activeAssignments(assignments);
  if (currentAssignments.length === 0) return <span className={styles.muted}>—</span>;

  return (
    <div className={styles.assignmentList}>
      {currentAssignments.map((assignment) => {
        const key = `${assignment.site_id}-${assignment.locality_code}`;
        const locality = localitiesByKey.get(key);
        const label = locality ? `${locality.locality_name} (${locality.locality_code})` : assignment.locality_code;
        return <span key={assignment.assignment_id} className={styles.assignmentBadge}>{label}</span>;
      })}
    </div>
  );
}

function StatusSwitch({
  active,
  disabled,
  title,
  onToggle,
}: {
  active: boolean;
  disabled: boolean;
  title: string;
  onToggle: () => void;
}) {
  return (
    <div className={styles.statusControl} title={title}>
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={`Account status: ${active ? "Active" : "Inactive"}`}
        disabled={disabled}
        onClick={onToggle}
        className={`${styles.statusSwitch} ${active ? styles.statusSwitchActive : ""}`}
      ><span /></button>
      <span className={active ? styles.activeText : styles.inactiveText}>{active ? "Active" : "Inactive"}</span>
    </div>
  );
}

interface ScopeSelectorProps {
  siteId: number | "";
  sites: Site[];
  lockedSiteId?: number;
  siteRequired: boolean;
  onChange: (siteId: number | "") => void;
}

function ScopeSelector({
  siteId,
  sites,
  lockedSiteId,
  siteRequired,
  onChange,
}: ScopeSelectorProps) {
  const availableSites = lockedSiteId == null ? sites : sites.filter((site) => site.site_id === lockedSiteId);

  function updateSite(value: string) {
    const nextSiteId = value === "" ? "" : Number(value);
    onChange(nextSiteId);
  }

  return (
    <>
      <div className={styles.formGroup}>
        <label htmlFor="user-site">Site {siteRequired ? "*" : ""}</label>
        <select
          id="user-site"
          value={siteId}
          onChange={(event) => updateSite(event.target.value)}
          required={siteRequired}
          disabled={lockedSiteId != null}
        >
          {!siteRequired && <option value="">Central / no site</option>}
          {siteRequired && <option value="">Select a site</option>}
          {availableSites.map((site) => <option key={site.site_id} value={site.site_id}>{siteLabel(site)}</option>)}
        </select>
        {lockedSiteId != null && <p className={styles.fieldHint}>Site administrators can assign only their own site.</p>}
      </div>
    </>
  );
}

function LocalityAssignmentSelector({
  siteId,
  localities,
  selectedCodes,
  onChange,
}: {
  siteId: number | "";
  localities: Locality[];
  selectedCodes: string[];
  onChange: (codes: string[]) => void;
}) {
  const available = siteId === "" ? [] : localities.filter((locality) => locality.site_id === siteId);
  const toggle = (code: string) => onChange(
    selectedCodes.includes(code) ? selectedCodes.filter((value) => value !== code) : [...selectedCodes, code],
  );
  return (
    <div className={styles.formGroup}>
      <label>Assigned Localities</label>
      {available.length === 0 ? <p className={styles.fieldHint}>Select a site to assign localities.</p> : (
        <div className={styles.localityAssignmentList}>
          {available.map((locality) => (
            <label key={locality.locality_code} className={styles.localityAssignmentOption}>
              <input
                type="checkbox"
                checked={selectedCodes.includes(locality.locality_code)}
                onChange={() => toggle(locality.locality_code)}
              />
              <span>{locality.locality_name} ({locality.locality_code})</span>
            </label>
          ))}
        </div>
      )}
      <p className={styles.fieldHint}>The worker will receive household, member, task, and form data for every selected locality after syncing.</p>
    </div>
  );
}

function permittedRoles(currentUserRole?: UserRole): readonly UserRole[] {
  return currentUserRole === "site_research_scientist"
    ? ROLES.filter((role) => SITE_ADMIN_ROLES.has(role))
    : ROLES;
}

function CreateUserModal({
  currentUserRole,
  currentUserSiteId,
  sites,
  onClose,
  onSubmit,
}: {
  currentUserRole?: UserRole;
  currentUserSiteId?: number;
  sites: Site[];
  onClose: () => void;
  onSubmit: (data: CreateUserFormData) => Promise<void>;
}) {
  const lockedSiteId = currentUserRole === "site_research_scientist" ? currentUserSiteId : undefined;
  const [formData, setFormData] = useState<CreateUserFormData>({
    username: "", display_name: "", email: "", role: "field_worker",
    site_id: lockedSiteId ?? "",
    staff_full_name: "", staff_designation: "Field Worker", staff_country: "India",
    institution_name: "", institution_country: "India", institution_type: "study_site",
    password: "", confirm_password: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const roles = permittedRoles(currentUserRole);

  function handleGeneratePassword() {
    const password = generateStudyPassword();
    setFormData({ ...formData, password, confirm_password: password });
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault(); setError(""); setLoading(true);
    try { await onSubmit(formData); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to create user"); }
    finally { setLoading(false); }
  }

  return (
    <div className={styles.modal}><div className={styles.modalContent}>
      <div className={styles.modalHeader}><h2>Create User</h2><button onClick={onClose} className={styles.closeBtn}>✕</button></div>
      {error && <div className={styles.error}>{error}</div>}
      <form onSubmit={handleSubmit} autoComplete="off">
        <FormInput label="Username *" name="create-user-username" autoComplete="off" value={formData.username} required onChange={(username) => setFormData({ ...formData, username })} />
        <FormInput label="Display Name" value={formData.display_name} onChange={(display_name) => setFormData({ ...formData, display_name })} />
        <FormInput label="Email" name="create-user-email" autoComplete="off" type="email" value={formData.email} onChange={(email) => setFormData({ ...formData, email })} />
        <div className={styles.formGroup}><label>Role *</label><select value={formData.role} onChange={(event) => {
          const role = event.target.value as UserRole;
          const siteRequired = SITE_ADMIN_ROLES.has(role);
          setFormData({ ...formData, role, site_id: siteRequired ? formData.site_id : "", staff_designation: role.replace(/_/g, " ") });
        }}>{roles.map((role) => <option key={role} value={role}>{role.replace(/_/g, " ")}</option>)}</select></div>
        <ScopeSelector siteId={formData.site_id} sites={sites} lockedSiteId={lockedSiteId} siteRequired={SITE_ADMIN_ROLES.has(formData.role)} onChange={(site_id) => setFormData({ ...formData, site_id })} />
        <FormInput label="Staff Full Name *" value={formData.staff_full_name} required onChange={(staff_full_name) => setFormData({ ...formData, staff_full_name })} />
        <FormInput label="Designation *" value={formData.staff_designation} required onChange={(staff_designation) => setFormData({ ...formData, staff_designation })} />
        <FormInput label="Staff Country" value={formData.staff_country} onChange={(staff_country) => setFormData({ ...formData, staff_country })} />
        <FormInput label="Institution Name *" value={formData.institution_name} required onChange={(institution_name) => setFormData({ ...formData, institution_name })} />
        <FormInput label="Institution Country" value={formData.institution_country} onChange={(institution_country) => setFormData({ ...formData, institution_country })} />
        <div className={styles.formGroup}><label>Institution Type</label><select value={formData.institution_type} onChange={(event) => setFormData({ ...formData, institution_type: event.target.value })}><option value="study_site">Study Site</option><option value="coordinating_center">Coordinating Center</option><option value="collaborator">Collaborator</option></select></div>
        <PasswordField label="Password *" name="create-user-password" value={formData.password} required onGenerate={handleGeneratePassword} onChange={(password) => setFormData({ ...formData, password })} />
        <FormInput label="Confirm Password *" name="create-user-confirm-password" autoComplete="new-password" type="password" value={formData.confirm_password} required onChange={(confirm_password) => setFormData({ ...formData, confirm_password })} />
        <ModalFooter loading={loading} submitLabel="Create" onClose={onClose} />
      </form>
    </div></div>
  );
}

function EditUserModal({
  user,
  currentUserRole,
  currentUserSiteId,
  sites,
  localities,
  assignments,
  onClose,
  onSubmit,
}: {
  user: User;
  currentUserRole?: UserRole;
  currentUserSiteId?: number;
  sites: Site[];
  localities: Locality[];
  assignments: AreaAssignment[];
  onClose: () => void;
  onSubmit: (data: EditUserFormData, selectedLocalityCodes: string[]) => Promise<void>;
}) {
  const lockedSiteId = currentUserRole === "site_research_scientist" ? currentUserSiteId : undefined;
  const [formData, setFormData] = useState<EditUserFormData>({
    display_name: user.display_name || "", email: user.email || "", role: user.role,
    site_id: user.site_id ?? "",
    new_password: "",
  });
  const [selectedLocalityCodes, setSelectedLocalityCodes] = useState<string[]>(() =>
    activeAssignments(assignments)
      .filter((assignment) => assignment.site_id === (user.site_id ?? null))
      .map((assignment) => assignment.locality_code),
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const roles = permittedRoles(currentUserRole);

  function handleGeneratePassword() {
    setFormData({ ...formData, new_password: generateStudyPassword() });
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault(); setError(""); setLoading(true);
    try { await onSubmit(formData, selectedLocalityCodes); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to update user"); }
    finally { setLoading(false); }
  }

  return (
    <div className={styles.modal}><div className={styles.modalContent}>
      <div className={styles.modalHeader}><h2>Edit User: {user.username}</h2><button onClick={onClose} className={styles.closeBtn}>✕</button></div>
      {error && <div className={styles.error}>{error}</div>}
      <form onSubmit={handleSubmit} autoComplete="off">
        <FormInput label="Display Name" value={formData.display_name} onChange={(display_name) => setFormData({ ...formData, display_name })} />
        <FormInput label="Email" name="edit-user-email" autoComplete="off" type="email" value={formData.email} onChange={(email) => setFormData({ ...formData, email })} />
        <div className={styles.formGroup}><label>Role</label><select value={formData.role} onChange={(event) => {
          const role = event.target.value as UserRole;
          const siteRequired = SITE_ADMIN_ROLES.has(role);
          setFormData({ ...formData, role, site_id: siteRequired ? formData.site_id : "" });
        }}>{roles.map((role) => <option key={role} value={role}>{role.replace(/_/g, " ")}</option>)}</select></div>
        <ScopeSelector siteId={formData.site_id} sites={sites} lockedSiteId={lockedSiteId} siteRequired={SITE_ADMIN_ROLES.has(formData.role)} onChange={(site_id) => setFormData({ ...formData, site_id })} />
        <LocalityAssignmentSelector
          siteId={formData.site_id}
          localities={localities}
          selectedCodes={selectedLocalityCodes}
          onChange={setSelectedLocalityCodes}
        />
        <PasswordField label="New Password (leave blank to keep current)" name="edit-user-new-password" value={formData.new_password} onGenerate={handleGeneratePassword} onChange={(new_password) => setFormData({ ...formData, new_password })} />
        <p className={styles.statusHint}>Account status is changed with the switch in the Users table.</p>
        <ModalFooter loading={loading} submitLabel="Update" onClose={onClose} />
      </form>
    </div></div>
  );
}

function PasswordResetModal({
  user,
  site,
  onClose,
  onSubmit,
}: {
  user: User;
  site?: Site;
  onClose: () => void;
  onSubmit: (user: User, password: string) => Promise<{ email_sent: boolean }>;
}) {
  const [password, setPassword] = useState(() => generateStudyPassword());
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrLoading, setQrLoading] = useState(false);
  const [generatedAt, setGeneratedAt] = useState(() => new Date());
  const [savedPassword, setSavedPassword] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const siteName = site ? siteLabel(site) : user.site_id ? `Site ID ${user.site_id}` : "Central / no site";
  const generatedAtLabel = generatedAt.toLocaleString();

  useEffect(() => {
    let cancelled = false;

    async function generateQr() {
      if (password.length < 8) {
        setQrDataUrl("");
        return;
      }
      setQrLoading(true);
      setQrDataUrl("");
      try {
        const result = await api.post<PasswordLoginQrResponse>(
          `/users/${user.user_id}/password-login-qr`,
          { password },
        );
        const dataUrl = await QRCode.toDataURL(result.qr_payload, {
          errorCorrectionLevel: "M",
          margin: 1,
          width: 220,
        });
        if (!cancelled) setQrDataUrl(dataUrl);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to generate QR code");
      } finally {
        if (!cancelled) setQrLoading(false);
      }
    }

    generateQr();
    return () => {
      cancelled = true;
    };
  }, [password, user.user_id]);

  async function handleSave() {
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const result = await onSubmit(user, password);
      setSavedPassword(password);
      setEmailSent(result.email_sent);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyPassword() {
    try {
      await navigator.clipboard.writeText(savedPassword || password);
    } catch {
      setError("Could not copy password. Select and copy it manually.");
    }
  }

  return (
    <div className={styles.modal}><div className={styles.modalContent}>
      {error && <div className={styles.error}>{error}</div>}
      {savedPassword && <div className={styles.success}>{emailSent ? `Password saved and credentials emailed to ${user.email}.` : "Password saved, but the credentials email could not be sent. Check SMTP configuration and resend the password."}</div>}
      <div className={styles.passwordResetIntro}>
        <p>New Password Generated. Click Save Password to set this password and deactivate old password. This password and QR Code will only be shown once.</p>
        <div><span>Username</span><strong>{user.username}</strong></div>
        <div><span>Site</span><strong>{siteName}</strong></div>
        <div><span>Date generated on</span><strong>{generatedAtLabel}</strong></div>
      </div>
      <div className={styles.passwordResetBody}>
        <div className={styles.passwordValueBlock}>
          <label>Generated password</label>
          <input
            type="text"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setSavedPassword("");
              setEmailSent(false);
            }}
            className={styles.passwordValueInput}
          />
          <p className={styles.fieldHint}>Format: three faker words of 5-7 letters with one internal capital letter each, plus one 3-digit number, separated by dashes.</p>
          <div className={styles.inlineActions}>
            <button type="button" className={styles.secondaryBtn} onClick={() => { setPassword(generateStudyPassword()); setGeneratedAt(new Date()); setSavedPassword(""); setEmailSent(false); }}>Generate New</button>
            <button type="button" className={styles.secondaryBtn} onClick={handleCopyPassword}>Copy Password</button>
          </div>
        </div>
        <div className={styles.qrPreview}>
          {qrDataUrl ? <img src={qrDataUrl} alt={`Login QR for ${user.username}`} /> : <span>{qrLoading ? "Generating secure QR..." : "QR unavailable"}</span>}
        </div>
      </div>
      <div className={styles.modalFooter}>
        <button type="button" onClick={onClose} className={styles.secondaryBtn}>Close</button>
        <button type="button" disabled={loading || Boolean(savedPassword)} onClick={handleSave} className={styles.primaryBtn}>
          {loading ? "Saving..." : savedPassword ? "Saved" : "Save Password"}
        </button>
      </div>
    </div></div>
  );
}

function FormInput({ label, value, type = "text", required = false, name, autoComplete, onChange }: { label: string; value: string; type?: string; required?: boolean; name?: string; autoComplete?: string; onChange: (value: string) => void }) {
  return <div className={styles.formGroup}><label>{label}</label><input type={type} name={name} autoComplete={autoComplete} value={value} required={required} onChange={(event) => onChange(event.target.value)} /></div>;
}

function PasswordField({
  label,
  value,
  required = false,
  name,
  onGenerate,
  onChange,
}: {
  label: string;
  value: string;
  required?: boolean;
  name?: string;
  onGenerate: () => void;
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.formGroup}>
      <div className={styles.inputHeader}>
        <label>{label}</label>
        <button type="button" className={styles.linkButton} onClick={onGenerate}>Generate</button>
      </div>
      <input
        type="password"
        name={name}
        autoComplete="new-password"
        value={value}
        required={required}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function ModalFooter({ loading, submitLabel, onClose }: { loading: boolean; submitLabel: string; onClose: () => void }) {
  return <div className={styles.modalFooter}><button type="button" onClick={onClose} className={styles.secondaryBtn}>Cancel</button><button type="submit" disabled={loading} className={styles.primaryBtn}>{loading ? `${submitLabel.slice(0, -1)}ing...` : submitLabel}</button></div>;
}
