"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const A = require("../../electron/workspace/sync/ai-quality.cjs");
const snapshot = { counts: { invalid: 4, conflicts: 2, missing: 3, duplicates: 0, offline: 1 }, quality: [{ column: "PRIVATE_COLUMN", empty: 7 }], byCompany: [["PRIVATE_COMPANY", 100]], rows: ["PRIVATE_STUDENT"] };
test("facts use measured counts and distinguish missing files from empty cells", () => {
  const issues = A.actions(snapshot);
  assert.equal(issues.find(x => x.id === "missing").count, 3);
  assert.equal(issues.find(x => x.id === "empty").count, 7);
  assert.ok(!issues.some(x => x.id === "duplicates"));
});
test("AI receives only aggregate issue counts, not company or student fields", async () => {
  const result = await A.propose({ dashboard: snapshot, ai: { ask: async m => {
    assert.ok(!m.user.includes("PRIVATE"));
    return { priorities: ["offline", "invalid"] };
  } } });
  assert.deepEqual(result.priorities.map(x => [x.id, x.count]), [["offline", 1], ["invalid", 4]]);
});
test("model cannot fabricate issue IDs, counts or routes", () => {
  const items = A.actions(snapshot);
  const result = A.validate({ priorities: ["invented", "invalid", "invalid", "conflicts", { id: "missing", count: 900 }] }, items);
  assert.deepEqual(result.map(x => [x.id, x.count, x.view]), [["invalid", 4, "issues"], ["conflicts", 2, "issues"]]);
});
test("no model call when no tracked issues exist", async () => {
  const r = await A.propose({ dashboard: {}, ai: { ask: async () => { throw Error("must not run"); } } });
  assert.deepEqual(r, { priorities: [], issuesFound: 0 });
});
test("cancellation discards the planned ranking", async () => {
  const c = new AbortController();
  await assert.rejects(() => A.propose({ dashboard: snapshot, signal: c.signal, ai: { ask: async () => { c.abort(); return { priorities: ["invalid"] }; } } }), /cancelled/i);
});
