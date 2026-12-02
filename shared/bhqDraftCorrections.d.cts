export type BhqDraftChange = { path: (string | number)[]; before: unknown; after: unknown; member_identity?: Record<string, unknown>; member_names?: unknown[] };
export type BhqDraftRevision = { revision: string; changes: BhqDraftChange[] };
export function createBhqDraftChanges(before: Record<string, any>, after: Record<string, any>): BhqDraftChange[];
export function mergeBhqDraftCorrections<T extends { form_code: string; user_id: string; draft_status: string; updated_at: string; json_payload: any; completion_state: any }>(localDraft: T | null, serverDraft: T): T;
