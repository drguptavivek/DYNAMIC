# Form Lifecycle And Sync Policy

## Follow-up visit context and transfer

For PFF use the matching PEF enrollment date as the first contact and prefer the most recent earlier completed PFF for later rounds. Sync supplies scoped visit dates and the enrolled husband name with effective corrections. Preserve unsent local edits. Q37 is limited to Bareilly, subject to the usual visit skips. BWQ Other Health Issues and Biomarkers require a recorded age of 18?44 inclusive.

Limit concurrent attachment uploads to two. Wait for all outcomes before pushing linked responses. Keep the saved image quality. Large pull and draft responses can use gzip when negotiated. Recheck assignments on each request and perform full-scope task repairs on the first page.

## Repeat pull performance

Native field workers may request `entity_snapshot=initial` and reuse the final page's opaque receipt on the next manual Sync. The receipt is scoped to the worker, device and previous cursor. Always reconcile assignments, form versions and pregnancy review metadata. Download changed households with their related entities. Invalidate the local receipt before applying any page and save a replacement only after all pages succeed. A missing receipt, server restart, incomplete pull or workflow conflict requires a full entity refresh. Older clients retain the full download path.

Skip a draft upload only for the same acknowledged version, worker and device. A workflow identity rejection alone cannot authorize deletion. Remove a redundant local copy only after matching accepted evidence, task identity and unchanged answers. Preserve uncertain or changed drafts for retry.

With `include_members=household_page`, only a response confirming `members_by_household_page: true` with a member array provides the complete scoped roster for that household page. Otherwise request members separately. Grouped pulls return the form manifest on the first page and check it again on every new Sync. Keep full field assignment reconciliation. Skip unchanged local task writes only after local workflow protections run. Compare household and member values even when timestamps match, and keep each page's roster writes atomic.

This policy defines how SurveyJS forms become evidence and how Expo reconciles with the backend.

## Drafts

Drafts are mutable recovery state, not study evidence.

- Drafts are overwriteable.
- Drafts save locally first and may sync through the dedicated authenticated draft channel.
- Active synced drafts may be restored after the same user signs in on another registered device.
- Draft sync is scoped to the authenticated user and their current area access.
- Draft reconciliation must not overwrite a newer local draft with an older server copy.
- Drafts do not create events.
- Drafts do not update projections.
- Drafts do not create or complete tasks.
- Drafts never win against finalized evidence.

Opening preview may save a draft, but preview is not evidence.

## Finalized CRFs

Final confirmation creates one immutable local form response.

Required metadata:

```text
response_id
form_code
form_version
task_id / task_key when task-backed
subject_type
subject_id
household_id
site_id
locality_code
answers_json
device_id
user_id
device_submitted_at
device_sequence
sync_status
```

Rules:

- Finalized CRFs are immutable study evidence.
- Finalized CRFs can be locally promoted for offline continuity.
- Local promotion records provenance back to the response.
- The generic form route and task-opened route for a form must use the same finalization path.

### Finalized attachments

- PFF reuses the same pregnancy's retained PEF ultrasound evidence without requiring duplicate first-report uploads. Sync links that PEF through its applied enrollment event when the displayed pregnancy ID differs from the canonical server ID. Keep both IDs in the scoped image context; an authoritative empty context still removes retired evidence. Additional PFF reports remain separately required when Q15 is Yes, including older cached definitions.

- A form attachment has its own stable attachment ID and sync state, linked to the finalized response ID.
- Picker cache URIs are never final storage. The field app copies a selected image into app-owned document storage before accepting it as a completed answer.
- Finalized `answers_json` stores attachment metadata only; device-local file paths stay in the local attachment outbox.
- Required attachment sets must be complete before final confirmation.
- Attachment upload is authenticated, device-bound, area-scoped, image-only, size-limited, and idempotent.
- Attachments required by a response upload before that response can be marked synced. A failed upload retains local data and the next sync retries attachment-specific upload errors. Server duplicate/rejection classifications remain held. PEF/PFF attachment ownership uses the woman identity recorded in the form, not its pregnancy subject ID. A successful upload requires the server storage-path acknowledgment.
- Server file names are system-generated. Interviewer-entered report names are metadata and never become filesystem paths.
- Server attachment paths are persisted in typed database rows and point into durable storage outside release directories.

## Local Expo Promotion

Expo may derive provisional local state from finalized evidence:

- households and members from accepted HHQ finalization
- eligible women and WQ tasks from HHQ roster rules
- pregnancy and follow-up tasks from PEF/PFF/POF paths
- Provisional Study Events in the outbox
- task state needed for offline worklists

Local projections are provisional until backend confirmation.

Correction/revisit form submissions are different from ordinary protocol submissions. They are still Form Submissions, but they stay linked to their Issue until backend/admin review. They do not create Correction Events offline and do not rewrite local authoritative workflow before central approval.

## Push

Push sends evidence and event records:

- Finalized CRFs
- task attempts
- Provisional Study Events
- provisional Task Lifecycle Events
- contextual opportunity events when present
- finalized form attachments referenced by those CRFs

Mutable drafts use a separate draft-sync endpoint. Receiving a draft must never invoke finalized-response ingest, event processing, task completion, or projection updates.

Push does not use arbitrary local projection table edits as the source of truth.

Backend ingest must:

1. authenticate user
2. enforce role and area scope
3. validate idempotency
4. store immutable evidence
5. classify primary / duplicate / invalid / held
6. append accepted events
7. apply projections and workflow decisions
8. write data-quality flags when needed
9. commit atomically per accepted record

Competing offline submissions are resolved at the protocol-opportunity level,
not by rejecting every later form from the same household:

- The first valid server commit for one deterministic task/protocol opportunity is authoritative.
- Exact retries of the same `response_id` are idempotent success, not duplicate evidence.
- A later response for the same completed opportunity is retained as duplicate evidence, moved to the device's Upload Errors view, and must not block unrelated records in the same sync.
- Woman-pathway submissions (`WQ`, `PEF`, and `PSF`) are serialized for the same household and woman so contradictory branches cannot both promote concurrently.
- Once accepted PEF evidence advances a woman into the pregnancy pathway, stale WQ/PSF evidence is retained as a workflow conflict but cannot change projections or generate tasks.
- After a conflict, Expo replaces actionable provisional tasks for that affected household with the server task snapshot. Other households and other women's valid evidence remain unaffected.

## Classification

| Classification | Meaning |
| --- | --- |
| `primary` | First valid completion for a task or valid contextual opportunity. Promotes state. |
| `duplicate_task_completion` | Later valid completion for an already completed task. Preserved as evidence, does not auto-promote. |
| `invalid_rejected` | Fails scope, structure, protocol, or form-version validation. Does not promote. |
| `held_for_review` | Conflicts with current state or needs admin review. Does not silently disappear. |

Held, rejected, duplicate, or conflicting submissions that need human handling create or update Issues. Issue resolution rules live in [Admin corrections and data quality](admin-corrections-and-data-quality.md).

## Pull Reconciliation

Backend is authoritative after sync.

Rules:

- Pull must not overwrite newer unsynced local evidence.
- If backend confirms the same response, local provisional rows become synced/accepted.
- If backend has newer accepted evidence or approved correction, backend projection can replace local projection.
- If local has newer unsynced finalized evidence, keep it active for offline routing until sync resolves.
- Reconcile by stable response IDs, task keys, event IDs, server commit sequence, and provenance.
- Finalized responses preserve their original deterministic task key independently of replaceable local task IDs. Task completion must retain the response that generated the task, rather than replacing generation provenance with the completion response.
- BHQ generated-key declarations come from its immutable finalized evidence, not the mutable task cache. Exact task-plan upload failures retry on the next sync. A BWQ whose BHQ has not synced remains a retryable dependency error; already rejected evidence stays preserved for admin review.
- After sync, local Task Worklists collapse to the authoritative current Tasks. Superseded or withdrawn provisional work remains visible through Form Submission, Issue, and event history rather than as actionable current work.

## Time

When a clock warning is active, returning from settings or the foreground timer can request authenticated server time alone. A verified sample close to the corrected device time can repair a future clock mark. Preserve rollback protection when offline.

Study-data sync is manual only: use the labelled Sync controls. Startup, login, PIN unlock, foreground/focus, reconnect and final submission do not upload or download study data. Worklist pull-to-refresh reloads the local cache only. Keep authentication renewal, local autosave, clock checks and local worklist refresh independent of data sync. Manual Sync immediately locks worker-edit windows for all pending questionnaires before taking upload snapshots; the selected response and matching event must reflect the same latest correction. Pending task-plan evidence excludes only tasks withdrawn by that local edit, while retaining independently closed work. Removed attachments remain archived locally and are excluded from upload.

- Protocol dates are `YYYY-MM-DD` calendar dates.
- Do not convert protocol dates to UTC instants.
- Device wall-clock time is audit/fallback metadata, not the only ordering authority.
- Device ordering uses `device_sequence` locally.
- Server ordering uses `server_commit_sequence` after sync.

Network requests bound both headers and body decoding. Interrupted or incomplete successful responses retain pending records; only fully decoded server classifications acknowledge evidence. Retry idempotent reads at most once; an uncertain write retries through the next normal idempotent Sync. Refresh the stored session before authenticated Sync requests, show upload/draft batch progress, and keep offline startup checks shorter than bulk downloads. Malformed successful authentication payloads are temporary failures, never proof of session revocation.
