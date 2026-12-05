import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const sites = [{ site_id: 1, site_name: "Bareilly" }, { site_id: 2, site_name: "Ballabhgarh" }, { site_id: 8, site_name: "New site" }];
let user, owners, current, cursor, dirty, effects, tree, active, uploads, pendingUpload;
const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
globalThis.hdssUploadHarness = {
  useAuth: () => ({ user }),
  useState(initial) { const i = cursor++, slots = owners.get(current); if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], value => { const next = typeof value === "function" ? value(slots[i]) : value; if (!Object.is(next, slots[i])) { slots[i] = next; dirty = true; } }]; },
  useRef(initial) { const i = cursor++, slots = owners.get(current); if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
  useEffect(callback, deps) { const i = cursor++, slots = owners.get(current); if (!slots[i] || !same(slots[i].deps, deps)) { slots[i]?.cleanup?.(); const slot = { deps }; slots[i] = slot; effects.push(() => { slot.cleanup = callback(); }); } },
  api: { async upload(url, body) { uploads.push({ url, body }); const pending = pendingUpload; pendingUpload = undefined; if (pending instanceof Error) throw pending; if (pending) return await pending; return { imported: 3, site_id: Number(body.get("site_id")) }; } },
};
const bundle = await build({ entryPoints: ["apps/admin/src/pages/HdssRegistryUploadTab.tsx"], bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", plugins: [{ name: "hdss-upload-test", setup(builder) {
  builder.onResolve({ filter: /^(react|react\/jsx-runtime)$|\/lib\/(api|auth-context)$|\.css$/ }, args => ({ path: args.path, namespace: "mock" }));
  builder.onLoad({ filter: /.*/, namespace: "mock" }, args => ({ contents: args.path === "react" ? "export const {useState,useRef,useEffect}=globalThis.hdssUploadHarness;" : args.path === "react/jsx-runtime" ? 'export const jsx=(type,props,key)=>({type,props,key});export const jsxs=jsx;' : args.path.endsWith("/api") ? "export const api=globalThis.hdssUploadHarness.api;" : args.path.endsWith("/auth-context") ? "export const useAuth=globalThis.hdssUploadHarness.useAuth;" : 'export default new Proxy({}, {get:(_,key)=>String(key)});' }));
} }] });
const output = { exports: {} }; new Function("module", "exports", bundle.outputFiles[0].text)(output, output.exports); const Tab = output.exports.default;
function component(type, props, path) { active.add(path); if (!owners.has(path)) owners.set(path, []); const previous = current, previousCursor = cursor; current = path; cursor = 0; const result = type(props); current = previous; cursor = previousCursor; return resolve(result, path); }
function resolve(node, path) { if (Array.isArray(node)) return node.map((entry, i) => resolve(entry, `${path}:${entry?.key ?? i}`)); if (!node || typeof node !== "object") return node; if (typeof node.type === "function") return component(node.type, node.props, `${path}/${node.type.name}:${node.key ?? ""}`); if (node.props?.ref && node.props.ref.current == null) node.props.ref.current = { value: "" }; return { ...node, props: { ...node.props, children: resolve(node.props?.children, `${path}/children`) } }; }
async function settle() { for (let pass = 0; pass < 30; pass++) { if (dirty) { dirty = false; active = new Set(); tree = component(Tab, { sites }, "root"); for (const [path, slots] of owners) if (!active.has(path)) { for (const slot of slots) slot?.cleanup?.(); owners.delete(path); } effects.splice(0).forEach(fn => fn()); } await new Promise(done => setImmediate(done)); if (!dirty && !effects.length) return; } assert.fail("UI did not settle"); }
function nodes(node = tree) { if (Array.isArray(node)) return node.flatMap(entry => nodes(entry)); if (!node || typeof node !== "object") return []; return [node, ...nodes(node.props?.children ?? null)]; }
function text(node = tree) { if (Array.isArray(node)) return node.map(text).join(""); return node && typeof node === "object" ? text(node.props?.children ?? null) : node == null || typeof node === "boolean" ? "" : String(node); }
const field = id => { const node = nodes().find(node => node.props.id === id); assert.ok(node, `Missing ${id}`); return node; };
const uploadButton = () => nodes().find(node => node.type === "button");
const submit = () => nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {} });
async function change(id, value) { field(id).props.onChange({ target: { value } }); await settle(); }
async function choose(file = new File(["example"], "hdss.csv", { type: "text/csv" })) { field("hdss-registry-file").props.onChange({ target: { files: file ? [file] : [] } }); await settle(); }
async function reset(role = "central_admin", site_id, user_id = "tester") { if (owners) for (const slots of owners.values()) for (const slot of slots) slot?.cleanup?.(); owners = new Map(); effects = []; uploads = []; pendingUpload = undefined; user = { role, site_id, user_id }; dirty = true; await settle(); }

await reset();
assert(text().includes("HDSS registry")); assert(uploadButton().props.disabled); assert(field("hdss-registry-file").props.disabled);
assert.deepEqual(nodes(field("hdss-registry-site")).filter(node => node.type === "option").map(node => node.props.value), ["", 1, 2, 8]);
await submit(); assert.equal(uploads.length, 0);
await change("hdss-registry-site", "8"); await choose(); await change("hdss-registry-date", "2026-12-05");
let resolveUpload; pendingUpload = new Promise(resolve => { resolveUpload = resolve; });
const firstSave = submit(); const duplicateSave = submit(); await settle(); await duplicateSave;
assert.equal(uploads.length, 1); assert(uploadButton().props.disabled); assert(field("hdss-registry-site").props.disabled);
assert.equal(uploads[0].url, "/masters/blb-registry/upload"); assert.equal(uploads[0].body.get("site_id"), "8"); assert.equal(uploads[0].body.get("source_age_as_of"), "2026-12-05"); assert.equal(uploads[0].body.get("file").name, "hdss.csv");
resolveUpload({ imported: 3, site_id: 8 }); await firstSave; await settle(); assert(text().includes("Imported 3 people for New site.")); assert(uploadButton().props.disabled);
await choose(); await change("hdss-registry-site", "2"); assert(uploadButton().props.disabled); assert(!text().includes("Imported 3"));
await choose({ name: "wrong.xlsx", size: 20 }); assert(text().includes("Choose a CSV")); assert(uploadButton().props.disabled);
await choose({ name: "large.csv", size: 25 * 1024 * 1024 + 1 }); assert(text().includes("25 MB")); assert(uploadButton().props.disabled);
await choose(null); assert(uploadButton().props.disabled);
await choose(); await change("hdss-registry-date", "2026-02-30"); await submit(); await settle(); assert(text().includes("valid source snapshot date")); assert.equal(uploads.length, 1);
await change("hdss-registry-date", "2026-10-14"); pendingUpload = new Error("Upload unavailable"); await submit(); await settle(); assert(text().includes("Upload unavailable")); assert(!uploadButton().props.disabled); await submit(); await settle(); assert(text().includes("Imported 3 people for Ballabhgarh."));

for (const role of ["site_data_manager", "site_research_scientist"]) {
  await reset(role, 1);
  assert.equal(field("hdss-registry-site").props.value, 1); assert(field("hdss-registry-site").props.disabled);
  assert.deepEqual(nodes(field("hdss-registry-site")).filter(node => node.type === "option").map(node => node.props.value), ["", 1]);
  await choose(); await submit(); await settle(); assert.equal(uploads[0].body.get("site_id"), "1"); assert(text().includes("Imported 3 people for Bareilly."));
  await reset(role); assert(uploadButton().props.disabled); assert(text().includes("valid study site must be allotted")); assert.deepEqual(nodes(field("hdss-registry-site")).filter(node => node.type === "option").map(node => node.props.value), [""]);
}
for (const role of ["field_worker", "field_supervisor", "central_data_manager", "us_collaborator", "site_investigator"]) { await reset(role, 2); assert.equal(nodes().length, 0, role); }
await reset("site_data_manager", 1); await choose(); pendingUpload = new Promise(resolve => { resolveUpload = resolve; }); const oldSave = submit(); await settle();
user = { ...user, site_id: 2 }; dirty = true; await settle(); assert.equal(field("hdss-registry-site").props.value, 2); assert(uploadButton().props.disabled); resolveUpload({ imported: 3, site_id: 1 }); await oldSave; await settle(); assert(!text().includes("Imported 3"), "Old scope result cannot appear in the new site");
await choose(); pendingUpload = new Promise(resolve => { resolveUpload = resolve; }); const oldUserSave = submit(); await settle(); user = { ...user, user_id: "different-user" }; dirty = true; await settle(); resolveUpload({ imported: 3, site_id: 2 }); await oldUserSave; await settle(); assert(!text().includes("Imported 3")); assert(uploadButton().props.disabled);
await choose(); pendingUpload = Promise.resolve({ imported: 3, site_id: 1 }); await submit(); await settle(); assert(text().includes("did not match the selected site"));
const masters = readFileSync("apps/admin/src/pages/MastersPage.tsx", "utf8");
assert(masters.includes('["central_admin", "site_data_manager", "site_research_scientist"].includes(user.role)'));
assert(masters.includes('<HdssRegistryUploadTab sites={sites} />')); assert(!masters.includes("Ballabgarh HDSS"));
console.log("HDSS upload UI passed: all/new sites, scoped roles, pinned staff site, snapshot date, CSV/size validation, exact multipart scope, retry, duplicate-click guard and stale account/site replies.");
