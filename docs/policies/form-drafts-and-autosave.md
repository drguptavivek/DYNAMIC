# Form Drafts And Autosave Policy

This policy is canonical even where implementation still lags. Code should move toward this behavior.

## Core Rule

Drafts are mutable recovery state, saved locally first and optionally backed up to the server. Submitted form responses are immutable evidence. Do not store drafts as submitted responses with a draft status.

On backgrounding, snapshot dirty answers and pause periodic autosave. On close, release the survey model, subscriptions and timers after capturing the answers. An earlier save must never mark later edits as saved. Reuse the existing worklist when returning from interviews. Memory cleanup may discard disposable display caches only. Keep pending submissions, draft answers, events, assignments and attachment files available offline.

For new Android ultrasound and ANC photos from the camera or gallery, save the original in app storage first. Try compression even for photos under 100 KiB. Preview and queue the same copy only if it is smaller. Aim for 100 KiB, with a 2,000-pixel maximum long edge on the reduced copy and JPEG quality steps of 88, 83 and 78. Allow larger files to preserve detail. Fall back to the original when conversion fails or produces no savings. Leave existing queued photos unchanged.

## Draft Scope

The Draft/Pending Forms list uses local summaries. On Android, fetch only task identity and status fields for candidate households and forms within the assignment scope. Preserve individual matching, duplicate reconciliation and future planned drafts. Resolve names in batches for displayed pages. A read failure must be distinct from an empty list.

A draft can exist only for:

- a valid scheduled task
- a valid contextual trigger
- an allowed baseline form entry point such as HHQ enrollment from the mapped frame

There is no global open-any-form draft workflow.

## Draft Identity

Resume the latest active draft for the same workflow context:

```text
form_code
form_version
task_id
subject_type
subject_id
user_id
```

`device_id` is retained as provenance but is not part of the cross-device recovery identity. The same user's latest draft for one workflow context must converge across registered devices.

Participant forms must match the complete subject ID, never only the household. A preferred draft ID is a lookup hint, not permission to restore another participant's answers. Keep separate women's drafts separate during save, resume, deduplication and sync, and reject restoration when stored participant identity conflicts with the selected task.

Draft fields should include:

```text
draft_id
draft_key
form_code
form_version
task_id
subject_type
subject_id
household_id
site_id
locality_code
prefill_snapshot_json
answers_json
completion_state_json
validation_state_json
draft_status
created_at
updated_at
submitted_form_response_id
```

Allowed draft statuses:

```text
active
submitted
discarded
superseded
```

## Autosave

Rules:

- Autosave writes locally every 30 seconds only when the form has unsaved changes.
- A newly opened HHQ does not become a draft while the interviewer remains in
  Section 1. Draft persistence starts after a successful Next transition beyond
  Section 1 or an explicit Save Draft; until then autosave, backgrounding,
  preview, and close must not create a draft. Existing HHQ drafts continue to
  autosave normally.
- Manual Save Draft writes locally immediately.
- The form-header language switch updates the interview's current locale and its existing language answer, where present. Persist the selected locale with the same draft and saved section through ordinary autosave/save/close. A locale change alone must not bypass BHQ's Section 1 deferred-draft rule or create a draft during a post-submit edit. Never recreate the interview model or replace existing answers when switching language.
- Form navigation actions save the current local draft after the destination section/page has been resolved.
- App backgrounding, navigation away, or form close should save dirty drafts before leaving.
- Failed local draft save must be visible to the field user.
- Refreshing equivalent user, locality, questionnaire or task-context objects must preserve the live interview model and unsaved answers. Reinitialize only when the draft/interview identity changes; never restore the initial draft over ongoing entry because a context object was refreshed.
- Sync uploads local active and terminal draft states through the dedicated draft channel.
- Sync returns only active drafts owned by the authenticated user and within that user's current area scope.
- Server-backed drafts remain mutable recovery data and must never enter finalized-response processing.
- Central Admin may correct backed-up active drafts of every catalogued questionnaire across sites. Site Data Managers and Site Research Scientists may correct them only within their assigned site and active assigned villages. Device-only drafts are unavailable to the portal until the worker saves and syncs them.
- Draft corrections require a reason, stale-safe preview, verification and confirmation, with before/after audit history. They change recovery answers only: they do not promote household/member state, complete tasks or generate BWQ/PEF tasks before final submission. Household/member identity and roster membership remain protected.
- Draft correction revisions sync as field patches while retaining unrelated newer offline answers and the latest saved section. Preserve differing same-field offline values in correction conflict metadata and show the updated app's review notice; never silently apply a repeated-row patch to another person. Submitted/terminal local drafts are not revived. Language corrections update the recorded language answer where present (BHQ/BWQ) and the draft locale for every form; never fabricate language answers in other forms.
- Older 0.2.33 clients accept newer whole drafts and do not retain correction acknowledgements. The server rebases verified patches onto each latest uploaded recovery snapshot, retains the original device timestamp separately from the strictly newer delivery timestamp, and keeps authorized changes authoritative while the draft is active. Server audit/conflict metadata retains displaced values. The supported recovery sequence is Save/close the draft, Sync, then reopen; an already-open interview must not be overwritten or reset during typing.

## Resume

When reopening a form:

1. Resolve task/context and prefill snapshot.
2. Load the latest active local or previously synced draft for that context when present.
3. Restore `answers_json`.
4. Restore the last active section/page when `completion_state_json` has it.
5. Recompute progress/validation from the current SurveyJS model.

If another device has already completed the same task and that completion syncs back, any local active draft for that task should be shown as superseded rather than silently reused.

Conflict rule: compare client `updated_at` values and keep the newest draft. A pulled server copy must not overwrite a newer local copy. Finalized evidence always wins over any active draft.

## Finalization

Final submission must:

1. force-save the latest draft payload
2. pass the preview/final-submit gate
3. run required validation
4. create one immutable form response
5. generate local evidence/events/tasks allowed by policy
6. mark the draft `submitted`
7. link `submitted_form_response_id`

Drafts never complete tasks, generate events, or update projections before finalization.

A stale in-flight autosave cannot revive a submitted/discarded/superseded draft. Successful finalization disables further host autosaves; a recovery-draft cleanup failure must not offer a second final submission after evidence is already saved. Local-to-server task-ID replacement uses the verified deterministic task key and exact participant/owner/area. Legacy baseline BWQ aliases have a narrow same-woman fallback; never merge separate pregnancy episodes or scheduled rounds.
