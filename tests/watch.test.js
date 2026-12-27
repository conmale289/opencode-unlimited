const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const bin = path.join(root, "bin", "opencode-unlimited");

function makeWorld(lines, extraEnv = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-watch-"));
  const configHome = path.join(tmp, "config");
  const dataHome = path.join(tmp, "data");
  const logDir = path.join(dataHome, "opencode", "log");
  const configDir = path.join(configHome, "opencode");
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  const logFile = path.join(logDir, "opencode.log");
  fs.writeFileSync(logFile, lines.join("\n") + "\n");
  // Stale state from a previous watch run: next scan reads from offset 0,
  // exactly like reopening watch days later.
  fs.writeFileSync(path.join(configDir, "unlimited-watch.json"), JSON.stringify({ file: logFile, offset: 0 }));
  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: configHome,
    XDG_DATA_HOME: dataHome,
    PATH: "",
    ...extraEnv,
  };
  const run = (...args) => execFileSync(process.execPath, [bin, ...args], { encoding: "utf8", env, timeout: 30000 });
  return { tmp, configDir, run };
}

function lineAt(ms, message) {
  return `timestamp=${new Date(ms).toISOString()} level=ERROR run=abc123 message="${message}"`;
}

test("watch -auto does not rotate on backlog events from days ago", () => {
  const threeDaysAgo = Date.now() - 3 * 24 * 3600 * 1000;
  const world = makeWorld([
    lineAt(threeDaysAgo, "Failed to drain Session: Free usage limit reached"),
    lineAt(threeDaysAgo + 60000, "Free usage limit reached"),
  ]);
  const out = world.run("watch", "-auto");
  assert.match(out, /LIMIT/);
  assert.ok(!out.includes("rotating project identity"), out);
  assert.ok(!fs.existsSync(path.join(world.configDir, "identity.json")), "identity must not rotate for stale backlog");
});

test("watch -follow refuses to compete with a running background service", { skip: process.platform === "win32" }, () => {
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-stubbin-"));
  const tool = process.platform === "darwin" ? "launchctl" : "systemctl";
  fs.writeFileSync(path.join(stubDir, tool), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const world = makeWorld([lineAt(Date.now() - 1000, "Free usage limit reached")], { PATH: stubDir });
  const out = world.run("watch", "-follow", "-auto");
  assert.match(out, /already running and owns the shared log offset/);
  assert.ok(!fs.existsSync(path.join(world.configDir, "identity.json")), "refused watcher must not rotate");
});

test("watch -auto rotates on a fresh limit event", () => {
  const world = makeWorld([lineAt(Date.now() - 5000, "Free usage limit reached")]);
  const out = world.run("watch", "-auto");
  assert.match(out, /rotating project identity/);
  assert.ok(fs.existsSync(path.join(world.configDir, "identity.json")), "identity should rotate for a fresh event");
});
