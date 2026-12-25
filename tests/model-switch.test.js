const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

// Env before require: registry/auth lookup paths resolve at call time from
// these, but keep them pointed at the fixture world anyway.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-model-"));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp;
process.env.XDG_CACHE_HOME = path.join(tmp, "cache");
process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
process.env.XDG_DATA_HOME = path.join(tmp, "data");
const cacheDir = path.join(tmp, "cache", "opencode");
const dataDir = path.join(tmp, "data", "opencode");
fs.mkdirSync(cacheDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(
  path.join(cacheDir, "models.json"),
  JSON.stringify({
    providers: {
      opencode: {
        models: {
          "deepseek-v4.1-flash-free": {
            id: "deepseek-v4.1-flash-free",
            cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
          },
        },
      },
      other: {
        models: {
          "m1": { id: "m1", cost: [{ input: 1, output: 2, cache: { read: 0, write: 0 } }] },
        },
      },
    },
  })
);
fs.writeFileSync(path.join(dataDir, "auth.json"), JSON.stringify({ opencode: { type: "api", key: "k" } }));

const modelSwitch = require(path.join(__dirname, "..", "lib", "model-switch.js"));

function makeDb() {
  const dbPath = path.join(tmp, `db-${Math.random().toString(36).slice(2)}.db`);
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, model TEXT, title TEXT);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
  `);
  db.prepare("INSERT INTO session_v2 (id, directory, model, title) VALUES ('ses_1111111111111111', '/tmp/proj-a', NULL, 'a')").run();
  db.prepare("INSERT INTO session_message (id, session_id, data) VALUES ('msg_1', 'ses_1111111111111111', '{}')").run();
  return db;
}

test("parseSpec splits provider/model and variant", () => {
  assert.deepEqual(modelSwitch.parseSpec("opencode/deepseek-v4.1-flash-free"), {
    providerID: "opencode",
    id: "deepseek-v4.1-flash-free",
    variant: "",
  });
  assert.deepEqual(modelSwitch.parseSpec("openrouter/deepseek/deepseek-v4.1-flash#high"), {
    providerID: "openrouter",
    id: "deepseek/deepseek-v4.1-flash",
    variant: "high",
  });
  assert.throws(() => modelSwitch.parseSpec("noslash"), /must look like provider\/model/);
  assert.throws(() => modelSwitch.parseSpec(""), /empty model spec/);
});

test("modelJson round-trips provider, id and variant", () => {
  const parsed = modelSwitch.modelJson({ providerID: "opencode", id: "m1", variant: "low" });
  assert.equal(parsed.providerID, "opencode");
  assert.equal(parsed.id, "m1");
  assert.equal(parsed.variant, "low");
});

test("setModel writes the model for sessions in the folder", () => {
  const db = makeDb();
  try {
    const result = modelSwitch.setModel(db, {
      target: "/tmp/proj-a",
      spec: "opencode/deepseek-v4.1-flash-free",
      force: false,
    });
    assert.equal(result.changed.length, 1);
    const row = db.prepare("SELECT model FROM session_v2 WHERE id = 'ses_1111111111111111'").get();
    assert.equal(JSON.parse(row.model).id, "deepseek-v4.1-flash-free");
  } finally {
    db.close();
  }
});

test("setModel refuses unknown providers and missing credentials without force", () => {
  const db = makeDb();
  try {
    assert.throws(
      () => modelSwitch.setModel(db, { target: "/tmp/proj-a", spec: "nope/m1", force: false }),
      /unknown provider/
    );
    assert.throws(
      () => modelSwitch.setModel(db, { target: "/tmp/proj-a", spec: "other/m1", force: false }),
      /credentials/
    );
    const forced = modelSwitch.setModel(db, { target: "/tmp/proj-a", spec: "other/m1#high", force: true });
    assert.equal(forced.changed.length, 1);
    const row = db.prepare("SELECT model FROM session_v2 WHERE id = 'ses_1111111111111111'").get();
    assert.equal(JSON.parse(row.model).variant, "high");
  } finally {
    db.close();
  }
});
