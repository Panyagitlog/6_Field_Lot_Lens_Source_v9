"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { candidates, request, validate, propose } = require("../../electron/workspace/sync/ai-map.cjs");
const col = (name, type = "text") => ({ name, type, aliases: [] });
const row = (source, dest = null, review = false) => ({ source, dest, review });
test("AI only sees unresolved headings, never overrides approved columns or leaves chosen exclusions", () => {
  const set = candidates([row("Candidate Name", "Student Name"), row("Unique label"), row("Old identifier"), row("Sr No"), row("Repeated"), row("Repeated")],
    [col("Student Name"), col("Employee Code"), col("Another field")], { "Old identifier": null });
  assert.deepEqual(set.sources.map(s => s.source), ["Unique label"]);
  assert.ok(!set.sources[0].allowed.includes("d0"));
});
test("hard semantic conflicts and occupied destination fields are rejected", () => {
  const set = candidates([row("Father Name"), row("Mobile", "Mobile")], [col("Student Name"), col("Father Name"), col("Mobile")]);
  assert.deepEqual(set.sources[0].allowed, ["d1"]);
  assert.deepEqual(validate({ matches: [{ source: "s0", destination: "d0" }, { source: "s0", destination: "d2" }, { source: "s0", destination: "d1" }] }, set),
    [{ source: "Father Name", column: "Father Name" }]);
});
test("model suggestions are constrained to unique known source and destination IDs", () => {
  const set = candidates([row("Alpha"), row("Beta")], [col("Field X"), col("Field Y")]);
  assert.deepEqual(validate({ matches: [
    { source: "unknown", destination: "d0" }, { source: "s0", destination: "unknown" },
    { source: "s0", destination: "d0" }, { source: "s1", destination: "d0" },
    { source: "s0", destination: "d1" }, { source: "s1", destination: "d1" }
  ] }, set), [{ source: "Alpha", column: "Field X" }, { source: "Beta", column: "Field Y" }]);
  assert.deepEqual(validate(null, set), []);
});
test("only schema metadata is sent to the local model; result is advisory", async () => {
  const mapping = [{ ...row("Learner ref"), sample: "PRIVATE_STUDENT_VALUE", reason: "PRIVATE_REASON" }];
  const columns = [{ ...col("Student Code"), default: "PRIVATE_DEFAULT", rules: [{ do: "allowed", values: ["PRIVATE_RULE"] }] }];
  const before = JSON.stringify(mapping);
  const ai = { ask: async input => {
    assert.ok(!input.user.includes("PRIVATE"));
    assert.ok(input.schema.properties.matches);
    return { matches: [{ source: "s0", destination: "d0" }] };
  } };
  assert.deepEqual(await propose({ ai, mapping, columns, memory: {} }), [{ source: "Learner ref", column: "Student Code" }]);
  assert.equal(JSON.stringify(mapping), before);
});
test("model is not called when every heading has already been resolved", async () => {
  const ai = { ask: async () => { throw Error("should not call"); } };
  assert.deepEqual(await propose({ ai, mapping: [row("Name", "Name")], columns: [col("Name")] }), []);
});
test("request exposes IDs and safe schema, not formula columns or values", () => {
  const set = candidates([row("Alpha")], [col("First"), { ...col("Calculated"), formula: "=1+1" }]);
  assert.equal(set.targets.length, 1);
  assert.ok(!request(set).user.includes("=1+1"));
});
test("aborted model result cannot return a suggestion", async () => {
  const c = new AbortController();
  const ai = { ask: async () => { c.abort(); return { matches: [{ source: "s0", destination: "d0" }] }; } };
  await assert.rejects(() => propose({ ai, mapping: [row("Alpha")], columns: [col("First")], signal: c.signal }), /cancelled/i);
});
