# OpenCode-Unlimited

**English** | [Tiếng Việt](README.vi.md)

A command-line tool for dealing with OpenCode's daily free-message limit: shows today's quota state, catches the exact moment a limit lands in the log, clears the stale limit banner, and moves you onto a fresh network exit when needed. Runs on Windows 10/11, macOS, and Linux.

> ⚠️ **Warning:** Circumventing quotas may violate the provider's terms of service. The risk of IP/account restrictions is yours. This tool grants no extra access — the limit is still enforced by OpenCode's servers.

## Install

**Requirements:** OpenCode already installed; Node.js ≥ 22.5 (for the SQLite/proxy-bridge features — many commands still work without it, you only lose DB rotation).

```bash
git clone https://github.com/conmale289/opencode-unlimited.git
cd opencode-unlimited
```

**macOS / Linux:**

```bash
./install.sh
```

**Windows** (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Open a new terminal afterwards so `opencode-unlimited` is on PATH. No admin rights needed, nothing is written to the registry. On macOS/Linux the installer copies a self-contained tree to `~/.local/share/opencode-unlimited` (override with `OPENCODE_UNLIMITED_HOME`) and symlinks it into `~/.local/bin`, so deleting this repo afterwards does not break the command.

## Quick start

**Windows — full automatic mode:**

```powershell
opencode-unlimited on
```

This enables the virtual identity, a verified route, the plugin, a background watcher, and logon autostart. Run the commands below as needed.

**macOS / Linux:**

```bash
opencode-unlimited on     # enable the shield plugin
opencode-unlimited watch -follow -auto   # leave in a terminal/tmux: rotates when a limit lands
```

**Manual:**

```powershell
opencode-unlimited usage                              # what's left today, when it resets (UTC)
# change the network path: VPN / hotspot / reconnect your router / proxy pool
opencode-unlimited reset "C:\Users\you\projects\my-app"
```

## Hit the message limit? Do this

1. **Close OpenCode** (the desktop app, the TUI, and `opencode serve` if running) — anything still open keeps the old connection warm.
2. **Move your egress IP to a different block** (see below) if the current block is recorded as `SPENT`. Check with `opencode-unlimited usage`.
3. **Run reset** with the project path:

   ```bash
   opencode-unlimited reset "/path/to/project"
   ```

   This rotates the local identity, removes stored limit errors, re-IDs the sessions in that folder without touching message content, moves to the next proxy in the pool if you have one, and prints the egress IP before and after so you can see whether it really moved.

4. **Open OpenCode again.** The banner is gone and you are on the new block.

Before every write to `opencode.db`, the tool saves a snapshot next to the database (`opencode.db.before-<action>-<timestamp>.bak`), keeping the newest 5 per database (override with `OPENCODE_UNLIMITED_BACKUP_KEEP`, `0` disables pruning). To restore: close OpenCode and copy the `.bak` file back over it.

## How the quota actually works

The free budget is counted **per egress IP block, per UTC day**:

| Address type | Quota block | Resets at |
|---|---|---|
| IPv4 | one address — `/32` | 00:00 UTC |
| IPv6 | one prefix — `/64` | 00:00 UTC |

The limit is **not** per project, session, model, device, or machine ID. Rotating `x-opencode-project` or the session ID alone refills nothing — the refusal is about the address you leave from. `Retry-After` always lands on the next UTC midnight.

The two real levers:

1. **Leave from a different address block** — VPN, hotspot, reconnecting your router, or a `proxy pool`.
2. **Switch the session to a provider that does not go through this gateway** — the `model` command (Windows).

One more thing that causes confusion: the direct API (`opencode.ai` inference) has its own quota bucket, separate from the in-app quota. A direct probe returning `429 RAW` proves nothing about the app, and vice versa. Only `usage -live` / `test -live` (sending one real message through the app) measures the app quota.

### Watching automatically with `watch`

`watch` reads OpenCode's own log, so it costs zero messages. It only treats a line as a real limit when the line starts with `level=ERROR` — the log also records command text, and a naive text match would fire on any command that mentions the phrase.

```bash
opencode-unlimited watch                 # read the log once, spend nothing
opencode-unlimited watch -follow         # keep tailing it
opencode-unlimited watch -follow -auto   # rotate the moment a limit lands in the log
opencode-unlimited watch -reset          # rescan the recent backlog (POSIX; Windows: -all)
```

On Windows, `opencode-unlimited on` starts exactly this watcher in the background and adds the logon task, so you do not have to keep a terminal open. On macOS/Linux, `watch -install` registers a launchd (macOS) or systemd user (Linux) service that runs `watch -follow -auto`; `watch -uninstall` removes it. Run only one live watcher at a time: the background daemon/service and a manual `watch -follow` share a single log offset, so the manual one refuses to start while the background one is alive (one-time rescans with `-all`/`-reset` are still allowed). If the daemon did not rotate on an event you expected, read its log (`unlimited-watch.log` on Windows) — the rotation gate allows 5 moves per 30 minutes.

## Commands

### Available on every platform

| Command | What it does |
|---|---|
| `opencode-unlimited status` | identity, plugin, network, and today's egress-block ledger |
| `opencode-unlimited usage` | Current block state + reset countdown; `-live` sends 1 real message through the app |
| `opencode-unlimited watch [-follow] [-auto]` | Read/tail the log for a limit line; `-auto` rotates |
| `opencode-unlimited reset [path]` | Rotate identity, clear stored limit errors, re-ID the folder's sessions, next proxy |
| `opencode-unlimited test [-direct] [-live]` | Ledger check (no message spent); `-direct` probes the direct API; `-live` measures the app itself |
| `opencode-unlimited id` | Rotate the project ID (pass a folder to target a project) |
| `opencode-unlimited on` / `off` | Enable/disable the shield plugin (Windows: also watcher + autostart) |
| `opencode-unlimited plugin install\|off\|verify\|status` | Install/remove/check the plugin in the OpenCode config |
| `opencode-unlimited proxy set <url>` | Route OpenCode through `socks5://…` or `http://…` |
| `opencode-unlimited proxy off` | Drop the proxy, go direct |
| `opencode-unlimited warp on\|off\|rotate` | Cloudflare WARP path (optional) |
| `opencode-unlimited run <args...>` | Run OpenCode, recording free-limit hits |
| `opencode-unlimited identity [rotate\|restore]` | Show/rotate the virtual device identity; `restore` deletes the virtual state |
| `opencode-unlimited block [ip]` | Egress blocks seen today / check one address |
| `opencode-unlimited hunt [-Country XX] [-Tries N] [-NoProbe]` | Rotate pool proxies until the app probe says the route is open |
| `opencode-unlimited token [save\|restore\|drop]` | Snapshot `auth.json` locally and put it back later |
| `opencode-unlimited sessions [path]` | List a folder's sessions and their IDs |
| `opencode-unlimited model [spec] [path]` | List models, or switch a folder to `provider/model[#variant]` (`-Force` to skip credential checks) |
| `opencode-unlimited reid <id\|path> [-Dry]` | Give sessions fresh IDs, keeping every message |
| `opencode-unlimited clear [path]` | Remove stored free-limit errors from that folder's history |
| `opencode-unlimited verify [-fix]` | Check sessions decode, no stuck state |
| `opencode-unlimited version` | Tool version (from `VERSION`) + detected OpenCode version |
| `opencode-unlimited proxy pool [add\|fetch\|refresh\|clear]` | Manage the rotation pool |
| `opencode-unlimited proxy next\|stats\|test\|healthreset` | Step the pool, rank it, probe it, reset proxy health |
| `opencode-unlimited doctor` | Check node, service, plugin, identity |
| `opencode-unlimited install` / `uninstall` | Install / remove plugin, slash commands, and local state |

### Remaining Windows differences

The command surface is now the same on both CLIs. What is still Windows-specific:

| Command | What it does |
|---|---|
| `opencode-unlimited on -KeepId -NoProbe` | Full automatic mode, but keep identity and skip the probe message |
| `opencode-unlimited on` (background watcher) | On Windows `on` also starts the logon watcher task; on POSIX use `watch -install` for a launchd/systemd user service |

### Slash commands in OpenCode

After installing, type in the OpenCode chat box (Windows installs the full set; POSIX installs `status`, `test`, `usage`, `watch`, `reset`, `id`):

```
opencode-unlimited
opencode-unlimited:reset C:\Users\you\projects\my-app
opencode-unlimited:usage
opencode-unlimited:watch -follow -auto
```

## Proxy pool

Changing IP manually still works fine. If you already have a few proxies and want `reset` to cycle through them:

```powershell
opencode-unlimited proxy pool add socks5://127.0.0.1:1080
opencode-unlimited proxy pool add http://user:pass@10.0.0.1:3128
opencode-unlimited proxy pool refresh   # pull free-proxy lists from the default sources
opencode-unlimited proxy stats          # health table: ok / slow / failed / quarantined
```

Each proxy carries its own health record: latency, consecutive failures, and a growing quarantine (5 minutes, doubling up to 6 hours) after each failure. Dead proxies sink to the bottom on their own; `proxy test` re-probes the whole pool when you want that.

The local bridge listens on `127.0.0.1:8899` with no authentication — keep it on your own machine, do not repoint `--listen` off loopback. Privacy note: with a plain HTTP proxy (not CONNECT/TLS), the proxy sees full headers including `Authorization`. Traffic to the gateway goes through CONNECT, so TLS payloads stay end-to-end protected, but metadata (destination, timing, volume) is still visible.

## What `reset` rotates — and what it never touches

1. **Virtual device ID** — stored in `~/.config/opencode/unlimited-identity.json`. It never writes `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`; `identity restore` only deletes the virtual state file, your real machine GUID stays intact.
2. **Stored limit errors** — removes the `provider.free-limit` rows a failed prompt left in your history and flips the session outcome back to succeeded. No message rows are deleted.
3. **Session IDs** — one transaction per session: every message/part row is repointed, the event counter moves with the new ID so the app keeps numbering above the messages it kept, row counts are compared before/after, and mismatch rolls back.
4. **Egress path** — the next proxy in the pool if you have one. With `-Hunt`, it keeps rotating until a probe answers instead of trusting the next proxy blindly.
5. **Egress block** — measures the address you are leaving from, records it in the local ledger with its country, and compares by `/32`/`/64` block rather than string: two IPv6 addresses in the same `/64` are the same bucket.
6. **Verify** — `verify -fix` repairs invalid idle flags and duplicate project folders.

Restarting the background service does not touch sessions. `clear` never deletes sessions or messages. Re-IDing is not "refilling quota" — it gives a session a clean new identity while keeping its content.

## Troubleshooting

**`usage` says the block is spent but a prompt still goes through.**
Remaining budget is not linear. A long session replays its whole history, so one heavy chat can burn dozens of calls per visible turn, while a fresh session may still get through.

**The banner is still there after `clear`.**
Restart the app so sessions reload from disk.

**`reset` says `same egress block`.**
Your VPN/hotspot/router handed out an address in the same block — for IPv6, the same `/64`. Same block, same bucket. Change connection and run it again, or wait for 00:00 UTC.

**`watch` finds nothing.**
It starts at the end of the log on the first run, so it only sees what happens next. Pass `-reset` (POSIX) / `-all` (Windows) to rescan the recent backlog, and make sure OpenCode has written a log at least once.

**`watch -auto` rotated but the prompt still fails.**
The watcher changed the route and verified it with a probe. If the chat stayed open through the rotation, it holds the old connection; send the prompt again or restart the app.

**Get my real machine ID back.**
Nothing was changed. `opencode-unlimited identity restore` (Windows) deletes the virtual state; your machine GUID is exactly where it was.

**`reset` says `same egress block` even though the IP changed completely.**
Comparison is by `/32`/`/64` block — different IPs can still be the same bucket, especially IPv6 addresses sharing a `/64`.

## Development

```bash
node --check bin/opencode-unlimited lib/*.js plugins/*.js
node --test tests/
./bin/opencode-unlimited help
```

Tests use throwaway SQLite fixture databases for `db-tools`/`session-reid` plus quick tests for egress/log-watch/status; CI runs them on Windows and POSIX. Note: tests need Node ≥ 22.5 because of `node:sqlite`.

## Repository layout

```
bin/opencode-unlimited.ps1   PowerShell CLI (Windows, the most complete)
bin/opencode-unlimited       Node.js CLI (macOS/Linux) + .cmd launcher for Windows
lib/oc-info.js               OpenCode schema/version/DB detection, DB snapshots
lib/db-tools.js              Stored limit-error cleanup, history verify/repair
lib/session-reid.js          Session/message ID rewrite with row-count checks
lib/model-switch.js          Per-session model/provider switching (Windows)
lib/log-watch.js             Log scanning for limit lines
lib/egress.js                Per-UTC-day ledger of egress blocks
lib/proxy-health.js          Proxy health records / quarantine
lib/proxy-bridge.js          Local HTTP(S)/SOCKS5 bridge
lib/identity.js              Virtual device identity (Windows)
plugins/unlimited-shield.js  OpenCode plugin: stamps project ID + session affinity
tests/                       Node fixture tests
```

## Disclaimer

For learning and research purposes only. Not affiliated with, endorsed by, or supported by OpenCode or any of their partners; all trademarks belong to their respective owners.

- This tool unlocks no entitlement. The free limit is enforced by OpenCode's servers and stays in force.
- It changes no machine ID, registry entry, or system identifier. The identity it rotates is this tool's own local file.
- Use may violate the provider's terms of service. That is your responsibility, including any consequences such as account restrictions.
- Provided "as is", without warranty, and with no liability for damage, data loss, or actions taken on accounts. Use at your own risk.
- Rights holder who wants this removed? Open an issue, it will be handled immediately, no argument.
