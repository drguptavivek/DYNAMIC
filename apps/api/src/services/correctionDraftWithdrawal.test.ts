import assert from "node:assert/strict";
import test from "node:test";
import { correctionDraftReviewToken, draftWithdrawalsSchema, planCorrectionDraftWithdrawals } from "./correctionDraftWithdrawal";

const task = { task_id: "pef", task_key: "canonical-pef", household_id: "2-11-0046-01", site_id: 2, locality_code: "11", form_code: "PEF", subject_id: "woman", woman_id: "woman" };
const draft = { draft_id: "draft", task_id: "pef", household_id: task.household_id, site_id: 2, locality_code: "11", form_code: "PEF", subject_id: "woman", user_id: "worker", draft_status: "active", client_updated_at: new Date("2026-12-03T09:00Z"), server_updated_at: new Date("2026-12-03T09:01Z"), json_payload: { pef_enrollment_date: "2026-12-03" }, completion_state: { section: 2 } };
const review = (value: Record<string, any> = draft) => ({ draft_id: value.draft_id, review_token: correctionDraftReviewToken(value) });

test("active affected draft needs explicit review of its current exact saved contents", () => {
  const before = structuredClone(draft), blocked = planCorrectionDraftWithdrawals([draft], [task]);
  assert.equal(blocked.drafts_to_withdraw.length, 1); assert.equal(blocked.reviewedDrafts.length, 0); assert.match(blocked.warnings.join(" "), /Review draft/);
  const confirmed = planCorrectionDraftWithdrawals([draft], [task], [review()]);
  assert.deepEqual(confirmed.warnings, []); assert.equal(confirmed.reviewedDrafts[0], draft); assert.deepEqual(draft, before);
  assert.ok(!("json_payload" in confirmed.drafts_to_withdraw[0]));
});
test("review tokens are stable for JSON property order but expire when any saved revision changes", () => {
  assert.equal(correctionDraftReviewToken({ b: 1, a: { b: 2, a: 3 } }), correctionDraftReviewToken({ a: { a: 3, b: 2 }, b: 1 }));
  for (const patch of [{ json_payload: { pef_enrollment_date: "2026-12-02" } }, { completion_state: { section: 3 } }, { server_updated_at: new Date("2026-12-03T09:02Z") }, { user_id: "other" }]) {
    assert.ok(planCorrectionDraftWithdrawals([{ ...draft, ...patch }], [task], [review()]).warnings.length);
  }
});
test("another task, closed draft and empty withdrawals cannot be accidentally archived", () => {
  for (const [drafts, tasks] of [[[draft], []], [[{ ...draft, task_id: "other" }], [task]], [[{ ...draft, draft_status: "superseded" }], [task]]] as const) {
    const plan = planCorrectionDraftWithdrawals([...drafts], [...tasks], [review()]); assert.equal(plan.reviewedDrafts.length, 0); assert.ok(plan.warnings.length);
  }
  assert.deepEqual(planCorrectionDraftWithdrawals([draft], []).drafts_to_withdraw, []);
});
test("contradictory area, form, person, task identity and submitted evidence cannot be bypassed with a valid token", () => {
  for (const patch of [{ household_id: "other" }, { site_id: 3 }, { locality_code: "60" }, { form_code: "WQ" }, { subject_id: "other-woman" }, { submitted_form_response_id: "submitted" }, { task_key: "other-key" }]) {
    const changed = { ...draft, ...patch };
    const plan = planCorrectionDraftWithdrawals([changed], [task], [review(changed)]);
    assert.equal(plan.reviewedDrafts.length, 0); assert.match(plan.warnings.join(" "), /conflicting/);
  }
});
test("task-key draft matching requires a unique consistent task and review selection", () => {
  const keyed = { ...draft, task_id: undefined, task_key: task.task_key };
  assert.equal(planCorrectionDraftWithdrawals([keyed], [task], [review(keyed)]).reviewedDrafts.length, 1);
  assert.ok(planCorrectionDraftWithdrawals([keyed], [task, { ...task, task_id: "second" }], [review(keyed)]).warnings.length);
  assert.ok(planCorrectionDraftWithdrawals([draft], [task], [review(), review()]).warnings.length);
  assert.ok(planCorrectionDraftWithdrawals([draft], [task], [{ ...review(), draft_id: "unrelated" }]).warnings.length);
});
test("review input is bounded and rejects unknown fields or malformed tokens", () => {
  assert.ok(draftWithdrawalsSchema.safeParse([review()]).success);
  for (const value of [[{ ...review(), force: true }], [{ draft_id: "draft", review_token: "yes" }], Array(201).fill(review())]) assert.equal(draftWithdrawalsSchema.safeParse(value).success, false);
});
