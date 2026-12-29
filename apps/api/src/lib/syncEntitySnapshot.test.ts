import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { resumeSnapshot, revisionQuery, sameRevisions, startSnapshot } from "./syncEntitySnapshot";

test("only a completed matching baseline allows household deltas", () => {
  const before = new Map([["removed", "v"], ["same", "v"], ["corrected", "v"]]);
  const after = new Map([["new", "v"], ["same", "v"], ["corrected", "updated"]]);
  const first = startSnapshot("worker:device", "cursor1", 500, before, "initial", "epoch");
  assert.deepEqual(first.snapshot.changed, [...before.keys()]);
  const repeat = (owner = "worker:device", since = "cursor1") =>
    startSnapshot(owner, "cursor2", 500, after, first.token, since).snapshot.changed;
  assert.deepEqual(repeat(), [...after.keys()], "incomplete downloads cannot serve as baselines");
  first.snapshot.complete = true;
  assert.deepEqual(repeat(), ["new", "corrected"]);
  assert.deepEqual(repeat("worker:other"), [...after.keys()]);
  assert.deepEqual(repeat("other:device"), [...after.keys()]);
  assert.deepEqual(repeat("worker:device", "stale"), [...after.keys()]);
  assert.deepEqual(startSnapshot("worker:device", "cursor2", 500, before, first.token, "cursor1").snapshot.changed, []);
  first.snapshot.expires = 0;
  assert.deepEqual(repeat(), [...after.keys()]);
});

test("continuations require current scope and stable paging", () => {
  const before = new Map([["a", "v1"], ["b", "v2"]]);
  const { token } = startSnapshot("owner", "cursor", 500, before, "initial", "epoch");
  assert.ok(resumeSnapshot(token, "owner", "cursor", 500, ["b", "a"]));
  assert.equal(resumeSnapshot(token, "other", "cursor", 500, ["a", "b"]), undefined);
  assert.equal(resumeSnapshot(token, "owner", "cursor", 500, ["a", "c"]), undefined);
  assert.equal(resumeSnapshot(token, "owner", "cursor", 500, ["a"]), undefined);
  assert.equal(resumeSnapshot(token, "owner", "cursor", 50, ["a", "b"]), undefined);
  assert.equal(resumeSnapshot(token, "owner", "other", 500, ["a", "b"]), undefined);
  assert.ok(sameRevisions(before, new Map(before)));
  assert.ok(!sameRevisions(before, new Map(before).set("a", "v3")));
});

test("revision SQL binds scope and cursor without including answers", () => {
  const cursor = new Date();
  const { sql, params } = new PgDialect().sqlToQuery(revisionQuery(["a", "b"], "worker", cursor));
  assert.deepEqual(params[1], ["a", "b"]);
  assert.equal(params[0], "worker");
  assert.ok(params.includes(cursor.toISOString()));
  assert.doesNotMatch(sql, /json_payload/);
  for (const source of ["study_localities", "household_members", "follow_up_tasks", "task_attempts",
    "households", "eligible_women", "pregnancies", "children", "form_responses"]) {
    assert.ok(sql.includes(source), source);
  }
});
