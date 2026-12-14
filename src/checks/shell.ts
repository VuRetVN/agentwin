import type { CheckResult, SystemProbe } from '../types.js';

export async function runShellAndEncodingChecks(probe: SystemProbe): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const isWin = probe.platform === 'win32';

  // 1. shell.git-bash
  const gitBashPath = await probe.findGitBash();
  const envBash = probe.env.CLAUDE_CODE_GIT_BASH_PATH;
  if (!isWin) {
    results.push({
      id: 'shell.git-bash',
      category: 'shell',
      title: 'Git Bash / POSIX Shell Availability',
      severity: 'pass',
      summary: `POSIX shell available (${gitBashPath ?? '/bin/bash'})`,
    });
  } else if (gitBashPath) {
    const envOk = Boolean(envBash && envBash.toLowerCase() === gitBashPath.toLowerCase());
    if (envOk) {
      results.push({
        id: 'shell.git-bash',
        category: 'shell',
        title: 'Git Bash & CLAUDE_CODE_GIT_BASH_PATH',
        severity: 'pass',
        summary: `Git Bash found and CLAUDE_CODE_GIT_BASH_PATH is configured (${gitBashPath})`,
      });
    } else {
      results.push({
        id: 'shell.git-bash',
        category: 'shell',
        title: 'Git Bash & CLAUDE_CODE_GIT_BASH_PATH',
        severity: 'warn',
        summary: `Git Bash exists at ${gitBashPath}, but CLAUDE_CODE_GIT_BASH_PATH is unset`,
        details: [
          'Claude Code and POSIX-oriented hooks rely on CLAUDE_CODE_GIT_BASH_PATH when spawned outside Git Bash.',
        ],
        remediation: `Run \`agentwin fix --apply\` or set user env CLAUDE_CODE_GIT_BASH_PATH="${gitBashPath}".`,
        fixable: true,
      });
    }
  } else {
    results.push({
      id: 'shell.git-bash',
      category: 'shell',
      title: 'Git Bash & CLAUDE_CODE_GIT_BASH_PATH',
      severity: 'fail',
      summary: 'Git Bash (bash.exe) was not found on this Windows machine',
      details: [
        'Claude Code on Windows requires Git for Windows (bash.exe) to execute shell tools.',
      ],
      remediation: 'Install Git for Windows (`winget install --id Git.Git -e`) and re-run `agentwin doctor`.',
      fixable: false,
    });
  }

  // 2. shell.powershell
  const pwsh7Paths = await probe.whereAll('pwsh');
  const winPsPaths = isWin ? await probe.whereAll('powershell') : [];
  if (pwsh7Paths.length > 0) {
    let verStr = 'PowerShell 7+';
    const verRes = await probe.runExec(pwsh7Paths[0], ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()']);
    if (verRes.code === 0 && verRes.stdout.trim()) {
      verStr = `PowerShell ${verRes.stdout.trim()}`;
    }
    results.push({
      id: 'shell.powershell',
      category: 'shell',
      title: 'PowerShell Runtime Version',
      severity: 'pass',
      summary: `${verStr} detected (${pwsh7Paths[0]})`,
    });
  } else if (isWin && winPsPaths.length > 0) {
    results.push({
      id: 'shell.powershell',
      category: 'shell',
      title: 'PowerShell Runtime Version',
      severity: 'warn',
      summary: 'Only Windows PowerShell 5.1 found; PowerShell 7+ (pwsh) is not installed',
      details: [
        'PowerShell 5.1 lacks `&&` and `||` pipeline chaining operators, causing frequent LLM command failures.',
      ],
      remediation: 'Install PowerShell 7 (`winget install --id Microsoft.PowerShell -e`) or enable `agentwin shim`.',
      fixable: false,
    });
  } else if (!isWin) {
    results.push({
      id: 'shell.powershell',
      category: 'shell',
      title: 'PowerShell Runtime Version',
      severity: 'info',
      summary: 'pwsh not installed (optional on non-Windows hosts)',
    });
  } else {
    results.push({
      id: 'shell.powershell',
      category: 'shell',
      title: 'PowerShell Runtime Version',
      severity: 'fail',
      summary: 'Neither pwsh.exe nor powershell.exe was found on PATH',
      remediation: 'Install PowerShell 7 via winget or check System32 PATH entries.',
    });
  }

  // 3. encoding.utf8
  if (!isWin) {
    results.push({
      id: 'encoding.utf8',
      category: 'encoding',
      title: 'UTF-8 Console & Python Encoding',
      severity: 'pass',
      summary: 'POSIX locale defaults to UTF-8',
    });
  } else {
    const codePage = await probe.getCodePage();
    const pythonUtf8 = probe.env.PYTHONUTF8;
    const issues: string[] = [];
    if (codePage !== null && codePage !== 65001) {
      issues.push(`Active console code page is ${codePage} (expected 65001 UTF-8)`);
    }
    if (pythonUtf8 !== '1') {
      issues.push('PYTHONUTF8 is not set to "1" (Python MCP servers may default to cp1252 and crash on Unicode)');
    }
    if (issues.length === 0) {
      results.push({
        id: 'encoding.utf8',
        category: 'encoding',
        title: 'UTF-8 Console & Python Encoding',
        severity: 'pass',
        summary: `Code page ${codePage ?? 65001} and PYTHONUTF8=1 active`,
      });
    } else {
      results.push({
        id: 'encoding.utf8',
        category: 'encoding',
        title: 'UTF-8 Console & Python Encoding',
        severity: 'warn',
        summary: issues[0],
        details: issues,
        remediation: 'Run `agentwin fix --apply` to persist PYTHONUTF8=1 and switch console code page with `chcp 65001`.',
        fixable: true,
      });
    }
  }

  return results;
}
