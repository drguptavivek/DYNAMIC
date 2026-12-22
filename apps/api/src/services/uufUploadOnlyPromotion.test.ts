import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the real promotion function without a live database.
const source = readFileSync(new URL("./eventProcessor.ts", import.meta.url), "utf8");
const start = source.indexOf("async function promoteUf(");
const end = source.indexOf("async function findPregnancyForResponse(", start);
assert.ok(start > 0 && end > start);
const code = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("upload-only UUF ignores restored clinical EDD while legacy clinical UF still promotes", async () => {
  const writes: Record<string, unknown>[] = [];
  const context: any = { console, Date, schema: { pregnancies: { pregnancy_id: "pregnancy_id" } },
    eq: (field: unknown, value: unknown) => ({ field, value }),
    getDb: () => ({ update: () => ({ set: (patch: Record<string, unknown>) => ({
      where: async () => { writes.push(patch); },
    }) }) }),
  };
  runInNewContext(code, context);
  await context.promoteUf("pregnancy-1", { uf_ultrasound_reports: { report_count: 1, reports: [] }, uf_edd: "2027-01-01" });
  assert.equal(writes.length, 0);
  await context.promoteUf("pregnancy-1", { uf_edd: "2027-01-01" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].edd_date, "2027-01-01");
  await context.promoteUf("pregnancy-1", { uf_ultrasound_reports: { report_count: 1, reports: [] } });
  assert.equal(writes.length, 1);
});
