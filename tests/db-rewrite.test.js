const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");

const root = path.join(__dirname, "..");
const { clear, verify } = require(path.join(root, "lib", "db-tools.js"));
const { reid } = require(path.join(root, "lib", "session-reid.js"));
const { backupDatabase } = require(path.join(root, "lib", "oc-info.js"));

const SES_A = "ses_1111111111111111";
const SES_B = "ses_2222222222222222";
const SES_C = "ses_3333333333333333";
const SES_NEW = "ses_9999999999999999";

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-test-"));
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT, time_created INTEGER);
    CREATE TABLE project_directory (project_id TEXT, directory TEXT, time_created INTEGER);
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, project_id TEXT, directory TEXT, title TEXT,
      time_updated INTEGER, idle_outcome TEXT, parent_id TEXT, revert TEXT
    );
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, seq INTEGER, data TEXT);
    CREATE TABLE session_seq (aggregate_id TEXT PRIMARY KEY, seq INTEGER);
  `);
  const insProject = db.prepare("INSERT INTO project (id, worktree, time_created) VALUES (?, ?, ?)");
  insProject.run("prj_a", "/tmp/proj-a", 1);
  insProject.run("prj_b", "/tmp/proj-b", 2);
  const insDir = db.prepare("INSERT INTO project_directory (project_id, directory, time_created) VALUES (?, ?, ?)");
  insDir.run("prj_a", "/tmp/proj-a", 1);
  insDir.run("prj_b", "/tmp/proj-b", 2);

  const insSession = db.prepare(
    "INSERT INTO session_v2 (id, project_id, directory, title, time_updated, idle_outcome, parent_id, revert) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)"
  );
  insSession.run(SES_A, "prj_a", "/tmp/proj-a", "a", 100, "failed", null);
  insSession.run(SES_B, "prj_b", "/tmp/proj-b", "b", 101, "succeeded", SES_A);
  insSession.run(SES_C, "prj_a", "/tmp/proj-a", "c", 102, "succeeded", null);

  const insMsg = db.prepare("INSERT INTO session_message (id, session_id, seq, data) VALUES (?, ?, ?, ?)");
  insMsg.run(
    "msg_1",
    SES_A,
    1,
    JSON.stringify({ outcome: "failed", error: { type: "provider.free-limit", message: "Free usage limit reached" } })
  );
  insMsg.run("msg_2", SES_A, 2, JSON.stringify({ outcome: "failed" }));
  insMsg.run("msg_3", SES_B, 1, JSON.stringify({ outcome: "succeeded" }));

  const insSeq = db.prepare("INSERT INTO session_seq (aggregate_id, seq) VALUES (?, ?)");
  insSeq.run(SES_A, 5);
  insSeq.run(SES_B, 1);
  db.close();
  return { dir, dbPath };
}

function openDb(dbPath) {
  return new DatabaseSync(dbPath);
}

test("verify reports the stored free-limit row before clear", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    const lines = verify(db, false);
    assert.ok(lines.some((line) => line.includes("free-limit")), lines.join("\n"));
  } finally {
    db.close();
  }
});

test("clear removes the free-limit error, flips outcomes, keeps other rows", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    const summary = clear(db, "");
    assert.match(summary, /clear/i);

    const stuck = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(!String(stuck.data).includes("provider.free-limit"), stuck.data);
    assert.equal(JSON.parse(stuck.data).outcome, "succeeded");
    assert.ok(!("error" in JSON.parse(stuck.data)), stuck.data);

    const session = db.prepare("SELECT idle_outcome FROM session_v2 WHERE id = ?").get(SES_A);
    assert.equal(session.idle_outcome, "succeeded");

    const untouched = db.prepare("SELECT data FROM session_message WHERE id = 'msg_3'").get();
    assert.equal(JSON.parse(untouched.data).outcome, "succeeded");

    assert.deepEqual(verify(db, false), ["no problems found"]);
  } finally {
    db.close();
  }
});

test("clear scoped by directory only touches that folder's sessions", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    // Scope is a directory path (matched against project_directory), not a project id.
    clear(db, "/tmp/proj-b");
    const stuck = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(String(stuck.data).includes("provider.free-limit"), stuck.data);

    clear(db, "/tmp/proj-a");
    const cleaned = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(!String(cleaned.data).includes("provider.free-limit"), cleaned.data);
  } finally {
    db.close();
  }
});

test("clear with an unknown scope clears nothing instead of every session", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    clear(db, "/tmp/no-such-folder-anywhere");
    const stuck = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(String(stuck.data).includes("provider.free-limit"), stuck.data);
    const session = db.prepare("SELECT idle_outcome FROM session_v2 WHERE id = ?").get(SES_A);
    assert.equal(session.idle_outcome, "failed");
  } finally {
    db.close();
  }
});

test("reid rewrites session, messages, fork parent and sequence aggregate", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    const result = reid(db, SES_A, { newId: SES_NEW });
    assert.equal(result.oldId, SES_A);
    assert.equal(result.newId, SES_NEW);

    assert.ok(!db.prepare("SELECT id FROM session_v2 WHERE id = ?").get(SES_A));
    assert.ok(db.prepare("SELECT id FROM session_v2 WHERE id = ?").get(SES_NEW));

    assert.equal(
      db.prepare("SELECT COUNT(*) c FROM session_message WHERE session_id = ?").get(SES_NEW).c,
      2
    );
    assert.equal(
      db.prepare("SELECT parent_id FROM session_v2 WHERE id = ?").get(SES_B).parent_id,
      SES_NEW
    );
    const seq = db.prepare("SELECT seq FROM session_seq WHERE aggregate_id = ?").get(SES_NEW);
    assert.equal(seq.seq, 5);
    assert.ok(!db.prepare("SELECT aggregate_id FROM session_seq WHERE aggregate_id = ?").get(SES_A));
  } finally {
    db.close();
  }
});

test("reid on an unknown session throws instead of half-writing", () => {
  const { dbPath } = makeFixture();
  const db = openDb(dbPath);
  try {
    assert.throws(() => reid(db, "ses_doesnotexist0000"), /session not found/);
    assert.ok(db.prepare("SELECT id FROM session_v2 WHERE id = ?").get(SES_A));
  } finally {
    db.close();
  }
});

test("backupDatabase snapshots the file and never overwrites", () => {
  const { dir, dbPath } = makeFixture();
  const first = backupDatabase(dbPath, "clear");
  const second = backupDatabase(dbPath, "clear");
  assert.ok(first && fs.existsSync(first), String(first));
  assert.ok(second && fs.existsSync(second), String(second));
  assert.notEqual(first, second);
  for (const dest of [first, second]) {
    assert.ok(path.basename(dest).startsWith(path.basename(dbPath) + ".before-clear-"), dest);
    const copy = new DatabaseSync(dest, { readOnly: true });
    try {
      assert.equal(copy.prepare("SELECT COUNT(*) c FROM session_v2").get().c, 3);
    } finally {
      copy.close();
    }
  }
  assert.ok(fs.readdirSync(dir).length >= 3);
});

test("backupDatabase prunes old snapshots beyond the keep limit", () => {
  const { dir, dbPath } = makeFixture();
  const previous = process.env.OPENCODE_UNLIMITED_BACKUP_KEEP;
  process.env.OPENCODE_UNLIMITED_BACKUP_KEEP = "2";
  try {
    let last = null;
    for (let i = 0; i < 4; i += 1) last = backupDatabase(dbPath, "clear");
    const backups = fs.readdirSync(dir).filter((name) => name.startsWith("opencode.db.before-clear-") && name.endsWith(".bak"));
    assert.equal(backups.length, 2, backups.join(", "));
    assert.ok(fs.existsSync(last), String(last));
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_UNLIMITED_BACKUP_KEEP;
    else process.env.OPENCODE_UNLIMITED_BACKUP_KEEP = previous;
  }
});

test("db-tools CLI clear writes a backup snapshot next to the db", () => {
  const { dir, dbPath } = makeFixture();
  const out = execFileSync(process.execPath, [path.join(root, "lib", "db-tools.js"), "clear", dbPath], {
    encoding: "utf8",
  });
  assert.match(out, /backup: .+\.bak/);
  const backup = fs.readdirSync(dir).find((name) => name.startsWith("opencode.db.before-clear-"));
  assert.ok(backup, fs.readdirSync(dir).join(", "));

  const db = openDb(dbPath);
  try {
    const stuck = db.prepare("SELECT data FROM session_message WHERE id = 'msg_1'").get();
    assert.ok(!String(stuck.data).includes("provider.free-limit"), stuck.data);
  } finally {
    db.close();
  }
});
