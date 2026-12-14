# Diagnostic Checks Reference (`docs/CHECKS.md`)

`agentwin doctor` runs **15 targeted diagnostic checks** across 9 categories (`shell`, `encoding`, `filesystem`, `git`, `mcp`, `hooks`, `config`, `runtime`, `wsl`) to catch the Windows-specific environment and configuration issues that break AI coding agents (Claude Code, OpenAI Codex CLI, Gemini CLI, Cursor, Windsurf, VS Code).

## Summary Matrix

| Check ID | Category | Default Severity on Issue | Auto-Fixable (`agentwin fix --apply`) |
| :--- | :--- | :--- | :--- |
| [`shell.git-bash`](#1-shellgit-bash) | `shell` | `fail` / `warn` | Guidance / env |
| [`shell.powershell`](#2-shellpowershell) | `shell` | `warn` | Guidance |
| [`encoding.utf8`](#3-encodingutf8) | `encoding` | `warn` | Guidance |
| [`fs.longpaths`](#4-fslongpaths) | `filesystem` | `warn` | Yes (Git config) |
| [`git.autocrlf`](#5-gitautocrlf) | `git` | `warn` | Yes (Git config) |
| [`git.symlinks`](#6-gitsymlinks) | `git` | `warn` | Yes (Git config) |
| [`mcp.npx-windows`](#7-mcpnpx-windows) | `mcp` | `fail` | Yes (Config rewrite) |
| [`mcp.missing-binary`](#8-mcpmissing-binary) | `mcp` | `fail` | No (Manual install/path) |
| [`mcp.unix-paths`](#9-mcpunix-paths) | `mcp` | `warn` / `fail` | Yes (Path normalization) |
| [`mcp.duplicate-servers`](#10-mcpduplicate-servers) | `mcp` | `warn` | Guidance |
| [`hooks.bash-on-windows`](#11-hooksbash-on-windows) | `hooks` | `fail` / `warn` | Guidance |
| [`config.parse-errors`](#12-configparse-errors) | `config` | `fail` | No (Manual syntax fix) |
| [`config.plaintext-secrets`](#13-configplaintext-secrets) | `config` | `warn` | Guidance |
| [`runtime.toolchain`](#14-runtimetoolchain) | `runtime` | `warn` | No (Manual install) |
| [`wsl.interop`](#15-wslinterop) | `wsl` | `info` / `warn` | Guidance |

---

## Shell & Encoding Checks

### 1. `shell.git-bash`

- **Category:** `shell`
- **Why it breaks AI coding agents on Windows:**
  Claude Code and several agent tool runners require Git for Windows (`bash.exe` / `usr\bin\bash.exe`) to execute POSIX shell commands (`grep`, `find`, `sed`, subshells). If Git for Windows is missing or `CLAUDE_CODE_GIT_BASH_PATH` points to WSL's `C:\Windows\System32\bash.exe` instead of Git's `bash.exe`, tool execution hangs, fails with `ENOENT`, or translates paths incorrectly.
- **How `agentwin` detects it:**
  Calls `probe.findGitBash()` and inspects `CLAUDE_CODE_GIT_BASH_PATH` plus `whereAll('bash')` / `whereAll('git')` to verify a valid Git for Windows `bash.exe` exists and is not shadowed by `System32\bash.exe`.
- **How to fix:**
  - **Manual:** Install [Git for Windows](https://git-scm.com/download/win) and set `CLAUDE_CODE_GIT_BASH_PATH` to `C:\Program Files\Git\bin\bash.exe`.
  - **Automated:** Run `agentwin fix --apply` to configure `CLAUDE_CODE_GIT_BASH_PATH` when Git Bash is detected in a standard install directory.

---

### 2. `shell.powershell`

- **Category:** `shell`
- **Why it breaks AI coding agents on Windows:**
  Windows ships with legacy **Windows PowerShell 5.1** (`powershell.exe`), which lacks `&&` / `||` pipeline chaining operators, defaults to UTF-16LE / legacy code pages on `>` redirection, and differs in parameter parsing from **PowerShell 7+** (`pwsh.exe`). Agents frequently emit `cmd1 && cmd2`, causing immediate parser errors in PS 5.1.
- **How `agentwin` detects it:**
  Checks `probe.whereAll('pwsh')` and runs `pwsh --version` / `powershell -NoProfile -Command "$PSVersionTable.PSVersion.ToString()"` via `probe.runExec()`.
- **How to fix:**
  - **Manual:** Install PowerShell 7+ (`winget install Microsoft.PowerShell`) so `pwsh.exe` is available on `PATH`, or wrap agent commands with `agentwin shim "<command>"`.
  - **Automated:** Not auto-installed; use `agentwin shim` for command translation.

---

### 3. `encoding.utf8`

- **Category:** `encoding`
- **Why it breaks AI coding agents on Windows:**
  Legacy Windows console code pages (such as CP437 or CP1252) corrupt UTF-8 box-drawing characters, non-ASCII filenames, and JSON-RPC payloads emitted by Python/Node MCP servers (`UnicodeEncodeError: 'charmap' codec can't encode character`).
- **How `agentwin` detects it:**
  Queries the active console code page via `probe.getCodePage()` (expecting `65001` for UTF-8) and checks `PYTHONUTF8` / `PYTHONIOENCODING` in `probe.env`.
- **How to fix:**
  - **Manual:** Enable UTF-8 beta support in Windows Region settings, run `chcp 65001` in your terminal profile, and set `PYTHONUTF8=1` in user environment variables.
  - **Automated:** Run `agentwin fix --apply` to set user-level UTF-8 environment hints where supported.

---

## Filesystem & Git Checks

### 4. `fs.longpaths`

- **Category:** `filesystem`
- **Why it breaks AI coding agents on Windows:**
  Windows enforces a legacy 260-character `MAX_PATH` limit unless long paths are enabled in both the OS Registry and Git. Deeply nested `node_modules`, Cargo, or monorepo paths cause `ENAMETOOLONG` or `Filename too long` errors when agents run `git status`, `git checkout`, or file searches.
- **How `agentwin` detects it:**
  Reads `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem` (`LongPathsEnabled`) via `probe.readRegistryValue()` and checks `core.longpaths` via `probe.getGitConfig()`.
- **How to fix:**
  - **Manual:**
    ```powershell
    git config --global core.longpaths true
    # In an elevated PowerShell prompt:
    Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name "LongPathsEnabled" -Value 1
    ```
  - **Automated:** `agentwin fix --apply` sets `git config --global core.longpaths true` (with backup in `~/.agentwin/backups/`).

---

### 5. `git.autocrlf`

- **Category:** `git`
- **Why it breaks AI coding agents on Windows:**
  When `core.autocrlf` is set to `true`, Git converts `LF` to `CRLF` on checkout. AI agents that generate unified diffs, run shell scripts (`#!/usr/bin/env bash\r`), or compute file hashes break with `/usr/bin/env: 'bash\r': No such file or directory` or noisy whitespace diffs.
- **How `agentwin` detects it:**
  Reads `core.autocrlf` at local and global scopes via `probe.getGitConfig('core.autocrlf', ...)`.
- **How to fix:**
  - **Manual:**
    ```powershell
    git config --global core.autocrlf input
    ```
  - **Automated:** `agentwin fix --apply` updates `core.autocrlf` to `input` and records the prior value for `agentwin restore`.

---

### 6. `git.symlinks`

- **Category:** `git`
- **Why it breaks AI coding agents on Windows:**
  If `core.symlinks` is `false` (the default when Git is installed without Developer Mode or symlink privileges), Git checks out symlinks as plain-text files containing the target path—breaking shared agent skill directories, monorepo packages, and relative `.claude/` / `.cursor/` symlinks.
- **How `agentwin` detects it:**
  Reads `core.symlinks` via `probe.getGitConfig('core.symlinks', ...)` and checks Windows Developer Mode (`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock` -> `AllowDevelopmentWithoutDevLicense`).
- **How to fix:**
  - **Manual:** Enable Windows Developer Mode in **Settings -> System -> For developers**, then run:
    ```powershell
    git config --global core.symlinks true
    ```
  - **Automated:** `agentwin fix --apply` sets `git config --global core.symlinks true`.

---

## MCP Server & Hook Checks

### 7. `mcp.npx-windows`

- **Category:** `mcp`
- **Why it breaks AI coding agents on Windows:**
  On Windows, `npx` is a batch wrapper (`npx.cmd`), not a native PE executable. Node's `child_process.spawn('npx', [...])` without `shell: true` fails with `spawn npx ENOENT` (or `EINVAL` on Node >= 20.12 due to CVE-2024-27980 batch-file hardening), silently preventing MCP servers from starting.
- **How `agentwin` detects it:**
  Scans all discovered MCP server entries across JSON and TOML agent configs for `command === "npx"` (or `"npm"`, `"pnpm"`, `"yarn"`, `"uvx"` where a `.cmd` shim is invoked directly without `cmd /c`).
- **How to fix:**
  - **Manual:** Wrap the command with `cmd /c`:
    ```json
    {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "@modelcontextprotocol/server-filesystem", "C:\\workspace"]
    }
    ```
  - **Automated:** `agentwin fix --apply` automatically rewrites bare `npx` MCP server entries in JSON/TOML configs to `cmd` + `["/c", "npx", ...]` after saving a timestamped backup.

---

### 8. `mcp.missing-binary`

- **Category:** `mcp`
- **Why it breaks AI coding agents on Windows:**
  An MCP server entry references a binary (`uv`, `uvx`, `node`, `python`, `docker`, or an absolute path) that does not exist on disk or is missing from the GUI app's inherited `PATH` (common in Claude Desktop, Cursor, and Windsurf launched from Explorer).
- **How `agentwin` detects it:**
  Resolves each server's `command` via `probe.fileExists()` (for explicit paths) or `probe.whereAll(command)` (for `PATH` lookups).
- **How to fix:**
  - **Manual:** Install the missing runtime/binary, restart the GUI agent so it picks up the updated `PATH`, or specify the full Windows path (e.g., `C:\\Users\\<you>\\.local\\bin\\uvx.exe`) in the MCP config.
  - **Automated:** Not auto-fixable (requires installing external binaries or choosing an installation path).

---

### 9. `mcp.unix-paths`

- **Category:** `mcp`
- **Why it breaks AI coding agents on Windows:**
  MCP configs copied from macOS/Linux documentation often contain POSIX paths like `/Users/alice/projects`, `/tmp/mcp.sock`, `~/workspace`, or `/usr/local/bin/server` in `command`, `args`, or `env` values—causing MCP servers on Windows to fail to locate directories or executables.
- **How `agentwin` detects it:**
  Inspects `command`, `args`, and `env` fields of every `McpServerEntry` for Unix-style root prefixes (`/Users/`, `/home/`, `/tmp/`, `/var/`, `/opt/`, `/usr/local/`) or unexpanded `~/` paths on `win32`.
- **How to fix:**
  - **Manual:** Replace POSIX paths with valid Windows paths (e.g., `C:\\Users\\<you>\\projects`) or `${workspaceFolder}` variables supported by your IDE.
  - **Automated:** `agentwin fix --apply` expands `~/` prefixes to the current Windows `homedir` where unambiguous.

---

### 10. `mcp.duplicate-servers`

- **Category:** `mcp`
- **Why it breaks AI coding agents on Windows:**
  Defining the same MCP server name across both user-level (`~/.claude.json`, `~/.cursor/mcp.json`) and project-level (`.mcp.json`, `.cursor/mcp.json`) configs—or across multiple agents—causes duplicate tool registrations, port/lockfile contention on SQLite-backed servers, and inflated context token overhead.
- **How `agentwin` detects it:**
  Aggregates `McpServerEntry` records across all `DiscoveredConfig` files and flags duplicate server names or identical `(command, args)` pairs across scopes.
- **How to fix:**
  - **Manual:** Consolidate shared servers into user scope and keep repository-specific servers in project scope (`.mcp.json` / `.cursor/mcp.json`). Run `agentwin mcp-bench` to inspect per-server token overhead.
  - **Automated:** Guidance only (avoids deleting user-chosen overrides).

---

### 11. `hooks.bash-on-windows`

- **Category:** `hooks`
- **Why it breaks AI coding agents on Windows:**
  Agent lifecycle hooks (such as Claude Code `PreToolUse` / `PostToolUse` hooks in `.claude/settings.json`) frequently invoke POSIX commands (`jq`, `bash -c`, `./scripts/lint.sh`, `rm -rf`, `export FOO=bar`) that fail when executed under `cmd.exe` or Windows PowerShell 5.1.
- **How `agentwin` detects it:**
  Inspects `DiscoveredConfig.hooks` for Unix shell invocations, `.sh` scripts without a bash runner, or POSIX-only builtins (`jq`, `grep`, `awk`, `sed`, `export`).
- **How to fix:**
  - **Manual:** Invoke hooks explicitly via Git Bash (`"C:\\Program Files\\Git\\bin\\bash.exe" -c "..."`) or rewrite them using cross-platform Node/PowerShell scripts or `agentwin shim`.
  - **Automated:** Guidance only.

---

## Configuration, Runtime & WSL Checks

### 12. `config.parse-errors`

- **Category:** `config`
- **Why it breaks AI coding agents on Windows:**
  Trailing commas in strict JSON configs, unescaped Windows backslashes (`"C:\Users\dev"` instead of `"C:\\Users\\dev"` or `"C:/Users/dev"`), UTF-8 BOM headers written by Windows PowerShell `Out-File -Encoding utf8`, or invalid TOML syntax in `~/.codex/config.toml` cause agents to silently ignore the entire config file.
- **How `agentwin` detects it:**
  Parses every discovered JSON and TOML config file, catching syntax errors, UTF-8 BOM issues, and invalid unescaped Windows escape sequences (`\U`, `\p`, `\t`) and recording `DiscoveredConfig.parseError`.
- **How to fix:**
  - **Manual:** Escape backslashes (`\\`) or use forward slashes (`/`) in Windows paths, remove trailing commas, and save files as UTF-8 without BOM.
  - **Automated:** Not auto-fixable when syntax is ambiguous; inspect the exact line/column reported by `agentwin doctor`.

---

### 13. `config.plaintext-secrets`

- **Category:** `config`
- **Why it breaks AI coding agents on Windows:**
  Hardcoding API keys (`sk-...`, `ghp_...`, `AKIA...`, bearer tokens) directly inside project-scoped `.mcp.json`, `.cursor/mcp.json`, or `.vscode/mcp.json` risks committing credentials to Git—especially when AI agents stage and commit files autonomously.
- **How `agentwin` detects it:**
  Scans config keys and values against known secret key names (`API_KEY`, `TOKEN`, `SECRET`, `PASSWORD`) and token prefixes, checks whether project config files are ignored via `probe.isPathGitIgnored()`, and reports redacted previews (`sk-***`).
- **How to fix:**
  - **Manual:** Move secrets to OS environment variables (referenced as `${MY_API_KEY}` where supported), move personal servers to user-scope configs outside the repo, and ensure project configs containing secrets are listed in `.gitignore`.
  - **Automated:** Guidance only (never moves or deletes credentials automatically).

---

### 14. `runtime.toolchain`

- **Category:** `runtime`
- **Why it breaks AI coding agents on Windows:**
  AI coding agents and MCP servers depend on core developer runtimes (`node`, `npm`, `git`, `python`, `uv`). Missing runtimes, outdated Node versions (`< 20`), or Windows Store Python execution aliases (`%LOCALAPPDATA%\Microsoft\WindowsApps\python.exe` stub) cause cryptic `Microsoft Store` popups or exit code `9009`.
- **How `agentwin` detects it:**
  Probes `node`, `npm`, `git`, `python`, and `uv` via `probe.whereAll()` and `probe.runExec()`, flagging missing tools, unsupported Node versions, and `WindowsApps` stub shims.
- **How to fix:**
  - **Manual:** Install Node.js `>=20`, Git for Windows, Python, or `uv` (`winget install Astral-sh.uv`), and disable `python.exe` / `python3.exe` App Execution Aliases in **Windows Settings -> Apps -> Advanced app settings -> App execution aliases**.
  - **Automated:** Not auto-fixable.

---

### 15. `wsl.interop`

- **Category:** `wsl`
- **Why it breaks AI coding agents on Windows:**
  Running Windows-side agents against repositories stored inside `\\wsl.localhost\...` (9P filesystem) suffers severe I/O slowdowns, file-watcher failures, and path-translation mismatches; conversely, running agents inside WSL2 without `WSL_INTEROP` or with Windows `PATH` pollution causes mixed `node.exe` / Linux `node` collisions.
- **How `agentwin` detects it:**
  Checks `probe.cwd` for `\\wsl$` / `\\wsl.localhost\` UNC paths, inspects `WSL_DISTRO_NAME` / `WSL_INTEROP` in `probe.env`, and checks `wsl.exe` availability via `probe.whereAll('wsl')`.
- **How to fix:**
  - **Manual:** Keep Windows agent workspaces on native NTFS (`C:\...`) and WSL2 agent workspaces inside the Linux filesystem (`/home/...`). Avoid crossing the `/mnt/c` or `\\wsl.localhost` boundary for active builds and `node_modules`.
  - **Automated:** Guidance only.


---

### 16. `git.ssl-schannel`

- **Category:** Git
- **Auto-Fixable:** Yes (`agentwin fix --only git.ssl-schannel --apply`)
- **Why it breaks AI agents on Windows:** Git for Windows ships with `http.sslBackend=schannel` in its system `etc/gitconfig`. When a Windows machine sits behind a VPN, corporate proxy, local TLS inspector, or antivirus HTTPS scanner, `git push` / `git clone` frequently fails with `schannel: SEC_E_UNTRUSTED_ROOT (0x80090325)` even while Node.js and `gh` CLI succeed.
- **How `agentwin` detects it:** Reads effective `git config --get http.sslBackend` on `win32`. Reports `warn` when `schannel` is active alongside proxy/custom-CA environment variables (`HTTPS_PROXY`, `HTTP_PROXY`, `NODE_EXTRA_CA_CERTS`), `info` when `schannel` is active without proxy variables, and `pass` when set to `openssl`.
- **Fix:**
  ```powershell
  agentwin fix --only git.ssl-schannel --apply
  # or manually:
  git config --global http.sslBackend openssl
  ```
