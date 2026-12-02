import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../modules/questionnaires/bhqDownstreamEditGuard.js", import.meta.url), "utf8");
const factorySource = source.slice(source.indexOf("export function createBhqDownstreamEditGuard"), source.indexOf("export const confirmBhqDownstreamStart"));
const createGuard = new Function(`${factorySource.replace("export function", "function")}; return createBhqDownstreamEditGuard;`)();
const response = { id: "bhq-1", form_code: "HHQ", user_id: "worker", household_id: "2-39-0001-01", sync_status: "pending" };
const task = { task_type: "WQ", household_id: response.household_id };
let choice = "cancel", locked = false, prompts = 0;
const locks = [];
const guard = createGuard({
  listResponses: () => [response, { ...response, id: "other-owner", user_id: "other" }, { ...response, id: "other-household", household_id: "other" }],
  getResponse: (id) => id === response.id ? { ...response } : assert.fail("Only current user's household BHQ can be inspected"),
  getEligibility: async () => ({ eligible: !locked }),
  lock: async (...args) => { locks.push(args); locked = true; return { reason: "downstream_started" }; },
  alert: (title, message, buttons, options) => {
    prompts++;
    assert.match(message, /permanently ends/);
    if (choice === "dismiss") options.onDismiss();
    else buttons[choice === "continue" ? 1 : 0].onPress();
  },
  text: (_code, _key, fallback) => fallback,
});
assert.equal(await guard({ task, user: { user_id: "worker" } }), false);
assert.deepEqual(locks, [], "Cancel must not lock BHQ or allow navigation/task creation");
choice = "dismiss";
assert.equal(await guard({ task, user: { user_id: "worker" } }), false);
assert.deepEqual(locks, []);
choice = "continue";
assert.equal(await guard({ task, user: { user_id: "worker" } }), true);
assert.deepEqual(locks, [[response.id, "downstream_started"]]);
assert.equal(await guard({ task: { ...task, task_type: "PEF" }, user: { user_id: "worker" } }), true);
assert.equal(prompts, 3, "Route/provider guards do not prompt again after permanent locking");
assert.equal(await guard({ task: { ...task, task_type: "PFF" }, user: { user_id: "worker" } }), true);
assert.equal(await guard({ task, user: { user_id: "another-worker" } }), true);
const unavailableGuard = createGuard({
  listResponses: () => [response], getResponse: () => response,
  getEligibility: async () => ({ eligible: false, reason: "storage_unavailable" }),
  lock: async () => assert.fail("No form may open without checking the stored lock"),
  alert: () => assert.fail("Unavailable timing storage cannot permit entry"),
  text: (_code, _key, fallback) => fallback,
});
await assert.rejects(() => unavailableGuard({ task, user: { user_id: "worker" } }), /Could not check/);
const provider = fs.readFileSync(new URL("../shell/FieldAppProvider.js", import.meta.url), "utf8");
assert.ok(provider.indexOf("await confirmBhqDownstreamStart") < provider.indexOf("router.push(getRouteForTaskForm"));
const households = fs.readFileSync(new URL("../modules/households/HouseholdModule.js", import.meta.url), "utf8");
assert.ok(households.indexOf("await confirmBhqDownstreamStart") < households.indexOf("await createDirectPefTask"));
console.log("BHQ downstream guard: Cancel/dismiss preserve edits, confirmed WQ/PEF locks once before entry, household/owner isolation passed.");
