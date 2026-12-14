# Security Policy

## Security Design Guarantees

Because `agentwin` inspects AI coding agent configuration files (`.mcp.json`, `~/.claude.json`, `~/.codex/config.toml`, `~/.gemini/settings.json`, `~/.cursor/mcp.json`, `~/.codeium/windsurf/mcp_config.json`, `.vscode/mcp.json`), it is engineered with strict local-first safety guarantees:

1. **Read-Only Diagnostics by Default (`doctor`):**
   Running `agentwin doctor` (or `agentwin doctor --json`) never modifies files, Windows Registry keys, Git configuration, or environment variables.
2. **Dry-Run by Default (`fix`):**
   Running `agentwin fix` computes and previews planned changes (`--dry-run`) without writing to disk. Mutations occur only when `--apply` is explicitly passed.
3. **Mandatory Timestamped Backups (`~/.agentwin/backups/`):**
   Before `agentwin fix --apply` modifies any file or configuration, it creates an immutable timestamped backup directory under `~/.agentwin/backups/<backup-id>/` containing original file snapshots and a `manifest.json` so `agentwin restore <backup-id>` can roll back changes cleanly.
4. **Strict Secret Redaction:**
   When `config.plaintext-secrets` detects API keys, bearer tokens, passwords, or sensitive `env` values in agent configs, `agentwin` masks them (`sk-***`, `ghp_***`, etc.) across terminal output, `--json` reports, and backup summaries. Raw secret values are never echoed to `stdout` or `stderr`.
5. **Zero Telemetry & Zero Network Calls (Diagnostic & Fix Commands):**
   `agentwin` has zero runtime dependencies (`"dependencies": {}`) and sends no telemetry, analytics, or crash reports. `doctor`, `fix`, `restore`, and `shim` operate 100% offline. (`mcp-bench` spawns only the local MCP server commands explicitly configured in your own agent config files.)

---

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

---

## Reporting a Vulnerability

If you discover a security vulnerability in `agentwin`—such as:

- Secret leakage in `doctor --json` or terminal output
- Path traversal or unsafe file overwrite in `fix` or `restore`
- Command injection in `shim` or `SystemProbe` process execution

**Please do not open a public GitHub issue.**

Instead, report it privately via **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab) with:

1. A description of the vulnerability and potential impact.
2. Steps or a minimal configuration snippet to reproduce the issue.
3. Your Node.js and Windows versions.

We aim to acknowledge reports within **48 hours** and provide a patched release or mitigation guidance promptly.
