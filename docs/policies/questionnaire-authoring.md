# Questionnaire Authoring Policy

This policy controls questionnaire JSON, SurveyJS rendering, calculated fields, IDs, and form flow changes.

## Required Sources

Before changing questionnaire JSON, Expo routing, calculated fields, IDs, or flow logic, read:

- `Refs/FLOW.md`
- `Refs/Unique_Ids.md`
- `Refs/site_interviewers_workplan_indicators.md`
- `Refs/pretesing forms/forms_summary table_v2026.05.17.pdf`
- the specific source questionnaire PDF in `Refs/pretesing forms/`

Do question-by-question PDF comparison before questionnaire JSON changes.

## Field Mapping

- Preserve PDF `Variable ID` in SurveyJS `sourceCode`.
- Use form-prefixed analysis-safe names only where global answer-key uniqueness is needed.
- Do not invent event names from labels; event extraction maps source fields into typed events.
- If a field drives workflow, eligibility, routing, scheduling, reporting, or analysis, promote it into typed state. Do not leave it only in `answers_json`.

## Rendering

- Labels contain only question text.
- Put instructions, probes, skip notes, hints, and auto-fill notes in metadata, description, validation, or app logic.
- Numeric boxes are numeric/text inputs, not radio choices.
- PSF Q13 uses a text-backed native LMP control, as BWQ/PEF do, so complete date/relative objects and valid special codes satisfy required validation. Selecting only an entry mode or leaving part of the interval/date empty remains invalid; Q12 pregnancy conflicts remain independently enforced.
- `RECORD ALL` / `ANSWER UP TO` fields are checkboxes unless the PDF defines one coded response.
- BHQ Q62 (cleansing agents observed) records multiple selections: soap/detergent and ash/mud/sand may be selected together; `None` clears other selections, and selecting another answer clears `None`. This does not skip questions or navigate to another page. Restore older single answers as one-item selections and preserve all selected codes through drafts, preview and submission.
- BHQ Q9's shifted-dwelling and Other exclusions use codes 11/12 without renumbering existing outcomes. The Other specification is entered at Q9, validated before navigation, and copied read-only to Outcome; it must not trigger navigation on the first typed character. Include both options, reason labels/validation and the Outcome supervisor notice in BHQ translation editing and translation spreadsheet export/import/save.
- Auto-filled lineage/core fields are read-only with explicit source metadata.
- Read-only enforcement must use the SurveyJS model API and include nested panel questions.
- SurveyJS-compatible JSON is interpreted by headless `survey-core`; Expo-native controls render the model on Android and web.
- Keep each renderer capability in a standalone module. Do not hide WebView or `survey-react-ui` fallback behavior behind a native form route.
- Renderer selection comes from question type/input metadata and explicit rendering hints. Unsupported capabilities fail visibly in development.
- Regex validators display the definition-owned localized error message at the affected control.
- BWQ and PEF preparation restores required flags on editable interview questions, including repeated pregnancy/child questions, for bundled and previously downloaded definitions. Preserve conditional visibility, calculated/read-only fields, optional contact lists, dedicated upload validation and site-specific PEF measurement requirements. Native date/interval and numeric-with-special-code controls must accept their actual stored values when required; marking a radio-backed definition required must not reject these valid answers.
- Each form's translation editor and codebook include only text reachable in that form, including its native headings, help and popups. Shared renderer branches must not add another form's pregnancy or lookup labels; genuinely shared navigation and save/submit dialogs remain available in each applicable form.
- Native option-group headings, subgroup hints and date-entry labels must use the same translation inventory as their questions, with question anchors keeping them in the questionnaire box. Inventory traversal includes special and unknown-answer labels; native fallback messages stay in the separate app-message box. Preserve coded answers when localizing presentation text.
- English edits follow the same saved translation and sync path as other languages. Apply explicit English overrides to both `en` and the app's `default` locale, including native messages and headings; retain contextual English fallbacks when no override is saved. Translation changes update the form checksum so the next sync refreshes the offline definition. Batch metadata must hash the exact translated JSON returned. Manual Sync validates the complete requested batch before advancing its manifest, stores a per-definition checksum, and retries missing/corrupt/stale cached definitions even if their manifest claims to be current. Reopen the saved form after Sync to load refreshed labels; never replace an actively edited model or erase its answers, locale or section.
- Repeated sections show the entry count and allow a specific entry to be selected, edited, or deleted subject to the definition's minimum-row rule.
- Every new interview requires a language declaration before questionnaire inputs appear. Keep the language-switch icon available in the fixed form header afterward, including filling, preview and roster review. An explicit interviewer selection changes the existing Survey Core locale and recorded language answer together without replacing the model, clearing answers or moving the saved section. Drafts preserve and restore the current selected locale; global device preferences alone cannot change an ongoing interview. Authorized, audited server draft language corrections remain available through correction-aware sync. Switching language during a post-submit edit must not create a draft, submit the form or consume its one permitted edit save.
- Keep database checks, section state, roster confirmation, generated-ID display, and preview as named app capabilities around generic field renderers.
- BHQ roster-summary headings, counts, column labels and completeness-check questions/buttons are translatable alongside the roster. Keep roster notices in the separate app-messages group. Runtime wording and special-code inputs must preserve saved titles, choice labels and add-member text; resolve `{panel.member_name}` against the current member without changing answers.

## Form Flow

- SurveyJS JSON renders forms; it is not the longitudinal data model.
- Forms open from scheduled tasks or valid contextual triggers only.
- HHQ can create/enroll the baseline household from the mapped frame.
- WQ opens for HHQ-derived eligible women.
- BWQ Section 3 (Other Health Issues) and Section 6 (Biomarkers) are available only at ages 18–44 inclusive, using the recorded age at last birthday; retain the existing interview continuation conditions. Section 4 (Husband's background and Woman's work) is hidden at every site. Omit these sections from the section drawer when hidden, skip their required validation, and preserve previously saved answers.
- WQ Domestic Violence is available only at Ayapakkam (Chennai, site 4). Its existing pregnancy-tracking eligibility, consent, privacy and marital-status conditions still apply; other sites skip the entire section.
- Selecting Yes for BWQ Q32 automatically fills Q36 as No and Q37 as No, neither sterilized. Both questions retain their existing visibility and the existing eligibility calculation remains authoritative.
- BWQ's pregnancy-history gap review (Q22_i) follows Q13's previous-pregnancy check, just like the history entry and Q22a/Q22b. With no previous pregnancies, skip the review and continue with the remaining reproduction questions. Current pregnancy status is independent: Q32 No must not hide a reported past pregnancy history.
- A consenting pregnant woman's BWQ continues through the remaining interview sections, including age-eligible biomarkers, even when Q38 pregnancy-surveillance eligibility is No. Keep that eligibility code separate from interview continuation and preserve consent, marital-status and site-specific section restrictions.
- When BWQ Q32 is Yes, Q33a's reported last menstrual period must be at least 28 days before the interview date (28 is allowed), whether recorded as a calendar date or relative days/weeks/months. Display a localized validation error instead of silently changing the reported period.
- In BWQ's husband/partner alcohol section, Q13's numeric entry allows at most 30 days and Q14 at most 5 drinks. Retain the existing two-digit entry and special responses (`00`, and Q13's `95` for every day/almost every day); reject excessive numeric entries rather than clamping them.
- In BWQ's respondent alcohol section, Q17 shows the numeric Days entry first, allowing 1–30 days, followed by the existing None and Every day/almost every day choices. Q18 shows the numeric Drinks entry first, allowing at most 5 drinks, followed by its existing special response. Preserve the special response codes and validate restored entries too.
- PEF blood pressure and WQ blood pressure/hemoglobin are editable only at Bareilly (site 1); other sites see locked fields with existing values preserved. Source-prefilled PEF blood pressure remains locked. Do not add a hemoglobin question to PEF.
- PEF opens from accepted pregnancy detection. On first field-app entry, pregnancy enrollment date is initialized to the current local interview day, never an LMP, detection date, pregnancy-start estimate or old task anchor. The field-app control is read only. Restore an existing draft or post-submit edit with its saved/corrected date intact, including on a later day or language change; missing draft dates may use the new interview default. This field remains editable in the authorized portal correction and draft editors. Correct an erroneous saved enrollment date through the audited portal workflow and canonical PFF schedule reconciliation, not by silently rewriting existing evidence.
- PFF uses the full interview after Q19 for in-person visits (stored visit code 1). A telephonic visit (code 2) while the woman is alive and at home stops after Q19. Shifted/moved women and women temporarily staying at their parents' home or elsewhere continue with the full interview in either mode. Keep Q9's existing telephonic/shifted visibility, pregnancy-ended/never-pregnant/death exits, and task generation unchanged.
- PFF/POF/BAF/NFF/CDF/SBF/VA open only through workflow rules and task state.

## After JSON Changes

UF no longer asks the final Q21 report-photo/PDF upload. Remove it from bundled definitions and preparation of older synced definitions; retain the other UF questions and existing stored upload evidence/privacy protections. PEF/PFF ultrasound and ANC uploads remain unchanged.

After questionnaire JSON changes:

1. Update `expo/src/data/forms/`.
2. Rebuild `outputs/pretsing-form-json/all_forms.json` if the extraction output changed.
3. Run `npm --workspace expo test`.
4. Browser-check UI-affecting changes.

UF Q18 Abdomen is one coded question with Normal (1), Abnormal (2), and Not indicated in report (3). Normalize older cached split definitions into that one control; restore a legacy third-option answer into the canonical field only when it is blank, preserving the original stored evidence. UF task opening prefills woman/husband identity and pregnancy ID from its matching PEF/PFF source, with scoped roster fallback and current local completion date. Never borrow a different woman or pregnancy, invent report findings, or overwrite nonblank draft answers.

UF Q11 (crown-rump length), Q12 (biparietal diameter) and Q13 (nuchal translucency) accept numeric measurements with at most two decimal places. Apply the same validation to bundled and older downloaded definitions and restored draft values. Whole numbers and one decimal place remain valid; keep optional blanks and do not silently round or truncate entered measurements.

If the linked UF source has no husband name, recover an actual recorded name from earlier evidence for the same pregnancy, or the same woman's BWQ/PSF at or before that source submission. Validate household, site, participant, evidence status and chronology; an explicitly conflicting source link must not enable fallback. Never infer the husband from the household head or from another woman's answers, and do not display the BWQ outside-household sentinel as a name. With no verified recorded name, leave the field editable. Existing nonblank UF draft answers win.

PFF husband-name autofill prefers the verified originating PEF name; an empty retained task snapshot must not erase that name. An identity-matching retained PEF snapshot can supply a known name when the source is unavailable. Do not substitute another PEF submission when an explicit linked response is missing. Otherwise reuse the guarded prior-recorded-name recovery used by UF, bounded by the actual source submission and the same household/site/woman/pregnancy. Preserve nonblank PFF draft answers and other PFF prefills. Never infer the husband from the household head, another pregnancy or an outside-household placeholder. Unknown names remain editable.

PSF husband-name autofill follows recorded source evidence for the same woman, household and site, including BWQ and later follow-up sources. The household-member cache has no husband-name column. Prefer a verified linked source; any recovery from earlier evidence must respect source chronology, participant identity and accepted/pending evidence status. A domain-event ID is not a form-response ID. PSF and scheduled PEF must leave an unknown husband name editable, including older cached PSF definitions; lock only a known copied name. Preserve nonblank draft answers and never infer a spouse from the household head. Test starters must supply recorded prerequisite answers through the production mapper, rather than directly injecting downstream identity fields.


- UUF replaces visible clinical UF questions with the shared PEF report-count/date/multiple-image collection. Keep internal UF task/draft/response identity; every new or edited upload-only submission records `uf_upload_only: true`. Uploads must not create clinical scan measurements, GA or EDD. Previously saved raw clinical answers remain evidence; never clear old drafts or final responses just because their clinical controls are hidden.

- PFF Q11 (`pff_ultrasound_form_already_been_filled`) is a read-only scientist dating-selection indicator: Yes only for an actual uploaded image marked for this pregnancy; otherwise No, including when no image exists. Show the yellow scientist-marking reminder for No and green confirmation for Yes. Q12 and Q13 are read-only Yes when matching PEF images exist; show those source images below Q13 and hide only the redundant first-report uploader. With no PEF images, preserve normal Q12/Q13 interview and first-upload controls. Q11 No must not skip these ultrasound-history controls. Keep Q15 and additional ultrasound uploads working, including UF-manager visibility. Reconcile these derived controls before preview/navigation and after draft restoration without overwriting unrelated answers. Keep source-image and review display context outside PFF answers/outbox; never infer dating selection from UF completion.
