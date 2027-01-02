"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const W = require("../../electron/workspace/sync/watch.cjs");

test("MasterSync preview and live scan use the same workbook folders", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "master-input-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function add(name) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
  }
  async function check(expected, recursive = true) {
    const project = { sources: [{ path: root, recursive }] };
    const preview = await W.list(root, recursive, W.ignorer(project), undefined, true);
    const live = await W.scan(project, new Map(), { settle: 0, masterInput: true });
    const paths = expected.map((name) => path.join(root, name)).sort();
    assert.deepEqual(preview.files.sort(), paths);
    assert.deepEqual(live.changed.map((f) => f.path).sort(), paths);
  }
  add("root.xlsx");
  add("Other/raw.xlsx");
  await check(["root.xlsx", "Other/raw.xlsx"]);
  add("Output/out.xlsx");
  await check(["Output/out.xlsx"]);
  add("Output/Excel Combined/a.xlsx");
  add("Output/PDF_Combined/b.xlsx");
  add("Output/PDF_Combined/document.pdf");
  await check(["Output/Excel Combined/a.xlsx", "Output/PDF_Combined/b.xlsx"]);
  add("Excel Combined/c.xlsx");
  await check(["Excel Combined/c.xlsx"]);
  add("PDF Combined/d.xlsx");
  await check(["Excel Combined/c.xlsx", "PDF Combined/d.xlsx"]);
  await check(["root.xlsx"], false);
  assert.equal((await W.list(root, true, W.ignorer({}))).files.length, 7);
});
