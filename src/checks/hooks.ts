import type { CheckResult, DiscoveredConfig, SystemProbe } from '../types.js';

export async function runHooksChecks(
  probe: SystemProbe,
  configs: DiscoveredConfig[]
): Promise<CheckResult[]> {
  const isWin = probe.platform === 'win32';
  const allHooks = configs.flatMap((c) => c.hooks ?? []);

  if (!isWin) {
    return [
      {
        id: 'hooks.bash-on-windows',
        category: 'hooks',
        title: 'Claude Code Hook Cross-Platform Compatibility',
        severity: 'pass',
        summary: 'POSIX host executes bash hooks directly',
      },
    ];
  }

  if (allHooks.length === 0) {
    return [
      {
        id: 'hooks.bash-on-windows',
        category: 'hooks',
        title: 'Claude Code Hook Cross-Platform Compatibility',
        severity: 'pass',
        summary: 'No Claude Code lifecycle hooks configured',
      },
    ];
  }

  const bashOnWinIssues: string[] = [];
  for (const h of allHooks) {
    const cmd = h.command.trim();
    const isBashScript =
      /\.sh(\s|$|")/i.test(cmd) ||
      cmd.startsWith('bash ') ||
      cmd.startsWith('sh ') ||
      cmd.startsWith('/bin/') ||
      cmd.startsWith('./') ||
      cmd.includes('jq ');
    const isNodeOrPwsh =
      cmd.startsWith('node ') ||
      cmd.startsWith('pwsh ') ||
      cmd.startsWith('powershell ') ||
      cmd.startsWith('python ') ||
      cmd.includes('agentwin');

    if (isBashScript && !isNodeOrPwsh) {
      bashOnWinIssues.push(`${h.event} (${h.configPath}): "${cmd}"`);
    }
  }

  if (bashOnWinIssues.length === 0) {
    return [
      {
        id: 'hooks.bash-on-windows',
        category: 'hooks',
        title: 'Claude Code Hook Cross-Platform Compatibility',
        severity: 'pass',
        summary: `All ${allHooks.length} configured hook(s) use Windows-compatible commands`,
      },
    ];
  }

  return [
    {
      id: 'hooks.bash-on-windows',
      category: 'hooks',
      title: 'Claude Code Hook Cross-Platform Compatibility',
      severity: 'warn',
      summary: `${bashOnWinIssues.length} hook(s) invoke POSIX shell scripts/tools directly on Windows`,
      details: bashOnWinIssues,
      remediation:
        'Wrap hooks in Node.js (`node ...`) or install the cross-shell shim via `agentwin shim install --agent claude --apply`.',
    },
  ];
}
