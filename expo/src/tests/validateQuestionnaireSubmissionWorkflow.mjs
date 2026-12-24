import assert from "node:assert/strict";

const store = new Map();
globalThis.window = {
  localStorage: {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  },
};
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  throw new Error("questionnaire submit must be offline-first");
};

const { saveQuestionnaireSubmission, getHhqGeneratedTaskKeys } = await import(
  "../modules/questionnaires/questionnaireSubmissionRepository.js"
);
const { buildPushRecords } = await import("../modules/sync/syncWorkflow.js");
const { getLocalCalendarDate } = await import("../lib/localDate.js");

const hhqPayload = {
  hhq_gps_accuracy_m: 12, hhq_gps_captured_at: "old",
  hhq_gps_latitude: 28.1, hhq_gps_longitude: 77.2,
  hhq_site_id: 1,
  hhq_locality_code: 2,
  hhq_structure_map_id: "0042",
  hhq_household_number: "03",
  hhq_household_address: "Test address",
  hhq_household_head_name: "Head Name",
  hhq_consent_study_provide_pis_explain_study_adult_member: 1,
  hhq_interview_date: "2026-09-01",
  hhq_visit_no: 1,
  hhq_competent_respondent_available: 1,
  hhq_result_interview: 1,
  hhq_language_questionnaire: 1,
  hhq_contact_mobile_numbers: [{ mobile_number: "9999999999" }],
  hhq_household_members: [
    {
      member_line_number: 1,
      member_name: "Head Name",
      member_relationship_to_head: 1,
      member_sex: 1,
      member_age_years: 40,
      member_marital_status: 1,
    },
    {
      member_line_number: 2,
      member_name: "Member Two",
      member_relationship_to_head: 2,
      member_sex: 2,
      member_age_years: 35,
      member_marital_status: 1,
      member_woman_questionnaire_eligible: 1,
    },
    {
      member_line_number: 3,
      member_name: "Male Infant",
      member_relationship_to_head: 4,
      member_sex: 1,
      member_age_years: 1,
      member_woman_questionnaire_eligible: 2,
    },
  ],
};

const submission = await saveQuestionnaireSubmission({
  formCode: "HHQ",
  formVersion: "9 MAY 2026",
  payload: hhqPayload,
  deviceId: "device-1",
  userId: "fieldworker-1",
});
assert.equal(fetchCalls, 0);
assert.equal(submission.answers_json.hhq_gps_accuracy_m, undefined);
assert.equal(submission.answers_json.hhq_gps_captured_at, undefined);
assert.equal(submission.answers_json.hhq_gps_latitude, 28.1);
assert.equal(submission.answers_json.hhq_gps_longitude, 77.2);
assert.equal(store.get("dynamic_questionnaire_submissions_v1").includes("hhq_gps_accuracy_m"), false);
assert.equal(store.get("dynamic_questionnaire_submissions_v1").includes("hhq_gps_captured_at"), false);

assert.equal(submission.form_code, "HHQ");
assert.equal(submission.form_version, "9 MAY 2026");
assert.equal(submission.household_id, "1-02-0042-03");
assert.equal(submission.site_id, 1);
assert.equal(submission.locality_code, "02");
assert.equal(submission.subject_type, "household");
assert.equal(submission.subject_id, "1-02-0042-03");
assert.equal(submission.sync_status, "pending");
assert.equal(submission.user_id, "fieldworker-1");
assert.equal(submission.device_id, "device-1");

const visibleSubmissions = JSON.parse(
  window.localStorage.getItem("dynamic_questionnaire_submissions_v1") || "[]",
);
assert.equal(visibleSubmissions.length, 1);
assert.equal(visibleSubmissions[0].submission_id, submission.submission_id);
assert.equal(visibleSubmissions[0].sync_status, "pending");

const webSqliteState = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
assert.equal(webSqliteState.form_responses.length, 1);
assert.equal(webSqliteState.form_responses[0].id, submission.submission_id);
assert.equal(webSqliteState.form_responses[0].household_id, "1-02-0042-03");
assert.equal(webSqliteState.form_responses[0].subject_type, "household");
assert.equal(webSqliteState.form_responses[0].subject_id, "1-02-0042-03");
assert.equal(webSqliteState.form_responses[0].sync_status, "pending");
assert.equal(webSqliteState.form_responses[0].user_id, "fieldworker-1");
assert.equal(webSqliteState.form_responses[0].device_id, "device-1");
assert.equal(webSqliteState.domain_events_outbox.length, 1);
assert.equal(webSqliteState.domain_events_outbox[0].event_type, "household_baseline_confirmed");
assert.equal(webSqliteState.domain_events_outbox[0].sync_status, "pending");
const baselineEvent = JSON.parse(webSqliteState.domain_events_outbox[0].payload);
assert.equal(baselineEvent.event_type, "household_baseline_confirmed");
assert.equal(baselineEvent.apply_status, "applied");
assert.equal(baselineEvent.household_id, "1-02-0042-03");
assert.equal(baselineEvent.form_response_id, submission.submission_id);
assert.equal(baselineEvent.payload.household_number, "03");
assert.equal(baselineEvent.payload.structure_map_id, "0042");
assert.equal(baselineEvent.payload.baseline_date, "2026-09-01");
assert.equal(baselineEvent.payload.enrollment_status, "enrolled");
assert.equal(webSqliteState.eligible_women.length, 1);
assert.equal(webSqliteState.eligible_women[0].woman_id, "1-02-0042-03-02");
assert.equal(webSqliteState.eligible_women[0].household_member_id, "1-02-0042-03-02");
assert.equal(webSqliteState.eligible_women[0].household_id, "1-02-0042-03");
assert.equal(webSqliteState.eligible_women[0].wq_status, "pending");
assert.equal(webSqliteState.eligible_women[0].tracking_status, "not_tracked");

const wqTasks = webSqliteState.follow_up_tasks.filter((task) => task.task_type === "WQ");
const originalHhqKeys = webSqliteState.follow_up_tasks.filter((task) =>
  task.source_form_response_id === submission.submission_id).map((task) => task.task_key).sort();
assert.equal(originalHhqKeys.length, 8, "this HHQ creates seven HRF rounds and one baseline WQ");
assert.deepEqual(getHhqGeneratedTaskKeys(webSqliteState.form_responses[0]), originalHhqKeys);
assert.equal(wqTasks.length, 1);
assert.equal(
  wqTasks.some((task) => task.subject_id === "1-02-0042-03-03"),
  false,
  "the male infant must not receive a WQ task",
);
assert.equal(wqTasks[0].household_id, "1-02-0042-03");
assert.match(wqTasks[0].id, /^local-task-[0-9a-f-]{36}$/);
assert.notEqual(wqTasks[0].id, wqTasks[0].task_key);
assert.equal(wqTasks[0].task_key, "1-02-0042-03|person|1-02-0042-03-02|WQ|baseline|2026-09-01|v1");
assert.equal(wqTasks[0].subject_type, "person");
assert.equal(wqTasks[0].subject_id, "1-02-0042-03-02");
assert.equal(wqTasks[0].subject_name, "Member Two");
assert.equal(wqTasks[0].target_date, "2026-09-01");
assert.equal(wqTasks[0].window_end, "2026-10-01");
assert.equal(wqTasks[0].status, "open");
assert.equal(wqTasks[0].lifecycle_status, "open");
assert.equal(wqTasks[0].failed_attempt_count, 0);
assert.equal(wqTasks[0].max_failed_attempts, 3);
assert.equal(wqTasks[0].requires_final_close_reason, false);
assert.equal(wqTasks[0].source_form_response_id, submission.submission_id);
assert.equal(wqTasks[0].sync_status, "pending");

const promotedHouseholds = JSON.parse(window.localStorage.getItem("dynamic_households_v4") || "[]");
assert.equal(promotedHouseholds.length, 1);
assert.equal(promotedHouseholds[0].household_id, "1-02-0042-03");
assert.equal(promotedHouseholds[0].sync_status, "pending");
assert.equal(promotedHouseholds[0].source_form_response_id, submission.submission_id);

const promotedMembers = JSON.parse(
  window.localStorage.getItem("dynamic_household_members_v4") || "[]",
);
assert.equal(promotedMembers.length, 3);

const maleInfantMember = promotedMembers.find(
  (member) => member.individual_id === "1-02-0042-03-03",
);
assert.equal(
  maleInfantMember.woman_questionnaire_eligible,
  0,
  "raw HHQ code 2 (no) must be normalized to 0, never stored raw",
);
const eligibleWomanMember = promotedMembers.find(
  (member) => member.individual_id === "1-02-0042-03-02",
);
assert.equal(eligibleWomanMember.woman_questionnaire_eligible, 1);

const stateBeforeEarlyStop = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
stateBeforeEarlyStop.follow_up_tasks = [
  ...(stateBeforeEarlyStop.follow_up_tasks || []),
  {
    id: "hhq-task-revisit-1",
    task_key: "1-02-0042-04|household|1-02-0042-04|HHQ|baseline|2026-09-01|v1",
    household_id: "1-02-0042-04",
    subject_type: "household",
    subject_id: "1-02-0042-04",
    task_type: "HHQ",
    protocol_visit_label: "baseline",
    status: "open",
    lifecycle_status: "open",
    failed_attempt_count: 1,
    max_failed_attempts: 3,
  },
];
window.localStorage.setItem("dynamic_web_sqlite_v2", JSON.stringify(stateBeforeEarlyStop));

const earlyStopSubmission = await saveQuestionnaireSubmission({
  formCode: "HHQ",
  formVersion: "9 MAY 2026",
  payload: {
    hhq_site_id: 1,
    hhq_locality_code: 2,
    hhq_interview_date: "2026-09-02",
    hhq_visit_no: 2,
    hhq_competent_respondent_available: 2,
  },
  taskContext: {
    id: "hhq-task-revisit-1",
    household_id: "1-02-0042-04",
    subject_type: "household",
    subject_id: "1-02-0042-04",
  },
  deviceId: "device-1",
});
assert.equal(earlyStopSubmission.household_id, "1-02-0042-04");
const stateAfterEarlyStop = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
assert.equal(stateAfterEarlyStop.form_responses.length, 2);
assert.equal(
  stateAfterEarlyStop.form_responses.find((row) => row.id === earlyStopSubmission.submission_id)
    .household_id,
  "1-02-0042-04",
);
assert.equal(
  stateAfterEarlyStop.follow_up_tasks.find((task) => task.id === "hhq-task-revisit-1").status,
  "completed",
);
assert.equal(stateAfterEarlyStop.domain_events_outbox.length, 1);
assert.equal(promotedMembers[1].individual_id, "1-02-0042-03-02");
assert.equal(promotedMembers[1].source_form_response_id, submission.submission_id);

const pefTaskContext = {
  id: "local-task-pef-1",
  task_key: "1-02-0042-03|woman|1-02-0042-03-02|PEF|PEF-pregnancy-detected|2026-09-15|v1",
  household_id: "1-02-0042-03",
  subject_type: "woman",
  subject_id: "1-02-0042-03-02",
  woman_id: "1-02-0042-03-02",
  pregnancy_id: "local-pregnancy:1-02-0042-03-02:1",
  task_type: "PEF",
  form_code: "PEF",
};
const pefPayload = {
  household_id: "1-02-0042-03",
  pef_pregnancy_id: "local-pregnancy:1-02-0042-03-02:1",
  pef_woman_name: "Test Woman",
  pef_husband_name: "Test Husband",
  pef_current_address: "Test Address",
  pef_height_cm: "165.5",
  pef_enrollment_date: "2026-09-15",
  pef_any_time_during_pregnancy_ultrasound: 1,
  pef_first_ultrasound_report: 1,
  pef_ultrasound_reports: {
    report_count: 1,
    reports: [{
      report_id: "pef-report-test-1",
      ultrasound_date: "2026-09-14",
      images: [{
        attachment_id: "pef-usg-test-1",
        local_uri: "file:///device/pef-usg-test-1.jpg",
        original_name: "camera-1.jpg",
        mime_type: "image/jpeg",
        file_size: 2048,
      }, {
        attachment_id: "pef-usg-test-2",
        local_uri: "file:///device/pef-usg-test-2.jpg",
        original_name: "camera-2.jpg",
        mime_type: "image/jpeg",
        file_size: 2049,
      }],
    }],
  },
  pef_anc_card_related_to_pregnancy: 1,
  pef_may_see_anc_card: 1,
  pef_anc_card_image: {
    attachment_id: "pef-anc-test-1",
    local_uri: "file:///device/pef-anc-test-1.jpg",
    original_name: "anc-card.jpg",
    mime_type: "image/jpeg",
    file_size: 3072,
  },
};
const pefSubmission = await saveQuestionnaireSubmission({
  formCode: "PEF",
  formVersion: "11 MAY 2026",
  payload: pefPayload,
  taskId: pefTaskContext.id,
  taskContext: pefTaskContext,
  deviceId: "device-1",
  userId: "fieldworker-1",
});
assert.equal(fetchCalls, 0);

assert.equal(pefSubmission.form_code, "PEF");
assert.equal(pefSubmission.household_id, "1-02-0042-03");
assert.equal(pefSubmission.subject_type, "woman");
assert.equal(pefSubmission.subject_id, "1-02-0042-03-02");
assert.equal(
  pefSubmission.answers_json.pef_ultrasound_reports.reports[0].images[0].local_uri,
  undefined,
  "finalized CRF JSON must not retain a device-local file path",
);
assert.equal(
  pefSubmission.answers_json.pef_anc_card_image.local_uri,
  undefined,
  "finalized ANC card metadata must not retain a device-local file path",
);
const finalizedAttachments = JSON.parse(
  window.localStorage.getItem("dynamic_form_attachments_v1") || "[]",
);
assert.equal(finalizedAttachments.length, 3);
const finalizedUltrasoundAttachments = finalizedAttachments.filter(
  (attachment) => attachment.question_name === "pef_ultrasound_reports",
);
const finalizedAncCardAttachment = finalizedAttachments.find(
  (attachment) => attachment.question_name === "pef_anc_card_image",
);
assert.equal(finalizedUltrasoundAttachments[0].form_response_id, pefSubmission.submission_id);
assert.equal(finalizedUltrasoundAttachments[0].ultrasound_date, "2026-09-14");
assert.equal(finalizedUltrasoundAttachments[0].image_sequence, 1);
assert.equal(finalizedUltrasoundAttachments[0].display_name, "camera-1.jpg");
assert.equal(finalizedUltrasoundAttachments[0].local_uri, "file:///device/pef-usg-test-1.jpg");
assert.equal(finalizedUltrasoundAttachments[0].sync_status, "pending");
assert.equal(finalizedUltrasoundAttachments[1].report_sequence, 1);
assert.equal(finalizedUltrasoundAttachments[1].image_sequence, 2);
assert.equal(finalizedUltrasoundAttachments[1].display_name, "camera-2.jpg");
assert.equal(finalizedAncCardAttachment.report_sequence, 1);
assert.equal(finalizedAncCardAttachment.image_sequence, 1);
assert.equal(finalizedAncCardAttachment.ultrasound_date, null);
assert.equal(finalizedAncCardAttachment.display_name, "anc-card.jpg");
assert.equal(finalizedAncCardAttachment.local_uri, "file:///device/pef-anc-test-1.jpg");
assert.equal(finalizedAncCardAttachment.sync_status, "pending");

const webSqliteAfterPef = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
assert.equal(webSqliteAfterPef.form_responses.length, 3);
assert.equal(webSqliteAfterPef.pregnancies.length, 1);
assert.equal(webSqliteAfterPef.pregnancies[0].pregnancy_id, "local-pregnancy:1-02-0042-03-02:1");
assert.equal(webSqliteAfterPef.pregnancies[0].pregnancy_status, "enrolled");
assert.equal(webSqliteAfterPef.pregnancies[0].source_form_response_id, pefSubmission.submission_id);

const pregnancyEvents = webSqliteAfterPef.domain_events_outbox.filter(
  (event) => event.event_type === "pregnancy_enrolled",
);
assert.equal(pregnancyEvents.length, 1);
const pregnancyEvent = JSON.parse(pregnancyEvents[0].payload);
assert.equal(pregnancyEvent.event_type, "pregnancy_enrolled");
assert.equal(pregnancyEvent.apply_status, "applied");
assert.equal(pregnancyEvent.household_id, "1-02-0042-03");
assert.equal(pregnancyEvent.form_response_id, pefSubmission.submission_id);
assert.equal(pregnancyEvent.payload.pregnancy_id, "local-pregnancy:1-02-0042-03-02:1");
assert.equal(pregnancyEvent.payload.woman_id, "1-02-0042-03-02");
assert.equal(pregnancyEvent.payload.enrollment_date, "2026-09-15");
assert.equal(pregnancyEvent.payload.usg_available, true);

const pffTasks = webSqliteAfterPef.follow_up_tasks.filter((task) => task.task_type === "PFF");
const ufTasks = webSqliteAfterPef.follow_up_tasks.filter((task) => task.task_type === "UF");
assert.ok(pffTasks.length > 0);
assert.equal(ufTasks.length, 0, "PEF never generates scheduled UUF tasks");
assert.equal(pffTasks[0].household_id, "1-02-0042-03");
assert.equal(pffTasks[0].subject_type, "pregnancy");
assert.equal(pffTasks[0].subject_id, "local-pregnancy:1-02-0042-03-02:1");
assert.equal(pffTasks[0].source_event_id, pregnancyEvent.event_id);
assert.equal(pffTasks[0].source_form_response_id, pefSubmission.submission_id);
assert.deepEqual(JSON.parse(pffTasks[0].pff_pef_snapshot_json), {
  pef_enrollment_date: "2026-09-15",
  pef_pregnancy_id: pefPayload.pef_pregnancy_id,
  pef_woman_hh_member_id: pefTaskContext.woman_id,
  pef_woman_name: pefPayload.pef_woman_name,
  pef_husband_name: pefPayload.pef_husband_name,
  pef_current_address: pefPayload.pef_current_address,
  pef_height_cm: pefPayload.pef_height_cm,
  pef_first_ultrasound_report: 1,
  pef_ultrasound_uploaded: true,
});
assert.equal(pffTasks[0].sync_status, "pending");

const syncRecords = buildPushRecords({
  formResponses: webSqliteAfterPef.form_responses,
  domainEvents: webSqliteAfterPef.domain_events_outbox,
});
const normalizedPregnancyEvent = syncRecords.find(
  (record) => record.type === "domain_event" && record.data.event_type === "pregnancy_enrolled",
);
assert.ok(normalizedPregnancyEvent);
assert.equal(normalizedPregnancyEvent.data.id, pregnancyEvent.event_id);
assert.equal(normalizedPregnancyEvent.data.form_response_id, pefSubmission.submission_id);
assert.equal(normalizedPregnancyEvent.data.household_id, "1-02-0042-03");
assert.equal(normalizedPregnancyEvent.data.event_datetime, pregnancyEvent.recorded_at);

const hhqSyncRecords = buildPushRecords({ formResponses: [webSqliteState.form_responses[0]] });
const normalizedHhqResponse = syncRecords.find(
  (record) => record.type === "form_response" && record.data.id === submission.submission_id,
);
const normalizedPefResponse = syncRecords.find(
  (record) => record.type === "form_response" && record.data.id === pefSubmission.submission_id,
);
assert.deepEqual(normalizedHhqResponse, {
  type: "form_response",
  data: hhqSyncRecords[0].data,
});
assert.equal(normalizedPefResponse.data.form_code, "PEF");
assert.equal(normalizedPefResponse.data.household_id, "1-02-0042-03");
assert.equal(normalizedPefResponse.data.subject_type, "woman");
assert.equal(normalizedPefResponse.data.subject_id, "1-02-0042-03-02");
assert.equal(normalizedHhqResponse.data.user_id, "fieldworker-1");
const normalizedHhqEvent = syncRecords.find(
  (record) =>
    record.type === "domain_event" && record.data.event_type === "household_baseline_confirmed",
);
assert.ok(normalizedHhqEvent);
assert.equal(normalizedHhqEvent.data.locality_code, "02");
assert.equal(syncRecords.filter((record) => record.type === "domain_event").length, 2);

const scheduledPffRounds = [...pffTasks].sort((a, b) => a.target_date.localeCompare(b.target_date));
assert.ok(scheduledPffRounds.length >= 3);
const plannedModes = scheduledPffRounds.map((task, index) =>
  index % 2 === 0 ? "face_to_face" : "telephonic");
assert.deepEqual(scheduledPffRounds.map((task) => task.default_expected_mode), plannedModes);
for (const [index, selectedMode] of [[0, 2], [1, 1]]) {
  const task = scheduledPffRounds[index];
  const pffSubmission = await saveQuestionnaireSubmission({
    formCode: "PFF",
    formVersion: "test",
    taskId: task.id,
    taskContext: task,
    payload: {
      pff_visit_date: task.target_date,
      pff_visit_type: selectedMode,
      pff_pregnancy_status: 1,
      pff_vital_migration_status_woman: 1,
      pff_first_ultrasound_report: 1,
      pff_first_ultrasound_report_image: index === 0 ? {
        report_count: 2,
        reports: [0, 1].map(reportIndex => ({ report_id: `pff-report-${reportIndex}`,
          ultrasound_date: `2026-09-${20 + reportIndex}`,
          images: [0, 1].map(imageIndex => ({ attachment_id: `pff-first-${reportIndex}-${imageIndex}`,
            local_uri: `file:///documents/pef-ultrasound-reports/pff-first-${reportIndex}-${imageIndex}.jpg`,
            mime_type: "image/jpeg", original_name: "report.jpg", file_size: 100 })),
        })),
      } : { attachment_id: "legacy-pff-first", local_uri: "file:///documents/pef-anc-card/legacy-pff-first.jpg",
        mime_type: "image/jpeg", original_name: "legacy.jpg", file_size: 100 },
    },
    deviceId: "device-1",
  });
  assert.equal(pffSubmission.answers_json.pff_visit_type, selectedMode);
  const state = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
  const storedResponse = state.form_responses.find((row) => row.id === pffSubmission.id);
  assert.equal(JSON.parse(storedResponse.answers_json).pff_visit_type, selectedMode);
  const savedFirst = JSON.parse(storedResponse.answers_json).pff_first_ultrasound_report_image;
  assert.equal(JSON.stringify(savedFirst).includes("local_uri"), false);
  const firstAttachments = JSON.parse(window.localStorage.getItem("dynamic_form_attachments_v1") || "[]")
    .filter(row => row.form_response_id === pffSubmission.id);
  if (index === 0) {
    assert.equal(savedFirst.report_count, 2);
    assert.equal(firstAttachments.length, 4);
    assert.deepEqual(firstAttachments.map(row => [row.report_sequence, row.image_sequence, row.ultrasound_date]),
      [[1, 1, "2026-09-20"], [1, 2, "2026-09-20"], [2, 1, "2026-09-21"], [2, 2, "2026-09-21"]]);
  } else {
    assert.equal(savedFirst.attachment_id, "legacy-pff-first");
    assert.equal(firstAttachments.length, 1);
    assert.equal(firstAttachments[0].ultrasound_date, null);
  }

  for (const [roundIndex, round] of scheduledPffRounds.entries()) {
    const storedTask = state.follow_up_tasks.find((row) => row.task_key === round.task_key);
    assert.equal(storedTask.default_expected_mode, plannedModes[roundIndex]);
    assert.equal(storedTask.target_date, round.target_date);
  }
}
assert.equal(fetchCalls, 0);

const negativePefTaskContext = {
  ...pefTaskContext,
  id: "local-task-pef-negative-1",
  task_key: "1-02-0042-03|woman|1-02-0042-03-04|PEF|PEF-pregnancy-detected|2026-09-16|v1",
  subject_id: "1-02-0042-03-04",
  woman_id: "1-02-0042-03-04",
  pregnancy_id: "local-pregnancy:1-02-0042-03-04:1",
  eligibility_start_date: "2026-09-02",
};
// Use an adult woman for negative-UPT surveillance, separate from the infant roster row.
const negativePefRoster = JSON.parse(window.localStorage.getItem("dynamic_household_members_v4") || "[]");
negativePefRoster.push({ individual_id: negativePefTaskContext.woman_id, household_id: negativePefTaskContext.household_id, age_years: 30, sex: "female" });
window.localStorage.setItem("dynamic_household_members_v4", JSON.stringify(negativePefRoster));
const stateBeforeNegativePef = JSON.parse(
  window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}",
);
stateBeforeNegativePef.pregnancies.push({
  pregnancy_id: negativePefTaskContext.pregnancy_id,
  woman_id: negativePefTaskContext.woman_id,
  household_member_id: negativePefTaskContext.woman_id,
  household_id: negativePefTaskContext.household_id,
  pregnancy_status: "active",
});
stateBeforeNegativePef.eligible_women.push({
  woman_id: negativePefTaskContext.woman_id,
  household_member_id: negativePefTaskContext.woman_id,
  household_id: negativePefTaskContext.household_id,
  eligibility_start_date: negativePefTaskContext.eligibility_start_date,
  tracking_status: "enrolled",
});
window.localStorage.setItem("dynamic_web_sqlite_v2", JSON.stringify(stateBeforeNegativePef));
const negativePefSubmission = await saveQuestionnaireSubmission({
  formCode: "PEF",
  formVersion: "25 AUGUST 2026",
  payload: {
    household_id: "1-02-0042-03",
    pef_enrollment_date: "2026-09-16",
    pef_on_spot_upt_result: 2,
  },
  taskId: negativePefTaskContext.id,
  taskContext: negativePefTaskContext,
  deviceId: "device-1",
});
const stateAfterNegativePef = JSON.parse(
  window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}",
);
assert.equal(
  stateAfterNegativePef.domain_events_outbox.some(
    (event) =>
      event.event_type === "pregnancy_enrolled" &&
      String(event.payload || "").includes(negativePefSubmission.submission_id),
  ),
  false,
  "Negative PEF must not create pregnancy_enrolled evidence",
);
assert.equal(
  stateAfterNegativePef.pregnancies.find(
    (pregnancy) => pregnancy.woman_id === negativePefTaskContext.woman_id,
  )?.pregnancy_status,
  "closed",
  "Negative PEF must close the provisional active pregnancy",
);
assert.equal(
  stateAfterNegativePef.eligible_women.find(
    (woman) => woman.woman_id === negativePefTaskContext.woman_id,
  )?.tracking_status,
  "not_pregnant",
  "Negative PEF must return the woman to pregnancy surveillance",
);
assert.ok(
  stateAfterNegativePef.follow_up_tasks.some(
    (task) =>
      task.task_type === "PSF" &&
      task.subject_id === negativePefTaskContext.woman_id &&
      task.source_form_response_id === negativePefSubmission.submission_id,
  ),
  "Negative PEF must restore the woman's PSF schedule",
);
assert.equal(
  stateAfterNegativePef.follow_up_tasks.some(
    (task) =>
      ["PFF", "UF"].includes(task.task_type) &&
      task.source_form_response_id === negativePefSubmission.submission_id,
  ),
  false,
  "Negative PEF must not create pregnancy follow-up tasks",
);

const offlineWqSubmission = await saveQuestionnaireSubmission({
  formCode: "WQ",
  formVersion: "9 MAY 2026",
  payload: {
    household_id: "1-02-0042-03",
    wq_interview_date: "2026-09-21",
    wq_pregnant: 1,
  },
  taskId: wqTasks[0].id,
  taskContext: {
    ...wqTasks[0],
    woman_id: wqTasks[0].subject_id,
  },
  deviceId: "device-1",
});
const stateAfterOfflineWq = JSON.parse(
  window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}",
);
const completedOfflineWqTask = stateAfterOfflineWq.follow_up_tasks.find(
  (task) => task.id === wqTasks[0].id,
);
const offlinePefTask = stateAfterOfflineWq.follow_up_tasks.find(
  (task) =>
    task.task_type === "PEF" &&
    task.subject_id === wqTasks[0].subject_id &&
    task.source_form_response_id === offlineWqSubmission.submission_id,
);
assert.equal(completedOfflineWqTask.status, "completed");
assert.equal(completedOfflineWqTask.lifecycle_status, "completed");
assert.equal(completedOfflineWqTask.source_form_response_id, submission.submission_id,
  "completing WQ must preserve the HHQ that generated its task");
const hhqBeforeSync = stateAfterOfflineWq.form_responses.find((row) => row.id === submission.submission_id);
const immutableHhq = { ...hhqBeforeSync, answers_json: JSON.parse(hhqBeforeSync.answers_json) };
const immutableHhqJson = JSON.stringify(immutableHhq);
assert.deepEqual(getHhqGeneratedTaskKeys(immutableHhq), originalHhqKeys,
  "HHQ generated keys remain complete after its WQ is submitted before the first sync");
const overwrittenCache = structuredClone(stateAfterOfflineWq);
overwrittenCache.follow_up_tasks.forEach((task) => { task.source_form_response_id = "legacy-overwritten"; });
window.localStorage.setItem("dynamic_web_sqlite_v2", JSON.stringify(overwrittenCache));
assert.deepEqual(getHhqGeneratedTaskKeys(immutableHhq), originalHhqKeys,
  "legacy queues reconstruct HHQ task keys from the finalized form, not overwritten task provenance");
overwrittenCache.follow_up_tasks = [];
window.localStorage.setItem("dynamic_web_sqlite_v2", JSON.stringify(overwrittenCache));
assert.deepEqual(getHhqGeneratedTaskKeys(immutableHhq), originalHhqKeys,
  "a refreshed or missing task cache cannot change the finalized HHQ task plan");
assert.equal(JSON.stringify(immutableHhq), immutableHhqJson, "task planning cannot alter finalized answers");
window.localStorage.setItem("dynamic_web_sqlite_v2", JSON.stringify(stateAfterOfflineWq));
assert.ok(offlinePefTask, "pregnant WQ final-submit must create PEF locally without network access");
assert.equal(offlinePefTask.subject_name, "Member Two");
const offlineWqPushRecord = buildPushRecords({
  formResponses: stateAfterOfflineWq.form_responses.filter(
    (response) => response.id === offlineWqSubmission.submission_id,
  ),
})[0];
assert.equal(offlineWqPushRecord.data.task_id, wqTasks[0].id);
assert.equal(offlineWqPushRecord.data.task_key, wqTasks[0].task_key);

// Every pathway creates its PSF series locally without opening future rounds early.
const testToday = getLocalCalendarDate();
const psfCases = [
  { formCode: "WQ", womanId: "1-02-0043-04-01", payload: { wq_interview_date: testToday, wq_pregnant: 2 } },
  { formCode: "PFF", womanId: "1-02-0043-04-02", payload: { pff_visit_date: testToday, pff_pregnancy_status: 3 } },
  { formCode: "POF", womanId: "1-02-0043-04-03", payload: {
    pof_delivery_date: testToday,
    pof_number_live_born_infants_fill_one_birth_assessment: 1,
  } },
];
for (const { formCode, womanId, payload } of psfCases) {
  const taskContext = {
    id: `test-${formCode}-${womanId}`,
    household_id: "1-02-0043-04",
    subject_type: formCode === "WQ" ? "woman" : "pregnancy",
    subject_id: formCode === "WQ" ? womanId : `local-pregnancy:${womanId}:1`,
    woman_id: womanId,
    pregnancy_id: `local-pregnancy:${womanId}:1`,
    task_type: formCode,
  };
  const submitted = await saveQuestionnaireSubmission({
    formCode, formVersion: "test", payload, taskId: taskContext.id, taskContext, deviceId: "device-1",
  });
  const state = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
  const rounds = state.follow_up_tasks.filter((task) =>
    task.task_type === "PSF" && task.subject_id === womanId &&
    task.source_form_response_id === submitted.submission_id,
  );
  assert.ok(rounds.length > 1, `${formCode} must create a local PSF series`);
  assert.ok(rounds.every((task) => task.target_date > testToday),
    `${formCode} must preserve the protocol schedule`);
  assert.ok(rounds.some((task) => task.window_start > testToday && task.lifecycle_status === "planned"),
    `${formCode} must keep later PSF rounds closed until their window opens`);
  if (formCode === "POF") {
    const bafTasks = state.follow_up_tasks.filter((task) =>
      task.task_type === "BAF" && task.source_form_response_id === submitted.submission_id,
    );
    assert.equal(bafTasks.length, 1, "POF must create its BAF task offline");
    const bafSubmission = await saveQuestionnaireSubmission({
      formCode: "BAF", formVersion: "test", taskId: bafTasks[0].id, taskContext: bafTasks[0], deviceId: "device-1",
      payload: { baf_birth_date: testToday, baf_vital_status_infant_birth: 1, baf_child_vital_status: 1 },
    });
    const afterBaf = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
    assert.ok(afterBaf.follow_up_tasks.some((task) =>
      task.task_type === "NFF" && task.source_form_response_id === bafSubmission.submission_id &&
      task.subject_id === `${bafTasks[0].pregnancy_id}-B1`,
    ), "BAF must create newborn follow-up offline with a stable child ID");
  }
}

const psfWomanId = "1-02-0043-04-01";
const beforePositivePsf = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
const firstPsfTask = beforePositivePsf.follow_up_tasks.filter((task) =>
  task.task_type === "PSF" && task.subject_id === psfWomanId,
).sort((a, b) => a.target_date.localeCompare(b.target_date))[0];
assert.ok(firstPsfTask);
const positivePsf = await saveQuestionnaireSubmission({
  formCode: "PSF", formVersion: "test", taskId: firstPsfTask.id, taskContext: firstPsfTask, deviceId: "device-1",
  payload: { psf_interview_date: testToday, psf_pregnant_now: 1 },
});
const afterPositivePsf = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2") || "{}");
assert.ok(afterPositivePsf.follow_up_tasks.some((task) =>
  task.task_type === "PEF" && task.source_form_response_id === positivePsf.submission_id,
));
assert.ok(afterPositivePsf.follow_up_tasks.filter((task) =>
  task.task_type === "PSF" && task.subject_id === psfWomanId && task.id !== firstPsfTask.id,
).every((task) => task.status === "cancelled" && task.closed_reason === "pregnancy_detected"));

const multipleWomenPayload = { ...hhqPayload, hhq_structure_map_id: "0097",
  hhq_household_members: [0, 1, 2].map((index) => ({ member_line_number: index + 1,
    member_name: `Woman ${index + 1}`, member_sex: 2, member_age_years: 25 + index,
    member_marital_status: 1, member_woman_questionnaire_eligible: 1 })) };
await saveQuestionnaireSubmission({ formCode: "HHQ", formVersion: "test",
  payload: multipleWomenPayload, deviceId: "device-1", userId: "fieldworker-1" });
const beforeWomen = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2"));
const womenTasks = beforeWomen.follow_up_tasks.filter((task) => task.task_type === "WQ" && task.household_id === "1-02-0097-03");
assert.equal(womenTasks.length, 3);
assert.equal(new Set(womenTasks.map((task) => task.subject_id)).size, 3);
assert.equal(new Set(womenTasks.map((task) => task.task_key)).size, 3);
const { saveQuestionnaireDraft, getActiveQuestionnaireDraft, markQuestionnaireDraftSubmitted } =
  await import("../modules/questionnaires/questionnaireDraftRepository.js");
const draftContextForWoman = (task) => ({ formCode: "WQ", formVersion: "test", taskId: task.id,
  subjectType: task.subject_type, subjectId: task.subject_id, householdId: task.household_id,
  deviceId: "device-1", userId: "fieldworker-1" });
const womenDrafts = [];
for (const task of womenTasks) womenDrafts.push(await saveQuestionnaireDraft({ ...draftContextForWoman(task),
  payload: { wq_enter_structure_id_woman: task.subject_id, wq_interview_date: testToday } }));
assert.equal(new Set(womenDrafts.map((draft) => draft.draft_id)).size, 3);
const selectedWoman = womenTasks[0];
const selectedDraft = await getActiveQuestionnaireDraft(draftContextForWoman(selectedWoman));
await assert.rejects(saveQuestionnaireSubmission({ formCode: "WQ", formVersion: "test",
  taskId: womenTasks[1].id, taskContext: womenTasks[1], payload: selectedDraft.json_payload,
  deviceId: "device-1", userId: "fieldworker-1" }), /does not match the selected task/);
assert.equal(JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2")).form_responses.length,
  beforeWomen.form_responses.length, "mismatched answers must fail before saving any evidence or completing any task");
const selectedSubmission = await saveQuestionnaireSubmission({ formCode: "WQ", formVersion: "test",
  taskId: selectedWoman.id, taskContext: selectedWoman, payload: selectedDraft.json_payload,
  deviceId: "device-1", userId: "fieldworker-1" });
await markQuestionnaireDraftSubmitted({ draftId: selectedDraft.draft_id,
  submittedFormResponseId: selectedSubmission.submission_id });
const afterWomen = JSON.parse(window.localStorage.getItem("dynamic_web_sqlite_v2"));
assert.equal(afterWomen.follow_up_tasks.find((task) => task.id === selectedWoman.id).status, "completed");
for (const task of womenTasks.slice(1)) {
  assert.equal(afterWomen.follow_up_tasks.find((row) => row.id === task.id).status, "open");
  assert.equal((await getActiveQuestionnaireDraft(draftContextForWoman(task))).json_payload.wq_enter_structure_id_woman, task.subject_id);
}
assert.equal(fetchCalls, 0);

console.log("Validated questionnaire final submission workflow.");
