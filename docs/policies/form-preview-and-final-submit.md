# Form Preview And Final Submit Policy

This policy is canonical even where implementation still lags. Final submit requires preview first.

## Core Rule

Every questionnaire must require a review preview before final submission.

Preview is not evidence. Preview may save a draft. Only final confirmation creates immutable evidence.

## Preview Model

Use a custom cross-questionnaire preview surface rather than SurveyJS built-in final preview when the app needs consistent behavior across forms.

Rules:

- The same preview path is used from the Preview button, Table of Contents preview item, and final-submit gate.
- Opening preview first saves the current local draft.
- Preview renders from the saved local draft payload.
- Preview shows available answers in form order.
- Repeating groups render as compact tables.
- Form-specific review panels can exist before final preview, but final preview is the last review gate.

## Final-Submit Gate

Final submission is blocked unless:

1. preview has been opened for the current answer payload
2. the answer signature still matches the previewed payload
3. required SurveyJS/runtime validation passes
4. the user confirms final submission from the preview surface

Every form must show a separate final-submission confirmation before writing evidence. Cancelling keeps the preview and answers available. After successful persistence, show a submission acknowledgement and wait for the user to dismiss it before leaving the form or showing any form-specific follow-up notice. Failed saves must not show a success acknowledgement.

Confirmation and acknowledgement titles, messages and buttons follow the questionnaire's selected language. Their translation entries belong to each form's app-popup inventory in the admin editor and translation CSV export/import.

Any answer change after preview clears preview confirmation and requires preview again.

## Preview Contents

Scalar values:

- show field/question label
- show display value when choice labels can be resolved
- show `-` for empty values

Repeating values:

- show a compact row table
- use form-specific adapters when raw JSON would be unreadable
- HHQ member preview must include member number/name, age, sex, relation, and WQ eligibility

Derived summary duplicates should not crowd preview when the base field is already shown.

## Pending questionnaire correction window

Only a newly finalized, pending questionnaire on its original device may be corrected by its submitting worker for at most ten minutes from the original `submitted_at`. This applies to all twelve bundled forms, including BHQ, BWQ, PEF and PFF. Completed Forms exposes the edit action only while the device's durable window grant remains valid. Only one successful correction save is allowed per submission. Opening, closing, cancelling, previewing or a failed save does not consume this opportunity. The correction revision is the durable marker, committed atomically with the corrected response and tasks; once present, both edit entry and repository saves must refuse another correction, even if time remains or a grant is missing. Existing revision evidence from earlier app versions also consumes the opportunity. Edit mode must not display Save Draft controls or draft-status text and must never write manual or automatic drafts. Every save rechecks ownership, pending status, deadline, source revision and task impact. Editing never changes the response identity or original submission time. Local revision evidence preserves the prior response and unsent promotion event; only the effective pending payload is updated before its first upload. Household, person, pregnancy and child identities remain fixed. Existing BHQ exclusion/early-stop restrictions retain the data-manager review flow.

Before saving, show tasks to create/restore and unfinished tasks to withdraw. Keep stable task identities and completed evidence. Reconcile only affected provisional tasks and typed state atomically with the pending response, unsent events and revision evidence. Use the normal shared study rules and the original task/subject context; editing is not a second final submission. Preserve original task completion, attachment ownership, other household members and independent clinical work. Any existing descendant submission or active draft blocks worker correction; completed or unrelated closed tasks must not be reopened. A correction may restore its own provisional closures while preserving completed work, but a successful worker edit never opens a second editing opportunity. Missing recovery context or conflicting later changes must fail closed rather than partially rewriting workflow.

Before opening a linked next task while its source form's window is active, name the source and next questionnaire and warn that continuing permanently ends source editing. Follow exact response/task provenance and pregnancy/child context, including dependent visits in a repeated series; do not lock an unrelated woman's or household's form. Preserve the legacy BHQ-to-BWQ/direct-PEF guard. Cancel/dismiss must leave the window and form/task state unchanged; Continue persists the lock before navigation or direct-task creation. Manual Sync permanently ends all pending form editing before network work begins, including when the network subsequently fails. Expiry, logout/login, restore, reinstall or another edit never grant a replacement window. New Android grants retain original wall-clock and device-boot monotonic anchors plus an elapsed-time high-water mark, so an ordinary same-boot process restart continues only the original remaining time. Sleep or forward wall-clock movement may shorten but never renew the deadline. Completed Forms keeps a nondecreasing display clock, honors the grant's shorter remaining time, durably closes observed expiry and rechecks eligibility on foreground resume. Missing/corrupt timing evidence, backward-clock anomalies, detected monotonic resets or unavailable continuity close editing conservatively; legacy process-clock grants cannot be renewed after a restart. Without a native boot identifier, reboot detection is limited to the available counter/clock evidence. This offline deadline remains best effort, not protection against arbitrary device/storage tampering. Once locked, use authorized admin corrections. Warning, edit-confirmation and task-impact text belongs to each form's translatable app-popup inventory.

Before a next-task warning or parent lock, route/provider entry and resuming an existing contextual PEF task must validate that the fresh target matches the requested form and can actually open. Unsupported, disabled, closed or future tasks cannot consume a parent's edit opportunity. An explicit source-response link must also agree with any known participant, pregnancy or child identity; household-level parents may legitimately generate person-level tasks. New contextual PEF creation retains its pre-creation warning and source provenance.

## Completion Path

After Confirm and Submit passes:

1. create the immutable local form response
2. generate task events when task context is available
3. mark the active draft submitted
4. refresh submission/task state
5. return the user to the appropriate form/task route

No downstream state changes may happen from preview alone.

PFF Q13 uses the same ultrasound-report collection control as PEF: one to five dated reports, with one or two images per report. Keep the existing `pff_first_ultrasound_report_image` field identity and Q13 Yes/No routing. Drafts, pending corrections and final submissions retain every image and its report/image sequence and scan date. Older single-image PFF answers remain readable and uploadable; opening them in the new control retains the original image without inventing a scan date. ANC images remain single-image controls.
