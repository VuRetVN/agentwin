import * as path from 'node:path';
import type { CheckResult, DiscoveredConfig, McpServerEntry, SystemProbe } from '../types.js';

function isBareNpxOrNpm(cmd: string): boolean {
  const base = path.win32.basename(cmd).toLowerCase();
  return base === 'npx' || base === 'npx.cmd' || base === 'npm' || base === 'npm.cmd' || base === 'pnpm' || base === 'yarn';
}

function isNpxSpecifically(cmd: string): boolean {
  const base = path.win32.basename(cmd).toLowerCase();
  return base === 'npx' || base === 'npx.cmd';
}

function hasUnixStylePath(value: string): boolean {
  if (/^\/mnt\/[a-zA-Z]\//.test(value)) return true;
  if (/^\/(usr|opt|home|Users|var|etc|tmp)\//.test(value)) return true;
  if (value.startsWith('~/')) return true;
  return false;
}

export async function runMcpAndConfigChecks(
  probe: SystemProbe,
  configs: DiscoveredConfig[]
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const isWin = probe.platform === 'win32';
  const allServers: McpServerEntry[] = configs.flatMap((c) => c.servers);

  // 7. mcp.npx-windows
  const unwrappedNpx: McpServerEntry[] = [];
  for (const srv of allServers) {
    if (!srv.command) continue;
    if (isWin && isBareNpxOrNpm(srv.command)) {
      unwrappedNpx.push(srv);
    }
  }

  if (!isWin) {
    results.push({
      id: 'mcp.npx-windows',
      category: 'mcp',
      title: 'Windows MCP `npx` Wrapper Check',
      severity: 'pass',
      summary: 'Direct `npx` spawning works natively on non-Windows platforms',
    });
  } else if (unwrappedNpx.length === 0) {
    results.push({
      id: 'mcp.npx-windows',
      category: 'mcp',
      title: 'Windows MCP `npx` Wrapper Check',
      severity: 'pass',
      summary:
        allServers.length === 0
          ? 'No stdio MCP servers configured'
          : `All ${allServers.length} MCP server(s) wrap batch shims properly`,
    });
  } else {
    const fixableCount = unwrappedNpx.filter((s) => isNpxSpecifically(s.command ?? '')).length;
    results.push({
      id: 'mcp.npx-windows',
      category: 'mcp',
      title: 'Windows MCP `npx` Wrapper Check',
      severity: 'fail',
      summary: `${unwrappedNpx.length} MCP server(s) invoke \`npx\`/\`npm\` directly without \`cmd /c\` (causes ENOENT / EINVAL on Windows)`,
      details: unwrappedNpx.map(
        (s) => `${s.agent} -> "${s.name}" (${s.configPath}): command="${s.command}"`
      ),
      remediation:
        'Run `agentwin fix --apply` to rewrite `command: "npx"` to `command: "cmd", args: ["/c", "npx", ...]`.',
      fixable: fixableCount > 0,
    });
  }

  // 8. mcp.missing-binary
  const missingBins: string[] = [];
  const checkedBins = new Map<string, boolean>();
  for (const srv of allServers) {
    if (!srv.command) continue;
    const cmd = srv.command.trim();
    if (!cmd) continue;

    let exists = checkedBins.get(cmd);
    if (exists === undefined) {
      if (cmd.includes('\\') || cmd.includes('/')) {
        exists = await probe.fileExists(cmd);
      } else {
        const found = await probe.whereAll(cmd);
        exists = found.length > 0;
      }
      checkedBins.set(cmd, exists);
    }
    if (!exists) {
      missingBins.push(`${srv.agent} -> "${srv.name}": executable "${cmd}" not found on PATH`);
    }
  }

  if (missingBins.length === 0) {
    results.push({
      id: 'mcp.missing-binary',
      category: 'mcp',
      title: 'MCP Server Executable Resolution',
      severity: 'pass',
      summary:
        allServers.length === 0
          ? 'No MCP server binaries to verify'
          : `All referenced MCP server executables resolved on PATH`,
    });
  } else {
    results.push({
      id: 'mcp.missing-binary',
      category: 'mcp',
      title: 'MCP Server Executable Resolution',
      severity: 'fail',
      summary: `${missingBins.length} MCP server executable(s) could not be resolved`,
      details: missingBins,
      remediation: 'Install the missing runtime (Node, uv/uvx, Python, Docker) or provide an absolute path.',
    });
  }

  // 9. mcp.unix-paths
  const unixPathIssues: string[] = [];
  if (isWin) {
    for (const srv of allServers) {
      if (srv.command && hasUnixStylePath(srv.command)) {
        unixPathIssues.push(`${srv.agent} -> "${srv.name}" command uses POSIX path: ${srv.command}`);
      }
      for (const arg of srv.args ?? []) {
        if (hasUnixStylePath(arg)) {
          unixPathIssues.push(`${srv.agent} -> "${srv.name}" arg uses POSIX path: ${arg}`);
        }
      }
    }
  }

  if (!isWin || unixPathIssues.length === 0) {
    results.push({
      id: 'mcp.unix-paths',
      category: 'mcp',
      title: 'MCP Server Path Portability',
      severity: 'pass',
      summary: 'No incompatible `/mnt/c/...` or POSIX-only paths in Windows MCP configs',
    });
  } else {
    results.push({
      id: 'mcp.unix-paths',
      category: 'mcp',
      title: 'MCP Server Path Portability',
      severity: 'warn',
      summary: `${unixPathIssues.length} MCP argument(s) contain WSL/POSIX paths on native Windows`,
      details: unixPathIssues,
      remediation: 'Convert `/mnt/c/...` paths to `C:\\...` or run the MCP server inside WSL explicitly.',
    });
  }

  // 10. mcp.duplicate-servers
  const byName = new Map<string, McpServerEntry[]>();
  for (const srv of allServers) {
    const key = srv.name.toLowerCase();
    const list = byName.get(key) ?? [];
    list.push(srv);
    byName.set(key, list);
  }
  const duplicates: string[] = [];
  for (const [name, list] of byName.entries()) {
    if (list.length > 1) {
      const locations = list.map((s) => `${s.agent} (${s.configPath})`).join(', ');
      duplicates.push(`"${name}" defined ${list.length} times across: ${locations}`);
    }
  }

  if (duplicates.length === 0) {
    results.push({
      id: 'mcp.duplicate-servers',
      category: 'mcp',
      title: 'Duplicate MCP Server Definitions',
      severity: 'pass',
      summary: 'No duplicate MCP server definitions across discovered configs',
    });
  } else {
    results.push({
      id: 'mcp.duplicate-servers',
      category: 'mcp',
      title: 'Duplicate MCP Server Definitions',
      severity: 'info',
      summary: `${duplicates.length} MCP server name(s) defined in multiple configs (increases context token tax)`,
      details: duplicates,
      remediation: 'Consolidate duplicate MCP servers or disable unused ones per workspace to cut prompt token overhead.',
    });
  }

  // 12. config.parse-errors
  const parseErrors = configs.filter((c) => Boolean(c.parseError));
  if (parseErrors.length === 0) {
    results.push({
      id: 'config.parse-errors',
      category: 'config',
      title: 'Agent Configuration Syntax',
      severity: 'pass',
      summary: `${configs.length} discovered agent config file(s) parsed cleanly`,
    });
  } else {
    results.push({
      id: 'config.parse-errors',
      category: 'config',
      title: 'Agent Configuration Syntax',
      severity: 'fail',
      summary: `${parseErrors.length} agent config file(s) failed to parse`,
      details: parseErrors.map((c) => `${c.agent} (${c.path}): ${c.parseError}`),
      remediation: 'Fix the syntax error in the reported JSON/TOML file and re-run `agentwin doctor`.',
    });
  }

  // 13. config.plaintext-secrets
  const secretFindings = configs.flatMap((c) =>
    c.secretFindings.map((f) => ({
      configPath: c.path,
      agent: c.agent,
      ...f,
    }))
  );
  if (secretFindings.length === 0) {
    results.push({
      id: 'config.plaintext-secrets',
      category: 'config',
      title: 'Plaintext Secrets Hygiene',
      severity: 'pass',
      summary: 'No hardcoded API keys or tokens detected in discovered agent configs',
    });
  } else {
    results.push({
      id: 'config.plaintext-secrets',
      category: 'config',
      title: 'Plaintext Secrets Hygiene',
      severity: 'warn',
      summary: `${secretFindings.length} hardcoded secret(s) detected in agent configuration files`,
      details: secretFindings.map(
        (s) => `${s.agent} (${s.configPath}) -> ${s.location}: ${s.kind} (${s.masked})`
      ),
      remediation:
        'Move API keys into OS user environment variables and reference them via `${ENV_VAR}` or OS credential managers.',
    });
  }

  return results;
}
