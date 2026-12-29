import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";

// No answers or attachments are cached. A cold process or expired token always
// refreshes the assignment. A timestamp alone cannot detect backdated changes.
export type Revisions = Map<string, string>;
type Snapshot = {
  owner: string;
  cursor: string;
  revisions: Revisions;
  changed: string[];
  pageSize: number;
  totalHouseholds?: number;
  pefEnd?: number;
  pregnantEnd?: number;
  responsesEnd?: number;
  complete: boolean;
  expires: number;
};

const snapshots = new Map<string, Snapshot>();

export function startSnapshot(owner: string, cursor: string, pageSize: number, revisions: Revisions,
  previousToken: string, since: string) {
  const now = Date.now();
  for (const [key, value] of snapshots) if (value.expires <= now) snapshots.delete(key);
  const previous = snapshots.get(previousToken);
  const baseline = previous?.complete && previous.owner === owner && previous.cursor === since
    ? previous.revisions : undefined;
  const changed = [...revisions.keys()].filter(id => baseline?.get(id) !== revisions.get(id));
  const token = randomUUID();
  const snapshot: Snapshot = { owner, cursor, pageSize, revisions, changed, complete: false,
    expires: now + 24 * 60 * 60 * 1000 };
  while (snapshots.size >= 128) snapshots.delete(snapshots.keys().next().value!);
  snapshots.set(token, snapshot);
  return { token, snapshot };
}

export function resumeSnapshot(token: string, owner: string, cursor: string, pageSize: number, assigned: string[]) {
  const value = snapshots.get(token);
  if (!value || value.owner !== owner || value.cursor !== cursor || value.pageSize !== pageSize ||
      value.expires <= Date.now() || !sameScope(value.revisions, assigned)) return undefined;
  return { token, snapshot: value };
}

export function sameScope(revisions: Revisions, assigned: string[]) {
  return revisions.size === assigned.length && assigned.every(id => revisions.has(id));
}

export function sameRevisions(before: Revisions, after: Revisions) {
  return before.size === after.size && [...before].every(([id, version]) => after.get(id) === version);
}

// PostgreSQL xmin and physical row identity change even when an update
// preserves updated_at. Match the pull's upper cursor so newer changes remain
// visible on the next pull. Rosters and attempts are sent whole with parents.
export function revisionQuery(assigned: string[], userId: string, cursor: Date) {
  const until = cursor.toISOString();
  return sql`with scope as (
    select household_id from field_worker_household_assignments
    where user_id = ${userId} and household_id = any(${sql.param(assigned)}::text[])
  ), versions as (
    select household_id, 'a'||a.xmin::text||a.ctid::text as version
      from field_worker_household_assignments a join scope using (household_id) where a.user_id = ${userId}
    union all select h.household_id, 'h'||h.xmin::text||h.ctid::text
      from households h join scope using (household_id) where h.updated_at <= ${until}
    union all select h.household_id, 'l'||l.xmin::text||l.ctid::text
      from households h join scope using (household_id) join study_localities l using (site_id, locality_code)
    union all select household_id, 'm'||m.xmin::text||m.ctid::text
      from household_members m join scope using (household_id)
    union all select household_id, 'w'||w.xmin::text||w.ctid::text
      from eligible_women w join scope using (household_id) where w.updated_at <= ${until}
    union all select household_id, 'p'||p.xmin::text||p.ctid::text
      from pregnancies p join scope using (household_id) where p.updated_at <= ${until}
    union all select household_id, 'c'||c.xmin::text||c.ctid::text
      from children c join scope using (household_id) where c.updated_at <= ${until}
    union all select household_id, 't'||t.xmin::text||t.ctid::text
      from follow_up_tasks t join scope using (household_id) where t.updated_at <= ${until}
    union all select household_id, 'r'||r.xmin::text||r.ctid::text
      from form_responses r join scope using (household_id)
      where r.created_at <= ${until} and (r.synced_at is null or r.synced_at <= ${until})
    union all select t.household_id, 'v'||v.xmin::text||v.ctid::text
      from follow_up_tasks t join scope using (household_id) join task_attempts v on v.task_id = t.task_id
  ) select household_id, md5(string_agg(version, ',' order by version)) as revision
      from versions group by household_id`;
}
