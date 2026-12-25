# Admin Corrections And Data Quality Policy

Historical clinical UF submissions and drafts retain their original clinical definition for viewing, labels, validation and corrections. Upload-only UUF submissions select the new upload definition from their saved marker/report fields. Mixed exports include both field sets with the existing PII masking; selecting the new UUF definition must never hide historical scan measurements or turn an old clinical correction into an upload-only submission.

This policy defines correction and data-quality boundaries.

## Finding submitted forms

In **Filled forms**, choose a form and enter a household ID, individual ID, member name, subject or response ID. Click **Search** to load accepted primary submissions. For PEF and PFF, use the woman?s individual ID or name. The worklist can display the household head?s name. Select **PEF** and verify the woman and enrollment date before opening the editor. Each PEF lists its submitted PFF visits with separate edit buttons. Planned tasks and drafts do not count. Preview the PFF schedule, review any affected drafts and confirm the correction. A successful field Sync applies the revised schedule. Completed visits stay in the history.

The list uses the same correction roles, active village assignments and data access checks as the editors. An applied pregnancy event can identify a legacy PEF or PFF with a different display ID. Conflicting participant links require review. Never select a woman by household alone.

## Correction Ownership

Admin corrections are backend/admin-originated only.

Expo must not originate:

- admin corrections
- approval or rejection events
- central arbitration
- user-management events
- role-management events
- master-data mutation events

Expo may display backend-originated correction/data-quality status when field users need context.

## Issues And Review Roles

Issues are not Tasks. They are review items that may appear beside Tasks in field or admin surfaces when users need to understand blocked work, sync problems, or data-quality conflicts.

Rules:

- Issues may be created automatically by backend ingest/classification or manually by authorized users.
- Issue source values are `system`, `field_worker`, `local_data_manager`, and `central_data_manager`.
- Issue source is immutable provenance. Escalation or reassignment changes status or assignment, not source.
- Manually created Issues must be typed and linked to the relevant area, household, person, Task, or Form Submission when known.
- Field-created Issues may be visible immediately offline on the creating device and sync later.
- Field-created Issues annotate local workflow by default. They block or disable workflow only when a system rule or backend/admin review applies a blocking decision.
- Issue types are centrally configured with only a name and short description. Field users may choose `Other, describe`, but they must not create arbitrary new Issue types.
- Site and Central Data Managers may change Issue Type with history. Field workers may edit Issue Type only for their own local unsynced Issues.
- Site and Central Data Managers may edit Issue title or description with history. Field workers may edit title or description only for their own local unsynced Issues.
- Field staff may link any Issue to a saved, drafted, synced, or submitted Form Submission when relevant.
- Site and Central Data Managers may add or remove linked Form Submissions with history. Field workers may add links, but must not remove synced links.
- Draft-linked Issues remain local field context until the draft becomes a Form Submission. Reviewers see the form link only after final submission or an explicit field-revisit workflow shares it.
- Field workers may see Issue status and effects in plain language.
- Field workers may add Issue comments when the Issue is visible to them or when completing a linked correction/revisit task.
- Site Data Managers propose resolutions for Issues in their assigned area and add supporting notes.
- Central Data Managers approve, reject, or return proposed resolutions to Site Data Managers.
- Resolution proposals are originated only in online admin/data-manager surfaces.
- Offline field app workflows must not originate Resolution Proposals, approval events, or Correction Events.

Issue comments are separate discussion records linked to an Issue. They store free-text discussion, evidence, or context with author, time, and source. They do not approve corrections and do not create workflow changes by themselves.

Issue comments must not be hard-deleted. The author may edit a comment for 20 minutes after creation. Later changes require a new comment or an admin redaction with reason.

Offline comment edits may use device time for the local 20-minute edit window. Sync must preserve device timestamps and server received timestamps for audit.

Resolution Proposals are structured review records. Their primary reviewer question should be plain language, such as:

```text
Which form should be used?
```

Resolution choices compare concrete Form Submissions, for example:

```text
Original HHQ submitted YYYY-MM-DD
Updated HHQ submitted YYYY-MM-DD
None of these forms
Other, describe
```

The system may derive linked outcomes such as accepted, superseded, duplicate, rejected, or field revisit requested from the approved choice. Reviewers should not have to choose from abstract technical classifications when comparing forms.

Resolution Proposals may include structured notes or rationale fields, but they do not have a separate comment thread. Discussion stays on the Issue comments.

Only one Resolution Proposal may be active for an Issue at a time. Site Data Managers may revise the active proposal with history before central review. Central Data Managers do not edit proposals; they approve, reject, or return proposals to the Site Data Manager. Rejection requires a reason and returns the Issue to site review unless Central explicitly closes it as no action. Returned Issues may receive a revised or new proposal.

Site Data Managers may propose closing an Issue with no action. Central Data Managers approve close-no-action proposals. Central Data Managers may close central-created or central-owned Issues with no action directly.

Issue assignment defaults from area and role. Site or Central Data Managers may explicitly assign an Issue to a person for accountability.

Issue priority is separate from status and assignment. Use only `normal` and `urgent` priorities unless the active policy is revised.

Field workers may mark their own manually created Issues as urgent. Site and Central Data Managers may change Issue priority. System-created urgent Issues require configured system rules.

Urgent Issues created offline notify the Site Data Manager only after sync. Offline UI may show that the urgent Issue is waiting to send.

Issue history is a first-class audit trail visible in admin. It should include status changes, Issue Type changes, title/description edits, assignment changes, priority changes, linked Form Submission changes, proposal revisions, central decisions, and recalculation outcomes.

Field workers see current Issue status, their own comments, system/status messages, relevant field-action history, and Local/Central decision outcomes that affect field work. Manager comments are hidden from field staff. Full Issue audit history is for admin/data-manager surfaces.

Site and Central Data Managers share manager comments and full Issue audit history within their permitted scope.

## Issue Views

Field, Site Data Manager, and Central Data Manager surfaces may offer both household-first and issue-type-first views over the same Issues. Permissions control actions, not whether the user can use a view.

Issue View filters should use consistent labels:

- Area
- Household
- Person
- Issue type
- Issue status
- Form
- Form status
- Has open issues
- Source
- Created by
- Assigned to
- Priority
- Submitted between
- Last changed
- Sync status

Issue View sort options should include:

- Newest first
- Oldest first
- Last changed
- Household
- Issue type
- Issue status
- Assigned to
- Priority

Urgent is available as a filter and sort option. Do not force a priority-first default sort unless this policy is revised.

## Raw Evidence

Corrections do not edit raw Finalized CRFs.

Rules:

- Original Finalized CRFs remain immutable.
- All Form Submissions remain preserved, including original, updated, duplicate, superseded, rejected, and field-revisit-requested submissions.
- Corrections append correction events with actor, reason, review state, source reference, and either value-level changes or accepted Form Submission references.
- Approved corrections update typed projections.
- Corrections that affect future work recalculate future uncompleted tasks.
- Completed history is preserved.

## Verified Member And BWQ Workflow Corrections

Central Admin and own-site Site Data Managers/Research Scientists may correct verified mistakes in recorded member sex, age at BHQ, marital status at BHQ, and the pregnancy answer of the latest accepted BWQ. This online, audited workflow is an authorized exception to general central approval for those configured fields. It does not grant arbitrary database editing or authority to rewrite completed clinical history.

- The server owns the editable field registry, choice codes and validation. Pregnancy choices retain BWQ codes 1, 2 and 98. Pregnancy correction requires an accepted BWQ source; it corrects that interview, not a newly discovered pregnancy today.
- Show current values and a no-write preview of before/after values, missing tasks to create and unfinished tasks to withdraw. Require a reason, explicit verification and final confirmation. Recompute under transaction locks and reject a stale preview if evidence, projections, tasks, drafts or the planned impact changed.
- Preserve raw BHQ/BWQ submissions, completed work, saved drafts, household identities and worker allocations. Correction events retain the actor, reason and source. A BWQ answer override belongs only to its exact accepted source response; it must not silently override a later interview.
- Recalculate existing study rules, never infer pregnancy from age. An eligible member without an accepted BWQ receives missing BWQ work first. With accepted BWQ evidence, use its completion anchor and the existing shared PSF/PEF planner. BWQ pregnancy detection retains the normal PSF schedule; PEF enrollment follows the existing surveillance cancellation rules.
- Synchronize typed member/eligible-woman/pregnancy state and create only missing deterministic tasks. Only unfinished work made invalid by the correction may be superseded, with an explicit correction reason. Restore a same-key task only if this correction workflow previously withdrew it; never reopen completed or independently cancelled work.
- Stop for review when the proposed correction conflicts with later accepted clinical/surveillance work, enrolled or completed pregnancy history, terminal study state or a draft on work that would be withdrawn. Failed persistence must roll back all correction and task writes.
- Inferred birth dates follow a corrected BHQ age; reported dates of birth are not silently rewritten. Original source answers and ordinary mobile questionnaire/task-generation flows remain unchanged.
- Existing apps receive corrected typed member data and authoritative tasks on normal sync. Clinical/LMP answer editing and correction-aware clinical prefill are outside this field registry and must be separately implemented before exposing those fields.

## Full Saved BHQ Corrections

The member correction surface offers the complete submitted BHQ and accepted BWQ, HRF, PEF, PFF, UF, PSF, POF, BAF, SBF, NFF and CDF for verified answer corrections. All twelve questionnaires also have a separate incomplete-draft editor; draft corrections never promote workflow.

- Load the saved BHQ plus its response-scoped correction history, including later verified member corrections, before editing. Render labeled questionnaire controls and existing roster entries rather than an editable JSON payload.
- Preserve the original finalized `answers_json`. Store each corrected top-level answer as an audited, source-response-specific correction event with actor, reason and before/after JSON values. Corrected answers are administrative effective values, not replacement raw evidence under the same response ID.
- Keep household/site/village/structure/member identifiers, registry provenance, roster membership and entry order protected. Counts and eligibility are derived. Adding/removing members or transferring identities requires a separate verified workflow.
- Require a no-write preview, reason, explicit verification and final confirmation. Recheck current role, area permissions, source, corrections, projections, saved drafts and task state under transaction locks; reject stale previews.
- Apply the existing verified member workflow rules for changed sex, BHQ age or marital status. Update supported household and member projections without resetting later residency, tracking, clinical or completed-task history. Corrected BHQ interview dates reconcile unfinished canonical HRF and baseline BWQ schedules. Verified dwelling exclusion/refusal corrections withdraw unfinished descendants; reopening restores only work closed by that correction. Revisit/incomplete transitions, active drafts and contradictory accepted clinical history require explicit review.
- BHQ and BHQ Members exports, administrative saved-form views and BHQ replay resolve approved BHQ corrections. Ordinary mobile sync retains immutable finalized evidence and sends corrected typed household/member state and authoritative tasks through the existing channels. Existing drafts are not overwritten.

### Full submitted questionnaire corrections

- Household Members lists the selected member's accepted BWQ/HRF/PEF/PFF/UF/PSF/POF/BAF/SBF/NFF/CDF submissions (household HRF and explicitly linked children included) by questionnaire, date, version and response ID. Each correction targets one exact accepted response, including when several PFF visits exist; another member's response, a duplicate or a different household cannot be selected by forging its ID.
- The same active Central Admin, Site Data Manager and Site Research Scientist permissions apply to list, context, image reads, preview and save. Site roles require their current account site and an active matching-role assignment for the exact village. Empty, expired or former-role allocations do not grant access. Central Admin bypasses site and raw-form/PII profile restrictions.
- Reuse labeled questionnaire controls, nested recorded rows, reason, before/after/task-impact preview, verification and final confirmation. Preserve identity/source-prefill fields, derived values, repeated-row membership/order and uploaded attachment provenance. Display uploaded images through authenticated, scope-checked reads; replacing uploads or adding/removing clinical-history rows requires a separate verified workflow. Changed answers and newly applicable required fields are validated server-side against the published questionnaire. Existing legacy omissions are not silently filled or erased.
- Raw finalized submissions, original submission timestamps and completed tasks remain immutable. Save source-specific `clinical_form_correction` events plus the existing correction audit and a domain event atomically. Recheck actor, areas, evidence, effective answers, projections, drafts and task state before saving; stale previews and failed audit persistence leave all changes unapplied.
- A pregnancy-answer correction on the latest accepted BWQ invokes the existing verified member workflow planner. Only missing deterministic work is created and invalid unfinished work withdrawn; clinical evidence and active drafts retain the existing review guards. The four-field correction shortcut and the full editor resolve the same effective pregnancy answer.
- Latest BWQ interview-date corrections reconcile the canonical PEF/PSF schedule; pregnancy-only corrections retain the existing member workflow planner. PEF enrollment-date and ultrasound-availability corrections replan only unfinished PFF/UF work. Negative on-spot UPT corrections close the enrollment pathway and resume eligible PSF work. PFF pregnancy-status/outcome-date corrections reconcile POF or the enrollment PFF schedule and eligible PSF resumption. Use the canonical event-core planners for desired descriptors, without rerunning normal submission side effects.
- Preview all task creations/restorations and withdrawals. Save effective answers, typed pregnancy/woman state, audit events and task changes in one transaction. Withdraw obsolete unfinished tasks with `superseded` status and `clinical_form_correction` closure; never hard-delete them. Repeated corrections can restore only matching correction-owned closures (or specific normal pregnancy closures when reversing that pathway), not independent refusals or completed visits. Completed semantic protocol rounds do not regenerate under date-shifted keys.
- Active drafts on work to be withdrawn, ambiguous pregnancy identity, parallel active pregnancies, conflicting later accepted outcomes and death-status changes require longitudinal review. Never discard accepted work to force a revised schedule. Other unimplemented lifecycle/identity transitions remain guarded. Ordinary answer corrections leave scheduling unchanged. Persist typed clinical audit patches so replay retains approved dates/status while respecting later accepted lifecycle evidence.
- Administrative exports, submitted-form views and accepted clinical replay resolve the same source-specific effective answers. Manual field sync sends withdrawn tasks as terminal rows and sends current replacement tasks through the existing task channel; no APK change is required for this server schedule reconciliation. Field sync preserves immutable finalized payloads and does not overwrite existing device drafts or completed forms. Updating already-cached clinical prefills requires a separate correction-aware mobile channel and release.

### Additional correction planners

- PSF recalculates its shared tracking disposition and conflict checks. Corrected stop conditions withdraw only that woman's unfinished pathway; restoring tracking restores correction-owned or appropriate protocol closures without reopening completed visits. Detection uses the deterministic pregnancy identity. Later accepted clinical evidence, parallel pregnancies and ambiguous ownership require review.
- UF uses the published `uf_edd_by_ultrasound` field for effective EDD (legacy `uf_edd` is a fallback only when the canonical key is absent). It does not invent new task effects. Later accepted scans take precedence on replay.
- POF uses canonical birth-ranked BAF and postpartum PSF plans, preserves stable child IDs, and updates its exact outcome/unused child projections. Removing an existing child rank or contradicting accepted child work requires identity/history review. Earlier outcomes cannot restart surveillance over later tracking stops or another pregnancy.
- BAF, NFF and CDF correct only their explicitly linked child's projections and unfinished NFF/SBF/CDF/VA plans. A BAF death correction without a verified recorded death date requires review; interview dates are not invented as death dates. SBF has no answer-driven task generator in the current protocol, so its ordinary answer corrections do not invent scheduling effects.
- HRF corrections preserve recorded roster membership and line numbers, update existing identified members, derive its published eligibility, and reconcile their unfinished canonical BWQ work. Missing identities and household relocation/incomplete lifecycle changes require review.

### Reopen a mistakenly excluded household

- Households offers an online reason, preview and explicit-confirmation action to Central Admin and assigned-site/village Site Data Managers and Scientists. Central Admin has all-site access. Only a saved BHQ exclusion, exhausted revisit or explicit refusal can authorize reopening; independent closures, accepted downstream work, active drafts or unfinished work require review.
- Reopening preserves raw answers, original submission times, completed history and worker allocations. It appends audited household/task evidence, classifies prior exclusion submissions as previous revisits, sets baseline enrollment to pending and creates one new authorized BHQ opportunity. It does not reactivate old downstream tasks or declare the household enrolled without a newly filled BHQ.
- The household remains assignable through the existing worker-assignment page. Sync resends changed source classifications using their update timestamp; unchanged raw evidence is retained. New app code waits for all pull pages before exposing the reopened BHQ task, so an old cached exclusion cannot cancel it. Released 0.2.42 may require two manual Syncs; reinstalling or clearing app data is unnecessary.
- Ingest checks the audited reopening marker and exact new task (or its normal revisit descendants). Household replay must not reapply superseded exclusion evidence over the approved reopening.

## Backed-Up Form Draft Corrections

- The Form drafts portal lists active, server-backed drafts for all twelve questionnaires. Central Admin has all-site access; Site Data Managers and Site Research Scientists require their account site and active assigned villages, plus raw-form/PII access. Draft ownership, task/context and member identities cannot be transferred by editing answers.
- Reuse the filled-BHQ controls with incomplete-draft validation, a reason, no-write preview, verification and final confirmation. Save audited field corrections and a correction revision atomically with the active draft, rejecting stale previews or a draft whose task/interview has finalized. Drafts produce no clinical projections or follow-up tasks until normal final submission.
- Preserve the worker's section, checklist progress, unrelated newer answers and immutable submitted evidence. Sync applies only unacknowledged verified field patches. Same-field conflicts retain the displaced local value for review and display the verified corrected value with a worker notice. A roster identity mismatch fails visibly rather than modifying another person. Corrected language must update both the answer and recovery locale; unsupported display locales cannot be newly selected.

## Form Submission Review

Form Submission Status is separate from the open Issue flag/count.

Reviewer/admin Form Submission statuses:

- `under_review`
- `accepted`
- `superseded`
- `duplicate`
- `rejected`
- `field_revisit_requested`

Rules:

- `has open issues` is a flag or count, not a Form Submission Status.
- A Form Submission can have open Issues while it is under review, rejected, field-revisit-requested, superseded, or accepted.
- `accepted` means the Form Submission is used for current authoritative projections and workflow.
- `superseded` means the Form Submission remains preserved but another related Form Submission is accepted for current projections and workflow.
- `duplicate` means the Form Submission repeats already accepted work and does not change projected state.
- `rejected` means the Form Submission must not drive workflow or projected state.
- `field_revisit_requested` means field action is needed before the Issue can be resolved.

Submission Comparison should be generated on demand from related Form Submissions and current rules.

Comparison must show:

- question and choice labels rather than raw field names
- source variable IDs only in technical/detail views
- changed answer values
- added or removed repeat-group rows
- changed derived eligibility, outcome, or routing values
- changed workflow impact in plain language
- reviewer comments separately from answer changes

Repeat-group comparison must match rows by stable ID when present. If ID is missing, use age and sex as required matching cues, show name or relation when available, and mark uncertain matches instead of silently auto-matching them.

Approved Resolutions should store a compact human-readable comparison summary for audit. The full Submission Comparison can still be regenerated on demand from preserved Form Submissions and current rules.

## Correction Events And Recalculation

Approved Resolutions become authoritative through backend/admin events.

Rules:

- If an Approved Resolution accepts a Form Submission that changes projected state or workflow, create a Correction Event.
- Correction Events are based on the accepted Form Submission plus the Approved Resolution.
- Correction Events are not created from Issue comments alone.
- Correction Events are backend/admin-originated only.
- Correction Events update typed projections and recalculate affected current and future uncompleted Tasks.
- If recalculation fails or creates a new conflict, create or update an Issue instead of silently leaving projections stale.
- If approval does not change the currently accepted Form Submission or workflow state, it may close the Issue without creating a Correction Event.

After sync, field Task Worklists collapse to the authoritative current Tasks. Superseded or withdrawn provisional work remains available through Form Submission, Issue, and event history, but should not remain actionable as current field work.

## Field Revisit And Correction/Revisit Tasks

When an Approved Resolution requests a field revisit, create a new correction/revisit Task linked to the Issue and relevant Form Submissions.

Rules:

- Do not reopen the old protocol Task.
- Correction/revisit Tasks appear in the same Task Worklist as protocol work.
- Correction/revisit Tasks must be clearly labeled as correction or revisit work.
- Completion creates a new Form Submission linked to the Issue.
- Completing a correction/revisit Task does not automatically supersede an older Form Submission.
- If the Issue has a Site Data Manager assigned, the returned Form Submission goes back to site review before central approval.
- Centrally managed Issues may return directly to central review.
- Correction/revisit Form Submissions do not create Correction Events offline.
- Ordinary protocol Form Submissions may still create Provisional Study Events for offline continuity.

## Recalculation Triggers

Corrections require downstream recalculation or central review when they affect:

- `site_id`
- `locality_code`
- `structure_map_id`
- `household_number`
- `member_number`
- sex
- date of birth / age
- marital status
- household membership/residency
- pregnancy status
- LMP / dating / expected delivery fields
- birth outcome
- stillbirth
- child death
- any field used for eligibility, routing, task generation, or schedule anchors

Identity-key corrections must either rebuild dependent IDs transactionally or hold the case for central review. They must not orphan dependent rows.

## Duplicate Evidence

Offline duplicate task completions are valid evidence.

Rules:

- First valid task completion is primary.
- Later valid completions for the same task are preserved as duplicate evidence.
- Duplicate completions do not re-promote domain state automatically.
- Duplicate completions create data-quality flags for review.

## Data-Quality Flags

Create data-quality flags for:

- duplicate task completions
- scope conflicts
- impossible identity changes
- conflicting pregnancy/birth/child outcomes
- correction effects that need central review
- backend/Expo classification mismatch after sync

Flags must link to the relevant household, subject, task, primary response, duplicate/held response, event, and review state where available.


## Reviewing Drafts On Tasks Withdrawn By A Correction

- A verified member/BHQ/BWQ/PEF/PFF correction may withdraw unfinished tasks with active server-backed drafts only after the authorized reviewer opens each exact draft and explicitly confirms its withdrawal. Show the recorded questionnaire answers read only, plus otherwise hidden/legacy saved values. Review uses the existing Central Admin or exact assigned-site/village Site Data Manager/Scientist scope; field staff and supervisors cannot review or approve these corrections.
- Bind each acknowledgement to a fingerprint of that saved draft revision. Any changed answer, status, timestamp, task linkage or ownership requires a new review. Acknowledging an unrelated draft cannot bypass task, evidence or clinical-history guards. Saving remains a separate preview/verification/final-confirmation action.
- Apply the correction, task changes, draft archival and audit records in one transaction. Retain draft payload and section progress; set the draft to superseded with server-authored `completion_state.admin_workflow_withdrawal` metadata. Never hard-delete submitted forms, draft answers or attachments. Nested household/member corrections archive each affected draft once.
- Manual sync returns these archives as user/scoped draft tombstones alongside authoritative terminal tasks. Reject revival from an old active backup, a replacement draft ID or a later phone clock; never trust a client-supplied withdrawal marker. A delayed first backup for an already withdrawn correction task is archived. Updated app clients preserve newer local answers in the local archive, stop reupload/resume/autosave and archive exact duplicate aliases of the same task context. Existing completed submissions are not changed.
