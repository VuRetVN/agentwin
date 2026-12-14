#!/usr/bin/env node
import * as os from 'node:os';
import * as path from 'node:path';
import { runMcpBench } from './bench/index.js';
import { runDoctor } from './checks/index.js';
import { getBackupsRoot, listBackups, restoreBackup, runFix } from './fix/index.js';
import {
  installClaudeShim,
  runShimHookFromStdio,
  sanitizeShellCommand,
} from './shim/index.js';
import type { CheckResult, DoctorReport } from './types.js';
import {
  ansi,
  isColorEnabled,
  renderBox,
  renderHealthBar,
  renderTable,
} from './utils/ansi.js';
import { maskSecretsInText } from './utils/secrets.js';
import { createRealSystemProbe } from './utils/system.js';

const VERSION = '0.1.1';

function printHelp(color = isColorEnabled()): void {
  const lines = [
    `${ansi.bold('agentwin', color)} v${VERSION} — \`flutter doctor\` for AI coding agents on Windows`,
    '',
    ansi.bold('USAGE:', color),
    '  agentwin [command] [options]',
    '',
    ansi.bold('COMMANDS:', color),
    '  doctor                 Run all 16 Windows & MCP environment checks (default)',
    '  fix                    Preview or apply safe, reversible fixes (--dry-run by default)',
    '  restore [backup-id]    Restore files from ~/.agentwin/backups/<timestamp>/',
    '  mcp-bench              Measure MCP server cold-start latency & context token tax',
    '  shim test "<cmd>"      Preview cross-shell path/command sanitization',
    '  shim install           Install Claude Code PreToolUse cross-shell sanitizer hook',
    '  shim hook              Internal PreToolUse stdio JSON filter',
    '',
    ansi.bold('OPTIONS:', color),
    '  --apply                Execute mutations (required for `fix` and `shim install`)',
    '  --dry-run              Preview changes without writing to disk (default)',
    '  --only <check-id>      Restrict `fix` to a single check ID (e.g. mcp.npx-windows)',
    '  --server <name>        Benchmark only the named MCP server',
    '  --timeout <ms>         Timeout per MCP server in `mcp-bench` (default: 10000)',
    '  --agent <name>         Target agent for `shim install` (default: claude)',
    '  --scope <project|user> Scope for `shim install` (default: project)',
    '  --cwd <dir>            Override workspace directory',
    '  --strict               Exit with code 1 if `doctor` finds any [FAIL] checks',
    '  --no-color             Disable ANSI color output',
    '  --json                 Output machine-readable JSON',
    '  -h, --help             Show this help message',
    '  -v, --version          Print version',
  ];
  console.log(lines.join('\n'));
}

const BOOLEAN_FLAGS = new Set([
  'help',
  'version',
  'json',
  'apply',
  'dry-run',
  'strict',
  'list',
  'no-color',
]);

function parseFlags(argv: string[]): {
  positional: string[];
  flags: Record<string, string | boolean>;
} {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(key) && next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else if (arg === '-v') {
      flags.version = true;
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags };
}

function severityBadge(sev: CheckResult['severity'], color: boolean): string {
  switch (sev) {
    case 'pass':
      return ansi.green('[PASS]', color);
    case 'warn':
      return ansi.yellow('[WARN]', color);
    case 'fail':
      return ansi.red('[FAIL]', color);
    case 'info':
      return ansi.cyan('[INFO]', color);
  }
}

function renderDoctorReport(report: DoctorReport, color: boolean): string {
  const headerLines = [
    `OS: ${report.platform} (${report.osRelease})`,
    `Workspace: ${report.cwd}`,
    `Configs discovered: ${report.configs.length} (${report.configs.reduce((a, c) => a + c.servers.length, 0)} MCP servers)`,
    `Health Score: ${renderHealthBar(report.score, 22, color)}`,
    `Summary: ${ansi.green(`${report.counts.pass} pass`, color)} · ${ansi.yellow(
      `${report.counts.warn} warn`,
      color
    )} · ${ansi.red(`${report.counts.fail} fail`, color)} · ${ansi.cyan(
      `${report.counts.info} info`,
      color
    )}`,
  ];

  const out: string[] = [renderBox(`agentwin doctor v${VERSION}`, headerLines, color), ''];

  for (const check of report.checks) {
    out.push(
      `${severityBadge(check.severity, color)} ${ansi.bold(check.id, color)} — ${maskSecretsInText(
        check.summary
      )}`
    );
    if (check.severity !== 'pass' && check.details) {
      for (const d of check.details) {
        out.push(`       ${ansi.dim('•', color)} ${maskSecretsInText(d)}`);
      }
    }
    if (check.severity !== 'pass' && check.remediation) {
      out.push(`       ${ansi.cyan('Fix:', color)} ${maskSecretsInText(check.remediation)}`);
    }
  }

  const fixable = report.checks.filter((c) => c.severity !== 'pass' && c.fixable);
  if (fixable.length > 0) {
    out.push('');
    out.push(
      ansi.yellow(
        `Tip: ${fixable.length} issue(s) can be auto-repaired safely with \`agentwin fix --apply\`.`,
        color
      )
    );
  }

  return out.join('\n');
}

async function main(): Promise<void> {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const color = !flags['no-color'] && isColorEnabled();
  const asJson = Boolean(flags.json);

  if (flags.version) {
    console.log(VERSION);
    return;
  }

  if (flags.help) {
    printHelp(color);
    return;
  }

  const command = positional[0] ?? 'doctor';
  const cwd = typeof flags.cwd === 'string' ? path.resolve(flags.cwd) : process.cwd();

  if (command === 'doctor') {
    const probe = createRealSystemProbe(cwd);
    const report = await runDoctor(probe, { cwd });
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(renderDoctorReport(report, color));
    }
    if (flags.strict && report.counts.fail > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'fix') {
    const apply = Boolean(flags.apply) && !Boolean(flags['dry-run']);
    const only = typeof flags.only === 'string' ? flags.only : undefined;
    const probe = createRealSystemProbe(cwd);
    const res = await runFix(probe, { apply, only, cwd });

    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (res.planned.length === 0) {
      console.log(ansi.green('Nothing to fix — all auto-fixable checks are already healthy.', color));
      return;
    }

    console.log(
      ansi.bold(
        res.dryRun
          ? `Dry-run preview (${res.planned.length} planned change(s) — pass --apply to execute):`
          : `Applied ${res.applied.length}/${res.planned.length} fix(es):`,
        color
      )
    );
    for (const act of res.planned) {
      console.log(`  • [${act.checkId}] ${act.description}`);
      console.log(`    ${ansi.dim(act.preview, color)}`);
    }
    if (!res.dryRun && res.backupId) {
      console.log('');
      console.log(
        ansi.cyan(
          `Backup saved: ${res.backupDir} (undo anytime with \`agentwin restore ${res.backupId}\`)`,
          color
        )
      );
    }
    if (res.errors.length > 0) {
      for (const err of res.errors) {
        console.error(ansi.red(`Error [${err.id}]: ${err.error}`, color));
      }
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'restore') {
    const backupsRoot = getBackupsRoot(os.homedir());
    const sub = positional[1];
    if (sub === '--list' || flags.list) {
      const list = await listBackups(backupsRoot);
      if (asJson) {
        console.log(JSON.stringify(list, null, 2));
        return;
      }
      if (list.length === 0) {
        console.log('No backups found.');
        return;
      }
      for (const b of list) {
        console.log(`${b.id}  (${b.createdAt})  files=${b.files.length}  cwd=${b.cwd}`);
      }
      return;
    }

    const restored = await restoreBackup(backupsRoot, sub);
    if (asJson) {
      console.log(JSON.stringify(restored, null, 2));
    } else {
      console.log(
        ansi.green(
          `Restored backup ${restored.restoredId} (${restored.restoredFiles.length} file(s)).`,
          color
        )
      );
    }
    return;
  }

  if (command === 'mcp-bench') {
    const serverFilter = typeof flags.server === 'string' ? flags.server : undefined;
    const timeoutMs =
      typeof flags.timeout === 'string' && !Number.isNaN(Number(flags.timeout))
        ? Number(flags.timeout)
        : 10_000;
    const probe = createRealSystemProbe(cwd);
    const results = await runMcpBench(probe, { serverFilter, timeoutMs, cwd });

    if (asJson) {
      console.log(JSON.stringify(results, null, 2));
      return;
    }

    if (results.length === 0) {
      console.log('No matching MCP servers found across agent configs.');
      return;
    }

    const rows = results.map((r) => {
      const taxStr =
        r.taxLevel === 'high'
          ? ansi.red(`${r.estimatedTokens} (HIGH TAX)`, color)
          : r.taxLevel === 'warn'
            ? ansi.yellow(`${r.estimatedTokens} (WARN)`, color)
            : ansi.green(`${r.estimatedTokens}`, color);
      const cleanErr = r.error
        ? (() => {
            const singleLine = maskSecretsInText(r.error).replace(/\s+/g, ' ').trim();
            return singleLine.length > 68 ? `${singleLine.slice(0, 65)}...` : singleLine;
          })()
        : '-';
      return [
        r.serverName,
        r.agent,
        r.status === 'ok' ? ansi.green('ok', color) : ansi.red(r.status, color),
        r.status === 'ok' ? `${r.coldStartMs}ms` : '-',
        r.status === 'ok' ? `${r.totalMs}ms` : '-',
        r.status === 'ok' ? String(r.toolCount) : '-',
        r.status === 'ok' ? taxStr : cleanErr,
      ];
    });

    console.log(
      renderTable(
        ['Server', 'Agent', 'Status', 'Cold-Start', 'Total', 'Tools', 'Est. Token Tax'],
        rows,
        color
      )
    );
    const okServers = results.filter((r) => r.status === 'ok');
    const totalTokens = okServers.reduce((acc, r) => acc + r.estimatedTokens, 0);
    console.log('');
    console.log(
      ansi.dim(
        `Total MCP context tax: ${totalTokens} est. tokens across ${okServers.length}/${results.length} healthy server(s)`,
        color
      )
    );
    return;
  }

  if (command === 'shim') {
    const sub = positional[1] ?? 'test';
    if (sub === 'hook') {
      await runShimHookFromStdio();
      return;
    }
    if (sub === 'test') {
      const sample = positional.slice(2).join(' ');
      if (!sample) {
        console.error('Usage: agentwin shim test "<command>"');
        process.exitCode = 1;
        return;
      }
      const res = sanitizeShellCommand(sample, { platform: 'win32' });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(`${ansi.bold('Original:   ', color)} ${res.originalCommand}`);
      console.log(`${ansi.bold('Sanitized:  ', color)} ${res.transformedCommand}`);
      console.log(`${ansi.bold('Changed:    ', color)} ${res.changed ? 'yes' : 'no'}`);
      for (const c of res.changes) {
        console.log(`  ${ansi.green('•', color)} ${c}`);
      }
      for (const w of res.warnings) {
        console.log(`  ${ansi.yellow('!', color)} ${w}`);
      }
      return;
    }
    if (sub === 'install') {
      const agent = typeof flags.agent === 'string' ? flags.agent : 'claude';
      if (agent !== 'claude') {
        console.error(`Unsupported shim agent "${agent}". Currently supported: claude`);
        process.exitCode = 1;
        return;
      }
      const scope = flags.scope === 'user' ? 'user' : 'project';
      const apply = Boolean(flags.apply) && !Boolean(flags['dry-run']);
      const installed = await installClaudeShim({
        agent: 'claude',
        scope,
        apply,
        cwd,
        homedir: os.homedir(),
      });
      if (asJson) {
        console.log(JSON.stringify(installed, null, 2));
        return;
      }
      console.log(
        installed.dryRun
          ? ansi.bold(`Dry-run: would install PreToolUse hook in ${installed.targetPath}`, color)
          : ansi.green(`Installed PreToolUse hook in ${installed.targetPath}`, color)
      );
      console.log(`Hook command: ${installed.hookCommand}`);
      if (installed.backupId) {
        console.log(`Backup ID: ${installed.backupId}`);
      }
      return;
    }
  }

  console.error(`Unknown command: ${command}`);
  printHelp(color);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
