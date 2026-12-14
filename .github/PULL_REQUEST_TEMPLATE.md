## Summary

<!-- Describe what this PR changes, which Windows failure mode or check it addresses, and why. -->

## Related Issue

<!-- Fixes #123 -->

## Checklist

- [ ] **Zero runtime dependencies preserved:** `package.json` still has `"dependencies": {}` (only Node.js built-ins are imported in `src/`).
- [ ] **Tests pass on Windows & Linux:** `npm run typecheck`, `npm run build`, and `npm test` pass with mocked `SystemProbe` tests covering both `win32` and `linux` paths.
- [ ] **No secret values printed or logged:** Any detected API keys, tokens, or sensitive env values are strictly redacted (`sk-***`) in human output, `--json`, and backup manifests.
- [ ] **Backup & restore verified (for fixers):** Any new or modified fixer writes a timestamped snapshot to `~/.agentwin/backups/` before mutating files or Git config, and `agentwin restore <id>` cleanly reverts the change.
- [ ] **Docs updated:** `docs/CHECKS.md` and `CHANGELOG.md` updated if checks, CLI flags, or fixers were added or changed.
