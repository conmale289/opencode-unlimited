const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// Regression: `status` used to run a direct-api quota probe and print
// "RAW 429 - direct API refused; this does not measure the app quota".
// The direct api has its own quota, so that line only misled. Status now
// reports the egress ledger (like the PowerShell CLI) and never probes.
test("status reports the egress ledger and never the direct api", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-status-"));
  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    XDG_DATA_HOME: path.join(tmp, "data"),
    PATH: "",
  };
  const bin = path.join(__dirname, "..", "bin", "opencode-unlimited");
  const out = execFileSync(process.execPath, [bin, "status"], { encoding: "utf8", env, timeout: 30000 });
  assert.match(out, /egress ledger/);
  assert.match(out, /blocks seen 0/);
  assert.match(out, /details\s*: opencode-unlimited usage/);
  assert.ok(!out.includes("RAW"), out);
  assert.ok(!out.includes("direct api"), out);
});

test("test defaults to the ledger and only probes the direct api on -direct", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-test-"));
  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    XDG_DATA_HOME: path.join(tmp, "data"),
    PATH: "",
  };
  const bin = path.join(__dirname, "..", "bin", "opencode-unlimited");
  const out = execFileSync(process.execPath, [bin, "test"], { encoding: "utf8", env, timeout: 30000 });
  assert.match(out, /free tier check \(ledger, no message spent\)/);
  assert.ok(!out.includes("RAW"), out);
});

test("usage does not probe or record from the direct api", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-unlimited-usage-"));
  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    XDG_DATA_HOME: path.join(tmp, "data"),
    PATH: "",
  };
  const bin = path.join(__dirname, "..", "bin", "opencode-unlimited");
  const out = execFileSync(process.execPath, [bin, "usage"], { encoding: "utf8", env, timeout: 30000 });
  assert.match(out, /==> usage/);
  assert.match(out, /deep check : opencode-unlimited usage -live/);
  assert.ok(!out.includes("RAW"), out);
  const ledgerFile = path.join(tmp, "config", "opencode", "unlimited-egress.json");
  assert.equal(fs.existsSync(ledgerFile), false, "usage must not write a ledger record");
});
