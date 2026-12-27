"use strict";
// The local model may prioritize the real issues, not invent results or execute actions.
const count = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
function actions(dashboard) {
  const c = dashboard.counts || {}, out = [];
  const add = (id, value, label, detail, view) => { const n = count(value); if (n) out.push({ id, count: n, label, detail, view }); };
  add("invalid", c.invalid, "Invalid source records", "Review failed validation rules before publishing.", "issues");
  add("conflicts", c.conflicts, "Unresolved conflicts", "Compare conflicting source records and choose the verified value.", "issues");
  add("duplicates", c.duplicates, "Unresolved duplicates", "Review repeated business keys before choosing a surviving record.", "issues");
  add("review", c.review, "Unresolved review items", "Check uncertain sheet classifications or column mappings.", "workbooks");
  add("deletions", c.deletions, "Pending deletion decisions", "Verify that missing source information should really be removed.", "issues");
  add("offline", c.offline, "Offline workbooks", "Reconnect the source folders; do not treat an outage as deletion.", "live");
  add("locked", c.locked, "Locked or unreadable workbooks", "Inspect file access and retry after the workbook is available.", "workbooks");
  add("missing", c.missing, "Missing source workbooks", "Confirm whether source files were moved or removed.", "workbooks");
  // Only aggregate counts derived from the existing master. Empty values may be optional.
  const empty = (Array.isArray(dashboard.quality) ? dashboard.quality : []).reduce((total, q) => total + count(q.empty), 0);
  add("empty", empty, "Blank cells in published master", "Inspect column completeness; optional fields may legitimately be empty.", "data");
  return out;
}
function request(items) {
  return { limit: 220,
    system: "Prioritize a spreadsheet quality review by operational risk. Use only the supplied issue IDs, descriptions and measured counts. Consider data loss, wrong records and publication blockers before convenience. Return at most five IDs, most urgent first. Never invent numbers, issues, data or advice. No changes or publishing are authorized.",
    user: JSON.stringify(items.map(({ id, count, label, detail }) => ({ id, count, label, detail }))),
    schema: { type: "object", required: ["priorities"], properties: { priorities: { type: "array", maxItems: 5, items: { enum: items.map(x => x.id) } } }, additionalProperties: false }
  };
}
function validate(answer, items) {
  if (!Array.isArray(answer?.priorities)) return [];
  const seen = new Set(), output = [];
  for (const id of answer.priorities.slice(0, 5)) {
    const item = items.find(x => x.id === id);
    if (item && !seen.has(id)) { seen.add(id); output.push(item); }
  }
  return output;
}
async function propose({ ai, dashboard, signal }) {
  const items = actions(dashboard);
  if (!items.length) return { priorities: [], issuesFound: 0 };
  if (signal?.aborted) throw Error("AI quality review cancelled.");
  const answer = await ai.ask({ ...request(items), signal });
  if (signal?.aborted) throw Error("AI quality review cancelled.");
  return { priorities: validate(answer, items), issuesFound: items.length };
}
module.exports = { actions, request, validate, propose };
