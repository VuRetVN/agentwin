import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '..', 'cli.js');

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, NO_COLOR: '1' },
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

test('CLI --version prints semantic version and exits 0', () => {
  const res = runCli(['--version']);
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '0.1.1');
});

test('CLI --help prints usage and subcommands', () => {
  const res = runCli(['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /agentwin/);
  assert.match(res.stdout, /mcp-bench/);
  assert.match(res.stdout, /--strict/);
});

test('CLI handles boolean flags placed before subcommand (--json doctor)', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agentwin-cli-'));
  try {
    const res = runCli(['--json', '--no-color', 'doctor', '--cwd', tmp]);
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.checks.length, 16);
    assert.equal(typeof parsed.score, 'number');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('CLI shim test outputs JSON transform for WSL/POSIX command on Windows', () => {
  const res = runCli(['shim', 'test', 'cat /mnt/c/proj/a.ts 2>/dev/null && echo hi', '--json']);
  assert.equal(res.status, 0, `stderr: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.changed, true);
  assert.match(parsed.transformedCommand, /C:\\proj\\a\.ts/);
  assert.match(parsed.transformedCommand, /\$null/);
});
