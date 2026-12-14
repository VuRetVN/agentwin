import { discoverAllConfigs } from '../parsers/configs.js';
import type { CheckResult, DoctorReport, SystemProbe } from '../types.js';
import { runFilesystemAndGitChecks } from './filesystem.js';
import { runHooksChecks } from './hooks.js';
import { runMcpAndConfigChecks } from './mcp.js';
import { runRuntimeAndWslChecks } from './runtime.js';
import { runShellAndEncodingChecks } from './shell.js';

export const ALL_CHECK_IDS = [
  'shell.git-bash',
  'shell.powershell',
  'encoding.utf8',
  'fs.longpaths',
  'git.autocrlf',
  'git.symlinks',
  'git.ssl-schannel',
  'mcp.npx-windows',
  'mcp.missing-binary',
  'mcp.unix-paths',
  'mcp.duplicate-servers',
  'hooks.bash-on-windows',
  'config.parse-errors',
  'config.plaintext-secrets',
  'runtime.toolchain',
  'wsl.interop',
] as const;

export function calculateHealthScore(checks: CheckResult[]): number {
  let score = 100;
  for (const c of checks) {
    if (c.severity === 'fail') score -= 14;
    else if (c.severity === 'warn') score -= 6;
    else if (c.severity === 'info') score -= 1;
  }
  return Math.max(0, Math.min(100, score));
}

export async function runDoctor(
  probe: SystemProbe,
  opts: { cwd?: string } = {}
): Promise<DoctorReport> {
  const cwd = opts.cwd ?? probe.cwd;
  const scopedProbe: SystemProbe = cwd === probe.cwd ? probe : { ...probe, cwd };
  const configs = await discoverAllConfigs(scopedProbe, cwd);

  const [shellChecks, fsChecks, mcpChecks, hookChecks, runtimeChecks] = await Promise.all([
    runShellAndEncodingChecks(scopedProbe),
    runFilesystemAndGitChecks(scopedProbe),
    runMcpAndConfigChecks(scopedProbe, configs),
    runHooksChecks(scopedProbe, configs),
    runRuntimeAndWslChecks(scopedProbe),
  ]);

  const byId = new Map<string, CheckResult>();
  for (const item of [...shellChecks, ...fsChecks, ...mcpChecks, ...hookChecks, ...runtimeChecks]) {
    byId.set(item.id, item);
  }

  const ordered: CheckResult[] = [];
  for (const id of ALL_CHECK_IDS) {
    const found = byId.get(id);
    if (found) ordered.push(found);
  }
  for (const [id, res] of byId.entries()) {
    if (!ALL_CHECK_IDS.includes(id as (typeof ALL_CHECK_IDS)[number])) {
      ordered.push(res);
    }
  }

  const counts = { pass: 0, warn: 0, fail: 0, info: 0 };
  for (const c of ordered) {
    counts[c.severity]++;
  }

  return {
    timestamp: new Date().toISOString(),
    platform: scopedProbe.platform,
    osRelease: scopedProbe.osRelease,
    cwd,
    score: calculateHealthScore(ordered),
    counts,
    configs,
    checks: ordered,
  };
}
