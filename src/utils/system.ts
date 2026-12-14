import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ExecOutput, SystemProbe } from '../types.js';

export function execCmd(
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}
): Promise<ExecOutput> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts.cwd,
        timeout: opts.timeoutMs ?? 8000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: opts.env ?? process.env,
      },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as NodeJS.ErrnoException).code === 'number'
            ? ((error as NodeJS.ErrnoException).code as unknown as number)
            : error
              ? 1
              : 0;
        resolve({
          code: exitCode,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? (error ? error.message : '')),
        });
      }
    );
  });
}

export function createRealSystemProbe(cwd = process.cwd()): SystemProbe {
  const platform = process.platform;
  const homedir = os.homedir();
  const osRelease = os.release();

  const probe: SystemProbe = {
    platform,
    osRelease,
    homedir,
    cwd,
    env: { ...process.env },

    async runExec(cmd, args, opts) {
      return execCmd(cmd, args, { cwd: opts?.cwd ?? cwd, timeoutMs: opts?.timeoutMs });
    },

    async whereAll(bin) {
      const locator = platform === 'win32' ? 'where.exe' : 'which';
      const args = platform === 'win32' ? [bin] : ['-a', bin];
      const res = await execCmd(locator, args, { timeoutMs: 4000 });
      if (res.code !== 0) return [];
      return res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    },

    async readRegistryValue(hiveAndKey, valueName) {
      if (platform !== 'win32') return null;
      const res = await execCmd('reg.exe', ['query', hiveAndKey, '/v', valueName], {
        timeoutMs: 4000,
      });
      if (res.code !== 0) return null;
      const lines = res.stdout.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith(valueName)) {
          const parts = trimmed.split(/\s{2,}/);
          if (parts.length >= 3) {
            return parts.slice(2).join(' ').trim();
          }
        }
      }
      return null;
    },

    async getGitConfig(key, scope = 'global', targetCwd = cwd) {
      const args = ['config'];
      if (scope === 'global') args.push('--global');
      if (scope === 'local') args.push('--local');
      args.push('--get', key);
      const res = await execCmd('git', args, { cwd: targetCwd, timeoutMs: 4000 });
      if (res.code !== 0) return null;
      const val = res.stdout.trim();
      return val.length > 0 ? val : null;
    },

    async findGitBash() {
      const envBash = process.env.CLAUDE_CODE_GIT_BASH_PATH;
      if (envBash) {
        try {
          await fs.access(envBash);
          return envBash;
        } catch {
          // continue searching
        }
      }
      if (platform !== 'win32') {
        const bins = await probe.whereAll('bash');
        return bins[0] ?? null;
      }
      const candidates = [
        'C:\\Program Files\\Git\\bin\\bash.exe',
        'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
        'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
        path.join(homedir, 'AppData', 'Local', 'Programs', 'Git', 'bin', 'bash.exe'),
        path.join(homedir, 'scoop', 'apps', 'git', 'current', 'bin', 'bash.exe'),
        'C:\\tools\\git\\bin\\bash.exe',
      ];
      for (const candidate of candidates) {
        try {
          await fs.access(candidate);
          return candidate;
        } catch {
          // try next
        }
      }
      const gitPaths = await probe.whereAll('git');
      for (const gp of gitPaths) {
        const root = path.resolve(path.dirname(gp), '..');
        const derived = path.join(root, 'bin', 'bash.exe');
        try {
          await fs.access(derived);
          return derived;
        } catch {
          // continue
        }
      }
      return null;
    },

    async getCodePage() {
      if (platform !== 'win32') return 65001;
      const res = await execCmd('chcp.com', [], { timeoutMs: 3000 });
      const m = res.stdout.match(/(\d{3,5})/);
      return m ? Number(m[1]) : null;
    },

    async fileExists(filePath) {
      try {
        await fs.access(filePath);
        return true;
      } catch {
        return false;
      }
    },

    async readFile(filePath) {
      try {
        return await fs.readFile(filePath, 'utf8');
      } catch {
        return null;
      }
    },

    async isPathGitIgnored(relPath, targetCwd) {
      const inside = await execCmd('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: targetCwd,
        timeoutMs: 3000,
      });
      if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
        return null;
      }
      const check = await execCmd('git', ['check-ignore', '-q', relPath], {
        cwd: targetCwd,
        timeoutMs: 3000,
      });
      return check.code === 0;
    },
  };

  return probe;
}
