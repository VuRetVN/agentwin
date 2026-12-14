import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatBackupTimestamp, getBackupsRoot } from '../fix/index.js';
import { parseJsonc } from '../parsers/configs.js';
import type { BackupManifest, ShimTransformResult } from '../types.js';

export interface ShimOptions {
  platform?: NodeJS.Platform;
  shellFlavor?: 'powershell5' | 'pwsh7' | 'cmd' | 'bash';
  rewriteAndOr?: boolean;
}

/**
 * Pure Node.js cross-shell path & command sanitizer.
 * Fixes:
 * 1. Corrupted mixed paths like `C:\mnt\c\Users\...` or `C:/mnt/c/Users/...` -> `C:\Users\...`
 * 2. WSL mount paths `/mnt/c/Users/...` -> `C:\Users\...` (or forward slash depending on target)
 * 3. `/dev/null` redirections (`2>/dev/null`, `>/dev/null`, `1>/dev/null`, `&>/dev/null`) -> `$null` (PowerShell) or `NUL` (cmd)
 * 4. PowerShell 5.1 `&&` / `||` pipeline chaining warnings or automatic semicolon / `$LASTEXITCODE` rewrites
 */
export function sanitizeShellCommand(
  rawCommand: string,
  opts: ShimOptions = {}
): ShimTransformResult {
  const platform = opts.platform ?? process.platform;
  const shellFlavor =
    opts.shellFlavor ?? (platform === 'win32' ? 'powershell5' : 'bash');
  const rewriteAndOr = opts.rewriteAndOr ?? (shellFlavor === 'powershell5');

  if (platform !== 'win32' && shellFlavor === 'bash') {
    return {
      originalCommand: rawCommand,
      transformedCommand: rawCommand,
      changed: false,
      changes: [],
      warnings: [],
    };
  }

  let cmd = rawCommand;
  const changes: string[] = [];
  const warnings: string[] = [];

  // 1. Fix corrupted drive + /mnt/<drive>/ hybrids: e.g. C:\mnt\c\foo or C:/mnt/c/foo -> C:\foo
  const hybridDriveRegex = /\b([a-zA-Z]):[\\/]mnt[\\/]\1([\\/][^\s"'`;&|<>]*)/gi;
  const afterHybrid = cmd.replace(hybridDriveRegex, (_, drive: string, rest: string) => {
    const winRest = rest.replace(/\//g, '\\');
    return `${drive.toUpperCase()}:${winRest}`;
  });
  if (afterHybrid !== cmd) {
    changes.push('Normalized hybrid drive+WSL path (`X:\\mnt\\x\\...` -> `X:\\...`)');
    cmd = afterHybrid;
  }

  // 2. Convert WSL `/mnt/<drive>/...` paths to native Windows `<DRIVE>:\...`
  const wslMountRegex = /(^|[\s"'=:(])\/mnt\/([a-zA-Z])(\/[^\s"'`;&|<>]*|(?=$|[\s"'`;)&|<>]))/g;
  const afterWsl = cmd.replace(
    wslMountRegex,
    (_, prefix: string, drive: string, rest: string) => {
      const winRest = rest ? rest.replace(/\//g, '\\') : '\\';
      return `${prefix}${drive.toUpperCase()}:${winRest}`;
    }
  );
  if (afterWsl !== cmd) {
    changes.push('Converted WSL `/mnt/<drive>/...` path(s) to Windows `<DRIVE>:\\...`');
    cmd = afterWsl;
  }

  // 3. Convert `/dev/null` redirections for PowerShell or cmd.exe
  const nullSink = shellFlavor === 'cmd' ? 'NUL' : '$null';
  const devNullRedirectRegex = /(&>|2>|1>|>)\s*\/dev\/null\b/g;
  const afterDevNull = cmd.replace(devNullRedirectRegex, (_, op: string) => {
    if (op === '&>' && shellFlavor !== 'cmd') {
      return `*> ${nullSink}`;
    }
    return `${op}${nullSink}`;
  });
  if (afterDevNull !== cmd) {
    changes.push(`Replaced \`/dev/null\` redirection with \`${nullSink}\``);
    cmd = afterDevNull;
  }

  // Standalone /dev/null argument
  const standaloneDevNull = /(^|\s)\/dev\/null(?=$|\s)/g;
  const afterStandaloneNull = cmd.replace(standaloneDevNull, `$1${nullSink}`);
  if (afterStandaloneNull !== cmd) {
    changes.push(`Replaced standalone \`/dev/null\` with \`${nullSink}\``);
    cmd = afterStandaloneNull;
  }

  // 4. Handle `&&` and `||` outside quotes for Windows PowerShell 5.1
  if (shellFlavor === 'powershell5') {
    const hasAnd = hasUnquotedToken(cmd, '&&');
    const hasOr = hasUnquotedToken(cmd, '||');
    if (hasAnd || hasOr) {
      if (rewriteAndOr) {
        const rewritten = rewriteChainOperatorsForPs5(cmd);
        if (rewritten !== cmd) {
          changes.push('Rewrote `&&`/`||` chaining for PowerShell 5.1 compatibility');
          cmd = rewritten;
        }
      } else {
        warnings.push(
          'Command uses `&&` or `||` which fails in Windows PowerShell 5.1 (upgrade to pwsh 7+ or enable rewriteAndOr).'
        );
      }
    }
  }

  return {
    originalCommand: rawCommand,
    transformedCommand: cmd,
    changed: cmd !== rawCommand,
    changes,
    warnings,
  };
}

function hasUnquotedToken(input: string, token: string): boolean {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && input.startsWith(token, i)) {
      return true;
    }
  }
  return false;
}

function rewriteChainOperatorsForPs5(input: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      out += ch;
      i++;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      out += ch;
      i++;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (input.startsWith('&&', i)) {
        out = out.trimEnd() + '; if ($?) { ';
        // Find end of next segment or end of string
        const rest = input.slice(i + 2).trimStart();
        const rewrittenRest = rewriteChainOperatorsForPs5(rest);
        return out + rewrittenRest + ' }';
      }
      if (input.startsWith('||', i)) {
        out = out.trimEnd() + '; if (-not $?) { ';
        const rest = input.slice(i + 2).trimStart();
        const rewrittenRest = rewriteChainOperatorsForPs5(rest);
        return out + rewrittenRest + ' }';
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Processes a Claude Code `PreToolUse` hook JSON payload from stdin and returns
 * the updated hook JSON output string (or empty string if pass-through).
 */
export function processClaudePreToolUseHook(
  stdinJson: string,
  opts: ShimOptions = {}
): string {
  const trimmed = stdinJson.trim();
  if (!trimmed) return '';

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return '';
  }

  const toolName = String(payload.tool_name ?? payload.toolName ?? '');
  if (toolName && !/^(Bash|Shell|Terminal|run_command|execute)$/i.test(toolName)) {
    return '';
  }

  const toolInput =
    payload.tool_input && typeof payload.tool_input === 'object'
      ? (payload.tool_input as Record<string, unknown>)
      : null;

  if (!toolInput || typeof toolInput.command !== 'string') {
    return '';
  }

  const result = sanitizeShellCommand(toolInput.command, opts);
  if (!result.changed) {
    return '';
  }

  const updatedInput = {
    ...toolInput,
    command: result.transformedCommand,
  };

  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: `agentwin shim: ${result.changes.join('; ')}`,
      updatedInput,
    },
  });
}

export async function runShimHookFromStdio(opts: ShimOptions = {}): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const input = Buffer.concat(chunks).toString('utf8');
  const output = processClaudePreToolUseHook(input, opts);
  if (output) {
    process.stdout.write(output + '\n');
  }
}

export interface InstallShimOptions {
  agent: 'claude';
  scope: 'project' | 'user';
  apply: boolean;
  cwd: string;
  homedir: string;
  backupsRoot?: string;
}

export async function installClaudeShim(opts: InstallShimOptions): Promise<{
  targetPath: string;
  dryRun: boolean;
  backupId?: string;
  hookCommand: string;
  updatedJson: string;
}> {
  const targetPath =
    opts.scope === 'user'
      ? path.join(opts.homedir, '.claude', 'settings.json')
      : path.join(opts.cwd, '.claude', 'settings.json');

  const cliEntry = fileURLToPath(new URL('../cli.js', import.meta.url));
  const hookCommand = `node "${cliEntry}" shim hook`;

  let existingRaw = '';
  let existedBefore = false;
  let root: Record<string, unknown> = {};

  try {
    existingRaw = await fs.readFile(targetPath, 'utf8');
    existedBefore = true;
    const parsed = parseJsonc(existingRaw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      root = parsed as Record<string, unknown>;
    }
  } catch {
    existedBefore = false;
    root = {};
  }

  const hooksObj =
    root.hooks && typeof root.hooks === 'object' && !Array.isArray(root.hooks)
      ? (root.hooks as Record<string, unknown>)
      : {};
  const preToolUseList = Array.isArray(hooksObj.PreToolUse)
    ? [...(hooksObj.PreToolUse as Array<Record<string, unknown>>)]
    : [];

  const alreadyInstalled = preToolUseList.some((entry) => {
    const inner = Array.isArray(entry.hooks) ? (entry.hooks as Array<Record<string, unknown>>) : [];
    return inner.some(
      (h) => typeof h.command === 'string' && h.command.includes('shim hook')
    );
  });

  if (!alreadyInstalled) {
    preToolUseList.push({
      matcher: 'Bash',
      hooks: [
        {
          type: 'command',
          command: hookCommand,
        },
      ],
    });
  }

  hooksObj.PreToolUse = preToolUseList;
  root.hooks = hooksObj;

  const updatedJson = JSON.stringify(root, null, 2) + '\n';

  if (!opts.apply) {
    return {
      targetPath,
      dryRun: true,
      hookCommand,
      updatedJson,
    };
  }

  const backupsRoot = opts.backupsRoot ?? getBackupsRoot(opts.homedir);
  const backupId = formatBackupTimestamp();
  const backupDir = path.join(backupsRoot, backupId);
  await fs.mkdir(backupDir, { recursive: true });

  const safeName = `1_${path.basename(targetPath)}`;
  if (existedBefore) {
    await fs.writeFile(path.join(backupDir, safeName), existingRaw, 'utf8');
  }

  const manifest: BackupManifest = {
    id: backupId,
    createdAt: new Date().toISOString(),
    cwd: opts.cwd,
    actions: [
      {
        id: 'shim.install.claude',
        checkId: 'hooks.bash-on-windows',
        description: `Install agentwin PreToolUse cross-shell shim in ${targetPath}`,
        target: targetPath,
        kind: 'file',
        preview: hookCommand,
      },
    ],
    files: [
      {
        originalPath: targetPath,
        backupRelPath: safeName,
        existedBefore,
      },
    ],
  };

  await fs.writeFile(
    path.join(backupDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, updatedJson, 'utf8');

  return {
    targetPath,
    dryRun: false,
    backupId,
    hookCommand,
    updatedJson,
  };
}
