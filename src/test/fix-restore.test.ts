import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { restoreBackup, runFix } from '../fix/index.js';
import type { SystemProbe } from '../types.js';

test('runFix supports --dry-run, creates timestamped backup on --apply, patches JSON & TOML, and restores cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentwin-fix-test-'));
  try {
    const homeDir = path.join(tmpDir, 'home');
    const repoDir = path.join(tmpDir, 'repo');
    const backupsRoot = path.join(homeDir, '.agentwin', 'backups');
    await fs.mkdir(path.join(homeDir, '.codex'), { recursive: true });
    await fs.mkdir(repoDir, { recursive: true });

    const mcpJsonPath = path.join(repoDir, '.mcp.json');
    const codexTomlPath = path.join(homeDir, '.codex', 'config.toml');

    const originalJson = JSON.stringify(
      {
        mcpServers: {
          filesystem: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
          },
        },
      },
      null,
      2
    );
    const originalToml = `# Codex config\n[mcp_servers.memory]\ncommand = "npx"\nargs = ["-y", "@modelcontextprotocol/server-memory"]\n`;

    await fs.writeFile(mcpJsonPath, originalJson, 'utf8');
    await fs.writeFile(codexTomlPath, originalToml, 'utf8');

    const probe: SystemProbe = {
      platform: 'win32',
      osRelease: '10.0.26100',
      homedir: homeDir,
      cwd: repoDir,
      env: {
        PYTHONUTF8: '1',
        CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
      },
      async runExec() {
        return { code: 0, stdout: '7.4.0\n', stderr: '' };
      },
      async whereAll() {
        return ['C:\\Windows\\System32\\cmd.exe'];
      },
      async readRegistryValue() {
        return '0x1';
      },
      async getGitConfig() {
        return 'true';
      },
      async findGitBash() {
        return 'C:\\Program Files\\Git\\bin\\bash.exe';
      },
      async getCodePage() {
        return 65001;
      },
      async fileExists(p) {
        try {
          await fs.access(p);
          return true;
        } catch {
          return false;
        }
      },
      async readFile(p) {
        try {
          return await fs.readFile(p, 'utf8');
        } catch {
          return null;
        }
      },
      async isPathGitIgnored() {
        return true;
      },
    };

    // 1. Dry-run must NOT modify files
    const dryRes = await runFix(probe, { apply: false, cwd: repoDir, backupsRoot });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.planned.length, 2);
    assert.equal(await fs.readFile(mcpJsonPath, 'utf8'), originalJson);
    assert.equal(await fs.readFile(codexTomlPath, 'utf8'), originalToml);

    // 2. Apply must create backup + modify both files
    const applyRes = await runFix(probe, { apply: true, cwd: repoDir, backupsRoot });
    assert.equal(applyRes.dryRun, false);
    assert.equal(applyRes.applied.length, 2);
    assert.ok(applyRes.backupId);

    const updatedJson = JSON.parse(await fs.readFile(mcpJsonPath, 'utf8')) as {
      mcpServers: { filesystem: { command: string; args: string[] } };
    };
    assert.equal(updatedJson.mcpServers.filesystem.command, 'cmd');
    assert.deepEqual(updatedJson.mcpServers.filesystem.args, [
      '/c',
      'npx',
      '-y',
      '@modelcontextprotocol/server-filesystem',
      '.',
    ]);

    const updatedToml = await fs.readFile(codexTomlPath, 'utf8');
    assert.ok(updatedToml.includes('command = "cmd"'));
    assert.ok(updatedToml.includes('args = ["/c", "npx", "-y", "@modelcontextprotocol/server-memory"]'));

    // 3. Restore must revert files back to exact original bytes
    const restored = await restoreBackup(backupsRoot, applyRes.backupId);
    assert.equal(restored.restoredFiles.length, 2);
    assert.equal(await fs.readFile(mcpJsonPath, 'utf8'), originalJson);
    assert.equal(await fs.readFile(codexTomlPath, 'utf8'), originalToml);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
