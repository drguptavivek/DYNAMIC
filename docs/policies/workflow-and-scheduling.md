# Workflow And Scheduling Policy

This policy defines task generation, anchors, windows, and task lifecycle rules.

## Task Opening

Field users can open forms only from:

1. scheduled follow-up tasks
2. event-triggered immediate tasks
3. valid contextual trigger buttons that create an allowed opportunity

There is no global open-any-form workflow.

## Form Submission Triggers

Finalized form submissions can trigger cohort events. The trigger is shared kernel behavior in `@dynamic/event-core`; backend and Expo must not keep separate form-specific event builders for the same field-originated event.

The trigger receives:

- finalized response identity and timestamps
- raw `answers_json` evidence
- known cohort/task context, such as household, woman, pregnancy, or child ID

The trigger returns:

- canonical Study Event envelope
- event-owned projection result when applicable
- deterministic task descriptors
- data-quality flags when applicable

Current trigger map:

| Form | Event owner | Event |
| --- | --- | --- |
| HHQ | `householdBaselineConfirmed` | `household_baseline_confirmed` |
| WQ | `wqCompleted` | `wq_completed` |
| PEF | `pregnancyEnrolled` | `pregnancy_enrolled` |
| PFF | `pregnancyFollowupCompleted` | `pregnancy_followup_completed` |
| POF | `pregnancyOutcomeRecorded` | `pregnancy_outcome_recorded` |
| BAF | `birthAssessmentCompleted` | `birth_assessment_completed` |
| CDF | `childDeathRecorded` | `child_death_recorded` |
| VA | `verbalAutopsyCompleted` | `verbal_autopsy_completed` |

Rules:

- One cohort event type has one owning event file under `packages/event-core/src/events/`.
- Form-specific field extraction for event payloads belongs in the shared form-submission trigger layer.
- Backend and Expo callers adapt storage only: response rows, event outbox/domain-event tables, projection tables, task tables, and sync status.
- Drafts never trigger events.
- PEF Q7 on-spot UPT is shown only in Bareilly (site 1), when Q6 is `No`. Other sites skip Q7 and continue to Q8; irrelevant Q7 answers are cleared when restoring their drafts.
- A finalized PEF with Q7 on-spot UPT result `Negative` is an early-stop outcome:
  it does not emit `pregnancy_enrolled`, closes any provisional active pregnancy,
  and restores the woman's previously suspended PSF tasks. If no PSF series
  exists, it starts one from the pregnancy-detection date.
- A finalized PFF with Q10 `No, not pregnant anymore` ends after Q15 and creates
  the Pregnancy Outcome Form task. Q10 `No, never pregnant` ends after Q10,
  closes that pregnancy and its remaining PFF tasks, and resumes only PSF tasks
  suspended for pregnancy detection/enrollment whose windows have not expired.
  If no actionable PSF task remains, start a new PSF series for that woman
  without reviving completed history or expired rounds.
- Held or duplicate submissions may produce held events for evidence and data-quality review, but must not generate workflow tasks.
- Offline Expo promotion is provisional but must use the same shared trigger outputs as backend promotion.
- An actionable PEF or later pregnancy-pathway task suppresses stale actionable WQ and PSF tasks for the same woman. This precedence is subject-scoped; it must not suppress another woman's work in the household.
- An accepted PEF normally blocks later PSF evidence for that woman, except after
  accepted PFF evidence establishes she was never pregnant and no pregnancy
  remains active. This permits the resumed PSF series to sync.

## Deterministic Task Keys

Task keys must be deterministic:

```text
household_id|subject_type|subject_id|task_type|protocol_visit_label|target_date|rules_version
```

Rules:

- No hidden `new Date()` anchors inside workflow generation.
- No random task identity when deterministic protocol identity exists.
- Same accepted event plus same projection snapshot and rules version must produce the same task keys in backend and Expo.

## Anchors

| Series | Anchor |
| --- | --- |
| HRF | HHQ baseline completion date |
| WQ | HHQ roster eligibility event |
| PSF | WQ completion / woman's pregnancy-surveillance eligibility start date |
| PEF | WQ/HRF pregnancy detection event |
| PFF | PEF completion or accepted pregnancy enrollment date |
| UF | ultrasound availability event |
| POF | pregnancy outcome suspected/completed event |
| BAF | accepted birth outcome event |
| NFF | child birth date or accepted birth outcome date |
| CDF | child death detection/recorded event |
| VA | stillbirth or child death date + 30 days |

Late completion does not shift future anchors.

## Repeated Series

Repeated scheduled series use current-due behavior:

- HRF, PFF, and NFF complete the current due task only.
- PFF planned modes alternate by protocol round: the first is in-person
  (`face_to_face`), the second telephonic, then in-person and telephonic again.
  The interviewer may choose either mode in the PFF dropdown. Store that actual
  mode in the submitted form separately from the task's planned mode; it never
  changes the mode of later scheduled rounds.
- Missed old rounds are preserved as missed/superseded/reportable.
- Do not backfill old rounds as if they happened on time.
- Do not emit a wall of future actionable tasks.
- Future planned tasks may exist for UI/context, but actionable work should be current due/next protocol-needed work.

## Windows

Each scheduled task stores:

```text
anchor_date
window_start
on_time_start
target_date
on_time_end
deadline_date
```

Rules:

- Windows for repeated series should be non-overlapping.
- A task deadline and the next task window start must be exclusive.
- `on_time_start` and `on_time_end` must sit inside the valid window.
- Window rules are protocol-versioned.

Current working rules:

- PFF monthly labels map to day offsets from enrollment, e.g. `M4 = Enrollment + 120d`.
- NFF labels map to day offsets from birth, including `4.5m = Birth + 135d`, `7.5m = Birth + 225d`, and `10.5m = Birth + 315d`.
- VA target is stillbirth/death date + 30d, with field opening disabled until VA JSON exists.

## Task Lifecycle

Allowed lifecycle concepts:

```text
planned
due
in_progress
completed_on_time
completed_late
missed
cancelled
superseded
closed_final_reason
disabled
```

Rules:

- Completing a task requires a primary accepted response or explicit close event allowed by task type.
- Duplicate task completions remain evidence and data-quality work; they do not complete the task again.
- Failed attempts increment by task attempt event.
- Failed-attempt limits are task-type rules.
- After the configured failed-attempt limit, ask for final close reason. Do not auto-close.
- Disabled tasks cannot be opened, completed, or closed by field users.

Correction/revisit Tasks are Tasks created from Issues or Approved Resolutions. They share the same Task Worklist as protocol Tasks, but completion returns a new Form Submission to the Issue review flow. Completion does not automatically supersede prior Form Submissions or create Correction Events without central approval.

## Track End Events

Certain events end active tracks and cancel future uncompleted tasks:

- POF ends PFF for that pregnancy.
- Child death ends NFF and starts CDF/VA as applicable.
- Stillbirth starts SBF/VA as applicable.
- Woman death, permanent outmigration, hysterectomy, permanent ineligibility, or withdrawal ends woman pregnancy tracking.
- Finalized PFF evidence reporting woman death terminates her tracking regardless
  of the selected interview mode. Mark her `tracking_status` as `terminated` and
  `current_eligibility_status` as `deceased`, close her active pregnancies, and
  cancel her uncompleted woman/pregnancy tasks so they disappear from the device
  worklist immediately. Household tasks, other women, and independent child
  follow-up remain unaffected.
- Accepted death evidence prevents further woman/pregnancy task generation.
  Offline reconciliation, stale submissions, household refresh, and replay must
  not reopen this track. Reopening requires an approved correction.
- Completed history is preserved.

## PSF answer conflicts and tracking stops

- PSF surveillance is limited to ages 18-44 inclusive. A known age above 44 must not create or resume PSF through BWQ, HRF, pregnancy-pathway restoration, replay or admin corrections. This restriction applies only to PSF; it does not reduce BWQ eligibility or stop PEF/PFF pregnancy care. Keep completed PSF evidence and other household members' work.

- PSF Q12 `Yes` conflicts with Q13 `Has had hysterectomy` (993) or `In menopause` (994). Show the form-localized conflict popup, focus Q12, and block forward navigation, preview and final submission until the interviewer corrects either answer. Never silently change either answer. Submission storage and server promotion enforce the same shared rule.
- Derive PSF stopping decisions from its recorded answers rather than trusting the client-calculated tracking flag. A stopped PSF closes only the individual woman's unfinished pregnancy-tracking tasks, including in-progress tasks and tasks with saved drafts. Apply the provisional stop immediately offline and the authoritative stop during accepted sync.
- Remove saved drafts linked to those cancelled tasks, including backed-up drafts; stale device uploads must not restore them. Do not remove completed forms, other women's tasks/drafts, household tasks or independent child follow-up. Keep the submitted PSF as the evidence for the stop and its recorded reason.

- PSF Q9 Widowed, Divorced, Separated and Deserted each show a tracking-stop popup when selected and a persistent red, read-only reminder beneath the choices to correct a discrepant marital status through HRF. Restored/read-only answers retain the reminder without reopening a selection popup; the note itself never changes BHQ, BWQ or HRF answers.


## UUF contextual upload opportunity

UF remains the internal form/attachment code for the upload-only UUF. PEF enrollment and later events no longer generate UF tasks; correction/replay paths must not restore them. Retire unused historical UF work without deleting completed evidence or saved draft answers. Existing started UF work and exact active drafts remain resumable as in-progress legacy tasks, including after a fresh device restores its backed-up draft. This transition exception never generates a new UF task. PFF and all other clinical schedules retain their existing anchors and modes.

The Pregnant Women button creates a valid taskless UUF opportunity only for the worker's own completed PEF in a currently assigned active pregnancy without existing accepted ultrasound images. Server draft, multipart upload and final-response validation enforce the same identity/ownership/scope. Preserve partial-upload/idempotent retries, and serialize final UUF admission per pregnancy. Legacy queued evidence may retain an existing, correctly bound UF task provenance; it must never complete an unrelated task or invent a new UF task.

Manual Sync sends parent responses before contextual UUF attachments and defers UUF draft backup until the parent PEF is accepted. A failed parent push preserves local UUF answers/images for retry; it does not bypass server admission checks.
