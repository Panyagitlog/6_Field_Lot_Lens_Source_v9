"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const A = require("../../electron/workspace/sync/ai-sheet.cjs");
const D = require("../../electron/workspace/sync/detect.cjs");
const common = [{ name: "Student Name", type: "text" }, { name: "Program", type: "text" }];
const destinations = [
  { name: "SD", match: { names: ["skill diploma", "sd"], programs: ["skill diploma"], exclude: ["advanced"] }, columns: common },
  { name: "ASD", match: { names: ["advanced skill diploma", "asd"], programs: ["advanced skill diploma"] }, columns: common }
];
const context = (overrides = {}) => ({ kind: "review", name: "Advanced learners", rows: 10, header: { names: ["Student Name", "Program"] }, fit: { SD: 1, ASD: 1 }, evidence: { programCounts: {}, known: 0, unknown: 0 }, ...overrides });
test("identical SD/ASD schemas and a generic title cannot make a choice", () => {
  const r = A.prepare(context({ name: "Sheet 1" }), destinations);
  assert.deepEqual(r.choices, []);
  assert.match(r.reason, /no reliable distinction/i);
});
test("distinctive title wording can reach the local model with one permitted choice", async () => {
  const result = await A.propose({ sheet: context(), destinations, ai: { ask: async input => {
    assert.deepEqual(input.schema.properties.destination.enum, ["none", "d1"]);
    assert.ok(!input.user.includes("PRIVATE"));
    return { destination: "d1" };
  } } });
  assert.equal(result.suggestion.kind, "ASD");
});
test("explicit conflicting source or program evidence must not call the model", async () => {
  const ai = { ask: async () => { throw Error("should not call"); } };
  for (const evidence of [
    { programCounts: { SD: 5, ASD: 5 }, known: 10, unknown: 0 },
    { programCounts: { SD: 9 }, known: 9, unknown: 1 },
    { programCounts: { SD: 9 }, known: 9, unknown: 0 },
    { programCounts: { SD: 10 }, known: 10, unknown: 0, namedSheet: "ASD" },
    { programCounts: {}, known: 0, unknown: 0, namedSheet: "SD", namedFile: "ASD" },
    { programCounts: {}, known: 0, unknown: 0, nameTie: true }
  ]) assert.equal((await A.propose({ ai, sheet: context({ evidence }), destinations })).suggestion, null);
});
test("recognised single program is bound to that destination; a fabricated model ID is rejected", async () => {
  const sheet = context({ name: "Sheet 1", evidence: { programCounts: { ASD: 10 }, known: 10, unknown: 0 } });
  const review = A.prepare(sheet, destinations);
  assert.equal(review.choices[0].name, "ASD");
  assert.equal(A.validate({ destination: "d0" }, review), null);
  assert.equal(A.validate({ destination: "none" }, review), null);
  assert.equal(A.validate({ destination: "d1" }, review).kind, "ASD");
});
test("already approved, hidden, empty and low-fit sheets remain outside AI classification", () => {
  for (const sheet of [context({ decided: true }), context({ kind: "SD" }), context({ hidden: true }), context({ rows: 0 }), context({ fit: { SD: 0.4, ASD: 0.4 } })]) {
    assert.equal(A.prepare(sheet, destinations).choices.length, 0);
  }
});
test("unique schema can be suggested while model may abstain", async () => {
  const sheet = context({ name: "Data", fit: { SD: 0.3, ASD: 0.85 } });
  assert.equal(A.prepare(sheet, destinations).choices[0].name, "ASD");
  assert.equal((await A.propose({ sheet, destinations, ai: { ask: async () => ({ destination: "none" }) } })).suggestion, null);
});
test("model request contains only schema and aggregate metadata, not source rows, paths or defaults", () => {
  const sheet = context({ file: "PRIVATE_PATH", rows: 10, raw: ["PRIVATE_VALUE"] });
  const dests = destinations.map(d => ({ ...d, columns: d.columns.map(c => ({ ...c, default: "PRIVATE_DEFAULT", rules: [{ value: "PRIVATE_RULE" }] })) }));
  const review = A.prepare(sheet, dests);
  assert.ok(review.choices.length);
  assert.ok(!A.request(review).user.includes("PRIVATE"));
});
test("explicit approval is valid only for the same employee, project, source version, sheet and live proposal", () => {
  const project = { id: "project", updated: "rev1", sheets: destinations };
  const source = { path: "/source.xlsx", size: 200, mtime: 99 };
  const sheet = context();
  const proposal = { owner: "employee", project: "project", updated: "rev1", file: source.path, sheet: sheet.name, kind: "ASD", size: 200, mtime: 99, expires: 1000 };
  const input = { proposal, project, owner: "employee", source, sheet, now: 500 };
  assert.equal(A.canApprove(input), true);
  for (const change of [
    { owner: "other" }, { now: 1000 }, { project: { ...project, updated: "rev2" } },
    { source: { ...source, mtime: 100 } }, { source: { ...source, decisionAmbiguous: true } },
    { source: { ...source, path: "/other.xlsx" } }, { sheet: { ...sheet, decided: true } },
    { sheet: { ...sheet, name: "Other" } }, { proposal: { ...proposal, kind: "SD" } }
  ]) assert.equal(A.canApprove({ ...input, ...change }), false);
});
test("deterministic classifier supplies aggregate evidence without workbook row values", () => {
  const project = { sheets: destinations, programColumn: ["Program"], memory: { sheets: {} } };
  const raw = { name: "Records", rows: [["Student Name", "Program"], ["PRIVATE_ALICE", "Skill Diploma"], ["PRIVATE_BOB", "Advanced Skill Diploma"]] };
  const result = D.classify(raw, project, "source.xlsx");
  assert.equal(result.kind, "mixed");
  assert.deepEqual(result.evidence.programCounts, { SD: 1, ASD: 1 });
  assert.ok(!JSON.stringify(result.evidence).includes("PRIVATE"));
});
test("an aborted local inference cannot return a usable proposal", async () => {
  const controller = new AbortController();
  await assert.rejects(() => A.propose({ sheet: context(), destinations, signal: controller.signal, ai: { ask: async () => { controller.abort(); return { destination: "d1" }; } } }), /cancelled/i);
});
