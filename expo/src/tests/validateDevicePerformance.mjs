import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../lib/devicePerformance.js", import.meta.url), "utf8");
const load = new Function("requireOptionalNativeModule", source
  .replace('import { requireOptionalNativeModule } from "expo-modules-core";', "")
  .replace("export const devicePerformance =", "return"));
function profile(memory) {
  return load(name => {
    assert.equal(name, "DynamicDeviceMemory");
    return memory;
  });
}

const low = { worklistPageSize: 30, initialRows: 6, windowSize: 3, batchRows: 4, questionBatchSize: 4 };
const balanced = { worklistPageSize: 50, initialRows: 10, windowSize: 5, batchRows: 6, questionBatchSize: 8 };
const normal = { worklistPageSize: 100, initialRows: 20, windowSize: 7, batchRows: 10, questionBatchSize: Infinity };
const memory = (mib, isLowRamDevice = false) => ({ totalMem: mib * 1024 ** 2, isLowRamDevice });
for (const mib of [768, 1024, 1280]) assert.deepEqual(profile(memory(mib)), low);
for (const mib of [1281, 1750, 2048, 2304]) assert.deepEqual(profile(memory(mib)), balanced);
for (const data of [null, {}, memory(0), memory(-1), memory(2305), memory(4096)]) assert.deepEqual(profile(data), normal);
assert.deepEqual(profile(memory(1024, true)), low);
assert.deepEqual(profile(memory(2048, true)), balanced);
assert.deepEqual(profile(memory(3072, true)), balanced);
assert.deepEqual(profile({ get totalMem() { throw new Error("unavailable"); } }), normal);
assert.ok(Object.isFrozen(profile(null)));
console.log("Android memory profiles and normal fallback passed.");
