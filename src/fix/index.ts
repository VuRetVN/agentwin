import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { runDoctor } from '../checks/index.js';
import { parseJsonc } from '../parsers/configs.js';
import { patchCodexMcpNpxInToml } from '../parsers/toml.js';
import type {
  BackupManifest,
  BackupManifestEntry,
  FixAction,
  FixResult,
  SystemProbe,
} from '../types.js';

export function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function getBackupsRoot(homedir: string): string {
  return path.join(homedir, '.agentwin', 'backups');
}

function isNpxCommand(cmd: string): boolean {
  const base = path.win32.basename(cmd).toLowerCase();
  return base === 'npx' || base === 'npx.cmd';
}

export function patchJsonMcpNpx(rawJson: string): { updated: string; count: number } {
  const parsed = parseJsonc(rawJson);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { updated: rawJson, count: 0 };
  }
  const root = parsed as Record<string, unknown>;
  let count = 0;

  const patchServerMap = (mapCandidate: unknown) => {
    if (!mapCandidate || typeof mapCandidate !== 'object' || Array.isArray(mapCandidate)) return;
    for (const srvVal of Object.values(mapCandidate as Record<string, unknown>)) {
      if (!srvVal || typeof srvVal !== 'object' || Array.isArray(srvVal)) continue;
      const srv = srvVal as Record<string, unknown>;
      if (typeof srv.command === 'string' && isNpxCommand(srv.command)) {
        const oldArgs = Array.isArray(srv.args) ? srv.args.map((a) => String(a)) : [];
        srv.command = 'cmd';
        srv.args = ['/c', 'npx', ...oldArgs];
        count++;
      }
    }
  };

  patchServerMap(root.mcpServers);
  patchServerMap(root.servers);

  if (root.projects && typeof root.projects === 'object' && !Array.isArray(root.projects)) {
    for (const projCfg of Object.values(root.projects as Record<string, unknown>)) {
      if (projCfg && typeof projCfg === 'object' && !Array.isArray(projCfg)) {
        patchServerMap((projCfg as Record<string, unknown>).mcpServers);
      }
    }
  }

  if (count === 0) return { updated: rawJson, count: 0 };
  const eol = rawJson.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(root, null, 2).replace(/\n/g, eol) + eol;
  return { updated: serialized, count };
}

export interface FixOptions {
  apply?: boolean;
  only?: string;
  cwd?: string;
  backupsRoot?: string;
}

export async function runFix(probe: SystemProbe, opts: FixOptions = {}): Promise<FixResult> {
  const apply = Boolean(opts.apply);
  const cwd = opts.cwd ?? probe.cwd;
  const backupsRoot = opts.backupsRoot ?? getBackupsRoot(probe.homedir);
  const report = await runDoctor(probe, { cwd });

  const planned: FixAction[] = [];
  const filePatches = new Map<string, string>();
  const envChanges: Array<{ name: string; value: string }> = [];
  let setGitLongPaths = false;
  let setGitSslOpenSsl = false;

  const wants = (checkId: string) => !opts.only || opts.only === checkId;

  // 1. shell.git-bash
  const gitBashCheck = report.checks.find((c) => c.id === 'shell.git-bash');
  if (wants('shell.git-bash') && gitBashCheck && gitBashCheck.severity !== 'pass' && gitBashCheck.fixable) {
    const bashPath = await probe.findGitBash();
    if (bashPath) {
      planned.push({
        id: 'fix.shell.git-bash',
        checkId: 'shell.git-bash',
        description: `Set user environment variable CLAUDE_CODE_GIT_BASH_PATH=${bashPath}`,
        target: 'HKCU\\Environment\\CLAUDE_CODE_GIT_BASH_PATH',
        kind: 'env',
        preview: `setx CLAUDE_CODE_GIT_BASH_PATH "${bashPath}"`,
      });
      envChanges.push({ name: 'CLAUDE_CODE_GIT_BASH_PATH', value: bashPath });
    }
  }

  // 2. encoding.utf8
  const encodingCheck = report.checks.find((c) => c.id === 'encoding.utf8');
  if (wants('encoding.utf8') && encodingCheck && encodingCheck.severity !== 'pass' && encodingCheck.fixable) {
    if (probe.env.PYTHONUTF8 !== '1') {
      planned.push({
        id: 'fix.encoding.utf8',
        checkId: 'encoding.utf8',
        description: 'Set user environment variable PYTHONUTF8=1 for UTF-8 Python/MCP stdio',
        target: 'HKCU\\Environment\\PYTHONUTF8',
        kind: 'env',
        preview: 'setx PYTHONUTF8 "1"',
      });
      envChanges.push({ name: 'PYTHONUTF8', value: '1' });
    }
  }

  // 3. fs.longpaths
  const longPathsCheck = report.checks.find((c) => c.id === 'fs.longpaths');
  if (wants('fs.longpaths') && longPathsCheck && longPathsCheck.severity !== 'pass' && longPathsCheck.fixable) {
    planned.push({
      id: 'fix.fs.longpaths',
      checkId: 'fs.longpaths',
      description: 'Enable Git global long paths (`core.longpaths = true`)',
      target: '~/.gitconfig',
      kind: 'git-config',
      preview: 'git config --global core.longpaths true',
    });
    setGitLongPaths = true;
  }

  // 3b. git.ssl-schannel (auto-applied when warning/failing, or explicitly requested via --only)
  const sslCheck = report.checks.find((c) => c.id === 'git.ssl-schannel');
  if (
    wants('git.ssl-schannel') &&
    sslCheck &&
    sslCheck.fixable &&
    (sslCheck.severity === 'warn' || sslCheck.severity === 'fail' || opts.only === 'git.ssl-schannel')
  ) {
    planned.push({
      id: 'fix.git.ssl-schannel',
      checkId: 'git.ssl-schannel',
      description: 'Switch Git HTTPS TLS backend from Schannel to OpenSSL (`http.sslBackend = openssl`)',
      target: '~/.gitconfig',
      kind: 'git-config',
      preview: 'git config --global http.sslBackend openssl',
    });
    setGitSslOpenSsl = true;
  }

  // 4. mcp.npx-windows
  if (wants('mcp.npx-windows') && probe.platform === 'win32') {
    for (const cfg of report.configs) {
      if (cfg.parseError) continue;
      const npxServers = cfg.servers.filter((s) => s.command && isNpxCommand(s.command));
      if (npxServers.length === 0) continue;

      const rawContent = await probe.readFile(cfg.path);
      if (rawContent === null) continue;

      if (cfg.format === 'toml') {
        let patchedToml = rawContent;
        for (const srv of npxServers) {
          patchedToml = patchCodexMcpNpxInToml(patchedToml, srv.name);
        }
        if (patchedToml !== rawContent) {
          filePatches.set(cfg.path, patchedToml);
          planned.push({
            id: `fix.mcp.npx-windows:${cfg.path}`,
            checkId: 'mcp.npx-windows',
            description: `Wrap ${npxServers.length} npx MCP server(s) with \`cmd /c\` in ${cfg.path}`,
            target: cfg.path,
            kind: 'file',
            preview: npxServers.map((s) => `[mcp_servers.${s.name}] command = "cmd", args = ["/c", "npx", ...]`).join('; '),
          });
        }
      } else {
        const { updated, count } = patchJsonMcpNpx(rawContent);
        if (count > 0 && updated !== rawContent) {
          filePatches.set(cfg.path, updated);
          planned.push({
            id: `fix.mcp.npx-windows:${cfg.path}`,
            checkId: 'mcp.npx-windows',
            description: `Wrap ${count} npx MCP server(s) with \`cmd /c\` in ${cfg.path}`,
            target: cfg.path,
            kind: 'file',
            preview: npxServers.map((s) => `"${s.name}": { "command": "cmd", "args": ["/c", "npx", ...] }`).join('; '),
          });
        }
      }
    }
  }

  if (!apply || planned.length === 0) {
    return {
      dryRun: !apply,
      planned,
      applied: [],
      skipped: [],
      errors: [],
    };
  }

  // Create timestamped backup directory & manifest BEFORE modifying any file
  const backupId = formatBackupTimestamp();
  const backupDir = path.join(backupsRoot, backupId);
  await fs.mkdir(backupDir, { recursive: true });

  const backupFiles: BackupManifestEntry[] = [];
  let fileIndex = 0;

  for (const targetPath of filePatches.keys()) {
    fileIndex++;
    const safeName = `${fileIndex}_${path.basename(targetPath)}`;
    const backupFilePath = path.join(backupDir, safeName);
    let existedBefore = false;
    try {
      const existingContent = await fs.readFile(targetPath, 'utf8');
      existedBefore = true;
      await fs.writeFile(backupFilePath, existingContent, 'utf8');
    } catch {
      existedBefore = false;
    }
    backupFiles.push({
      originalPath: targetPath,
      backupRelPath: safeName,
      existedBefore,
    });
  }

  const manifest: BackupManifest = {
    id: backupId,
    createdAt: new Date().toISOString(),
    cwd,
    actions: planned,
    files: backupFiles,
  };
  await fs.writeFile(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const applied: FixAction[] = [];
  const errors: Array<{ id: string; error: string }> = [];

  // Apply file patches
  for (const [targetPath, newContent] of filePatches.entries()) {
    const action = planned.find((a) => a.kind === 'file' && a.target === targetPath)!;
    try {
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, newContent, 'utf8');
      applied.push(action);
    } catch (err) {
      errors.push({
        id: action.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Apply git config
  if (setGitLongPaths) {
    const action = planned.find((a) => a.id === 'fix.fs.longpaths')!;
    const res = await probe.runExec('git', ['config', '--global', 'core.longpaths', 'true']);
    if (res.code === 0) {
      applied.push(action);
    } else {
      errors.push({ id: action.id, error: res.stderr || 'git config failed' });
    }
  }

  if (setGitSslOpenSsl) {
    const action = planned.find((a) => a.id === 'fix.git.ssl-schannel')!;
    const res = await probe.runExec('git', ['config', '--global', 'http.sslBackend', 'openssl']);
    if (res.code === 0) {
      applied.push(action);
    } else {
      errors.push({ id: action.id, error: res.stderr || 'git config http.sslBackend failed' });
    }
  }

  // Apply user env vars on Windows
  for (const envVar of envChanges) {
    const action = planned.find((a) => a.target.endsWith(`\\${envVar.name}`))!;
    if (probe.platform === 'win32') {
      const res = await probe.runExec('setx', [envVar.name, envVar.value]);
      if (res.code === 0) {
        applied.push(action);
      } else {
        errors.push({ id: action.id, error: res.stderr || `setx ${envVar.name} failed` });
      }
    } else {
      applied.push(action);
    }
  }

  return {
    dryRun: false,
    backupId,
    backupDir,
    planned,
    applied,
    skipped: [],
    errors,
  };
}

export async function listBackups(backupsRoot: string): Promise<BackupManifest[]> {
  try {
    const entries = await fs.readdir(backupsRoot, { withFileTypes: true });
    const manifests: BackupManifest[] = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const manifestPath = path.join(backupsRoot, ent.name, 'manifest.json');
      try {
        const raw = await fs.readFile(manifestPath, 'utf8');
        manifests.push(JSON.parse(raw) as BackupManifest);
      } catch {
        // ignore invalid folder
      }
    }
    return manifests.sort((a, b) => b.id.localeCompare(a.id));
  } catch {
    return [];
  }
}

export async function restoreBackup(
  backupsRoot: string,
  backupId?: string
): Promise<{ restoredId: string; restoredFiles: string[]; backupDir: string }> {
  const all = await listBackups(backupsRoot);
  if (all.length === 0) {
    throw new Error(`No backups found in ${backupsRoot}`);
  }
  const target = backupId ? all.find((b) => b.id === backupId) : all[0];
  if (!target) {
    throw new Error(`Backup "${backupId}" not found. Available: ${all.map((b) => b.id).join(', ')}`);
  }

  const backupDir = path.join(backupsRoot, target.id);
  const restoredFiles: string[] = [];

  for (const fileEntry of target.files) {
    if (fileEntry.existedBefore) {
      const savedContent = await fs.readFile(path.join(backupDir, fileEntry.backupRelPath), 'utf8');
      await fs.mkdir(path.dirname(fileEntry.originalPath), { recursive: true });
      await fs.writeFile(fileEntry.originalPath, savedContent, 'utf8');
      restoredFiles.push(fileEntry.originalPath);
    } else {
      try {
        await fs.unlink(fileEntry.originalPath);
        restoredFiles.push(fileEntry.originalPath);
      } catch {
        // already removed
      }
    }
  }

  return {
    restoredId: target.id,
    restoredFiles,
    backupDir,
  };
}
