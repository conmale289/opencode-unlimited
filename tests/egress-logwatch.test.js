const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Env must be set before requiring the lib modules: they resolve their
// state/log paths from XDG dirs at load time (via oc-info helpers).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-env-"));
process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
process.env.XDG_DATA_HOME = path.join(tmp, "data");
const logDir = path.join(tmp, "data", "opencode", "log");
fs.mkdirSync(logDir, { recursive: true });

const root = path.join(__dirname, "..");
const egress = require(path.join(root, "lib", "egress.js"));
const logWatch = require(path.join(root, "lib", "log-watch.js"));
const identity = require(path.join(root, "lib", "identity.js"));

test("config state resolves under XDG_CONFIG_HOME, logs under XDG_DATA_HOME", () => {
  assert.equal(egress.STATE_FILE, path.join(tmp, "config", "opencode", "unlimited-egress.json"));
  assert.equal(logWatch.STATE_FILE, path.join(tmp, "config", "opencode", "unlimited-watch.json"));
  assert.equal(logWatch.LOG_DIR, logDir);
  assert.equal(identity.STATE_FILE, path.join(tmp, "config", "opencode", "unlimited-identity.json"));
});

test("egress block keys group IPv4 by exact address and IPv6 by /64", () => {
  assert.equal(egress.blockKey("203.0.113.7"), "203.0.113.7/32");
  assert.equal(egress.sameBlock("203.0.113.7", "203.0.113.7"), true);
  assert.equal(egress.sameBlock("203.0.113.7", "203.0.113.99"), false);
  assert.equal(egress.blockKey("2402:800:61b3:e676:1c88::1"), "2402:800:61b3:e676::/64");
  assert.equal(egress.sameBlock("2402:800:61b3:e676::1", "2402:800:61b3:e676:ffff::9"), true);
  assert.equal(egress.sameBlock("2402:800:61b3:e676::1", "2402:800:61b3:e677::1"), false);
});

test("a 429 record marks the block spent for today", () => {
  const recorded = egress.record({ ip: "203.0.113.7", status: 429, country: "XX" });
  assert.equal(recorded.key, "203.0.113.7/32");
  assert.equal(recorded.entry.spent, true);
  assert.equal(egress.check({ ip: "203.0.113.7" }).spent, true);
  assert.equal(egress.check({ ip: "203.0.113.99" }).spent, false);
  assert.equal(egress.check({ ip: "198.51.100.5" }).spent, false);
  const shown = egress.show();
  assert.ok(shown.spent >= 1, JSON.stringify(shown));
  assert.ok(shown.secondsToReset > 0);
});

test("identity rotate mints a device id and writes no shim file", () => {
  const rotated = identity.rotate();
  assert.ok(rotated.deviceId);
  assert.equal(rotated.shimFile, "");
  assert.equal(fs.existsSync(identity.SHIM_GUID_FILE), false);
  const shown = identity.show();
  assert.equal(shown.exists, true);
  assert.equal(shown.shimFile, "");
  assert.equal(identity.fingerprint(rotated.deviceId).length, 16);
  const restored = identity.restore();
  assert.equal(restored.restored, true);
  assert.equal(identity.show().exists, false);
});

test("log-watch scan classifies a limit line once, then stays quiet", () => {
  const file = path.join(logDir, "opencode.log");
  fs.writeFileSync(
    file,
    'timestamp=2026-01-01T00:00:00.000Z level=ERROR run=abc123 message="Free usage limit reached"\n' +
      'timestamp=2026-01-01T00:00:01.000Z level=INFO run=abc123 message="all good"\n'
  );
  const first = logWatch.scan({ file, reset: true });
  assert.equal(first.error, undefined);
  assert.equal(first.counts.rotate, 1);
  assert.equal(first.events[0].kind, "rotate");

  const second = logWatch.scan({ file });
  assert.equal(second.counts.rotate, 0);
  assert.equal(second.events.length, 0);
});
