export type BhqDraftChange = { path: (string | number)[]; before: unknown; after: unknown; member_identity?: Record<string, unknown>; member_names?: unknown[]; array_contexts?: { path: (string | number)[]; index: number; length: number; identity?: Record<string, unknown>; row?: unknown; after_row?: unknown }[] };
export type BhqDraftRevision = { revision: string; changes: BhqDraftChange[]; locale?: { before: string; after: string } };
export function createBhqDraftChanges(before: Record<string, any>, after: Record<string, any>): BhqDraftChange[];
export function mergeBhqDraftCorrections<T extends { form_code: string; user_id: string; draft_status: string; updated_at: string; json_payload: any; completion_state: any }>(localDraft: T | null, serverDraft: T): T;
