# Changelog

All notable changes to `agentwin` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-14

### Added

- **`git.ssl-schannel` diagnostic check (#16) & auto-fixer:** Detects Windows Git `http.sslBackend=schannel` (`SEC_E_UNTRUSTED_ROOT` behind proxies, VPNs, or HTTPS antivirus scanners) and auto-remediates to `http.sslBackend=openssl` via `agentwin fix --only git.ssl-schannel --apply`.
- **Animated terminal demo (`assets/demo.svg`)** embedded in `README.md` plus `assets/social-preview.svg` for GitHub OpenGraph sharing.

### Changed

- Upgraded GitHub Actions CI workflow to `actions/checkout@v5` and `actions/setup-node@v5` (eliminating Node 20 runner deprecation warnings).

## [0.1.0] - 2026-12-14

### Added

- **`agentwin doctor` (15 Windows AI Agent Diagnostic Checks):**
  - Shell & runtime checks: `shell.git-bash`, `shell.powershell`, `encoding.utf8`, `runtime.toolchain`, `wsl.interop`.
  - Filesystem & Git checks: `fs.longpaths`, `git.autocrlf`, `git.symlinks`.
  - Cross-agent MCP server & hook checks: `mcp.npx-windows`, `mcp.missing-binary`, `mcp.unix-paths`, `mcp.duplicate-servers`, `hooks.bash-on-windows`.
  - Configuration & security hygiene checks: `config.parse-errors`, `config.plaintext-secrets`.
  - Multi-agent config discovery across OpenAI Codex CLI (`~/.codex/config.toml`), Claude Code (`~/.claude.json`, `.mcp.json`, `.claude/settings.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`), Gemini CLI (`~/.gemini/settings.json`), Cursor (`~/.cursor/mcp.json`, `.cursor/mcp.json`), Windsurf (`~/.codeium/windsurf/mcp_config.json`), and VS Code (`.vscode/mcp.json`).
  - Weighted health score (`0–100`) and machine-readable `--json` output mode.
- **`agentwin fix` & `agentwin restore`:**
  - Safe `--dry-run` preview by default; explicit `--apply` flag required to mutate files or Git config.
  - Automatic wrapping of bare `npx` MCP commands with `cmd /c npx` on Windows, Git `core.autocrlf` / `core.symlinks` remediation, and safe config rewrites.
  - Automatic timestamped snapshots saved to `~/.agentwin/backups/<id>/` with full rollback via `agentwin restore <id>`.
- **`agentwin mcp-bench`:**
  - Measures cold-start latency, JSON-RPC `initialize` + `tools/list` round-trip timing, tool count, schema byte size, and estimated context token tax (`low` / `warn` / `high`) for configured MCP servers.
- **`agentwin shim`:**
  - Translates POSIX-oriented shell commands emitted by AI coding agents (`rm -rf`, `export KEY=VAL`, `/dev/null`, chained `&&` Unix idioms) into safe, PowerShell-compatible equivalents on Windows.
- **Zero-Dependency Architecture:**
  - Built purely on Node.js (`>=20.0.0`) standard library APIs with `"dependencies": {}` and a mockable `SystemProbe` abstraction.
