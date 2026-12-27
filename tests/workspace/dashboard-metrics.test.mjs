import test from "node:test";
import assert from "node:assert/strict";
import { workspaceMetrics, filterCatalog } from "../../src/workspace/dashboard-metrics.js";
const active = j => ["queued","running","stopping"].includes(j.status);
test("counts only completed and active jobs, and shows real health totals", () => {
  assert.deepEqual(workspaceMetrics([{status:"queued"},{status:"done"},{status:"failed"},{status:"running"},{status:"stopping"}], {checks:[{state:"ok"},{state:"warning"}]},21,active), {apps:21,active:3,completed:1,health:"1/2",healthDetail:"1 need review"});
});
test("unknown health is distinct from all healthy", () => {
  assert.equal(workspaceMetrics([],null,21,active).health,"—");
  assert.equal(workspaceMetrics([],{checks:[{state:"ok"}]},21,active).healthDetail,"All checks OK");
});
const items = [["sync","MasterSync AI","aqua","Combine Excel masters"],["data","DataLens","aqua","Analyze spreadsheets"]];
test("filters application names, descriptions and aliases with case-insensitive words", () => {
  assert.deepEqual(filterCatalog(items,{sync:"ETL workbook"},"  EXCEL etl "),[items[0]]);
  assert.deepEqual(filterCatalog(items,{},""),items);
  assert.deepEqual(filterCatalog(items,{},"unknown"),[]);
});
