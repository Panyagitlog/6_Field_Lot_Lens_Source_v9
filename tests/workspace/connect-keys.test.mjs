import { test } from "node:test";
import assert from "node:assert/strict";
import { bindings, combo, conflict } from "../../src/workspace/connect/keys.js";
test("shortcuts: defaults, own choices and refused combinations", () => {
  assert.equal(bindings().open, "Ctrl+Shift+C"); assert.equal(bindings({ open: "Alt+J" }).open, "Alt+J");
  assert.equal(combo({ key: "c", ctrlKey: true, shiftKey: true }), "Ctrl+Shift+C"); assert.equal(combo({ key: "Shift", shiftKey: true }), "");
  assert.equal(conflict("open", "Alt+J", {}), ""); assert.match(conflict("open", "J", {}), /Use Ctrl or Alt/); assert.match(conflict("open", "Ctrl+K", {}), /already used/); assert.match(conflict("open", "Ctrl+Shift+M", {}), /New message/); assert.equal(conflict("open", "Ctrl+Shift+M", { compose: "Alt+N" }), "");
});
