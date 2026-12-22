import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { getAllFormMetadata, getFormJson, getLatestFormMetadata } from "./formCatalog";

const require = createRequire(import.meta.url);
type Row = Record<string, any>;
function fixture() {
  let reads = 0, revision = 1;
  const metadata = getAllFormMetadata();
  const questions = new Map(metadata.map(form => {
    const root = getFormJson(form.form_code)!;
    const walk = (row: Row): Row[] => [row, ...[...(row.pages || []), ...(row.elements || []), ...(row.templateElements || [])].flatMap(walk)];
    const question = walk(root).find(row => row.name && row.title && ["radiogroup", "text", "checkbox"].includes(row.type));
    return [form.form_code, question!.name];
  }));
  const mockDb = { select: () => ({ from: () => ({ where: async (conditions: Row[]) => {
    reads++;
    const code = conditions.find(condition => condition.field === "form_code")!.value;
    const language = conditions.find(condition => condition.field === "language_code")!.value;
    return [{ site_id: 0, translations_json: { [questions.get(code)!]: { title: `Saved ${language} ${revision}` } } }];
  } }) }) };
  const modules: Row = {
    "node:crypto": require("node:crypto"),
    "./legacyUltrasoundForm.json": { default: require("./legacyUltrasoundForm.json") },
    "drizzle-orm": { eq: (field: string, value: unknown) => ({ field, value }), and: (...conditions: Row[]) => conditions },
    "../db": { db: mockDb, schema: { formLanguageTranslations: { site_id: "site_id", translations_json: "translations_json", form_code: "form_code", language_code: "language_code" } } },
    "./formCatalog": { getAllFormMetadata, getFormJson, getLatestFormMetadata },
    "../../../../shared/formTranslation.cjs": require("../../../../shared/formTranslation.cjs"),
  };
  const compiled = ts.transpileModule(readFileSync(new URL("./formLanguage.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: Row = {};
  runInNewContext(compiled, { exports, require: (id: string) => { assert.ok(modules[id], id); return modules[id]; } });
  return { api: exports, metadata, questions, reads: () => reads, nextRevision: () => { revision++; } };
}

test("all twelve protocol payloads hash their exact translated JSON snapshot and same-version edits change checksums", async () => {
  const f = fixture(), codes = f.metadata.map(form => form.form_code);
  const first = await f.api.getRequestedEffectiveFormsWithJson([...codes, "hhq"], 2);
  assert.equal(first.length, 12); assert.equal(f.reads(), 12 * f.api.SUPPORTED_FORM_LANGUAGES.length, "each form translation snapshot is read once, not separately for metadata and JSON");
  f.nextRevision();
  const second = await f.api.getRequestedEffectiveFormsWithJson(codes, 2);
  for (const [index, form] of second.entries()) {
    assert.equal(form.checksum, createHash("sha256").update(JSON.stringify(form.json)).digest("hex"));
    assert.equal(form.version, first[index].version); assert.notEqual(form.checksum, first[index].checksum);
    assert.equal(form.json.native_form_translations.en[f.questions.get(form.form_code)!].title, "Saved en 2");
    assert.equal(form.json.native_form_translations.hi[f.questions.get(form.form_code)!].title, "Saved hi 2");
    const walk = (row: Row): Row[] => [row, ...[...(row.pages || []), ...(row.elements || []), ...(row.templateElements || [])].flatMap(walk)];
    const original = walk(getFormJson(form.form_code)!).find(row => row.name === f.questions.get(form.form_code));
    const translated = walk(form.json).find(row => row.name === original!.name)!;
    assert.equal(translated.title.default, "Saved en 2"); assert.equal(translated.title.en, "Saved en 2");
    if (original!.choices) assert.equal(JSON.stringify(translated.choices.map((choice: any) => choice.value)), JSON.stringify(original!.choices.map((choice: any) => choice.value)), "translations preserve coded answers");
  }
});


test("legacy clients retain the full UF definition with a matching translated checksum", async () => {
  const f = fixture();
  const [legacy] = await f.api.getRequestedEffectiveFormsWithJson(["UF"], 2, false);
  const [current] = await f.api.getRequestedEffectiveFormsWithJson(["UF"], 2, true);
  assert.equal(legacy.checksum, createHash("sha256").update(JSON.stringify(legacy.json)).digest("hex"));
  assert.notEqual(legacy.checksum, current.checksum);
  const legacyMetadata = await f.api.getEffectiveFormMetadata("UF", 2, false);
  assert.equal(legacy.title, legacyMetadata.title);
  assert.equal(legacy.question_count, legacyMetadata.question_count);
  assert.equal(legacy.question_count, 21);
  assert.equal(legacy.title, legacy.json.title.default);
  assert.equal(legacy.json.native_form_translations.hi[f.questions.get("UF")!].title, "Saved hi 1");
  assert.equal(JSON.stringify(legacy.json).includes('"name":"uf_upload_only"'), false);
  assert.equal(JSON.stringify(current.json).includes('"name":"uf_upload_only"'), true);
  const manifest = await f.api.getEffectiveFormVersionManifest(2, false);
  assert.equal(manifest.find((row: any) => row.form_code === "UF").checksum, legacy.checksum);
  const [ordinaryOld] = await f.api.getRequestedEffectiveFormsWithJson(["PEF"], 2, false);
  const [ordinaryNew] = await f.api.getRequestedEffectiveFormsWithJson(["PEF"], 2, true);
  assert.equal(ordinaryOld.checksum, ordinaryNew.checksum);
});
