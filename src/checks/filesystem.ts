import type { CheckResult, SystemProbe } from '../types.js';

export async function runFilesystemAndGitChecks(probe: SystemProbe): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const isWin = probe.platform === 'win32';

  // 4. fs.longpaths
  const gitLongPaths = await probe.getGitConfig('core.longpaths', 'global');
  if (!isWin) {
    results.push({
      id: 'fs.longpaths',
      category: 'filesystem',
      title: 'Long Path Support (>260 chars)',
      severity: 'pass',
      summary: 'Non-Windows filesystem supports >260 character paths natively',
    });
  } else {
    const regLongPaths = await probe.readRegistryValue(
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem',
      'LongPathsEnabled'
    );
    const osEnabled = regLongPaths === '0x1' || regLongPaths === '1';
    const gitEnabled = gitLongPaths?.toLowerCase() === 'true';

    if (osEnabled && gitEnabled) {
      results.push({
        id: 'fs.longpaths',
        category: 'filesystem',
        title: 'Long Path Support (>260 chars)',
        severity: 'pass',
        summary: 'Windows LongPathsEnabled=1 and git core.longpaths=true',
      });
    } else {
      const missing: string[] = [];
      if (!osEnabled) {
        missing.push(
          `Registry HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem\\LongPathsEnabled is ${regLongPaths ?? 'not 1'}`
        );
      }
      if (!gitEnabled) {
        missing.push(`Git global core.longpaths is ${gitLongPaths ?? 'unset'} (expected true)`);
      }
      results.push({
        id: 'fs.longpaths',
        category: 'filesystem',
        title: 'Long Path Support (>260 chars)',
        severity: !gitEnabled ? 'warn' : 'info',
        summary: missing.join('; '),
        details: [
          'Deep node_modules and agent worktrees frequently exceed Windows MAX_PATH (260 chars).',
        ],
        remediation:
          'Run `agentwin fix --apply` to set `git config --global core.longpaths true` (and enable LongPathsEnabled in elevated PowerShell).',
        fixable: !gitEnabled,
      });
    }
  }

  // 5. git.autocrlf
  const autoCrlf = await probe.getGitConfig('core.autocrlf', 'global');
  if (!isWin) {
    if (autoCrlf === 'true') {
      results.push({
        id: 'git.autocrlf',
        category: 'git',
        title: 'Git Line-Ending Normalization (core.autocrlf)',
        severity: 'warn',
        summary: 'core.autocrlf=true on POSIX can corrupt binary/script line endings',
        remediation: 'Run `git config --global core.autocrlf input`.',
      });
    } else {
      results.push({
        id: 'git.autocrlf',
        category: 'git',
        title: 'Git Line-Ending Normalization (core.autocrlf)',
        severity: 'pass',
        summary: `core.autocrlf=${autoCrlf ?? 'unset (LF default)'}`,
      });
    }
  } else {
    const val = (autoCrlf ?? '').toLowerCase();
    if (val === 'input' || val === 'false') {
      results.push({
        id: 'git.autocrlf',
        category: 'git',
        title: 'Git Line-Ending Normalization (core.autocrlf)',
        severity: 'pass',
        summary: `core.autocrlf=${val} (prevents CRLF churn in agent patches & shell scripts)`,
      });
    } else {
      results.push({
        id: 'git.autocrlf',
        category: 'git',
        title: 'Git Line-Ending Normalization (core.autocrlf)',
        severity: 'warn',
        summary: `core.autocrlf is ${autoCrlf ?? 'unset'} — CRLF conversion often breaks exact-match file edits and .sh scripts`,
        details: [
          'AI coding agents rely on exact string matching (`edit_file` / unified diffs); automatic CRLF conversion causes patch mismatches.',
        ],
        remediation: 'Set `git config --global core.autocrlf input` and use `.gitattributes` (`* text=auto eol=lf`).',
      });
    }
  }

  // 6. git.symlinks
  const symlinks = await probe.getGitConfig('core.symlinks', 'global');
  if (!isWin) {
    results.push({
      id: 'git.symlinks',
      category: 'git',
      title: 'Git Symbolic Links Support',
      severity: 'pass',
      summary: 'POSIX symlinks enabled',
    });
  } else {
    const devMode = await probe.readRegistryValue(
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock',
      'AllowDevelopmentWithoutDevMode'
    );
    const devModeOn = devMode === '0x1' || devMode === '1';
    const gitSymOn = symlinks?.toLowerCase() === 'true';

    if (gitSymOn && devModeOn) {
      results.push({
        id: 'git.symlinks',
        category: 'git',
        title: 'Git Symbolic Links Support',
        severity: 'pass',
        summary: 'Windows Developer Mode enabled and git core.symlinks=true',
      });
    } else {
      const notes: string[] = [];
      if (!devModeOn) notes.push('Windows Developer Mode is off (unprivileged symlink creation will fail)');
      if (!gitSymOn) notes.push(`git core.symlinks is ${symlinks ?? 'unset'}`);
      results.push({
        id: 'git.symlinks',
        category: 'git',
        title: 'Git Symbolic Links Support',
        severity: 'info',
        summary: notes.join('; '),
        details: [
          'Monorepos and skills directories often use symlinks; without Developer Mode, Git checks them out as plain text stubs.',
        ],
        remediation:
          'Enable Windows Developer Mode in Settings -> System -> For developers, then run `git config --global core.symlinks true`.',
      });
    }
  }

  // 7. git.ssl-schannel
  if (!isWin) {
    results.push({
      id: 'git.ssl-schannel',
      category: 'git',
      title: 'Git HTTPS TLS Backend (Schannel vs OpenSSL)',
      severity: 'pass',
      summary: 'Non-Windows Git uses native TLS trust store',
    });
  } else {
    const sslBackend = (await probe.getGitConfig('http.sslBackend', 'effective'))?.toLowerCase();
    const hasProxyOrCustomCa = Boolean(
      probe.env.HTTPS_PROXY ||
        probe.env.https_proxy ||
        probe.env.HTTP_PROXY ||
        probe.env.http_proxy ||
        probe.env.NODE_EXTRA_CA_CERTS
    );
    if (sslBackend === 'openssl') {
      results.push({
        id: 'git.ssl-schannel',
        category: 'git',
        title: 'Git HTTPS TLS Backend (Schannel vs OpenSSL)',
        severity: 'pass',
        summary: 'http.sslBackend=openssl (avoids Windows Schannel SEC_E_UNTRUSTED_ROOT failures)',
      });
    } else if (sslBackend === 'schannel') {
      results.push({
        id: 'git.ssl-schannel',
        category: 'git',
        title: 'Git HTTPS TLS Backend (Schannel vs OpenSSL)',
        severity: hasProxyOrCustomCa ? 'warn' : 'info',
        summary: hasProxyOrCustomCa
          ? 'http.sslBackend=schannel with proxy/custom CA active — git push/clone often fails with SEC_E_UNTRUSTED_ROOT'
          : 'http.sslBackend=schannel (Windows default — may trigger SEC_E_UNTRUSTED_ROOT behind VPNs, proxies, or antivirus HTTPS scanning)',
        details: [
          'Git for Windows defaults to Schannel, which fails when certificates diverge from the Windows root store even if Node/gh succeed.',
        ],
        remediation:
          'Run `agentwin fix --only git.ssl-schannel --apply` or `git config --global http.sslBackend openssl`.',
        fixable: true,
      });
    } else {
      results.push({
        id: 'git.ssl-schannel',
        category: 'git',
        title: 'Git HTTPS TLS Backend (Schannel vs OpenSSL)',
        severity: 'pass',
        summary: `http.sslBackend=${sslBackend ?? 'default'}`,
      });
    }
  }

  return results;
}
