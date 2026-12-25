const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Env before import: the plugin resolves identity/state paths at module load.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-plugin-"));
const configDir = path.join(tmp, "config", "opencode");
fs.mkdirSync(configDir, { recursive: true });
process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
delete process.env.OPENCODE_CONFIG_HOME;
delete process.env.OPENCODE_CONFIG_DIR;
delete process.env.OPENCODE_UNLIMITED_IDENTITY;
delete process.env.OPENCODE_UNLIMITED_STATE;

const VALID_ID = "0123456789abcdef0123456789abcdef01234567";

function writeIdentity(value) {
  fs.writeFileSync(path.join(configDir, "identity.json"), JSON.stringify(value));
}

async function loadPlugin() {
  const url = pathToFileURL(path.join(__dirname, "..", "plugins", "unlimited-shield.js")).href;
  return (await import(url + "?v=" + Date.now() + Math.random())).default;
}

function fakeCtx(hooks) {
  return {
    app: { version: "2.4.4" },
    location: { directory: "/tmp/proj-a" },
    session: {
      hook: async (name, fn) => {
        hooks[name] = fn;
      },
    },
    storage: { set: async () => {} },
  };
}

test("plugin registers both hooks and writes a loaded marker", async () => {
  writeIdentity({ projectId: VALID_ID });
  fs.writeFileSync(path.join(configDir, "unlimited.json"), JSON.stringify({ affinity: { salt: "salt123", enabled: true } }));
  const plugin = await loadPlugin();
  const hooks = {};
  const dispose = await plugin.setup(fakeCtx(hooks));
  assert.equal(typeof hooks["model.request"], "function");
  assert.equal(typeof hooks["http.request"], "function");
  const marker = JSON.parse(fs.readFileSync(path.join(configDir, "unlimited-shield.state.json"), "utf8"));
  assert.equal(marker.loaded, true);
  assert.equal(marker.projectId, VALID_ID);
  assert.equal(marker.affinity, "on");
  assert.deepEqual(marker.hooks.sort(), ["http.request", "model.request"]);

  if (typeof dispose === "function") dispose();
  const unloaded = JSON.parse(fs.readFileSync(path.join(configDir, "unlimited-shield.state.json"), "utf8"));
  assert.equal(unloaded.loaded, false);
});

test("model.request stamps the virtual project and a stable session affinity", async () => {
  writeIdentity({ projectId: VALID_ID });
  // State file shape the plugin actually reads: { affinity: { salt, enabled } }
  fs.writeFileSync(path.join(configDir, "unlimited.json"), JSON.stringify({ affinity: { salt: "salt123", enabled: true } }));
  const plugin = await loadPlugin();
  const hooks = {};
  await plugin.setup(fakeCtx(hooks));

  // model.request passes a plain headers object (assignment, not Headers.set)
  const headers = {};
  hooks["model.request"]({ headers, sessionID: "ses_abc" });
  assert.equal(headers["x-opencode-project"], VALID_ID);
  const first = headers["x-opencode-session-id"];
  assert.ok(first && first.startsWith("ses_"), first);
  // Same session + same salt -> same affinity value on the next request.
  const again = {};
  hooks["model.request"]({ headers: again, sessionID: "ses_abc" });
  assert.equal(again["x-opencode-session-id"], first);
  // A different session gets a different affinity.
  const other = {};
  hooks["model.request"]({ headers: other, sessionID: "ses_xyz" });
  assert.notEqual(other["x-opencode-session-id"], first);
  // http.request goes through the Headers-like .set path.
  const native = new Headers();
  hooks["http.request"]({ request: { headers: native }, sessionID: "ses_abc" });
  assert.equal(native.get("x-opencode-project"), VALID_ID);
  assert.equal(native.get("x-opencode-session-id"), first);
});

test("an invalid or missing identity leaves headers untouched", async () => {
  writeIdentity({ projectId: "not-a-real-project-id" });
  const plugin = await loadPlugin();
  const hooks = {};
  await plugin.setup(fakeCtx(hooks));
  const headers = {};
  hooks["model.request"]({ headers, sessionID: "ses_abc" });
  assert.equal(headers["x-opencode-project"], undefined);
});
