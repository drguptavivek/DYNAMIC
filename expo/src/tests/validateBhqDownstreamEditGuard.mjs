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
assert.ok(provider.indexOf("await confirmBhqDownstreamStart") < provider.indexOf("const route = getRouteForTaskForm"));
const households = fs.readFileSync(new URL("../modules/households/HouseholdModule.js", import.meta.url), "utf8");
assert.ok(households.indexOf("await confirmBhqDownstreamStart") < households.indexOf("await createDirectPefTask"));
console.log("BHQ downstream guard: Cancel/dismiss preserve edits, confirmed WQ/PEF locks once before entry, household/owner isolation passed.");

for (const [sourceCode, targetCode, subject] of [["WQ", "PEF", "woman-1"], ["PEF", "PFF", "pregnancy-1"], ["PFF", "POF", "pregnancy-1"], ["POF", "BAF", "child-1"], ["BAF", "NFF", "child-1"], ["NFF", "CDF", "child-1"], ["HHQ", "HRF", "hh-1"], ["PSF", "PEF", "woman-1"]]) {
  const linked = { ...response, id: `source-${sourceCode}`, form_code: sourceCode, subject_id: subject, task_id: "previous-task" };
  const unrelated = { ...linked, id: "unrelated", subject_id: "another-person" };
  const downstream = { id: "next-task", task_type: targetCode, household_id: linked.household_id, source_form_response_id: linked.id, subject_id: subject };
  let approved = false;
  const inspected = [], archived = [], messages = [];
  const linkedGuard = createGuard({
    listResponses: () => [linked, unrelated], getResponse: id => { inspected.push(id); return linked; },
    getEligibility: async () => ({ eligible: true }), lock: async id => { archived.push(id); return {}; },
    alert: (title, message, buttons) => { messages.push([title, message]); buttons[approved ? 1 : 0].onPress(); },
    text: (_code, _key, fallback, _locale, values) => fallback.replace(/\{(\w+)\}/g, (_token, key) => values[key]),
  });
  assert.equal(await linkedGuard({ task: downstream, user: { user_id: "worker" } }), false);
  assert.deepEqual(archived, []);
  approved = true;
  assert.equal(await linkedGuard({ task: downstream, user: { user_id: "worker" } }), true);
  assert.deepEqual(archived, [linked.id]);
  assert.deepEqual(inspected, [linked.id, linked.id], "Do not inspect another participant's response in the same household");
  assert.ok(messages[0][1].includes(sourceCode === "HHQ" ? "BHQ" : sourceCode === "WQ" ? "BWQ" : sourceCode));
  assert.ok(messages[0][1].includes(targetCode));
}
for (const [formCode, subject, field] of [["PFF", "pregnancy-1", "pregnancy_id"], ["NFF", "child-1", "child_id"], ["PSF", "woman-1", "woman_id"], ["HRF", response.household_id, "household_id"]]) {
  const previous = { ...response, form_code: formCode, id: `previous-${formCode}`, task_id: "round-1", subject_id: subject };
  const other = { ...previous, id: "other-participant", subject_id: "someone-else" };
  const scheduled = { id: "round-2", task_type: formCode, household_id: response.household_id, source_form_response_id: "original-enrollment", subject_id: subject, [field]: subject };
  const archived = [];
  const repeatedGuard = createGuard({
    listResponses: () => [previous, other], getResponse: id => { assert.equal(id, previous.id); return previous; },
    getEligibility: async () => ({ eligible: true }), lock: async id => { archived.push(id); return {}; },
    alert: (_title, _message, buttons) => buttons[1].onPress(), text: (_code, _key, fallback) => fallback,
  });
  assert.equal(await repeatedGuard({ task: scheduled, user: { user_id: "worker" } }), true);
  assert.deepEqual(archived, [previous.id], "The next round locks its prior same-participant form despite shared enrollment provenance");
  assert.equal(await repeatedGuard({ task: { ...scheduled, id: "round-1" }, user: { user_id: "worker" } }), true);
  assert.deepEqual(archived, [previous.id], "Reopening the same task does not count as downstream work");
}
console.log("All-form downstream guard: exact source provenance, dynamic labels, cancel, repeated rounds and participant isolation passed.");

{
  const sources = [
    { ...response, id: "pef-parent", form_code: "PEF", subject_id: "pregnancy", task_id: "enrollment-task" },
    { ...response, id: "pff-previous", form_code: "PFF", subject_id: "pregnancy", task_id: "previous-round" },
  ];
  let approved = false, prompts = 0;
  const locks = [];
  const guard = createGuard({ listResponses: () => sources, getResponse: id => sources.find(row => row.id === id), getEligibility: async () => ({ eligible: true }),
    lock: async id => { locks.push(id); return {}; }, alert: (_title, _message, buttons) => { prompts++; buttons[approved ? 1 : 0].onPress(); }, text: (_code, _key, fallback) => fallback });
  const next = { id: "next-round", task_type: "PFF", household_id: response.household_id, source_form_response_id: "pef-parent", subject_id: "pregnancy" };
  assert.equal(await guard({ task: next, user: { user_id: "worker" } }), false);
  assert.deepEqual(locks, [], "Cancel must not partially lock one of several linked source forms");
  assert.equal(prompts, 1, "All linked forms appear in one decision");
  approved = true;
  assert.equal(await guard({ task: next, user: { user_id: "worker" } }), true);
  assert.deepEqual(locks, ["pef-parent", "pff-previous"]);
}
{
  const sources = [
    { ...response, id: "bwq-parent", form_code: "WQ", subject_id: "woman-1", task_id: "bwq-task" },
    { ...response, id: "other-woman", form_code: "WQ", subject_id: "woman-2", task_id: "other-task" },
    { ...response, id: "bhq-parent", form_code: "HHQ", task_id: "bhq-task" },
  ];
  const locks = [];
  const guard = createGuard({ listResponses: () => sources, getResponse: id => sources.find(row => row.id === id), getEligibility: async () => ({ eligible: true }),
    lock: async id => { locks.push(id); return {}; }, alert: (_title, _message, buttons) => buttons[1].onPress(), text: (_code, _key, fallback) => fallback });
  assert.equal(await guard({ task: { id: "direct-pef", task_type: "PEF", household_id: response.household_id, subject_id: "woman-1", generation_source: "contextual_action" }, user: { user_id: "worker" } }), true);
  assert.deepEqual(locks, ["bwq-parent", "bhq-parent"], "Legacy direct PEF locks only its own woman's BWQ and household BHQ");
}

for (const targetCode of ["WQ", "PEF"]) {
  const keys = [];
  const savedTranslations = {
    bhq_downstream_lock_title: "Hindi saved BHQ title",
    bhq_downstream_lock_message: "Hindi saved BHQ warning",
    bhq_downstream_cancel: "Hindi saved cancel",
    bhq_downstream_continue: "Hindi saved continue",
  };
  const translatedGuard = createGuard({
    listResponses: () => [response], getResponse: () => response,
    getEligibility: async () => ({ eligible: true }), lock: async () => ({}),
    text: (_code, key, fallback, locale) => { assert.equal(locale, "hi"); keys.push(key); return savedTranslations[key] || fallback; },
    alert: (title, message, buttons) => {
      assert.equal(title, savedTranslations.bhq_downstream_lock_title);
      assert.equal(message, savedTranslations.bhq_downstream_lock_message);
      assert.deepEqual(buttons.map(button => button.text), [savedTranslations.bhq_downstream_cancel, savedTranslations.bhq_downstream_continue]);
      buttons[1].onPress();
    },
  });
  assert.equal(await translatedGuard({ task: { task_type: targetCode, household_id: response.household_id, source_form_response_id: response.id }, user: { user_id: "worker" }, locale: "hi" }), true);
  assert.deepEqual(keys, Object.keys(savedTranslations), "Existing saved BHQ downstream translations retain their original keys");
}
console.log("Saved BHQ-to-BWQ/PEF warning translations remain compatible.");

for (const [sourceCode, targetCode, sourceExtra, targetExtra] of [
  ["WQ", "PEF", { subject_type: "woman", subject_id: "woman-a" }, { subject_type: "woman", subject_id: "woman-b" }],
  ["PEF", "PFF", { subject_type: "pregnancy", subject_id: "pregnancy-a", woman_id: "woman-a" },
    { subject_type: "pregnancy", subject_id: "pregnancy-b", woman_id: "woman-a" }],
  ["BAF", "NFF", { subject_type: "child", subject_id: "child-a", woman_id: "woman-a" },
    { subject_type: "child", subject_id: "child-b", woman_id: "woman-a" }],
]) {
  const linked = { ...response, id: `wrong-${sourceCode}`, task_id: "source-task", form_code: sourceCode, ...sourceExtra };
  const target = { id: "next-task", household_id: response.household_id, task_type: targetCode,
    source_form_response_id: linked.id, ...targetExtra };
  const locked = [], prompts = [];
  const guard = createGuard({ listResponses: () => [linked], getResponse: () => linked,
    getEligibility: async () => ({ eligible: true }), lock: async id => { locked.push(id); return {}; },
    alert: (...args) => { prompts.push(args); args[2][1].onPress(); }, text: (_code, _key, fallback) => fallback });
  assert.equal(await guard({ task: target, user: { user_id: "worker" } }), true);
  assert.deepEqual(locked, [], "A conflicting source link must not end another participant's editing window");
  assert.deepEqual(prompts, []);
}

for (const [sourceCode, targetCode, sourceExtra, targetExtra] of [
  ["HHQ", "WQ", { subject_type: "household", subject_id: response.household_id },
    { subject_type: "woman", subject_id: "woman-a", woman_id: "woman-a" }],
  ["PEF", "POF", { subject_type: "pregnancy", subject_id: "pregnancy-a", woman_id: "woman-a" },
    { subject_type: "woman", subject_id: "woman-a", woman_id: "woman-a", pregnancy_id: "pregnancy-a" }],
  ["PEF", "BAF", { subject_type: "pregnancy", subject_id: "pregnancy-a", woman_id: "woman-a" },
    { subject_type: "child", subject_id: "child-a", woman_id: "woman-a", pregnancy_id: "pregnancy-a", child_id: "child-a" }],
]) {
  const linked = { ...response, id: `valid-${sourceCode}`, task_id: "source-task", form_code: sourceCode, ...sourceExtra };
  const locks = [];
  const guard = createGuard({ listResponses: () => [linked], getResponse: () => linked,
    getEligibility: async () => ({ eligible: true }), lock: async id => { locks.push(id); return {}; },
    alert: (_title, _message, buttons) => buttons[1].onPress(), text: (_code, _key, fallback) => fallback });
  assert.equal(await guard({ task: { id: "next-task", household_id: response.household_id, task_type: targetCode,
    source_form_response_id: linked.id, ...targetExtra }, user: { user_id: "worker" } }), true);
  assert.deepEqual(locks, [linked.id], "Typed identities retain valid household-to-woman and pregnancy-to-child pathways");
}
console.log("Downstream parent matching rejects conflicting woman, pregnancy and child identities while retaining legitimate subject transitions.");

{
 const pef={...response,id:'contextual-source-pef',form_code:'PEF',subject_type:'pregnancy',subject_id:'pregnancy-uuf',answers_json:{pef_pregnancy_id:'pregnancy-uuf'},task_id:'old-pef-task'};
 const uuf={task_type:'UF',generation_source:'contextual_action',household_id:pef.household_id,source_form_response_id:pef.id,subject_type:'pregnancy',subject_id:pef.subject_id,pregnancy_id:pef.subject_id};
 let approve=false;const locked=[];
 const contextualGuard=createGuard({listResponses:()=>[pef],getResponse:()=>pef,getEligibility:async()=>({eligible:true}),lock:async id=>{locked.push(id);return {};},alert:(_title,_message,buttons)=>buttons[approve?1:0].onPress(),text:(_code,_key,fallback)=>fallback});
 assert.equal(await contextualGuard({task:uuf,user:{user_id:'worker'}}),false);assert.deepEqual(locked,[]);
 approve=true;assert.equal(await contextualGuard({task:uuf,user:{user_id:'worker'}}),true);assert.deepEqual(locked,[pef.id]);assert.equal(uuf.id,undefined);
 const opener=provider.slice(provider.indexOf('const openContextualUuf'),provider.indexOf('const openFormFromTask'));
 assert.ok(opener.indexOf('await confirmBhqDownstreamStart')<opener.indexOf('setCurrentTaskContext'));
 console.log('Taskless contextual UUF cancels or locks only linked PEF editing before opening, without creating a task');
}
