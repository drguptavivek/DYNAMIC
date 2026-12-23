import assert from "node:assert/strict";
import { fetchSyncJson } from "../modules/sync/syncHttp.js";

const url = "https://example.test/api/v1/sync/pull";
const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status, statusText: "", text: async () => body,
});
let reads = 0;
const cached = await fetchSyncJson(url, {}, { fetchImpl: async () => ({
  ...jsonResponse("{}"), text: async () => { reads += 1; return '{"data":{"count":3}}'; },
}) });
assert.equal(cached.ok, true);
assert.deepEqual(await cached.json(), { data: { count: 3 } });
assert.deepEqual(await cached.json(), { data: { count: 3 } });
assert.equal(reads, 1, "body is decoded once before any caller can acknowledge it");

for (const badBody of ["", '{"data":', "<html>gateway error</html>", "null", "true", "12", '"text"', "[]"]) {
  let calls = 0;
  const recovered = await fetchSyncJson(url, {}, { fetchImpl: async () => {
    calls += 1;
    return jsonResponse(calls === 1 ? badBody : '{"data":{"complete":true}}');
  } });
  assert.equal(calls, 2);
  assert.equal((await recovered.json()).data.complete, true);
  calls = 0;
  await assert.rejects(fetchSyncJson(url, { method: "POST", body: "{}" }, { fetchImpl: async () => {
    calls += 1; return jsonResponse(badBody);
  } }), (error) => error.code === "SYNC_INCOMPLETE_RESPONSE" && /saved work remains/.test(error.message));
  assert.equal(calls, 1, "a partial POST acknowledgment must not auto-replay the write");
}

for (const status of [401, 500]) {
  for (const body of ["", "<html>error</html>", '{"error":{"message":"Server message"}}']) {
    let calls = 0;
    const response = await fetchSyncJson(url, {}, { fetchImpl: async () => { calls += 1; return jsonResponse(body, status); } });
    assert.equal(response.status, status);
    assert.equal(response.ok, false);
    assert.equal(calls, 1, "status errors preserve normal caller handling rather than hidden retries");
    assert.equal((await response.json())?.error?.message || null, body.startsWith("{") ? "Server message" : null);
  }
}

for (const phase of ["headers", "body"]) {
  let calls = 0;
  const signals = [];
  await assert.rejects(fetchSyncJson(url, {}, {
    timeoutMs: 15,
    fetchImpl: async (_url, options) => {
      calls += 1; signals.push(options.signal);
      if (phase === "headers") return new Promise(() => {});
      return { ...jsonResponse(""), text: () => new Promise(() => {}) };
    },
  }), (error) => error.code === "SYNC_TIMEOUT");
  assert.equal(calls, 2, "stalled GET retries at most once");
  assert.ok(signals.every((signal) => signal.aborted), "timeout aborts the underlying transport and body read");
}

let posts = 0;
await assert.rejects(fetchSyncJson(url, { method: "POST" }, {
  retries: 10, timeoutMs: 15, fetchImpl: () => { posts += 1; return new Promise(() => {}); },
}), (error) => error.code === "SYNC_TIMEOUT");
assert.equal(posts, 1, "even explicit retries cannot replay a POST");
let calls = 0;
const retried = await fetchSyncJson(url, {}, { retries: 10, fetchImpl: async () => {
  calls += 1;
  if (calls === 1) throw new TypeError("Network request failed");
  return jsonResponse('{"data":true}');
} });
assert.equal(calls, 2);
assert.equal((await retried.json()).data, true);
calls = 0;
await assert.rejects(fetchSyncJson(url, {}, { retries: 0, fetchImpl: async () => {
  calls += 1; throw new TypeError("Network request failed");
} }), /Network request failed/);
assert.equal(calls, 1);

for (const phase of ["before", "headers", "body"]) {
  const controller = new AbortController();
  let calls = 0;
  let transportSignal;
  if (phase === "before") controller.abort();
  const pending = fetchSyncJson(url, { signal: controller.signal }, { timeoutMs: 1000,
    fetchImpl: async (_url, options) => {
      calls += 1; transportSignal = options.signal;
      if (phase === "headers") return new Promise(() => {});
      return { ...jsonResponse(""), text: () => new Promise(() => {}) };
    },
  });
  if (phase !== "before") queueMicrotask(() => controller.abort());
  await assert.rejects(pending, (error) => error.code === "SYNC_ABORTED" && error.name === "AbortError");
  assert.equal(calls, phase === "before" ? 0 : 1, "parent cancellation never retries or starts another request");
  if (transportSignal) assert.equal(transportSignal.aborted, true);
}

const injected = await fetchSyncJson(url, {}, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: "injected" }) }) });
assert.equal((await injected.json()).data, "injected", "small injected transports retain test compatibility");
console.log("Validated bounded Sync headers/body reads, partial JSON retry, status preservation, abort and no POST replay.");

// Exercise the real assignment refresh: expired login renews; malformed identities never replace local scope.
const source = (await import("node:fs")).readFileSync(new URL("../modules/sync/syncService.js", import.meta.url), "utf8");
const refreshSource = source.slice(source.indexOf("export async function refreshAssignments("), source.indexOf("function emitProgress(")) .replace("export ", "");
for (const kind of ["valid", "expired", "empty", "foreign"]) {
  const stores = [], grants = [], headers = [];
  let refreshes = 0;
  const currentUser = {user_id:"worker"};
  const context = {
    API_BASE_URL:"https://fixture.invalid", unwrapApiData: value => value.data || value,
    authStore:{getToken:()=>"old",getUser:()=>currentUser,storeUser:user=>stores.push(user),refreshStoredSession:async()=>{refreshes++;return{ok:true,accessToken:"new"};}},
    collectAssignedLocalityCodes:user=>user.locality_codes, setAssignedLocalities:codes=>grants.push(codes),
    fetchSyncJson:(url, options)=>fetchSyncJson(url,options,{retries:0,fetchImpl:async(_url,request)=>{
      headers.push(request.headers.Authorization);
      if(kind==="expired" && headers.length===1)return{ok:false,status:401,json:async()=>({})};
      return{ok:true,status:200,json:async()=>({data:kind==="empty"?{}:{user_id:kind==="foreign"?"another":"worker",locality_codes:["30"]}})};
    }}),
  };
  const run = new Function(...Object.keys(context), `return (${refreshSource});`)(...Object.values(context));
  if (["empty","foreign"].includes(kind)) {
    await assert.rejects(run(), /incomplete login identity/);
    assert.equal(stores.length,0);assert.equal(grants.length,0);
  } else {
    await run();assert.equal(stores.length,1);assert.deepEqual(grants,[["30"]]);
    if(kind==="expired"){assert.equal(refreshes,1);assert.deepEqual(headers,["Bearer old","Bearer new"]);}
  }
}
console.log("Assignment refresh renews expired access and preserves local identity/scope on malformed successful responses.");
