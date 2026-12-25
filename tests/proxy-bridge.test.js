const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.join(__dirname, "..");
const bridgePath = path.join(root, "lib", "proxy-bridge.js");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function waitForPort(port, timeoutMs = 5000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) reject(new Error("bridge did not start"));
        else setTimeout(attempt, 50);
      });
    };
    attempt();
  });
}

// Minimal SOCKS5 server good enough to stand in as the bridge's upstream:
// greeting -> no auth, CONNECT (domain or IPv4) -> dial + relay.
function startFakeSocksUpstream() {
  const server = net.createServer((socket) => {
    socket.on("error", () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let stage = "greeting";
    let upstream = null;
    socket.on("data", (chunk) => {
      if (upstream) return; // relay takes over below via pipe
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === "greeting") {
        if (buffer.length < 2) return;
        const nmethods = buffer[1];
        if (buffer.length < 2 + nmethods) return;
        buffer = buffer.subarray(2 + nmethods);
        stage = "request";
        socket.write(Buffer.from([0x05, 0x00]));
        return;
      }
      if (stage === "request") {
        if (buffer.length < 4) return;
        const atyp = buffer[3];
        let host;
        let offset;
        if (atyp === 0x03) {
          const len = buffer[4];
          if (buffer.length < 5 + len + 2) return;
          host = buffer.subarray(5, 5 + len).toString("utf8");
          offset = 5 + len;
        } else if (atyp === 0x01) {
          if (buffer.length < 10) return;
          host = [...buffer.subarray(4, 8)].join(".");
          offset = 8;
        } else {
          socket.destroy();
          return;
        }
        const port = buffer.readUInt16BE(offset);
        stage = "relay";
        upstream = net.connect(port, host);
        upstream.on("error", () => socket.destroy());
        upstream.once("connect", () => {
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          const rest = buffer.subarray(offset + 2);
          buffer = Buffer.alloc(0);
          if (rest.length) upstream.write(rest);
          socket.pipe(upstream);
          upstream.pipe(socket);
        });
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function startWorld(t) {
  const echo = net.createServer((socket) => {
    socket.on("data", (chunk) => socket.write("echo:" + chunk.toString()));
  });
  await new Promise((resolve) => echo.listen(0, "127.0.0.1", resolve));
  const echoPort = echo.address().port;

  let seenPath = "";
  const origin = http.createServer((req, res) => {
    seenPath = req.url;
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("BODY " + req.url);
  });
  await new Promise((resolve) => origin.listen(0, "127.0.0.1", resolve));
  const originPort = origin.address().port;

  const socks = await startFakeSocksUpstream();
  const bridgePort = await freePort();
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oc-bridge-")), "bridge.log");
  const child = spawn(
    process.execPath,
    [bridgePath, "--listen", `127.0.0.1:${bridgePort}`, "--upstream", `socks5://127.0.0.1:${socks.port}`, "--log", logFile],
    { stdio: "ignore" }
  );
  t.after(() => {
    child.kill("SIGTERM");
    echo.close();
    origin.close();
    socks.server.close();
  });
  await waitForPort(bridgePort);
  return { echoPort, originPort, bridgePort, logFile, getSeenPath: () => seenPath };
}

function collectUntil(socket, needle, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let data = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`timed out waiting for ${JSON.stringify(needle)}; got ${JSON.stringify(data.toString("latin1"))}`));
    }, timeoutMs);
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.includes(Buffer.from(needle, "latin1"))) {
        clearTimeout(timer);
        resolve(data);
      }
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

test("HTTP CONNECT tunnels through the socks5 upstream to the echo server", async (t) => {
  const world = await startWorld(t);
  const socket = net.connect(world.bridgePort, "127.0.0.1");
  t.after(() => socket.destroy());
  const established = collectUntil(socket, "200");
  socket.write(`CONNECT 127.0.0.1:${world.echoPort} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
  await established;
  const echoed = collectUntil(socket, "echo:hello-bridge");
  socket.write("hello-bridge");
  await echoed;
});

test("absolute-form HTTP GET is forwarded with the path rewritten", async (t) => {
  const world = await startWorld(t);
  const socket = net.connect(world.bridgePort, "127.0.0.1");
  t.after(() => socket.destroy());
  const body = collectUntil(socket, "BODY /some/path?q=1");
  socket.write(`GET http://127.0.0.1:${world.originPort}/some/path?q=1 HTTP/1.1\r\nHost: 127.0.0.1:${world.originPort}\r\nConnection: close\r\n\r\n`);
  await body;
  assert.equal(world.getSeenPath(), "/some/path?q=1");
});

test("non-loopback listen logs an unauthenticated-proxy warning", async (t) => {
  const socks = await startFakeSocksUpstream();
  t.after(() => socks.server.close());
  const port = await freePort();
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oc-bridge-")), "bridge.log");
  const child = spawn(
    process.execPath,
    [bridgePath, "--listen", `0.0.0.0:${port}`, "--upstream", `socks5://127.0.0.1:${socks.port}`, "--log", logFile],
    { stdio: "ignore" }
  );
  t.after(() => child.kill("SIGTERM"));
  await waitForPort(port);
  const deadline = Date.now() + 3000;
  let text = "";
  while (Date.now() < deadline) {
    try {
      text = fs.readFileSync(logFile, "utf8");
    } catch {}
    if (text.includes("WARNING")) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(text, /WARNING listening on non-loopback 0\.0\.0\.0/);
  assert.match(text, /no authentication/);
});

test("bridge front-end is HTTP-only: a SOCKS5 greeting from a client gets no reply", async (t) => {
  const world = await startWorld(t);
  const socket = net.connect(world.bridgePort, "127.0.0.1");
  t.after(() => socket.destroy());
  let received = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    received = Buffer.concat([received, chunk]);
  });
  socket.write(Buffer.from([0x05, 0x01, 0x00]));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(received.length, 0);
});
