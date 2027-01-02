const test = require("node:test"),
  assert = require("node:assert/strict");
const { createStudio } = require("../../electron/vox-studio/studio.cjs");
const { MODELS, allowed } = require("../../electron/workspace/vox-models.cjs");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
test("studio rejects unassigned, hidden and unauthorized requests before inference", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const u = { id: "a", role: "HO", allowedApps: [] };
  const params = {
    home: () => path.join(dir, u.id),
    who: () => u,
    protect: {},
    models: {
      installed: () => false,
      view: () => [],
      paths: () => ({ model: "C:/models/kokoro/model" }),
    },
    read: async (f) => JSON.parse(fs.readFileSync(f)),
    write: async (f, v) => {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(v));
    },
  };
  const { call } = createStudio(params);
  await assert.rejects(call({ action: "state" }), /access/);
  u.allowedApps = ["vox_studio"];
  u.surpriseApps = ["vox_studio"];
  await assert.rejects(call({ action: "state" }), /access/);
  u.surpriseApps = [];
  await assert.rejects(
    createStudio({ ...params, protect: null }).call({ action: "state" }),
    /secure storage/,
  );
  await assert.rejects(call({ action: "profile" }), /permission/);
  await assert.rejects(
    call({ action: "profile", authorized: true }),
    /Install OpenVoice/,
  );
  await assert.rejects(call({ action: "morph", id: "unknown" }), /authorized/);
  await call({ action: "project", project: { text: "Private draft" } });
  assert.equal(
    (await createStudio(params).call({ action: "state" })).project.text,
    "Private draft",
  );
  u.id = "b";
  assert.deepEqual((await call({ action: "state" })).project, {});
  assert.equal(await call({ action: "restore" }), null);
  await call({ action: "timeline", clips: [], pos: -1 });
  assert.deepEqual(
    (await createStudio(params).call({ action: "restore" })).clips,
    [],
  );
  await assert.rejects(
    call({ action: "timeline", clips: ["bad"], pos: 0 }),
    /history/,
  );
});
test("aborted worker does not publish audio", async () => {
  const { execute } = require("../../electron/vox-studio/studio.cjs");
  const stop = new AbortController();
  const job = execute({ action: "check" }, stop.signal, () => {});
  stop.abort();
  await assert.rejects(job, /cancelled/);
});
test("model manifest uses pinned HTTPS weights and digests", () => {
  for (const p of MODELS.openvoice.parts) {
    assert.ok(allowed(p.url));
    assert.match(p.sha256, /^[a-f0-9]{64}$/);
    assert.equal(
      allowed(p.url.replace("huggingface.co", "example.org")),
      false,
    );
  }
});
