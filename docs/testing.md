# DYNAMIC Testing

All-form draft corrections: run `node apps/admin/src/tests/validateAllFormDraftCorrection.mjs` with the existing BHQ/clinical/draft UI validators and both typechecks. Run API `formDraftValidation.test.ts`, draft backup/correction tests and the isolated PostgreSQL draft correction integration test with its explicitly named localhost test URL; one DB-test owner at a time, never an application or AWS database. Cover all 12 incomplete questionnaires, language answer/locale alignment, identity/repeat/upload locks, expired site/village grants, another woman in the same household, stale previews, rollback/audit and no task generation. Run `node expo/src/tests/validateAllFormDraftCorrections.mjs` for current native/web field-patch merging. Run `tsx expo/src/tests/validateLegacy033DraftCorrection.mjs` to execute unchanged Git-pinned 0.2.33 draft code against the server merger (requires release commit `ce739d2992ae460334cff037a4b3afa2357cb0e1` locally). Verify newer offline answers/page, clock skew, dropped legacy metadata, stale second-device uploads and terminal protection. Worker recovery is Save/close, Sync, reopen; never replace an interview during typing.

PSF Q13 native required validation: run `node expo/src/tests/validatePsfLmpRequired.mjs`, existing PSF skip/conflict/warning checks and BWQ/PEF mandatory-control regressions. Complete dates, relative intervals and special codes must clear an earlier required error and permit navigation/final validation; incomplete modes and pregnancy conflicts must remain blocked. Production APK checks must exclude offline test-lab/task-acceleration code, retain the production signing identity/package and preserve all canonical questionnaire definitions and normal scheduling.

Tasks page filters: run `node apps/admin/src/tests/validateTasksPage.mjs` and the admin typecheck. Verify only site, locality and form dropdowns remain, with no status/overdue checkboxes or corresponding query parameters. Cover configured names, duplicate village codes across sites, site cascades, all twelve form codes (BHQ/BWQ use HHQ/WQ), pagination beyond 100 rows, filter page resets, loading/errors and stale replies. Task status display and detail views remain available. The existing API `tasks.filters.test.ts` separately covers count/list predicate parity, status/overdue queries and unchanged staff area restrictions; removing UI controls must not change API behavior, task generation or study records.

Households page filters: run `node apps/admin/src/tests/validateHouseholdsPage.mjs`, `node_modules/.bin/tsx --test apps/api/src/routes/households.filters.test.ts`, and both typechecks. Cover configured site/village names (including new sites and duplicate village codes across sites), dependent locality clearing, all cohort statuses including excluded, trimmed search, combined filters, pagination reset and stale response/error rejection. Verify identical API count/list predicates and unchanged staff area restrictions. These checks use mocks; no database reset, seed, live edits or APK rebuild is needed.

Full submitted clinical corrections: run the admin `validateClinicalFormCorrection.mjs`, existing `validateBhqFormCorrection.mjs` and `validateMemberSexCorrection.mjs`; API `services/clinicalFormCorrectionValidation.test.ts`, `effectiveFormAnswers.test.ts`, existing effective-BHQ/member-workflow tests, export/date and dashboard-household-form tests, plus both typechecks. Run `services/clinicalFormCorrection.postgres.test.ts` only with `CLINICAL_CORRECTION_TEST_DATABASE_URL` pointing to an isolated localhost fixture database, one DB-test owner at a time. Its generated schema is discarded afterward; never use AWS or reset/seed an application database. Check exact member/response ownership, Central Admin bypass, active scientist/manager village scopes and revocation, nested controls and attachment identity, no-write previews, stale tokens, rollback on audit failure, immutable originals/allocations and BWQ pregnancy task creation. Ordinary PEF/PFF edits must preserve tasks; clinical lifecycle/scheduling changes must explicitly require review. Device-cached clinical prefills and real-device behavior are outside portal-only verification.

Pending BHQ worker corrections: run `validateBhqEditWindow.mjs`, `validateBhqDownstreamEditGuard.mjs`, `validateBhqPostSubmitCorrection.mjs`, `validateBhqPostSubmitRepository.mjs`, `validateBhqPostSubmitCorrectionUi.mjs` and `validateManualSyncOnly.mjs` under `expo/src/tests/`. Cover the original ten-minute boundary, native SecureStore key validity, clock rollback/jumps, process restart, restored/missing grants, owner isolation, no timer extension, cancel/dismiss/confirm before BWQ and direct PEF, stale preview, pending-only upload lock, real SQLite rollback/revisions/outbox/projection/task changes, female-to-male-to-female restoration, preservation of completed work and unrelated households, local-reset removal of revision PII, and all labelled/manual versus lifecycle sync callers. Also run startup, navigation, submission/history, task provenance, sync batching/workflow and canonical translation regressions. No server resets/seeding or live test entries. APK and phone verification require separate build/install authorization.

Use the smallest relevant verification set for the files changed. This document records the detailed command order; `AGENTS.md` only points here.

PSF hides Household ID and Woman's line number through the existing native background-field capability; keep autofilled answers in drafts/submission and Woman's ID visible. Run `tsx expo/src/tests/validatePregnancySurveillanceSkipLogic.mjs` to verify interview/preview omission, restored drafts, identity serialization and unchanged skip logic.

PSF Q9 marital-status notice: run `node expo/src/tests/validatePsfMaritalStatusWarning.mjs`. Verify codes 3/4/5/6 (numeric/string) each trigger the tracking-stop popup on an accepted selection, including switching between these choices. The exact HRF reminder stays beneath Q9 in a red read-only box after dismissal and draft/filled-form restoration; married/gauna/live-in/empty values hide it. Cover localized inventory overrides, no restore/read-only popups, no answer mutation, and unchanged other stop-control behavior.

PSF conflicts and tracking stops: run `node --test shared/pregnancySurveillanceRules.test.cjs`, `node expo/src/tests/validatePsfAnswerConflict.mjs`, `tsx expo/src/tests/validatePsfTrackingStop.mjs` and API `pregnancySurveillancePromotion.test.ts` / `sync-draft-withdrawal.test.ts`, plus API typecheck and the shared final-submission/translation checks. Cover both 993/994 conflicts in either answer order, restored answers, correcting either answer, translated popup and inline error, forward/preview/final-save guards and rejection before writes. Verify each stop reason on native SQLite and web fallback, in-progress and draft-backed tasks, deletion of only cancelled-task drafts, stale draft uploads/pulls, rollback, completed history and a second woman in the same household remaining untouched. Preserve the source PSF's completion when capturing its one-time edit baseline; correcting its provisional stop may restore its own tasks, but never deleted drafts. Use isolated mocks/in-memory fixtures; never reset, seed or create test entries in AWS. APK build/install and AWS publication require separate authorization.

## BHQ Draft Corrections

Run `validateBhqDraftsPage.mjs` and the existing filled-BHQ/member correction UI validators, draft correction API tests and both typechecks. On mobile run `validateBhqDraftCorrections.mjs`, `validateQuestionnaireDraftRepositoryNative.mjs`, `validateQuestionnaireDraftWorkflow.mjs`, `validateFormStartupLifecycle.mjs` and translation inventory checks. Cover site/village/role isolation, current scope/options, incomplete drafts, missing members, stale previews, final-task/submitted-state rejection, immutable final evidence and zero task/projection changes. Verify admin revision delivery through push-before-pull, older apps without acknowledgements, newer unrelated offline answers, preserved section/checklist/locale, multiple corrections, retries, same-field displaced-value preservation, malformed history and roster-identity conflicts, and terminal drafts never being revived. Run any PostgreSQL fixture only against an isolated localhost schema with one DB test owner. Do not submit test corrections to AWS. Deploying the portal/API alone is insufficient for the full client conflict-safe merge; release the corresponding production APK only after explicit build/publication approval.

## UF Manager

Verify active Central Admin listing, village options, private images and UF marking across sites, including accounts without a site or PII/raw-CRF profile permissions. Preserve scientist own-site isolation, capability checks, stale-role/site rejection and ANC view-only behavior. UF/ANC scientists must see only actively assigned villages; test missing, expired, removed, former-role and foreign-site assignments for lists, options, image reads and UF marking. Central Admin bypasses village scope.

Run `node apps/admin/src/tests/validateUfManager.mjs`, `node apps/admin/src/tests/validateSupervisorVillageAssignment.mjs`, `node apps/admin/src/tests/validateUsersPage.mjs`, the API `src/routes/uf-manager.test.ts`, `src/routes/supervisor-village-assignments.test.ts` and `src/routes/users.scientist-management.test.ts` through `tsx --test`, and both typechecks. The UF PostgreSQL test requires `UF_MANAGER_TEST_DATABASE_URL` pointing to a disposable localhost database: it creates an isolated schema, applies the additive review SQL twice and removes only its own fixture schema. Never target AWS or reset/seed an existing application database.

Verify Central Admin and scientist navigation/direct routes, current account site and PII/raw-CRF capability checks, only actively assigned own-site villages, private image reads, exclusion of ANC/foreign/duplicate/mismatched uploads, three or more ultrasound images in one row, pagination, named confirmation/cancel, failed-save preservation, first-selection concurrency and idempotence, marked-tab transfer, stale request rejection and blob URL cleanup. Check the full-viewport viewer's zoom bounds, fit reset, scroll access, Escape/Close and restored focus, including portrait images and closing before blob disposal. Inspect desktop and narrow-screen table scrolling. Scientist management checks cover own-site supervisor village assignment and Site Data Manager security reset, with foreign/missing/stale-site denial and unchanged Site Data Manager limits. Review metadata must not change saved answers, EDD or tasks.

Before an authorized UF manager deployment, apply `deploy/sql/2026-12-01-ultrasound-image-reviews.sql` to add the review table and its attachment-pair unique index. This is additive only; no schema reset, data rewrite, seed or APK rebuild is required.

UF filter checks use the same UI/API test files and both typechecks. Cover combined search/site/village/form/date filters across both review tabs and multiple pages, literal wildcard searches, case-insensitive names, exact village codes, stable scoped village options, All/Today/Date/Range, inclusive IST boundaries and offline timestamp fallback. Reject invalid, partial or reversed dates. Filtering must retain every image of a matching form, reset pagination on Apply/Clear, preserve applied filters on mark/tab changes, reject stale responses and distinguish no matches from API errors. Verify Central Admin All sites default, site-specific rows/options/counts, cascading villages and reset on site changes, persistence through UF review tabs/pagination, Clear restoring All sites, and the same behavior for ANC. Reject malformed site IDs; forged site parameters cannot broaden scientist assigned-village access. No schema change or live review marking is required for filter work.

UF Hand tool changes need the UF UI validator and admin typecheck only. Verify two-axis pointer drag after zoom, capture/release, ignored secondary or mismatched pointers, cancel/lost-capture cleanup, tool-off/native scrolling, Fit/zoom/close/image-change cleanup, and disabled native image dragging. Preserve filter, confirmation and fullscreen regression coverage; no API or database changes are involved.

ANC images uses `validateUfManager.mjs`, `uf-manager.test.ts` and both typechecks. Verify Central Admin and scientist navigation/direct URLs, assigned-village stable options for scientists and all-village options for Central Admin, PEF/PFF ANC fields only, no cross-category image reads, all images per submission and all search/village/form/date filters. ANC must never show checkboxes or review tabs, send a mark request, or expose a marking endpoint. Confirm fullscreen zoom/hand panning, correct ANC labels, and fresh private-image state when moving between UF and ANC. Retain all UF review/filter tests. The same disposable localhost PostgreSQL fixture verifies ANC lists, categories, scope and date boundaries without changing real data; no schema change or APK rebuild is required.

## Runtime Prerequisites

Full saved BHQ corrections: run `node apps/admin/src/tests/validateBhqFormCorrection.mjs`, the existing `validateMemberSexCorrection.mjs`, API `services/bhqFormCorrection.test.ts`, `services/effectiveBhqAnswers.test.ts`, `routes/corrections.test.ts`, the BHQ export/viewer/replay regression tests and both typechecks. Run the BHQ real transaction test only against its explicitly configured isolated localhost test database, serially with other database tests. Verify source/role/site/village checks, immutable raw answers, exact stable roster/identity protection, nested choices and conditional required values, education years/special codes, Q62 None exclusivity, paired GPS bounds, phone repeats, legacy missing-value tolerance, nonrouting projection updates, member eligibility/task effects, stale/double-submit rejection and rollback. Compare corrected BHQ/member exports before masking and preserved raw versus effective detail answers; ensure BWQ/clinical forms and mobile finalized evidence remain unchanged. No synthetic corrections may be submitted to AWS.

- Use root Make targets for local services. Do not hand-roll Docker or port-kill commands when a Make target exists.
- The dev DB workflow uses full schema push/reset, not migration churn.
- `make db-migrate` is legacy only.

## Dev Database Order

Use this after DB/schema/runtime changes:

```bash
make db-reset-full
make db-status
make db-smoke
```

Expected smoke result includes `ok: true`, `dev-field-worker`, one assignment, bundled forms, and pulled seed task.

## Common Test Sets

PFF visit routing: run `npm --workspace @dynamic/expo run test:pff`. Verify the prepared native Survey Core model shows questions after Q19 for in-person (code 1), stops after Q19 for telephonic at-home (code 2), and retains the full interview for shifted/moved or temporarily-away women. Switch visit modes in the same model; preserve Q9's telephonic-only condition for an alive woman, death/ended/never-pregnant exits, existing upload controls, prefills and task behavior. Keep stored visit codes and the form version unchanged so the synced definition refresh uses its checksum.

The guarded `deploy/sql/2026-12-01-pff-visit-routing-translations.sql` corrects only 18 obsolete presentation fields in five existing global PFF language rows. Dry-run it inside a rolled-back transaction first, compare every other translation unchanged, and apply once with exact old-value checks. A previously applied or concurrently edited value intentionally aborts the transaction. Verify effective localized PFF definitions and changed sync checksums afterward; existing mobile apps receive this same-version definition through Sync and reopening PFF, without an APK rebuild or changes to submitted study records.

Household assignment colors: run `node apps/admin/src/tests/validateHouseholdAssignmentPage.mjs` and `npm --workspace @dynamic/api exec -- tsx --test src/routes/field-worker-household-assignments.status.test.ts src/routes/field-worker-household-assignments.scope.test.ts`, plus both typechecks. Verify rose excluded households (including excluded/not_enrolled baseline status) take priority over old completion/draft evidence, green completed server BHQs (including primary Other/outcome 10 only with matching completed BHQ task and enrolled household), negative checks for partial/refused/postponed or unmatched Other submissions, yellow active backed-up BHQ drafts, completion precedence, and default rows for phone-only/incomplete/rejected/other-form records. Confirm automatic status refresh preserves filters, selection and assignment controls without accepting stale responses. The isolated SQL color test needs Node 22+.

Site-manager household CSV import: run `node apps/admin/src/tests/validateMappingImportSiteScope.mjs`, `npm --workspace @dynamic/api exec -- tsx --test src/routes/mastersMappingFrameImport.test.ts` and both typechecks. Verify the modal is pinned to the manager's site and clears pending previews after scope changes, own-site preview/import and archive list/download, foreign/missing-site denial before writes or file downloads, mixed-site CSV rejection, padded/uppercase IDs and duplicate revalidation. Sites/localities and household deletion remain restricted; HDSS uploads use the separate scoped registry checks below. Use mocks for import execution; do not create test households on AWS.

Sync Logs filters: run `node apps/admin/src/tests/validateSyncLogsPage.mjs` and `npm --workspace @dynamic/api exec -- tsx --test src/routes/sync-logs.test.ts`, plus admin/API typechecks. Verify username and display-name search, partial/literal device search, all stored statuses, direction, inclusive IST midnight boundaries, combined filters, invalid dates, pagination beyond 100 matches, site-scoped count/rows, stale replies and visible errors. The isolated SQL fixture test needs Node 22+; live checks must remain read-only.

Generic member workflow corrections: run `node apps/admin/src/tests/validateMemberSexCorrection.mjs`, API `memberWorkflowCorrection.test.ts`, `memberSexCorrection.test.ts` and `routes/corrections.test.ts`, plus both typechecks. Run `memberWorkflowCorrection.postgres.test.ts` and `memberSexCorrection.postgres.test.ts` serially (`--test-concurrency=1`) for real integration/rollback/race coverage, only with `MEMBER_CORRECTION_TEST_DATABASE_URL` pointing to a dedicated local `member_correction_test` database prepared from the current schema. Verify age 10-to-20 and sex/marital corrections restore BWQ first, including enrolled imported households whose cohort status remains listed (and legacy enrolled status); accepted BWQ pregnancy No-to-Yes generates missing PEF plus the normal PSF schedule; Yes-to-No withdraws only eligible unfinished PEF work. Check unknown codes/fields, missing BWQ source, inferred versus reported DOB, original evidence/allocations unchanged, later clinical-history conflicts, source-specific overlays, duplicate and stale previews, same-key correction-only restoration and transaction rollback. UI tests cover metadata-driven fields, source availability, impact preview, cancel, final verification, stale retry and role/site restrictions. Keep legacy narrow sex correction compatibility. With the correction editor open, inspect 1366x768, 1920x880, 2560x1440 and 390x844 viewports: preserve usable table height, scroll overflow inside the table horizontally, and allow page scrolling on smaller screens so the editor cannot squeeze the table to one row. Never submit synthetic corrections against AWS. Ordinary mobile flows and raw source answers must remain unchanged; no clinical/LMP editing is exposed by this registry.

Village staff dashboard: run `node apps/admin/src/tests/validateOperationsDashboard.mjs`, the API `operationsDashboard.test.ts` and isolated `operationsDashboard.postgres.test.ts`, plus both typechecks. Verify exactly Site/Village/User/Date filters; All default, Today, Specific date and inclusive date range; all questionnaire counts on village cards, unknown codes, zero-activity villages, assigned names with usernames, exact selected-user totals and stable staff options. Check active area/household assignments, historical submitters after reassignment, overlapping locality codes across sites, no shared-assignment multiplication, offline timestamps and IST boundaries, incomplete/reversed dates, no-match cards, stale-response protection and retry. Site managers cannot widen scope. Non-operational role summaries and the main operational dashboard remain unchanged. SQL fixtures must use isolated local PostgreSQL temporary tables with rollback, never AWS writes or application schema/seed/reset. Inspect desktop/laptop/mobile layouts: readable cards, wrapping filters/names, scrolling through all villages and no horizontal page overflow. Assigned-household table checks cover selecting a user, all four row colors with visible status labels, per-status and Left totals across all pages, 50-row pagination/reset, empty/error/retry/late-response behavior, shared allocations counted once, stale-site exclusions, PII masking, and current statuses shared with the assignment page. All must include untouched pending households; Today/date/range must filter activity from any primary questionnaire or active unsubmitted draft by the selected user, with recorded submission/client draft timestamps and inclusive IST boundaries. Page rows and summary must use the identical filtered population. On mobile, keep wide table scrolling inside its panel and ensure the dashboard can scroll from cards to table/pagination.

Operational main dashboard: run `node apps/admin/src/tests/validateSiteFormTotalsPage.mjs`, `node apps/admin/src/tests/validateOperationsDashboard.mjs` and `npm --workspace @dynamic/api exec -- tsx --test src/lib/siteFormTotals.test.ts src/lib/siteOperationalProgress.test.ts src/routes/field-worker-household-assignments.status.test.ts`, plus both typechecks. Check prominent progress cards for all twelve questionnaires plus unknown codes, non-BHQ status/composition and site-filter updates, unchanged all-time primary field-worker form totals, distinct households/shared assignments, completed-over-closed-over-draft precedence, unique task/draft buckets, upcoming versus actionable work, overdue subset, percentage denominators excluding upcoming/closed tasks, zero-data sites and site focus. Verify Central Admin access across sites, Site Data Manager own-site isolation, refresh/error states and preserved staff dashboards. Inspect responsive charts/tables at desktop/laptop/mobile widths. SQL fixture tests need Node 22+; live PostgreSQL verification must remain read-only. CSV exports include non-primary and non-field-worker responses, so compare equivalent populations before expecting equal totals.

Site-transfer scope and offline workflow (isolated mocks/in-memory SQLite; no live database):

```bash
npm --workspace @dynamic/api exec -- tsx --test src/lib/areaScope.test.ts src/lib/hdssRegistryScope.test.ts src/routes/users.site-transfer.test.ts
npm --workspace @dynamic/expo exec -- tsx src/tests/validateHouseholdAssignmentScope.mjs
npm --workspace @dynamic/expo exec -- tsx src/tests/validateReassignedWorkerWorkflow.mjs
node expo/src/tests/validateReassignedCacheAccess.mjs
```

Cover the same worker moving from Bareilly `1/01` to Ballabhgarh `2/39`: old allocation links must not grant access with fresh or stale JWTs, sync snapshots contain only valid current-site household IDs, and profile updates roll back completely if allocation/area writes fail. Preserve other workers' allocations and shared task/form/household records. On device, retain old unsynced evidence and drafts while hiding old-site work. Verify selected BHQ site/locality radio values for the current household, an Upcoming BHQ creating three distinct women's BWQs offline, and one pregnant BWQ creating its PEF while the other women's BWQs stay open. Questionnaire skip logic, eligibility and task-generation code remain unchanged by the scope repair.

API unit and type checks:

```bash
npm --workspace @dynamic/api test
npm --workspace @dynamic/api run typecheck
```

Event-core tests:

```bash
npm --workspace @dynamic/event-core test
npm --workspace @dynamic/event-core run typecheck
```

Expo tests:

```bash
npm --workspace expo test
```

Form language editor and shared text inventory (no database required, run from the repository root):

```bash
node apps/admin/src/tests/validateFormLanguageManagement.mjs
node --test shared/formTranslation.test.cjs
npm --workspace @dynamic/api exec -- tsx --test src/lib/formLanguage.effective.test.ts src/lib/formLanguage.test.ts
node expo/src/tests/validateCanonicalFormTranslations.mjs
```

English checks cover portal edit/save and CSV export/import, effective sync definitions/checksums, and default/en native rendering across all forms. These use isolated fixtures and do not write production translations.

BHQ translation checks include roster-summary headings/counts/columns, checklist A/B and buttons in questionnaire order, and roster notices in the separate app-messages box. The admin codebook check exports/imports/saves these rows across all forms while excluding BHQ-only text from other forms. `validateFormStartupLifecycle.mjs` exercises the actual host with translated summary/checklist/notices and checks that confirming a corrected roster clears the previous error focus before reopening Section 3; `validateHhqHighestGradeEntry.mjs` checks translated grade choices, member-name interpolation and preserved numeric answers; `validateNativeValidationFocus.mjs` also checks translated section/question counters and the summary navigator label.

Final-submit checks must exercise each questionnaire's preview confirmation, cancellation without submission, one successful write, acknowledgement before navigation, and failure without a success message. Confirm popup titles, messages and buttons use the selected questionnaire language and remain editable through the form-specific admin inventory and CSV round-trip.

Run `node expo/src/tests/validateFinalSubmissionAlerts.mjs` for the shared host and all twelve form inventories across six languages. Run `node expo/src/tests/validateAppLockPolicy.mjs` for the actual ANC handler and provider lifecycle: camera capture beyond one minute, the ten-minute bound, cancellation/errors/denied permission, picker completion before and after the foreground event, the two-second settling bound, and immediate ordinary background locking. GPS permission must retain its 60-second limit. Physical Android checks must capture and cancel ANC/ultrasound images, retain the current form and answers after return, and confirm ordinary Home/return still requires PIN.

BWQ Q22b pregnancy-history confirmation is required when visible, including previously downloaded definitions without the required flag. Check blank Next/final validation, explicit agreement, correction through No, and the hidden question when no prior pregnancy history is present with `validateWomanQuestionnaireSkipLogic.mjs`.

Run `node expo/src/tests/validateWqPefRequiredQuestions.mjs` for BWQ/PEF required-field coverage using older definitions with missing flags. Blank visible editable questions must block Next and final validation, including repeated pregnancy/child entries; hidden and locked questions must not block. Exercise complete valid interviews, No/zero answers, date/relative/special menstrual-period values and numeric-with-special-code controls. Selecting Date or Relative without completing its required components must still block; correcting the entry must pass. Keep optional contact lists, upload validators, site biomarker locks, Q38 continuation and task rules intact. Run the full Expo regression suite before building the APK.

Include the zero-pregnancy-history route: Q1/Q6/Q6a/Q10 No produces Q13 No previous pregnancies, hides Q14/Q22_i/Q22a/Q22b and permits Next through the remaining reproduction questions without inserting a pregnancy or inventing a review answer. Restoring that state and changing between zero and positive history must refresh visibility without deleting saved history. A currently non-pregnant woman with previous live births or pregnancy losses must still complete the applicable history and review.

GPS capture: run `node expo/src/tests/validateHouseholdGpsCapture.mjs`. Verify Location off fails before requesting permission, switching it off during capture stops the watch, approximate-only Android permission requests precise access, and permission/success/error/cancel/timeout/unmount paths clear timers and the permission-only app-lock exception. The actual renderer must show a busy spinner while pending and a localized settings warning when needed, preserve previous coordinates on failure and save only fresh acceptable coordinates. Physical Android checks still require Location off/on, precise permission and airplane mode outdoors; satellite acquisition time depends on the device and sky visibility.

Use the actual BHQ definition and behavior handlers for GPS regressions: Location off, retry after enabling, capture success and a late fix after consent withdrawal. Coordinate writes must emit normal answer-change events for draft tracking without a whole-survey data reload. `validateFormStartupLifecycle.mjs` must preserve the same active model, consent, GPS/mobile answers and page when equivalent user, locality, form or task-context objects refresh; a genuinely different interview must still initialize independently.

BHQ response exports must include the stored `hhq_gps_latitude` and `hhq_gps_longitude` even though the app adds these fields at runtime. Test exact saved values, valid zero coordinates, blank older responses and deduplication if the definition already includes GPS. Other questionnaires must not acquire BHQ GPS columns or borrowed coordinates. Coordinates remain in the submitted response's `answers_json`; exports do not rewrite responses or infer a location.

Form-data export controls (no database required):

```bash
node apps/admin/src/tests/validateFormDataExportPage.mjs
npm --workspace @dynamic/api exec -- tsx --test src/routes/form-responses.export.test.ts src/lib/formExportPrivacy.test.ts
```

Cover separate BHQ household/member files, one stored member per row with household/response IDs, names-only household rosters, coded and English-label modes for all forms, unknown codes and free-entry numeric values, user filtering within server area scope, and independent PIS/Non-PIS capabilities. Mask identifying data before decoding/serializing, including nested repeats, DOB/GPS, contact details, notes and staff metadata; retain household IDs and clinical values. Check current questionnaire PII keys and clinical exceptions across all twelve forms, unknown stored member fields, unchanged source answers, staff-list async races, busy/error states and legacy GPS/mobile export behavior.

Date-wise/range export: run the export UI harness and API export/date regression tests. All data is the default and omits the date condition. Date wise requires a real date, applies to all twelve forms and BHQ Members, combines with staff/privacy/format/scope, includes the date in filenames and retains captured parameters during downloads. Check IST midnight boundaries, offline submissions uploaded later, server timestamp fallbacks, impossible/malformed dates, no-match CSV headers and unchanged source data. Date range checks cover both required endpoints, reversed/invalid/mixed requests, same-day ranges, inclusive final days, all twelve forms/BHQ Members, captured filenames, and switching between All/date/range modes.

For BHQ member-summary scrolling, run `node expo/src/tests/validateFormStartupLifecycle.mjs`. Check a 20-member roster on a narrow viewport: scroll to checklist A/B, continue to Section 3, and return to edit/add members. Keep the table's horizontal scrolling available.

Validation navigation: run `validateRepeatValidationFocus.mjs`, `validateNativeValidationFocus.mjs` and `validateValidationHostNavigation.mjs` through the Expo test runner. Use four repeated children/members with errors in different rows: blocked Next and invalid child Save must open the exact entry and scroll to its highlighted question, including compound fields. Correcting one error must reveal the next one without changing other answers. Check mobile, desktop and compact-pager layouts, grouped reproduction-section navigation, and failed final confirmation after preview remounts the renderer. Invalid final submissions must not create evidence or complete tasks; hidden questions and internal bookkeeping fields must not become focus targets. Empty locked fields ignored by Survey Core must not block navigation or steal focus from an editable error. An unsaved but otherwise complete child must reopen its own editor without recursively navigating into later required pages.

Baseline dwelling exclusions:

```bash
node --test shared/householdDwellingOutcome.test.cjs
npm --workspace expo exec -- tsx src/tests/validateHhqDwellingExclusion.mjs
npm --workspace @dynamic/api exec -- tsx --test src/services/hhqDwellingExclusion.test.ts src/services/hhqPromotion.test.ts src/lib/syncDependencies.test.ts
```

Check BHQ Q9 values 7/8/9/11/12, the matching Outcome and translated notices, changing the answer and restoring drafts, no tasks from stale roster answers, and exclusion after offline submission, sync and replay. Other must remain editable at Q9 while typing, reject blank/whitespace/over-120-character reasons, and copy the exact reason read-only to Outcome. Verify the supervisor notice is last, new text round-trips through BHQ translation export/import/save, and reasons persist in submitted data exports and replay. Invalid API evidence must not change household/tasks or block a later corrected response. Preserve normal enrollment, legacy Outcome 10, Q9 2/3 revisit behavior, and the pending member-summary scrolling fix.

BWQ pregnancy defaults:

```bash
node expo/src/tests/validateWqPregnancyDefaults.mjs
node expo/src/tests/validateWqAlcoholLimits.mjs
```

Check Q32 Yes automatically sets the coded No answers for Q36/Q37, including draft restoration, while normal No/unsure responses keep the existing behavior. Check Q33a's minimum of 28 days at the 27/28-day boundary for both date and relative entries, including equivalent weeks/months and translated validation text.
For pregnant, non-pregnant and unsure women, exercise actual Next navigation through health, husband background and biomarkers before Outcome even when Q38=2, plus Domestic Violence only at site 4. Cover ages 30 and 46, sterilization/menopause, fresh/restored drafts and pregnancy toggles. Q38 must show its read-only choice label without changing the eligibility code; consent stops, existing site restrictions, biomarker locks and task-generation rules must remain unchanged.
Check husband/partner Q13 at 30/31 days and Q14 at 5/6 drinks, including valid special responses, draft restoration, and translatable validator messages in the codebook.
Check respondent Q17 shows Days first, accepts 30 and rejects 31, while retaining None and Every day/almost every day and their existing skip behavior. Check Q18 shows Drinks first, accepts 5 and rejects 6, and retains its special response.

Household assignment range, page-selection and assignment refresh checks (no database required):

```bash
node --test shared/householdAssignmentRange.test.cjs
node apps/admin/src/tests/validateHouseholdAssignmentPage.mjs
npm --workspace @dynamic/api exec -- tsx --test src/routes/field-worker-household-assignments.scope.test.ts
```

Assignment checks cover refreshed worker chips, clearing completed selections, preserving the selected site/locality/search and page, and retrying failed writes or refreshes. Worker-picker checks cover duplicate names, usernames, active localities, metadata failures, and preserving selections while searching. Both inline and bulk pickers must restrict candidates to current allocations in the selected site/village; exclude missing, expired, future and other-village allocations, reject stale selections, and retain historical owners in chips and the assigned-worker filter. Verify table scroll, visibility of the last assigned household, and worker-picker sizing in a browser.

Site Data Manager allocation checks must cover the navigation link, a pinned site, active permitted localities and own-site field workers, including a newly added site ID. Test empty/expired locality permissions and forged cross-site/locality requests on list, assign and clear; mixed invalid batches must fail before any write. Preserve existing Central Admin and Site Research Scientist behavior, allocation refresh/filter state and task-generation logic. User-account and study-master administration are separate permissions.

The assignment worker filter must count persisted assignments across the entire selected site/locality, including households beyond page one and outside the current range/search. Include locality workers with zero households and any existing household owners. Verify filtering before pagination, empty results for zero assignments, refreshed counts after assignment/removal, and worker-scoped bulk selection without selecting hidden workers' households. Changing the worker clears selection; changing site/locality resets the worker filter.

Check assignment-table density inside the real admin layout and global CSS, including the sidebar, top bar and content padding. At the 1920×880 desktop viewport, at least ten complete ordinary household rows must be visible without scrolling the table. Larger screens must expand the table and show more rows; ten is not a cap. Keep readable text, usable controls, sticky headers and responsive small-screen scrolling.

Operational dashboard checks (no database required):

```bash
npm --workspace @dynamic/api exec -- tsx --test src/lib/operationsDashboard.test.ts src/routes/dashboard.test.ts
node apps/admin/src/tests/validateOperationsDashboard.mjs
```

Users page filters (no database required):

```bash
node apps/admin/src/tests/validateUsersPage.mjs
```

`operationsDashboard.postgres.test.ts` additionally executes the actual grouped SQL against temporary fixture tables on a single connection. It runs only when `DASHBOARD_TEST_DATABASE_URL` points to a local PostgreSQL instance, rolls its temporary fixtures back, and must have one assigned test owner. Never point it at AWS. No reset, schema push or application seed is needed.

HHQ backend integration on full-push test DB:

```bash
npm --workspace @dynamic/api run db:test:push
TEST_DATABASE_URL=postgresql://dynamic:dynamic_dev_password@localhost:55432/dynamic_test JWT_SECRET=test_jwt_secret JWT_REFRESH_SECRET=test_refresh_secret npx tsx --test apps/api/src/hhq-offline-sync.e2e.integration.ts
```

## When To Run What

- API-only service/lib changes: API unit tests and API typecheck.
- `packages/event-core` changes: event-core tests/typecheck plus affected API/Expo tests.
- Form-submission trigger changes: event-core tests/typecheck, API tests/typecheck, and Expo tests. These changes must preserve backend/Expo parity and offline submit with zero network calls.
- Expo local workflow or questionnaire behavior changes: `npm --workspace expo test`.
- Sync, HHQ ingest/replay, or DB shape changes: dev DB order plus HHQ backend integration.
- UI-affecting changes: run the relevant tests and verify in the browser/app path.

For participant draft isolation, run `validateQuestionnaireDraftWorkflow.mjs`, `validateQuestionnaireDraftRepositoryNative.mjs`, `validateQuestionnaireSubmissionWorkflow.mjs` and `validateFormResponseTaskProvenance.mjs` through the Expo test runner. Use several eligible women in the same household: distinct IDs/tasks/drafts, correct preferred-draft ownership, independent save/resume and sync, and submission of only one woman leaving the others open. Preserve a legacy draft with conflicting participant IDs without restoring its answers into another woman's form.
Run `node expo/src/tests/validateWorklistPersonIds.mjs` for the actual worklist card. Show separately labelled individual and household IDs for woman tasks; never present a pregnancy ID or a child's mother's ID as the task's individual ID. On narrow screens, retain the full distinguishing member suffix instead of truncating it.

## Known DB Push Constraint

`drizzle-kit push` using the config barrel can report success while creating no tables in this repo. Use explicit schema files and URL.

Working shape:

```bash
drizzle-kit push --dialect postgresql --schema './src/db/schema/*.ts' --url "<DATABASE_URL>"
```

Do not use:

```bash
DATABASE_URL=... command --url "$DATABASE_URL"
```

The shell expands `$DATABASE_URL` before the one-command assignment is available. Use a literal Makefile URL or `sh -c` after setting `DATABASE_URL`.

Run `npm --workspace @dynamic/expo exec -- tsx src/tests/validateAssignedBhqWorklist.mjs` with Node 22+ for assigned BHQ worklist checks covering the current open 180-day assignment window in both native SQLite and fallback filtering, including Today/Upcoming/Overdue/Draft, the deadline boundary, assignment sync reconciliation and unchanged BWQ/follow-up/revisit grouping. Grouping must not rewrite stored task dates or create tasks.

## Embedded Android APK Packaging

Before handing off any APK, compare the release source map's `sourcesContent` for changed runtime modules with the exact tested files, and compare the packaged `assets/index.android.bundle` with the generated release bundle. Gradle's incremental bundle inputs can miss a changed `.cjs` module; in that case force `:app:createBundleReleaseJsAndAssets --rerun-tasks`, then run `:app:assembleRelease` again and repeat both comparisons. Build success alone does not prove the APK contains the fix.

Session restoration: run `node expo/src/tests/validateStoredSessionRestore.mjs` to check accepted restarts, expired access tokens, concurrent refresh and delayed old-token rejection, temporary offline/server failures and genuine session revocation. Successful restore must retain local entries; an APK update must not itself reset session or PIN state.

For a JS-only APK update, use `python expo/scripts/repackageAndroidApk.py <intact-source.apk> <index.android.bundle> <unsigned-output.apk>`, then align and sign the output with the existing release certificate. The script removes only old signature entries and preserves native resources, including `META-INF/services` and Kotlin module metadata. Never remove the entire `META-INF` directory: Kotlin image-picker initialization needs its `BuiltInsLoader` service entry. A source missing that entry is rejected before the output is changed.

Run `python expo/scripts/test_repackageAndroidApk.py` for the packaging regression check. Before publishing, verify the signed APK still contains `META-INF/services/kotlin.reflect.jvm.internal.impl.builtins.BuiltInsLoader`, then verify Camera and Gallery on Android; HTTP upload tests do not exercise native image capture.

Children registry: run `node apps/admin/src/tests/validateChildrenPage.mjs` and API `src/routes/children.test.ts`, plus both typechecks. Verify unfiltered versus filtered empty states, visible errors/retry, stale replies, numeric sex labels, child IDs, age/locality fields in both search paths, pagination and PII redaction. The registry lists study pregnancy outcomes, not BHQ minors; never manufacture child records to fill the page.


## Field Supervisor Village Access And Saved Form Review

Use the existing `field_supervisor` role; no new role or schema is introduced. Run admin `validateSupervisorVillageAssignment.mjs`, `validateSupervisorFormViewer.mjs`, `validateOperationsDashboard.mjs`, `validateUsersPage.mjs` and both admin/API typechecks. The assignment test covers own-site/allocated-village choices, duplicate-name identities, saves, empty assignments, stale replies, retry, duplicate-click protection, dashboard-only navigation and TOTP setup. The form-view test covers read-only sections/repeated member and child rows, selected answers, GPS text, definition-version notices, filter parameters, cancellation, keyboard focus, errors and empty results.

Run the focused API tests `middleware/supervisorAccess.test.ts`, `routes/supervisor-village-assignments.test.ts`, `routes/users.site-transfer.test.ts`, `lib/operationsDashboard.test.ts`, `routes/dashboard.test.ts`, `lib/dashboardHouseholdForms.test.ts`, `routes/dashboard-household-forms.test.ts` `lib/syncSupervisorReadOnly.test.ts`, `lib/dashboardAttachmentImage.test.ts` and `routes/dashboard-household-images.test.ts`. Verify current account/area revocation, forged filters, nonmatching recorded villages, selected submitter/date/current household allocation, completed primary responses only, no general raw-CRF/export permissions, and refusal of supervisor device owners/actors on legacy tokenless upload. Ordinary field-worker upload behavior and household/site transfers must retain their existing checks.

Use `DASHBOARD_TEST_DATABASE_URL` only with a fresh isolated local PostgreSQL instance for `lib/operationsDashboard.postgres.test.ts`; fixtures use temporary tables and rollback. Never reset, seed or test-write the deployed database. Browser checks cover the village assignment list and saved-form dialog at laptop/desktop/mobile widths, with scrolling, visible closing/saving controls and no horizontal page overflow. The form review reuses the app's model and preview helpers without changing Expo runtime files; current questionnaire definitions are explicitly disclosed. Attachment images render inline via scoped authenticated requests. Check wrong response/household/user/date, removed village permission, unavailable files, unsafe paths/symlinks and unsupported MIME types. Verify image loading/retry, captions, selected-form isolation, stale replies, object-URL cleanup and mobile sizing without edit/upload/delete controls.


Single household entry: run `node apps/admin/src/tests/validateSingleHouseholdCreate.mjs`, the API `src/routes/mastersMappingFrameCreate.test.ts`, the existing mapping-import UI/API regressions and both typechecks. Verify the three allowed roles, fixed own-site staff choices, active allocated villages for Site Data Managers, forged requests denied, canonical ID preview/padding, invalid inputs and duplicate IDs in either table, concurrent conflicts, transactional rollback, preserved head/address/comments and initial pending/listed state. Availability checks must be read-only with identical scope/normalization and case-insensitive duplicate detection in both tables. Test debouncing, immediate invalidation when identity changes, stale/out-of-order replies, failure/retry, and no submission until the current ID is confirmed available. Creation must not write assignments, tasks, consent or finalized forms. Check saved-but-refresh-failed recovery without resubmitting, visibility beyond the first loaded 500 rows, duplicate-click protection and desktop/mobile modal scrolling. All mutation tests use isolated fixtures; do not create test households on AWS or reset/seed any application database.


Correction-driven BHQ/BWQ/PEF/PFF scheduling: run API `bhqCorrectionWorkflow.test.ts`, `clinicalCorrectionWorkflow.test.ts`, `clinicalFormCorrectionValidation.test.ts`, existing BHQ/clinical/member correction tests and `projectionReplay.clinicalCorrections.test.ts`. Run `bhqFormCorrection.postgres.test.ts` and `clinicalFormCorrection.postgres.test.ts` serially against a dedicated local PostgreSQL instance using their named test URLs (each creates its own disposable random schema). Verify canonical old-to-corrected PEF dates, PFF outcome/reversal, completed semantic visits, source/person isolation, own-closure restoration, task-key drafts, permissions, stale previews, immutable source/assignments and full rollback when audit persistence fails. Replay must retain corrected enrollment but never reopen a subsequent real closed pregnancy. Run the three admin correction UI validators, native `validateSyncWorkflow.mjs` and API typecheck. Do not submit test corrections to AWS or reset/seed live data.


Correction draft withdrawal: run `correctionDraftWithdrawal.test.ts`, member/BHQ/clinical correction regressions and `routes/sync-draft-withdrawal.test.ts`; run the two full-form PostgreSQL tests serially in their isolated random schemas. Cover explicit read-only draft review, scoped roles, stale content tokens, extra/contradictory draft IDs, atomic rollback, BHQ combined member/HRF archival exactly once, and the BWQ Yes-to-No + active PEF draft case. UI validators `validateMemberSexCorrection.mjs` and `validateBhqFormCorrection.mjs` exercise blocked preview -> read draft -> acknowledge -> re-preview -> confirm. Native `validateCorrectionDraftWithdrawal.mjs` checks server tombstones, exact user/task/form/person/household matching, preserved newer local work, duplicate aliases, no reupload/autosave revival and unchanged submitted rows. Run existing draft/native SQLite/BHQ draft/sync regressions and both typechecks. Live data must not be changed by release verification.


All-form pending edit windows: run the full Expo test command, including `validateBhqEditWindow.mjs`, `validateBhqDownstreamEditGuard.mjs`, `validateFormEditEntry.mjs`, `validateFormPostSubmitCorrection.mjs`, `validateFormPostSubmitRepositoryNative.mjs`, `validateFormPostSubmitCorrectionUi.mjs`, `validatePostSubmitAttachments.mjs` and `validateAttachmentEditArchive.mjs`. Cover all twelve forms, original identity/time/deadline, slow initial finalization, expiry and clock changes, missing grants, manual-sync failure locks, exact source and repeated-round guards, cancel/dismiss, legacy BHQ translations and visitor compatibility, source photo restoration, stale previews, atomic rollback, and create/withdraw/restore previews. Compare the corrected projection with normal submission through the shared event kernel for pregnancy/child paths; preserve source completion, independently closed work and another woman's new data across repeated edits. Native transaction tests must use their own in-memory SQLite database, never a shared development or AWS database. Verify removed images remain archived and never upload, unchanged photos keep their files, new images have valid ownership, and generated task keys exclude only edit-withdrawn tasks on native and web. Run existing BHQ edits, ordinary mandatory/skip/navigation/translation, draft/submission, attachment and sync regressions. This is a local unsynced edit window; accepted server evidence stays immutable and uploaded forms retain the existing administrator correction workflow.

Single-use pending edits: run `validateSinglePostSubmitEdit.mjs`, the existing BHQ/generic/native repository validators, both correction-host UI validators, edit-entry/window/downstream tests and the full Expo suite. For all twelve forms prove multiple opens/previews/cancel do not consume the edit, failed transactional writes roll back and retry once, exactly one competing save commits, unchanged-answer saves consume it, and old revision evidence/new repository or missing/recreated grants cannot re-enable editing. Confirm Save Draft is absent from header and footer and neither autosave nor manual draft callbacks write in edit mode; ordinary interview draft saving remains unchanged. The successful-save warning must be translatable for each form. Use isolated in-memory SQLite only; no AWS writes/reset/seed.

Scientist operational dashboard access: run `validateSiteFormTotalsPage.mjs`, API `siteFormTotals.test.ts`, `siteOperationalProgress.test.ts` and `routes/dashboard.test.ts`, plus both typechecks. Verify the scientist lands on the operational overview and has Main/Staff dashboard links, with assigned-villages scope disclosed. Check every aggregate against current own-site active village assignments, revoked/missing assignments and duplicate village codes across sites; forged site filters must never widen scope. Central-admin all-site and site-manager own-site behavior and denied roles stay unchanged. All SQL fixtures must be isolated in-memory or dedicated local test databases; never modify AWS data.

## All-site HDSS registry

Run `node apps/admin/src/tests/validateHdssRegistryUpload.mjs`, API `lib/blbRegistry.test.ts`, `lib/hdssRegistryScope.test.ts`, `routes/mastersRegistryProgress.test.ts`, and both typechecks. Run `routes/mastersHdssSiteImport.postgres.test.ts` serially with `HDSS_TEST_DATABASE_URL` pointing only to an isolated localhost test server; it creates/discards its own random schema. Verify the deployment SQL preserves every legacy source value, defaults existing rows to site 2, is repeatable, uses a site/UID primary key and keeps equal UIDs distinct across sites. Cover current account/site/role/grants, inactive/future grants, contradictory CSV sites, mixed/unknown villages, duplicate IDs, invalid dates, late-batch rollback, composite cursor pagination and unchanged-cache versions. Never reset/seed or write test imports to AWS.

Run native validators `validateBlbRegistryRepository.mjs`, `validateBlbRegistryStream.mjs`, `validateBlbRegistryBatchWrites.mjs`, `validateBlbRegistryLargeCache.mjs`, `validateBhqRegistryLookup.mjs`, `validateBhqRegistryLookupRequestGuard.mjs`, `validateHdssListPresentation.mjs`, `validateReassignedCacheAccess.mjs` and `validateSourceSyntax.mjs`. Cover newly added sites and identical village codes after a site transfer: old/legacy caches must be hidden until successful manual sync, while saved evidence/drafts and ordinary task generation remain unchanged. Check Central Admin versus pinned scientist/manager upload screens at desktop/laptop/mobile sizes.

Release prerequisite: apply only `deploy/sql/2026-12-05-hdss-site-scope.sql` before deploying the API. It adds site ownership and changes the registry key/index without resetting/seeding any data; no household or submission table is altered. Non-Ballabhgarh mobile lookup needs an updated production APK, separately authorized.

UF definition and prefill regression: run `node --import tsx expo/src/tests/validateUfDefinition.mjs` and `node --import tsx expo/src/tests/validateUfPrefill.mjs`, plus the full Expo suite. Cover bundled/older synced definitions, one Abdomen control with all three codes, legacy third-option drafts and conflicting old answers, exact PEF/PFF lineage, same-household other women, another pregnancy for the same woman, malformed/missing sources, local and synced response shapes, current local completion date, read-only source identity, and blank-only draft merging. Production builds must exclude offline-test starters and immediate-task overrides, retain normal protocol dates, package/signing identity and existing device data.

UF measurement precision: `node --import tsx expo/src/tests/validateUfDefinition.mjs` must exercise both SurveyJS and native Survey Core for Q11/Q12/Q13. Accept blank optional answers, integers and one/two decimal places; reject three or more decimals in fresh entry and restored drafts without changing their stored value. Cover old cached definitions, localized validator text, the existing Abdomen repair and unchanged unrelated numeric questions.

UF husband recovery: `node --import tsx expo/src/tests/validateUfPrefill.mjs` must use a realistic household-member schema without a `husband_name` column and cover a blank PEF/PSF husband with an earlier BWQ recorded name, source-name priority, accepted/pending evidence, same-woman/site/household/pregnancy guards, future/invalid timestamps, rejected/held/duplicate sources, the outside-household sentinel, explicit bad source links, missing-name editability and nonblank draft preservation. Run the full Expo suite before release. A server-only deployment does not replace the installed APK; retain the current APK until a separately authorized app build.

PFF husband recovery: run `node --import tsx expo/src/tests/validatePffHusbandPrefill.mjs`, UF prefill regressions, the existing PFF definition/routing test and the full Expo suite. Cover actual task dispatch with realistic roster data, blank PEF plus matching earlier BWQ/PSF, blank cached names masking nonblank source names, valid retained-snapshot-only names, rejected/mismatched source and snapshot identities, other women/pregnancies/sites, future evidence and placeholders, preserved nonblank drafts and unchanged address/height/last-contact/ultrasound prefills. Server-only publication leaves installed APK behavior unchanged until the next authorized app build/update.

PFF Q13 ultrasound collection: run `validateUpdatedPffForm.mjs`, draft/submission workflow and post-submit attachment validators, the full Expo suite, API `formAttachmentHttp.test.ts` and `formExportPrivacy.test.ts`, and API/admin typechecks. Cover cached definition repair, count/date/image validation, two images per report, legacy single-image preservation without a fabricated date, all-image attachment outbox metadata, draft serialization without device paths, correction ownership/archive/restore and retry handling. Retain Q13 No/early-exit routing, additional-report and ANC behavior, UF manager visibility and Non-PIS masking. These automated checks do not replace physical-device camera/gallery and resumed-draft checks. No database migration, reset or seed is required.
