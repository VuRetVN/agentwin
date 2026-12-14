import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_CHECK_IDS, runDoctor } from '../checks/index.js';
import type { ExecOutput, SystemProbe } from '../types.js';

function createFakeProbe(overrides: {
  platform?: NodeJS.Platform;
  cwd?: string;
  homedir?: string;
  env?: Record<string, string | undefined>;
  files?: Record<string, string>;
  bins?: Record<string, string[]>;
  registry?: Record<string, string>;
  gitConfig?: Record<string, string>;
  gitBash?: string | null;
  codePage?: number | null;
}): SystemProbe {
  const files = overrides.files ?? {};
  const bins = overrides.bins ?? {
    node: ['C:\\Program Files\\nodejs\\node.exe'],
    git: ['C:\\Program Files\\Git\\cmd\\git.exe'],
    pwsh: ['C:\\Program Files\\PowerShell\\7\\pwsh.exe'],
    wsl: ['C:\\Windows\\System32\\wsl.exe'],
    cmd: ['C:\\Windows\\System32\\cmd.exe'],
  };
  const registry = overrides.registry ?? {
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem::LongPathsEnabled': '0x1',
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock::AllowDevelopmentWithoutDevMode': '0x1',
  };
  const gitConfig = overrides.gitConfig ?? {
    'core.longpaths': 'true',
    'core.autocrlf': 'input',
    'core.symlinks': 'true',
    'http.sslBackend': 'openssl',
  };

  return {
    platform: overrides.platform ?? 'win32',
    osRelease: '10.0.26100',
    homedir: overrides.homedir ?? 'C:\\Users\\dev',
    cwd: overrides.cwd ?? 'C:\\Users\\dev\\repo',
    env: overrides.env ?? {
      APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
      CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
      PYTHONUTF8: '1',
    },
    async runExec(cmd, args): Promise<ExecOutput> {
      if (args.includes('--version')) {
        return { code: 0, stdout: 'v22.5.0\n', stderr: '' };
      }
      if (args.some((a) => a.includes('PSVersionTable'))) {
        return { code: 0, stdout: '7.4.6\n', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
    async whereAll(bin) {
      return bins[bin] ?? [];
    },
    async readRegistryValue(hiveAndKey, valueName) {
      return registry[`${hiveAndKey}::${valueName}`] ?? null;
    },
    async getGitConfig(key) {
      return gitConfig[key] ?? null;
    },
    async findGitBash() {
      return overrides.gitBash !== undefined
        ? overrides.gitBash
        : 'C:\\Program Files\\Git\\bin\\bash.exe';
    },
    async getCodePage() {
      return overrides.codePage !== undefined ? overrides.codePage : 65001;
    },
    async fileExists(filePath) {
      return Object.prototype.hasOwnProperty.call(files, filePath);
    },
    async readFile(filePath) {
      return files[filePath] ?? null;
    },
    async isPathGitIgnored() {
      return true;
    },
  };
}

test('runDoctor executes all 16 checks and scores 100 on a healthy Windows environment', async () => {
  const probe = createFakeProbe({});
  const report = await runDoctor(probe);

  assert.equal(report.checks.length, 16);
  assert.deepEqual(
    report.checks.map((c) => c.id),
    [...ALL_CHECK_IDS]
  );
  assert.equal(report.score, 100);
  assert.equal(report.counts.fail, 0);
  assert.equal(report.counts.warn, 0);
});

test('runDoctor catches Windows MCP npx issues, plaintext secrets (masked), bash hooks, and encoding problems', async () => {
  const probe = createFakeProbe({
    env: {
      APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
      PYTHONUTF8: '0',
    },
    codePage: 437,
    files: {
      'C:\\Users\\dev\\repo\\.mcp.json': JSON.stringify({
        mcpServers: {
          github: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-github', '/mnt/c/Users/dev/repo'],
            env: {
              GITHUB_TOKEN: 'ghp_1234567890abcdefghijklmnop',
            },
          },
        },
      }),
      'C:\\Users\\dev\\repo\\.claude\\settings.json': JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash',
              hooks: [{ type: 'command', command: './scripts/check.sh' }],
            },
          ],
        },
      }),
    },
  });

  const report = await runDoctor(probe);
  const byId = new Map(report.checks.map((c) => [c.id, c]));

  assert.equal(byId.get('mcp.npx-windows')?.severity, 'fail');
  assert.equal(byId.get('mcp.unix-paths')?.severity, 'warn');
  assert.equal(byId.get('encoding.utf8')?.severity, 'warn');
  assert.equal(byId.get('hooks.bash-on-windows')?.severity, 'warn');

  const secretCheck = byId.get('config.plaintext-secrets');
  assert.equal(secretCheck?.severity, 'warn');
  const joinedDetails = (secretCheck?.details ?? []).join('\n');
  assert.ok(!joinedDetails.includes('ghp_1234567890abcdefghijklmnop'), 'Secret must never appear in plaintext');
  assert.ok(joinedDetails.includes('ghp_...mnop'), 'Secret must be masked');
});

test('runDoctor flags git.ssl-schannel as warn when proxy is active and info otherwise', async () => {
  const warnProbe = createFakeProbe({
    env: {
      APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
      CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
      PYTHONUTF8: '1',
      HTTPS_PROXY: 'http://127.0.0.1:7890',
    },
    gitConfig: {
      'core.longpaths': 'true',
      'core.autocrlf': 'input',
      'core.symlinks': 'true',
      'http.sslBackend': 'schannel',
    },
  });
  const warnReport = await runDoctor(warnProbe);
  const sslWarn = warnReport.checks.find((c) => c.id === 'git.ssl-schannel');
  assert.equal(sslWarn?.severity, 'warn');
  assert.equal(sslWarn?.fixable, true);

  const infoProbe = createFakeProbe({
    gitConfig: {
      'core.longpaths': 'true',
      'core.autocrlf': 'input',
      'core.symlinks': 'true',
      'http.sslBackend': 'schannel',
    },
  });
  const infoReport = await runDoctor(infoProbe);
  const sslInfo = infoReport.checks.find((c) => c.id === 'git.ssl-schannel');
  assert.equal(sslInfo?.severity, 'info');
  assert.equal(sslInfo?.fixable, true);
});
