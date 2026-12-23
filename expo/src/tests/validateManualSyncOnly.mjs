import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse } = require("@babel/parser");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manualHandlers = new Map([
  ["src/modules/sync/SyncScreen.js", "handleSyncNow"],
  ["src/modules/households/HouseholdModule.js", "handleSyncHouseholds"],
]);
const calls = [];
let refreshNode;
let worklistSource;

function inspect(node, ancestors, file, source) {
  if (!node || typeof node !== "object") return;
  if (node.type === "FunctionDeclaration" && node.id?.name === "handleRefresh" && file.endsWith("WorklistScreen.js")) {
    refreshNode = node;
    worklistSource = source;
  }
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression"
      && ["syncAll", "pushSync", "pullSync", "refreshAssignments", "pullBlbRegistry", "refreshProtocolForms"].includes(node.callee.property.name)) {
    const handler = [...ancestors].reverse().find((ancestor) => ancestor.type === "FunctionDeclaration");
    assert.equal(node.callee.property.name, "syncAll", `${file}: callers must use the complete manual sync workflow`);
    assert.equal(handler?.id?.name, manualHandlers.get(file), `${file}: study sync must only run from a labelled manual Sync handler`);
    calls.push(file);
  }
  // A manual handler may be passed to a button, but must never be invoked by a lifecycle effect.
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && manualHandlers.get(file) === node.callee.name) {
    assert.fail(`${file}: manual Sync handler must not be automatically invoked`);
  }
  for (const [key, child] of Object.entries(node)) {
    if (["loc", "comments", "tokens"].includes(key)) continue;
    if (Array.isArray(child)) child.forEach((item) => inspect(item, [...ancestors, node], file, source));
    else if (child && typeof child === "object") inspect(child, [...ancestors, node], file, source);
  }
}

function scan(directory) {
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "tests") scan(file);
    } else if (/\.[jt]sx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") && file !== "src/modules/sync/syncService.js") {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      inspect(parse(source, { sourceType: "module", plugins: ["jsx", "typescript"] }), [], file, source);
    }
  }
}
scan("src");
scan("app");
assert.deepEqual(calls.sort(), [...manualHandlers.keys()].sort());
for (const [file, handler] of manualHandlers) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  assert.match(source, new RegExp(`onPress=\\{${handler}\\}`));
  assert.match(source, /"Sync"|Sync Now/);
}

assert.ok(refreshNode, "the worklist retains pull-to-refresh");
const events = [];
const handleRefresh = new Function("setRefreshing", "loadTasks", "setSyncError", "describeNetworkError", "console",
  `${worklistSource.slice(refreshNode.start, refreshNode.end)}; return handleRefresh;`)(
  (value) => events.push(["refreshing", value]),
  async (options) => events.push(["local tasks", options]),
  (message) => events.push(["error", message]),
  (error, { action }) => `${action}: ${error.message}`,
  { error() {} },
);
await handleRefresh();
assert.deepEqual(events, [["refreshing", true], ["local tasks", { reset: true }], ["refreshing", false]]);

const syncSource = fs.readFileSync(path.join(root, "src/modules/sync/syncService.js"), "utf8");
const syncAst = parse(syncSource, { sourceType: "module" });
const freezeNode = syncAst.program.body.find(node => node.type === "FunctionDeclaration" && node.id.name === "freezePendingBhqEdits");
assert.ok(freezeNode);
const locked = [];
const freeze = new Function("taskRepository", "lockBhqEditWindow",
  `${syncSource.slice(freezeNode.start, freezeNode.end)}; return freezePendingBhqEdits;`)(
  { listFormResponseSummaries: async () => [{ id: "bhq", form_code: "HHQ" }, { id: "bwq", form_code: "WQ" }] },
  async (id, reason) => { locked.push([id, reason]); return { reason: "manual_sync" }; },
);
await freeze();
assert.deepEqual(locked, [["bhq", "manual_sync"], ["bwq", "manual_sync"]], "Manual sync locks every pending form before upload");
const failingFreeze = new Function("taskRepository", "lockBhqEditWindow",
  `${syncSource.slice(freezeNode.start, freezeNode.end)}; return freezePendingBhqEdits;`)(
  { listFormResponseSummaries: async () => [{ id: "bhq", form_code: "HHQ" }] },
  async () => ({ reason: "storage_unavailable" }),
);
await assert.rejects(failingFreeze, /Could not lock form editing/);
const syncAllBody = syncSource.slice(syncSource.indexOf("export async function syncAll("));
assert.ok(syncAllBody.indexOf("await freezePendingBhqEdits()") < syncAllBody.indexOf("await refreshServerClock()"),
  "pressing Sync closes the window before a network/clock failure can occur");
console.log("Manual Sync only: lifecycle callers cannot sync; worklist refresh reloads local tasks; labelled Sync actions remain.");

assert.ok(syncAllBody.indexOf("await refreshAssignments()") < syncAllBody.indexOf("await refreshServerClock()"), "renew session before authenticated clock request");
