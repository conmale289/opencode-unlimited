const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Env before require: health state path resolves at load time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-health-"));
process.env.XDG_CONFIG_HOME = path.join(tmp, "config");

const health = require(path.join(__dirname, "..", "lib", "proxy-health.js"));

const A = "http://203.0.113.10:8080";
const B = "http://203.0.113.11:8080";
const C = "http://203.0.113.12:8080";
const D = "http://203.0.113.13:8080";

test("untried entries are not counted as usable", () => {
  const shown = health.show([A, B, C]);
  assert.equal(shown.total, 3);
  assert.equal(shown.usable, 0);
  assert.equal(shown.untried, 3);
  assert.equal(shown.held, 0);
});

test("a proven-alive proxy counts as usable and ranks first", () => {
  health.record({ url: A, ok: true, ms: 120 });
  const ranked = health.rank([A, B, C]);
  assert.equal(ranked.usable, 1);
  assert.equal(ranked.untried, 2);
  assert.equal(ranked.proxies[0], A);
});

test("repeated failures quarantine the entry out of usable", () => {
  const shownBefore = health.show([B]);
  assert.equal(shownBefore.untried, 1);
  for (let i = 0; i < 6; i += 1) health.record({ url: B, ok: false, ms: 6000, reason: "timeout" });
  health.record({ url: D, ok: false, ms: 6000, reason: "timeout" }); // one fail, below quarantine (limit 2)
  const shown = health.show([A, B, C, D]);
  assert.equal(shown.usable, 1); // only A
  assert.equal(shown.held, 1); // B quarantined
  assert.equal(shown.untried, 1); // C still never tried
  assert.equal(shown.failed, 1); // D tried once, not yet quarantined
  assert.equal(shown.usable + shown.untried + shown.failed + shown.held, shown.total);
  const rowB = shown.rows.find((row) => row.url === B);
  assert.equal(rowB.quarantined, true);
});
