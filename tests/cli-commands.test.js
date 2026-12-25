const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const root = path.join(__dirname, "..");
const bin = path.join(root, "bin", "opencode-unlimited");
const SES_A = "ses_1111111111111111";

function makeWorld() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-cli-"));
  const configHome = path.join(tmp, "config");
  const dataHome = path.join(tmp, "data");
  const cacheHome = path.join(tmp, "cache");
  const dataDir = path.join(dataHome, "opencode");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(cacheHome, "opencode"), { recursive: true });

  fs.writeFileSync(path.join(dataDir, "auth.json"), JSON.stringify({ opencode: { type: "api", key: "test-key" } }));
  fs.writeFileSync(
    path.join(cacheHome, "opencode", "models.json"),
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
      },
    })
  );

  const dbPath = path.join(dataDir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT, time_created INTEGER);
    CREATE TABLE project_directory (project_id TEXT, directory TEXT, time_created INTEGER);
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, project_id TEXT, directory TEXT, title TEXT,
      time_updated INTEGER, idle_outcome TEXT, parent_id TEXT, revert TEXT, model TEXT
    );
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, seq INTEGER, data TEXT);
    CREATE TABLE session_seq (aggregate_id TEXT PRIMARY KEY, seq INTEGER);
  `);
  db.prepare("INSERT INTO project (id, worktree, time_created) VALUES ('prj_a', '/tmp/proj-a', 1)").run();
  db.prepare("INSERT INTO project_directory (project_id, directory, time_created) VALUES ('prj_a', '/tmp/proj-a', 1)").run();
  db.prepare(
    "INSERT INTO session_v2 (id, project_id, directory, title, time_updated, idle_outcome, parent_id, revert, model) VALUES (?, 'prj_a', '/tmp/proj-a', 'hello', 100, 'failed', NULL, NULL, NULL)"
  ).run(SES_A);
  db.prepare("INSERT INTO session_message (id, session_id, seq, data) VALUES ('msg_1', ?, 1, ?)").run(
    SES_A,
    JSON.stringify({ outcome: "failed", error: { type: "provider.free-limit", message: "Free usage limit reached" } })
  );
  db.prepare("INSERT INTO session_seq (aggregate_id, seq) VALUES (?, 3)").run(SES_A);
  db.close();

  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: configHome,
    XDG_DATA_HOME: dataHome,
    XDG_CACHE_HOME: cacheHome,
  };
  const run = (...args) => execFileSync(process.execPath, [bin, ...args], { encoding: "utf8", env, timeout: 30000 });
  return { tmp, configHome, dataDir, dbPath, env, run };
}

test("cli sessions/verify/clear work against a fixture db", () => {
  const world = makeWorld();
  const listed = world.run("sessions", "/tmp/proj-a");
  assert.match(listed, new RegExp(SES_A));
  assert.match(listed, /hello/);

  const verified = world.run("verify");
  assert.match(verified, /free-limit/);

  const cleared = world.run("clear", "/tmp/proj-a");
  assert.match(cleared, /clear/i);

  const db = new DatabaseSync(world.dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(!String(row.data).includes("provider.free-limit"), row.data);
  } finally {
    db.close();
  }
  assert.match(world.run("verify"), /no problems found/);
});

test("cli clear with an unknown folder clears nothing", () => {
  const world = makeWorld();
  world.run("clear", "/tmp/never-heard-of-it");
  const db = new DatabaseSync(world.dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(String(row.data).includes("provider.free-limit"), row.data);
  } finally {
    db.close();
  }
});

test("cli model list and set write the session model", () => {
  const world = makeWorld();
  const listed = world.run("model");
  assert.match(listed, /deepseek-v4\.1-flash-free/);

  const set = world.run("model", "opencode/deepseek-v4.1-flash-free", "/tmp/proj-a");
  assert.match(set, /model set/);
  const db = new DatabaseSync(world.dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT model FROM session_v2 WHERE id = ?").get(SES_A);
    const parsed = JSON.parse(row.model);
    assert.equal(parsed.providerID || parsed.providerId || parsed.provider, "opencode");
  } finally {
    db.close();
  }
});

test("cli token save/restore round-trips auth.json", () => {
  const world = makeWorld();
  const authFile = path.join(world.dataDir, "auth.json");
  assert.match(world.run("token", "save"), /snapshot saved/);
  fs.unlinkSync(authFile);
  assert.equal(fs.existsSync(authFile), false);
  assert.match(world.run("token", "restore", "-Force"), /restored/);
  assert.equal(JSON.parse(fs.readFileSync(authFile, "utf8")).opencode.key, "test-key");
});

test("cli watch -install/-uninstall manages the user service file", (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX service only");
    return;
  }
  const world = makeWorld();
  const serviceFile =
    process.platform === "darwin"
      ? path.join(world.tmp, "Library", "LaunchAgents", "com.opencode-unlimited.watch.plist")
      : path.join(world.tmp, "config", "systemd", "user", "opencode-unlimited-watch.service");
  try {
    const installed = world.run("watch", "-install");
    assert.match(installed, /watch service written/);
    assert.ok(fs.existsSync(serviceFile), serviceFile);
    const content = fs.readFileSync(serviceFile, "utf8");
    assert.match(content, /watch/);
    assert.match(content, /-follow/);
  } finally {
    world.run("watch", "-uninstall");
  }
  assert.equal(fs.existsSync(serviceFile), false);
});

test("cli block and identity need no database", () => {
  const world = makeWorld();
  assert.match(world.run("block", "203.0.113.7"), /203\.0\.113\.7\/32/);
  assert.match(world.run("identity", "rotate"), /device id rotated/);
  assert.match(world.run("identity"), /fingerprint/);
  assert.match(world.run("identity", "restore"), /virtual identity removed/);
});
