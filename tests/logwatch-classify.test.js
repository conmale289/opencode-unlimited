const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Env before require: scan state resolves paths at load time.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-logwatch-"));
process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
process.env.XDG_DATA_HOME = path.join(tmp, "data");
fs.mkdirSync(path.join(tmp, "data", "opencode", "log"), { recursive: true });

const logWatch = require(path.join(__dirname, "..", "lib", "log-watch.js"));

function scanLines(lines) {
  const file = path.join(tmp, "data", "opencode", "log", "opencode.log");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return logWatch.scan({ file, reset: true });
}

const GO_MSG =
  "Failed to drain Session\" cause=\"AI.Error: Free usage limit reached. This workspace has OpenCode Go: switch to an OpenCode Go model to keep going (in OpenCode, /connect → OpenCode Go, then /models). Details: https://opencode.ai/console/wrk_01KW2A4K14QDD19YMST60MFHAV/go";

test("Go-workspace free-limit wording is classified rotate at ERROR", () => {
  const line = `timestamp=2026-12-27T10:00:00.000Z level=ERROR run=abc123 message="${GO_MSG}`;
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 1, JSON.stringify(result.events));
  assert.equal(result.events[0].kind, "rotate");
});

test("the same refusal written at WARN is still caught", () => {
  const line = `timestamp=2026-12-27T10:00:00.000Z level=WARN run=abc123 message="${GO_MSG}`;
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 1, JSON.stringify(result.events));
});

test("ordinary WARN noise stays noop", () => {
  const line =
    'timestamp=2026-12-27T10:00:00.000Z level=WARN run=abc123 message="failed to load shared value" key="opencode-console" cause="Transport error"';
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 0);
  assert.equal(result.events.length, 0);
});

test("'model not available in your country' is a rotate (route unsuitable)", () => {
  const line =
    'timestamp=2026-12-27T10:00:00.000Z level=ERROR run=abc123 message="Failed to drain Session" cause="AI.Error: This model is not available in your country"';
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 1, JSON.stringify(result.events));
});

test("'OpenCode Go is active' alone is a rotate, even at WARN", () => {
  const line =
    'timestamp=2026-12-27T10:00:00.000Z level=WARN run=abc123 message="OpenCode Go is active. Switch to an OpenCode Go model with ctrl+x m to continue."';
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 1, JSON.stringify(result.events));
});

test("insufficient Zen balance is not a free-limit rotate", () => {
  const line =
    'timestamp=2026-12-27T10:00:00.000Z level=ERROR run=abc123 message="Failed to drain Session" cause="AI.Error: Insufficient balance. This request is pay-as-you-go"';
  const result = scanLines([line]);
  assert.equal(result.counts.rotate, 0);
});
