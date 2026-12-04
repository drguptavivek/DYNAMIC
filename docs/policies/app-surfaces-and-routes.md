# App Surfaces And Routes Policy

This policy defines the user-facing route and surface contracts. It is canonical even where code still lags.

## Expo Field App

Required field routes:

| Route | Purpose |
| --- | --- |
| `#/households` | Offline household list, search, member search, sync entry point, and household detail surface. |
| `#/hdss-list` | Read-only offline HDSS households, 50 per page, with member-name search and full household member details. |
| `#/households/new` | HHQ baseline household enrollment from the mapped frame. |
| `#/household-members` | Offline member directory across selected/assigned localities. |
| `#/household-members/:householdId` | Member directory filtered to one household. |
| `#/profile` | Field worker identity, site, active locality assignments, and device/session context. |

Rules:

- Field app surfaces are locality-aware.
- Assigned baseline BHQ tasks appear under Today throughout their open assignment window, under Draft when started, and Overdue after their deadline. Their card labels the stored assignment target as Complete by; this grouping never changes task dates, follow-up schedules or completion rules.
- The global locality switcher scopes household/member/task lists.
- On narrow field-app layouts, the locality switcher lives in the main DYNAMIC drawer rather than occupying the fixed top bar.
- Field users must not see a global unscoped study dataset.
- Add Household opens HHQ; it does not call a direct admin create-household endpoint.
- HHQ constructs its Survey Core model after local draft recovery resolves. Household and member browsing queries pause while the HHQ interview is displayed.
- Duplicate household ID checks must run before final HHQ submission and again in the save path.
- Household details should load after selecting a household/member, not by rendering all records at once.
- HDSS list uses the assigned Ballabhgarh village cache and the selected locality. Search trims surrounding spaces and ignores case. Comma-separated names must all match members of the same household; search covers the full scoped cache before pagination. The footer shows the current page and total matching pages, with 50 households per page. Household identity includes village, house number, and family number. Member details hide internal HDSS UIDs; Android Back returns to the previous household list and preserves its search and page. This reference list does not enroll members or create forms/tasks.


## Field Supervisor Dashboard And Village Assignment

- Existing `field_supervisor` users see a single Dashboard navigation item at `/dashboard`, showing the same village cards and assigned-household table as the staff dashboard. All four date modes and staff/village filters apply within their currently assigned villages. Other protected admin routes redirect to Dashboard, except required TOTP setup; the API independently rejects other protected reads and mutations.
- `/supervisor-village-assignment` is available only to Central Admins and Site Data Managers. Managers select an existing Field Supervisor and villages from their management scope, search village names/codes, and save read access. Site Data Managers cannot change site or assign villages outside their central allocation. No household assignments, task schedules or study records are changed.
- Field Supervisor completed household rows have a View button. It opens a read-only saved-form review, using the app preview labels and repeated entries. Only completed primary submissions for that household, selected recorded submitter and applied IST period are returned, intersecting current village access and household allocations. No drafts, duplicate records, editing, submission, deletion or general export routes are exposed. Changing dashboard filters closes the previous review. Uploaded ANC cards and other questionnaire images appear inline within the saved-form review, next to their question when available. Image bytes use authenticated, non-cacheable requests that recheck the same saved response, current village/household allocation, selected submitter and date scope; never expose storage paths or public file links. Image object URLs are released when the selected form, filters or dialog change.
- Saved village access takes effect on the next dashboard request. Removing every village leaves an empty dashboard. Assignment controls and duplicate saves are disabled during saving; a successful refresh preserves selected site and supervisor.

## Single Household Entry

- Study Masters > Add Households provides an Add Household form alongside the existing CSV import for bulk entry. It is available only to Central Admins, Site Data Managers and Site Research Scientists. Site staff are pinned to their own site; Site Data Managers can select only currently assigned villages. The API enforces the same rules even if a client request is forged.
- Select an existing site and village, enter structure and household numbers, head name and address, with optional comments. Show the resulting household ID before saving. Reuse canonical structure normalization: uppercase alphanumeric values of 1-6 characters, and four-character padding for short numeric values; locality and household numbers use two digits.
- Automatically check the valid household ID before submission using a scoped, read-only availability request. Show checking, available, duplicate or retryable failure beside the ID. Editing the identity invalidates the result immediately; stale replies must not enable saving. Enable Add Household only after the current ID is confirmed available, while retaining the final server duplicate check for concurrent additions.
- Single entry atomically creates the mapping frame and listed household, with baseline enrollment pending. Reject duplicates found in either table, including concurrent inserts, without overwriting study records. Creation does not enroll the household, record consent, assign a field worker or create tasks; use the existing assignment workflow afterward.
- Saving retains input on failure and prevents duplicate submissions. On success, refresh the list and retain the selected site. A successful creation followed by a refresh failure must be reported as saved, with refresh-only recovery rather than another insertion.

## Form Language Management

- The admin form selector uses the mobile display aliases BHQ and BWQ while requests, translation keys, permissions, and stored submissions retain internal codes HHQ and WQ.
- The editor derives its English inventory from the same prepared questionnaire used by Android. It includes form and section headings, nested questions and choices, help text, HTML instructions, repeated-field labels, and the native form labels used by custom controls and tables.
- Form popup titles, bodies, buttons, and section-drawer labels use the same inventory. Translate only their displayed text after the original form decisions; preserve confirmation callbacks, cancellation behavior, required acknowledgements, and dynamic values. Unknown server errors retain their original text.
- Existing named-question translation keys remain valid. Additional entries use stable `@form`, `@page:`, `@text:`, and `@native:` keys within the existing translation JSON and CSV columns; they are text, never answers or workflow fields.
- Loading the editor does not write translations. Saving active entries preserves previously stored translations for inactive fields and choices; permissions still control all edits.
- CSV export includes the entire current inventory in questionnaire order, retains its original nine columns and exact internal variable/option codes, and appends display form code, version, and definition checksum. Export filenames use BHQ/BWQ display aliases. Import checks supplied form/language/checksum metadata before preview, preserves canonical keys including whitespace, and requires preview plus confirmation before saving. Legacy CSV files without the new metadata remain supported.
- Delayed definition loads or file reads must not replace the currently selected form/language or enable an export/import/save for stale data.
- Protocol downloads retain the raw questionnaire definition and carry translation overlays for application after Android's presentation transforms. Preparing or translating text must not change expressions, required rules, answer keys, task scheduling, or interview language locking.

## Form Data Export

- Exports remain Excel-compatible UTF-8 CSV downloads, using coded answers by default. An uncoded option resolves known option values to their English choice text; free text, identifiers, dates, coordinates and unknown codes retain their stored values.
- Form exports default to All data. Date wise requires one valid calendar date; Date range requires valid From/To dates in order and includes both endpoint days. Both filter the recorded submission timestamp (`created_offline_at`, then `synced_at`, then `created_at`) from IST midnight inclusive to midnight after the selected final day exclusive. Offline forms belong to their recorded submission day even when uploaded later. Apply the same date condition to every questionnaire and BHQ Members before formatting/masking, intersecting it with existing submitter and access scope; dated filenames include the selected date or range. Reject incomplete, reversed or mixed single-date/range requests. Submitter choices remain all-time within the form's existing access scope.
- BHQ site/locality labels use current masters, with locality lookup keyed by site and locality code; missing master labels retain their codes instead of using another site's village name.
- All forms support filtering by recorded submitter, with the available staff list derived only from form responses inside the caller's server-enforced area scope. The same filter applies to the BHQ member file.
- PIS is the normal identifiable export. Non-PIS masks direct identifiers, including names, contact/address information, precise GPS, birth dates and identifying free text, including nested roster/repeated values. Household IDs remain unchanged for analysis linkage. This is a masked export, not a guarantee of anonymity. Privacy masking takes precedence over coded/uncoded display.
- BHQ offers separate household and member downloads. The household file shows member names in the roster column; complete roster details appear only in the member file, with one row per stored member and the household ID and response provenance alongside it.
- Member exports read the submitted BHQ roster, not the current member registry. Both downloads enforce the same raw-CRF permission and server-side area scope. Exporting never changes stored answers, projections or tasks.
- PIS additionally requires PII access, and Non-PIS additionally requires the de-identified-export capability; neither mode grants raw-CRF access to a role that does not already have it.

## Runtime Site And Locality Choices

HHQ site/locality choices come from authenticated user context:

1. login
2. `GET /api/v1/users/me`
3. active site/locality assignments
4. synced locality cache fallback
5. maintained questionnaire choices only as render fallback

If a field user has one site, preselect it. Locality choices must be limited to active assigned localities for that site.

## Admin App

The `/staff-dashboard` village dashboard replaces the staff tables and workload statistics with village form-count cards. Filters are Site, Village, User and Date; Date defaults to All, with Today, Specific date and an inclusive From/To date range in IST. Central admins/data managers can compare sites; site managers/research scientists/investigators remain pinned to their own account site by the API. Each village card lists its site/name/code, current assigned field staff (active area assignments or household allocations), total accepted forms and every questionnaire count, including zero counts and unknown form codes. Staff names include distinct usernames when needed. All users combines submissions once per village; selecting one user counts only that recorded submitter's forms and shows their assigned or historically worked villages, including zero counts for the selected period. Staff choices include scoped historical submitters after reassignment and do not collapse when a user is selected. Villages with no activity remain visible under All users. Dates use recorded submission timestamps (`created_offline_at`, then `synced_at`, then `created_at`); All includes accepted submissions through the current IST day. Drafts, duplicates and unsynced phone work do not count. Current assignments are labeled separately from historical period counts. Filtering never changes forms, assignments, tasks or study data. The main operational `/dashboard` overview remains separate.

Below the village cards, selecting a user shows their currently assigned households through the read-only `/api/v1/dashboard/assigned-households` endpoint. The same site/village/user/date filters apply. All includes untouched pending households; Today/Specific date/Range include assigned households with that user's primary submission of any questionnaire or active unsubmitted draft updated within the period. Submission dates use the recorded offline timestamp with server fallbacks; drafts use their client update time with server fallback. The activity timestamp shown is the latest matching activity. Row colors describe current household BHQ status using the unchanged assignment-page helper: completed green, active backed-up BHQ draft yellow, excluded rose, pending white. This is current BHQ state, not a claim that all downstream forms are finished or that the selected worker completed the BHQ during the period. Summary counts cover all matching households, not just the 50-row page; Left to complete BHQ is pending plus draft and excludes excluded households. Shared allocations count each household once; stale allocations from a user's former site are excluded. Site managers cannot widen their site scope. Head names require the existing PII capability; assignment/status identifiers remain available with aggregate permission. No forms, allocations or workflow state are modified.

Sync Logs applies every filter on the server before pagination: partial case-insensitive device ID and username/display-name search, direction, stored status, and inclusive India-time calendar dates. Searches treat wildcard characters literally. Count and rows share the same filters and existing role/site scope; older matches are reachable through pagination. Invalid date ranges return a visible error, and superseded requests cannot replace current results. Filtering never changes sync records.

Completed-form counts use primary submissions and their recorded client submission date, with server receipt as a fallback; receipt counts remain separate. Staff attribution comes only from the recorded submitter, never inferred from the device's current owner. Unattributed historical forms are disclosed separately. Draft counts mean active server backups, excluding backups for tasks with a primary submission; phone-only drafts and unsynced completed forms are unknown. Latest server contact may be a recorded sync, draft backup or received response. Recorded push issues cannot reveal every device/network/download failure. Assigned and worked localities are operational labels, not live staff positions. Date selection does not reconstruct historical task or assignment ownership.

Required admin surfaces:

| Route | Purpose |
| --- | --- |
| `/` | Operational dashboard. |
| `/tasks` | Task list and task status review. |
| `/data-quality` | Data-quality flags and duplicate evidence review. |
| `/sync-logs` | Sync audit logs. |
| `/households` | Backend household list and detail. |
| `/household-members` | Backend member directory. |
| `/eligible-women` | WQ-eligible woman registry. |
| `/eligible-pregnancy-tracking` | Women promoted into pregnancy tracking. |
| `/pregnant-women` | Active pregnancy registry. |
| `/children` | Children registered from study pregnancy outcomes; BHQ minors remain in Household Members. Lists child ID, sex, birth date, age, status, locality and mother with scoped access; distinguishes no records from loading errors. |
| `/masters` | Sites, localities, mapping frame, and study masters. |
| `/users` | User management and active locality assignment summary. |
| `/uf-manager` | Central Admin ultrasound image review across all sites; scientists review only actively assigned villages within their own site. |
| `/anc-images` | Read-only ANC card images across all sites for Central Admin; scientists view only actively assigned villages within their own site. |
| `/field-worker-household-assignment` | Scoped household selection and staff assignment. |

UF manager lists one row per accepted primary PEF/PFF submission with uploaded ultrasound images, not ANC images or UF phone-local file references. Each row shows household ID, head name, individual ID, woman's name, site, village code, address and all uploaded ultrasound images side by side. Images are read through authenticated, scoped endpoints rather than public storage paths. Clicking an image opens a full-viewport viewer with Zoom in, Zoom out, Fit to screen, scrolling and Close/Escape controls; it reuses the authorized image and cannot edit it. A checkbox beneath each image asks the reviewing Central Admin or scientist to confirm the woman's name before saving one dating-image selection per submission. A successful selection moves the entire row into UF marked with the chosen image identified. Concurrent conflicting selections must not overwrite the first review. Reviews retain reviewer identity and timestamp separately from immutable submissions; they do not change pregnancy dating or task flow. Submissions without server-uploaded ultrasound images do not appear.

Both UF tabs support combined search (household/individual IDs, head/woman names and address), site for Central Admin (All sites by default), village, source form (PEF/PFF), and submission period (All by default, Today, Date, inclusive From/To range in IST). Changing the selected site clears the draft village and narrows village choices to that site; Apply filters updates rows, totals and pagination. Site filters only narrow existing access and cannot broaden scientist scope. Filters apply before counting and pagination on the server and retain all images of a matching form. Submission date uses recorded offline submission time, then server sync/creation time; it is distinct from the ultrasound report date beside an image. Village choices cover all sites for Central Admin and remain restricted to the scientist's current site and actively assigned villages and do not disappear when other filters narrow the list. Apply/Clear resets pagination, while switching review tabs or marking a report preserves applied filters. Filtering grants no broader image or review access and never changes study data.

The UF fullscreen viewer includes a Hand tool for dragging enlarged images horizontally and vertically. It shows grab/grabbing cursors and supports mouse, pen and single-touch pointers. Turning the tool off restores ordinary scrolling; Fit, closing or changing the image ends any drag. Panning changes only the viewing position, never the stored image or dating selection.

ANC images reuses the scoped image list and viewer for uploaded PEF/PFF ANC cards only. It shows the same household/head/individual/woman/site/village/address details, all images in each submission row, and search/site/village/source/submission-date filters (All, Today, Date and inclusive IST range), with the same Central Admin site dropdown and cascading village choices. The page is view-only: no selection checkboxes, marking action or marked tab, and its API exposes no marking endpoint. ANC and ultrasound image endpoints authorize only their respective attachment categories. Current active Central Admin access, or scientist site/PII/raw-CRF access plus active village assignments, is rechecked for all UF/ANC list, option and image reads, and UF marking. Missing, expired, removed or former-role village assignments grant no image access; Central Admin bypasses village restrictions. Fullscreen zoom, fit and Hand tool work on ANC images without modifying uploaded cards or study records.

Rules:

- Admin lists are backend-driven.
- Admin navigation pages use the available content width. Titles, tabs, filters, and actions remain outside the scrolling record/list area; table headings stay visible inside that area. Filter, action, and pagination controls wrap to the available width.
- Admin household/member displays use field-meaning labels, not sync internals.
- The member directory offers authorized managers Correct details for their permitted site. Display server-defined current values and editable fields, require a reason, preview before/after values and task impact, and require verification plus final confirmation. Any edit invalidates the preview; stale saves require a fresh preview. Block conflicting completed histories with a clear review message. Preserve original submissions and allocations, and instruct the assigned worker to sync after success.
- Admin correction/data-quality actions must follow active correction policy.
- Household Members offers **Edit filled BHQ** and a dated selection of the member's accepted **BWQ, PEF and PFF** alongside the existing four-field workflow shortcut. The full editor loads saved answers and source-specific corrections, renders the questionnaire and existing repeated rows, and requires reason, no-write before/after/task-impact preview, verification and final confirmation. Identity/registry provenance, repeated-row membership/order and uploaded image provenance stay protected; unsafe household or clinical lifecycle/scheduling transitions require review. Effective values appear in administrative views, exports and replay while immutable finalized evidence and ordinary mobile forms remain unchanged. Central Admin has all-site access; Site Data Managers and Scientists require their assigned site and active villages. Saved clinical images are displayed inline through the same correction scope; they cannot be replaced by editing metadata.
- **BHQ drafts** at `/bhq-drafts` lets Central Admin, Site Data Managers and Site Research Scientists find and correct active server-backed BHQ drafts using site, village, worker and search filters. Site staff see/edit only their assigned site and active villages; Central Admin can select all sites. The editor preserves incomplete answers and saved progress, requires reason/preview/verification/confirmation, and never creates tasks before final submission. Corrected drafts are delivered through correction-aware sync; device-only drafts cannot be edited from the portal.
- Masters and users are controlled admin surfaces, not field-app workflows.
- Household assignment filters and selection controls remain visible while the table scrolls. The table-header checkbox selects/deselects only the current page; the separate site/locality checkbox selects every household in that scope, ignoring range and search. Changing filters clears selection.
- Inline and bulk household assignment pickers offer only active field workers with a current area assignment in the selected site and village. Missing area information grants no candidate eligibility. Existing household owners remain visible in assignment chips and the assigned-worker filter even after their village allocation changes.
- Household assignment rows show rose with an Excluded label when the synced household cohort is excluded or baseline enrollment is excluded/not_enrolled; this takes priority over old completion or draft evidence. Other rows show green with a Completed label for a server-received primary BHQ with completed interview outcome, or ordinary Other (outcome 10) backed by an enrolled, nonclosed household and its matching completed BHQ task in the same site/household. Other alone, incomplete/refused/postponed outcomes, and unmatched task evidence do not establish completion. Active server-backed BHQ drafts show yellow with a Draft label; completion takes priority over a stale draft. Pending, incomplete and phone-only work retain the default appearance. Status refresh preserves assignment selections, filters and table position; these colors do not alter tasks, households or allocations.
- Assignment ranges accept inclusive household numbers or full household IDs with the same site/locality/structure prefix. Full IDs must match selected scope; malformed, mixed, conflicting, or reversed bounds are rejected instead of silently disabling filtering.

## API Surface

All protected routes require authentication and role/scope checks.

Core route groups:

- `/api/v1/auth`
- `/api/v1/users`
- `/api/v1/area-assignments`
- `/api/v1/devices`
- `/api/v1/masters`
- `/api/v1/households`
- `/api/v1/household-members`
- `/api/v1/tasks`
- `/api/v1/sync`
- `/api/v1/data-quality`
- `/api/v1/corrections`

Sync pulls are paged. Large household sync should pull households first and members by household batch.

### Ballabgarh HDSS Reference Lookup

- The person-level HMIS export is reference data for optional BHQ identity linkage. It does not enroll people in the DYNAMIC cohort or overwrite interview answers.
- The HDSS `hdss_unique_id` is the fixed registry `uid`. Village, house, family, and individual numbers remain text with leading zeroes. Their combination is a search key, not a unique identity; matching people are listed individually with an explicit Select action.
- The displayed HDSS original ID is `VillageCode-HouseNumber-FamilyNumber-IndividualNumber`, retaining leading zeroes in every part. The exported `hdss_unique_id` remains a separate fixed background key.
- In the BHQ member editor, Lookup appears immediately after `2_i Name of the individual` once a name is entered. It opens a right-side drawer prefilled from the current form's village (`hhq_locality_code`), mapped house/structure (`hhq_structure_map_id`), and current member's name (`member_name`), not the household-within-structure number, household ID, or logged-in user's locality. Reopening reads the form's latest values, including for multi-locality accounts. The name/HDSS original-ID field remains editable and supports comma-separated names. Results filter immediately, with Select against each HDSS person. Selection links directly without warnings or confirmation dialogs.
- The BHQ lookup always requires an exact village code, plus either a house number or a name/original-ID search. Any entered house number matches exactly after trimming whitespace, preserving leading zeros. A single name/ID searches people; comma-separated names require all names within the same village/house/family and show all members of matching households. Users may edit the fields or explicitly clear the house with Search by name instead; there is no automatic fallback to another house or village. The first 10 results and subsequent pages apply all filters across the complete permitted cache before paging. Village `02` is literal in this drawer and must not expand to other source villages; absent matches show no results. This does not change the approved multi-village cache or HDSS list access.
- Each BHQ person has one HDSS link. Its chip displays the original ID and source name, age, sex, and status; the top-right cross clears only that link. Selecting another person replaces the existing link. Source details persist with the draft and never overwrite interview answers.
- Source domicile and `curr_status` remain separate. HDSS current membership means Resident, Returned Resident, or Visitor; Dead and Emigrated are historical records. This source rule does not change DYNAMIC's exclusion of temporary visitors from the roster/cohort.
- Source age is a snapshot as of the export date, not age at death/migration or a continuously updated age. Lookup displays the source age and decoded sex labels.
- Central-admin CSV import validates the source before transactional, bounded-batch upserts by HDSS ID. Blank names or address keys are preserved; no household-head identity is inferred from this person export.
- Central admins upload from **Study Masters → Ballabgarh HDSS**. Choose the original UTF-8 CSV (maximum 25 MiB), then Upload CSV. The screen reports the imported count or validation line/column/code; it does not preview participant rows. Re-import updates matching `hdss_unique_id` values and does not remove absent people.
- Upload API: `POST /api/v1/masters/blb-registry/upload`, multipart field `file` (alias `/blb-registry/individuals/upload`). Required columns: `hdss_unique_id,village_code,village_name,phc_code,phc_name,name,age,sex,house_no,family_no,ind_no,domicile,curr_status,death_date,migrated_out_date,migration_reason`. Invalid input is rejected before any writes; successful import returns `{data:{imported:number}}`.
- `GET /api/v1/masters/blb-registry` requires PII access. Field workers receive only rows permitted by active Ballabgarh locality assignments. Study locality `02` at site `2` explicitly grants reference lookup across the 29 HDSS source villages in `shared/hdssVillageMapping.json`; the source codes remain unchanged. Other assignments match source village codes exactly. This approved reference mapping does not widen study household, task, or form access.
- Registry pulls use bounded pages and an opaque continuation cursor. Native Expo persists each downloaded page into a staging cache before requesting the next page, retaining only the current page in JavaScript. The previous complete cache remains visible until the entire new cache is activated atomically. A failed refresh retains the previous complete cache and discards staging data; stale staging after interruption is cleared before a new pull and on logout. Web storage quota errors must not be reported as success.
- HDSS responses include an opaque registry version bound to the import generation and the authenticated area scope. A first-page `known_registry_version` match returns `not_modified` without person rows. The app may send it only after validating its successfully saved cache marker, user, scope, and row counts; an incomplete/failed cache import must never create a reusable version marker.
- Native registry downloads use parameterized bulk writes to staging, with session/scope checks between batches and atomic activation of the complete cache. Sync displays one download counter after persistence. Unchanged-reference checks must not skip normal form, attachment, draft, or task synchronization.
- The first full registry page includes `total_individuals`, counted on the server within the same scope and snapshot as that page. Progress shows only "X downloaded out of Y" and advances after each native page is saved. The final count appears only after the complete cache is activated; there is no second saving counter. Continuation and unchanged responses skip the count. Older servers without a total remain supported.
- Native registry browsing uses expression indexes on trimmed source address keys and pages household keys before aggregating member details. BHQ lookup queries use the exact village and house filters. Import normalization stays within each insert batch. Name substring and comma-name searches still cover the complete permitted cache before paging; they may scan SQLite rows, but must not transfer the full registry into JavaScript for browsing.
- After import, field users run **Sync Now** to refresh their assigned-village reference cache. The selected study locality is expanded through the same mapping before filtering HDSS list results. Sync refreshes the current user's assignment state and reports the number of HDSS people available offline, including an explicit zero-match message. Users assigned only to other sites receive no Ballabgarh records. Original ID, exact UID and linked source details travel with the BHQ submission; the original ID/UID/status also persist in the member projection and subsequent mobile pulls.
- Logout and account changes clear the native and web registry caches along with other participant data. Local source exports stay ignored and must not be committed or sent to external services.

Route contracts should be documented here before UI code depends on them.

Central Admin, Site Data Manager and Site Research Scientist `/dashboard` shows the operational study overview: all-time accepted field-worker form totals, prominent progress cards for every questionnaire, household coverage, actionable task delivery and per-site comparisons. Each form card separates accepted forms received from completed/draft/pending task counts and their composition; upcoming/inactive tasks stay outside its completion percentage. Forms without actionable tasks show no percentage instead of implying completion. Central Admin sees every study site, including new/empty sites, and can focus the overview on one returned site. Site Data Managers see only their account's site, enforced by the API regardless of requested filters; missing site assignments are denied. There is no reporting date filter. Site Research Scientists see only their current account site and currently active assigned villages, including form totals, household/task/draft status, workers, women and pregnancies. Missing site or village access cannot broaden the view; the scientist overview is labeled Assigned villages only. Both Main dashboard and Staff dashboard links remain visible. The existing staff dashboard remains at `/staff-dashboard`; other admin roles keep their existing `/dashboard` experience. The read-only `/api/v1/dashboard/site-form-totals` endpoint requires Central Admin, Site Data Manager or Site Research Scientist and aggregate-dashboard capability.

Household coverage partitions registered households into completed BHQ, closed/excluded, active backed-up BHQ draft, or pending, in that order. Completion and drafts share the assignment-table evidence rules. Completion percentage uses all registered households, including closed households; assignment coverage counts each household once with an active same-site field-worker allocation. Deassignment never erases completed work. Actionable task completion uses completed / (completed + draft + pending), shows upcoming work separately outside the percentage, excludes closed/cancelled/disabled or unknown task states, and counts each task once regardless of shared assignments. Active unsubmitted backups mark open tasks as draft. Nonbaseline tasks with a future window are upcoming; BHQ/BWQ stay actionable under the existing worklist rule. Overdue is a subset of actionable pending/draft tasks whose deadline or target is before the current IST date. Task completion, household coverage and accepted submission counts intentionally use different denominators; the UI labels them separately. Cohort figures show active field workers, registered BWQ-eligible women and active/enrolled pregnancies.

Accepted form totals retain their existing primary-submission/current-field-worker attribution rules. Drafts, duplicates and unsynced phone work do not count as accepted forms. Draft metrics describe server backups only. CSV exports retain all response statuses and submitter roles within export scope, so their row counts can exceed accepted field-worker totals; BHQ member exports count roster members rather than forms. This dashboard never changes evidence, task scheduling, assignments or study projections.
