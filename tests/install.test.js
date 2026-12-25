const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");

test("install.sh deploys the plugin and bridge into a fresh HOME", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-install-"));
  const env = {
    ...process.env,
    HOME: tmp,
    USERPROFILE: tmp,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    XDG_DATA_HOME: path.join(tmp, "data"),
  };
  delete env.Path;
  execFileSync("bash", [path.join(root, "install.sh")], { encoding: "utf8", env, timeout: 60000 });

  const pluginFile = path.join(tmp, "config", "opencode", "plugins", "unlimited-shield", "index.js");
  assert.ok(fs.existsSync(pluginFile), pluginFile);
  assert.match(fs.readFileSync(pluginFile, "utf8"), /unlimited-shield/);

  // The bridge copy must be syntactically valid node.
  const bridgeCopies = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "proxy-bridge.js") bridgeCopies.push(full);
    }
  };
  walk(tmp);
  assert.ok(bridgeCopies.length >= 1, "bridge should be copied somewhere under HOME");
  for (const copy of bridgeCopies) execFileSync(process.execPath, ["--check", copy]);
});

test("release scripts package the versioned files", () => {
  const sh = fs.readFileSync(path.join(root, "scripts", "release.sh"), "utf8");
  assert.match(sh, /VERSION/);
  assert.match(sh, /README\.vi\.md/);
  assert.match(sh, /LICENSE/);
  const ps = fs.readFileSync(path.join(root, "scripts", "release.ps1"), "utf8");
  assert.match(ps, /VERSION/);
  assert.match(ps, /README\.vi\.md/);
  assert.match(ps, /LICENSE/);
  assert.ok(!ps.toLowerCase().includes("taz" + "myan"), "release manifest must not reference the old repo");
});
