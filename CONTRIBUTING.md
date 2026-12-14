# Contributing to agentwin

Thank you for helping make AI coding agents work reliably on Windows!

`agentwin` is designed as a fast, zero-dependency CLI (`flutter doctor` for AI coding agents on Windows). Every contribution must uphold three core principles:

1. **Zero Runtime Dependencies:** `package.json` `"dependencies"` must remain `{}`. Use only built-in Node.js (`>=20.0.0`) modules (`node:fs`, `node:path`, `node:child_process`, `node:os`, `node:test`, `node:assert`, etc.).
2. **Deterministic, Mockable System Probes:** Never call `fs`, `child_process`, or `process.env` directly inside diagnostic checks. Read system state exclusively through the `SystemProbe` interface (`src/types.ts`) so every check can be unit-tested offline on both Windows and Linux.
3. **Safe by Default:** `doctor` is strictly read-only. Fixers in `fix` must preview changes (`--dry-run`) unless `--apply` is explicitly passed, and must back up touched files to `~/.agentwin/backups/` before writing.

---

## Local Development Setup

```bash
git clone <your-fork-url>
cd agentwin
npm install
npm run typecheck
npm run build
npm test
```

Run the CLI locally against your machine or a fixture directory:

```bash
node dist/cli.js doctor
node dist/cli.js doctor --json
node dist/cli.js fix --dry-run
```

---

## Adding a New Diagnostic Check

All diagnostic checks live under `src/checks/` and return `CheckResult` objects defined in `src/types.ts`.

### 1. Define the Check Module

Create or extend a check module under `src/checks/` (for example, `src/checks/runtime.ts`):

```ts
import type { CheckResult, DiscoveredConfig, SystemProbe } from '../types.js';

export async function checkCustomRule(
  probe: SystemProbe,
  configs: DiscoveredConfig[],
): Promise<CheckResult> {
  if (probe.platform !== 'win32') {
    return {
      id: 'runtime.custom-rule',
      category: 'runtime',
      title: 'Custom Windows Rule',
      severity: 'info',
      summary: 'Skipped on non-Windows platform.',
    };
  }

  const value = await probe.getGitConfig('core.customFlag', 'global', probe.cwd);
  if (value !== 'true') {
    return {
      id: 'runtime.custom-rule',
      category: 'runtime',
      title: 'Custom Windows Rule',
      severity: 'warn',
      summary: 'core.customFlag is not enabled.',
      details: [`Current value: ${value ?? '(unset)'}`],
      remediation: 'Run: git config --global core.customFlag true',
      fixable: true,
    };
  }

  return {
    id: 'runtime.custom-rule',
    category: 'runtime',
    title: 'Custom Windows Rule',
    severity: 'pass',
    summary: 'core.customFlag is enabled.',
  };
}
```

### 2. Register the Check & Optional Fixer

1. Wire the check into the `doctor` check runner so it appears in `DoctorReport.checks`.
2. If `fixable: true`, register a corresponding `FixAction` handler in the fixer pipeline (`src/fix/`) and ensure `restore` can revert it cleanly.
3. Document the check ID, root cause, detection logic, and manual/automatic fix in `docs/CHECKS.md`.

### 3. Write Mocked `SystemProbe` Tests

Add unit tests under `src/test/` using Node's built-in test runner (`node:test` and `node:assert/strict`) with a mocked `SystemProbe`:

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SystemProbe } from '../types.js';
import { checkCustomRule } from '../checks/runtime.js';

function createMockProbe(overrides: Partial<SystemProbe> = {}): SystemProbe {
  return {
    platform: 'win32',
    osRelease: '10.0.26100',
    homedir: 'C:\\Users\\dev',
    cwd: 'C:\\Users\\dev\\repo',
    env: {},
    runExec: async () => ({ code: 0, stdout: '', stderr: '' }),
    whereAll: async () => [],
    readRegistryValue: async () => null,
    getGitConfig: async () => null,
    findGitBash: async () => null,
    getCodePage: async () => 65001,
    fileExists: async () => false,
    readFile: async () => null,
    isPathGitIgnored: async () => null,
    ...overrides,
  };
}

describe('runtime.custom-rule', () => {
  it('warns when core.customFlag is unset on win32', async () => {
    const probe = createMockProbe({ getGitConfig: async () => null });
    const result = await checkCustomRule(probe, []);
    assert.equal(result.severity, 'warn');
    assert.equal(result.fixable, true);
  });
});
```

Run `npm test` to compile TypeScript (`npm run build`) and execute all `dist/test/*.test.js` suites.

---

## Pull Request Guidelines

- Keep PRs focused on a single check, fixer, parser, or bug fix.
- Never print unredacted secrets, tokens, or environment variable values in tests, fixtures, or CLI output.
- Verify that `npm run typecheck`, `npm run build`, and `npm test` all exit with code `0`.
