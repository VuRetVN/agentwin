# agentwin

[![CI](https://github.com/VuRetVN/agentwin/actions/workflows/ci.yml/badge.svg)](https://github.com/VuRetVN/agentwin/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/agentwin.svg)](https://www.npmjs.com/package/agentwin)
[![npm downloads](https://img.shields.io/npm/dm/agentwin.svg)](https://www.npmjs.com/package/agentwin)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg)](package.json)

**`flutter doctor` for AI coding agents on Windows.**

Diagnose, safely auto-fix (with timestamped backups & restore), benchmark MCP server context token tax, and sanitize cross-shell commands for **OpenAI Codex CLI**, **Claude Code**, **Claude Desktop**, **Gemini CLI / Antigravity**, **Cursor**, **Windsurf**, and **VS Code Copilot** — in one zero-dependency command.

<p align="center">
  <img src="assets/demo.svg" alt="agentwin doctor and mcp-bench terminal demo" width="860" />
</p>

---

## Why `agentwin`?

Most AI coding CLI tools and MCP ecosystems are developed macOS/Linux-first. On Windows, developers burn hours and thousands of wasted tokens hitting the same silent environment traps:

- **Bare `npx` MCP `ENOENT` failures** — `child_process.spawn("npx")` fails on Windows unless wrapped with `cmd /c` across JSON configs and `~/.codex/config.toml`.
- **WSL vs. Git Bash hook collisions** — `C:\Windows\System32\bash.exe` shadows Git Bash or `CLAUDE_CODE_GIT_BASH_PATH` is unset, crashing POSIX hooks silently.
- **PowerShell 5.1 & path mangling** — LLMs routinely emit `&&`, `||`, `2>/dev/null`, and mixed `C:\mnt\c\...` paths that fail and trigger expensive self-correction loops.
- **Invisible MCP context tax** — connected MCP servers can dump 10,000–30,000+ tokens of JSON schemas into every session before you type a single prompt.

---

## Quick Start

Run directly with `npx` (Node.js >= 20, zero runtime dependencies):

```powershell
# 1. Read-only environment & agent config audit (16 checks)
npx agentwin doctor

# 2. Preview safe auto-fixes without modifying anything
npx agentwin fix --dry-run

# 3. Apply fixes (automatically saves timestamped backup first)
npx agentwin fix --apply

# 4. Measure real MCP server cold-start latency & context token tax
npx agentwin mcp-bench

# 5. Test cross-shell path & PowerShell 5.1 command sanitization
npx agentwin shim test "cat /mnt/c/Users/dev/app.ts 2>/dev/null && echo ok"
```

Or install globally:

```powershell
npm install -g agentwin
agentwin doctor
```

---

## Example Output

### `agentwin doctor`

```text
╭────────────────────────────────────────────────────────╮
│ agentwin doctor v0.1.0                                 │
├────────────────────────────────────────────────────────┤
│ OS: win32 (10.0.26200)                                 │
│ Workspace: C:\Users\dev\my-project                     │
│ Configs discovered: 5 (4 MCP servers)                  │
│ Health Score: [██████████████░░░░░░░░] 67/100          │
│ Summary: 9 pass · 4 warn · 1 fail · 1 info             │
╰────────────────────────────────────────────────────────╯

[WARN] shell.git-bash — Git Bash exists at C:\Program Files\Git\bin\bash.exe, but CLAUDE_CODE_GIT_BASH_PATH is unset
       Fix: Run `agentwin fix --apply` or set user env CLAUDE_CODE_GIT_BASH_PATH.
[WARN] shell.powershell — Only Windows PowerShell 5.1 found; PowerShell 7+ (pwsh) is not installed
       Fix: Install PowerShell 7 (`winget install --id Microsoft.PowerShell -e`) or enable `agentwin shim`.
[PASS] encoding.utf8 — Code page 65001 and PYTHONUTF8=1 active
[FAIL] mcp.npx-windows — 2 MCP server(s) invoke bare `npx` without `cmd /c` on Windows
       • codex (~/.codex/config.toml) -> filesystem: command="npx"
       • claude-code (.mcp.json) -> context7: command="npx"
       Fix: Run `agentwin fix --only mcp.npx-windows --apply`.
[WARN] config.plaintext-secrets — 1 hardcoded secret(s) detected (values always masked: sk-...a9c6)
```

### `agentwin mcp-bench`

Spawns each discovered stdio MCP server, runs a real JSON-RPC 2.0 `initialize` → `notifications/initialized` → `tools/list` handshake, measures startup latency and schema token overhead, and cleanly terminates the process tree:

```text
Server      Agent   Status  Cold-Start  Total  Tools  Est. Token Tax
──────────  ──────  ──────  ──────────  ─────  ─────  ──────────────────
node_repl   codex   ok      79ms        81ms   4      664
filesystem  claude  ok      312ms       325ms  14     3420 (WARN)
github      cursor  ok      485ms       510ms  42     12840 (HIGH TAX)

Total MCP context tax: 16924 est. tokens across 3/3 healthy server(s)
```

### `agentwin shim`

Pure Node.js `PreToolUse` command/path sanitizer (zero bash, zero `jq`, <30ms startup):

```text
Original:    cat /mnt/c/Users/dev/app.ts 2>/dev/null && echo ok
Sanitized:   cat C:\Users\dev\app.ts 2>$null; if ($?) { echo ok }
Changed:     yes
  • Converted WSL `/mnt/<drive>/...` path(s) to Windows `<DRIVE>:\...`
  • Replaced `/dev/null` redirection with `$null`
  • Rewrote `&&`/`||` chaining for PowerShell 5.1 compatibility
```

Wire it into Claude Code with automatic backup:

```powershell
agentwin shim install --agent claude --scope project --apply
```

---

## Supported Agents & Configuration Files

| Agent / Tool | Discovered Config Locations | Format |
| :--- | :--- | :--- |
| **OpenAI Codex CLI / Desktop** | `~/.codex/config.toml` | TOML (`[mcp_servers.*]`) |
| **Claude Code** | `~/.claude.json`, `~/.claude/settings.json`, `.mcp.json`, `.claude/settings.json` | JSON / JSONC |
| **Claude Desktop** | `%APPDATA%\Claude\claude_desktop_config.json` | JSON |
| **Gemini CLI / Antigravity** | `~/.gemini/settings.json`, `~/.gemini/antigravity/mcp_config.json` | JSON |
| **Cursor** | `~/.cursor/mcp.json`, `.cursor/mcp.json` | JSON |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` | JSON |
| **VS Code / Copilot** | `.vscode/mcp.json` | JSON (`servers`) |

---

## Diagnostic Checks (16)

Full technical reference and manual remediation steps: [docs/CHECKS.md](docs/CHECKS.md).

| Check ID | Category | Auto-Fix | What It Catches |
| :--- | :--- | :---: | :--- |
| `shell.git-bash` | Shell | Yes | Missing `CLAUDE_CODE_GIT_BASH_PATH` or WSL `System32\bash.exe` shadowing Git Bash |
| `shell.powershell` | Shell | — | PowerShell 5.1 without `pwsh` 7 (`&&`/`||` failures) |
| `encoding.utf8` | Encoding | Yes | Missing `PYTHONUTF8=1` or non-65001 console codepage |
| `fs.longpaths` | Filesystem | Yes | Windows `LongPathsEnabled` and `git config core.longpaths` |
| `git.autocrlf` | Git | — | `core.autocrlf=true` / unset causing CRLF patch mismatches |
| `git.symlinks` | Git | — | Windows Developer Mode & `core.symlinks` for `AGENTS.md`/`CLAUDE.md` symlinks |
| `git.ssl-schannel` | Git | Yes | Windows Git `http.sslBackend=schannel` (`SEC_E_UNTRUSTED_ROOT` behind VPN/proxies) |
| `mcp.npx-windows` | MCP | Yes | Bare `npx`/`npm`/`pnpm`/`yarn`/`uvx` commands missing `cmd /c` wrapper (JSON & Codex TOML) |
| `mcp.missing-binary` | MCP | — | MCP server executables missing from disk or `PATH`/`PATHEXT` |
| `mcp.unix-paths` | MCP | — | Hardcoded `/Users/`, `/home/`, `/mnt/c/`, `/dev/null` args in Windows configs |
| `mcp.duplicate-servers` | MCP | — | Duplicate MCP server names across configs causing double context tax |
| `hooks.bash-on-windows` | Hooks | Shim | Hook scripts invoking `/bin/bash`, `.sh`, or `jq` directly on Windows |
| `config.parse-errors` | Config | — | Malformed JSON/TOML agent configs with exact file paths |
| `config.plaintext-secrets` | Security | — | Hardcoded API keys (`sk-`, `ghp_`, `AIza`, etc.) in agent configs (always masked) |
| `runtime.toolchain` | Runtime | — | Availability & versions of `node`, `git`, `python`, `uv`, `rg`, `jq` |
| `wsl.interop` | WSL | — | Cross-filesystem `/mnt/c` / `\\wsl$` latency and path confusion traps |

---

## CLI Reference

```text
agentwin [command] [options]

Commands:
  doctor                  Run all 16 Windows & MCP environment checks (default)
  fix                     Preview or apply safe, reversible fixes (--dry-run default)
  restore [backup-id]     Restore files from ~/.agentwin/backups/<timestamp>/
  mcp-bench               Measure MCP server cold-start latency & context token tax
  shim test "<cmd>"       Preview cross-shell command & path sanitization
  shim install            Install pure-Node PreToolUse hook (with backup)

Options:
  --apply                 Apply mutations (`fix` and `shim install`)
  --dry-run               Preview changes without writing to disk (default)
  --only <check-id>       Restrict `fix` to a single check ID
  --server <name>         Benchmark a specific MCP server
  --timeout <ms>          Timeout per MCP server in `mcp-bench` (default: 10000)
  --cwd <dir>             Override target workspace directory
  --strict                Exit with code 1 if `doctor` finds any [FAIL] checks
  --no-color              Disable ANSI colors
  --json                  Output machine-readable JSON
```

---

## Safety & Privacy Guarantees

- **Read-only by default:** `agentwin doctor` never writes to disk or mutates system settings.
- **Dry-run by default:** `agentwin fix` and `agentwin shim install` only preview changes unless you explicitly pass `--apply`.
- **Automatic timestamped backups:** Every modified file is backed up to `~/.agentwin/backups/<YYYYMMDD-HHMMSS>/` with a `manifest.json` before writing. Roll back anytime with `agentwin restore --list` and `agentwin restore <backup-id>`.
- **Zero secret leakage:** Detected keys are always redacted (`sk-...xxxx`) in terminal and JSON outputs.
- **Zero runtime dependencies & zero telemetry:** Pure Node.js standard library, zero network requests. See [SECURITY.md](SECURITY.md).

---

## Contributing

Contributions are welcome — especially new agent config parsers, Windows environment checks, and cross-shell shim rules. See [CONTRIBUTING.md](CONTRIBUTING.md).

```powershell
git clone https://github.com/VuRetVN/agentwin.git
cd agentwin
npm install
npm test
```

## License

[MIT](LICENSE) © 2026 [VuRetVN](https://github.com/VuRetVN)
