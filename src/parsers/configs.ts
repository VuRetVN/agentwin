import * as path from 'node:path';
import type { AgentKind, DiscoveredConfig, McpServerEntry, SystemProbe } from '../types.js';
import { scanObjectForSecrets, SENSITIVE_ENV_KEY_REGEX } from '../utils/secrets.js';
import { parseToml, type TomlObject } from './toml.js';

/**
 * Strips // line comments, /* block comments * /, and trailing commas outside strings
 * so VS Code / Cursor / Claude JSONC configs parse cleanly.
 */
export function parseJsonc(raw: string): unknown {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') {
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Strip trailing commas before } or ] outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return JSON.parse(cleaned);
}

export interface ConfigTarget {
  agent: AgentKind;
  scope: 'user' | 'project';
  path: string;
  format: 'json' | 'toml';
}

export function getCandidateConfigTargets(probe: SystemProbe, cwd = probe.cwd): ConfigTarget[] {
  const home = probe.homedir;
  const usesWinPaths = /^[a-zA-Z]:[\\/]/.test(home) || home.includes('\\');
  const join = usesWinPaths ? path.win32.join : path.posix.join;

  const appData =
    probe.env.APPDATA ||
    (probe.platform === 'win32'
      ? join(home, 'AppData', 'Roaming')
      : probe.platform === 'darwin'
        ? join(home, 'Library', 'Application Support')
        : join(home, '.config'));

  return [
    {
      agent: 'codex',
      scope: 'user',
      path: join(home, '.codex', 'config.toml'),
      format: 'toml',
    },
    {
      agent: 'claude-code',
      scope: 'user',
      path: join(home, '.claude.json'),
      format: 'json',
    },
    {
      agent: 'claude-code',
      scope: 'user',
      path: join(home, '.claude', 'settings.json'),
      format: 'json',
    },
    {
      agent: 'claude-code',
      scope: 'project',
      path: join(cwd, '.mcp.json'),
      format: 'json',
    },
    {
      agent: 'claude-code',
      scope: 'project',
      path: join(cwd, '.claude', 'settings.json'),
      format: 'json',
    },
    {
      agent: 'claude-desktop',
      scope: 'user',
      path: join(appData, 'Claude', 'claude_desktop_config.json'),
      format: 'json',
    },
    {
      agent: 'gemini',
      scope: 'user',
      path: join(home, '.gemini', 'settings.json'),
      format: 'json',
    },
    {
      agent: 'gemini',
      scope: 'user',
      path: join(home, '.gemini', 'antigravity', 'mcp_config.json'),
      format: 'json',
    },
    {
      agent: 'cursor',
      scope: 'user',
      path: join(home, '.cursor', 'mcp.json'),
      format: 'json',
    },
    {
      agent: 'cursor',
      scope: 'project',
      path: join(cwd, '.cursor', 'mcp.json'),
      format: 'json',
    },
    {
      agent: 'windsurf',
      scope: 'user',
      path: join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      format: 'json',
    },
    {
      agent: 'vscode',
      scope: 'project',
      path: join(cwd, '.vscode', 'mcp.json'),
      format: 'json',
    },
  ];
}

function extractServersFromMap(
  mapObj: unknown,
  agent: AgentKind,
  configPath: string,
  format: 'json' | 'toml'
): McpServerEntry[] {
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return [];
  const entries: McpServerEntry[] = [];

  for (const [name, rawVal] of Object.entries(mapObj as Record<string, unknown>)) {
    if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
    const def = rawVal as Record<string, unknown>;
    const command = typeof def.command === 'string' ? def.command : undefined;
    const args = Array.isArray(def.args) ? def.args.map((a) => String(a)) : undefined;
    const url =
      typeof def.url === 'string'
        ? def.url
        : typeof def.serverUrl === 'string'
          ? def.serverUrl
          : undefined;

    let envKeys: string[] | undefined;
    let hasSecretEnv = false;
    if (def.env && typeof def.env === 'object' && !Array.isArray(def.env)) {
      const envObj = def.env as Record<string, unknown>;
      envKeys = Object.keys(envObj);
      hasSecretEnv = envKeys.some((k) => {
        const val = envObj[k];
        return (
          typeof val === 'string' &&
          val.length >= 8 &&
          !val.startsWith('${') &&
          !val.startsWith('$env:') &&
          SENSITIVE_ENV_KEY_REGEX.test(k)
        );
      });
    }

    entries.push({
      name,
      agent,
      configPath,
      format,
      command,
      args,
      url,
      envKeys,
      hasSecretEnv,
      raw: def,
    });
  }

  return entries;
}

function extractClaudeHooks(
  parsed: Record<string, unknown>,
  configPath: string
): Array<{ event: string; matcher?: string; command: string; configPath: string }> {
  const results: Array<{ event: string; matcher?: string; command: string; configPath: string }> = [];
  const hooks = parsed.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return results;

  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!group || typeof group !== 'object') continue;
      const g = group as Record<string, unknown>;
      const matcher = typeof g.matcher === 'string' ? g.matcher : undefined;
      if (Array.isArray(g.hooks)) {
        for (const h of g.hooks) {
          if (h && typeof h === 'object' && typeof (h as Record<string, unknown>).command === 'string') {
            results.push({
              event,
              matcher,
              command: String((h as Record<string, unknown>).command),
              configPath,
            });
          }
        }
      } else if (typeof g.command === 'string') {
        results.push({
          event,
          matcher,
          command: g.command,
          configPath,
        });
      }
    }
  }
  return results;
}

export async function discoverAllConfigs(
  probe: SystemProbe,
  cwd = probe.cwd
): Promise<DiscoveredConfig[]> {
  const targets = getCandidateConfigTargets(probe, cwd);
  const discovered: DiscoveredConfig[] = [];

  for (const target of targets) {
    const exists = await probe.fileExists(target.path);
    if (!exists) continue;

    const rawText = await probe.readFile(target.path);
    if (rawText === null) continue;

    if (target.format === 'toml') {
      try {
        const parsed: TomlObject = parseToml(rawText);
        const servers = extractServersFromMap(
          parsed.mcp_servers,
          target.agent,
          target.path,
          'toml'
        );
        const secretFindings = scanObjectForSecrets(parsed);
        discovered.push({
          agent: target.agent,
          scope: target.scope,
          path: target.path,
          format: 'toml',
          exists: true,
          servers,
          secretFindings,
        });
      } catch (err) {
        discovered.push({
          agent: target.agent,
          scope: target.scope,
          path: target.path,
          format: 'toml',
          exists: true,
          parseError: err instanceof Error ? err.message : String(err),
          servers: [],
          secretFindings: [],
        });
      }
      continue;
    }

    try {
      const parsed = parseJsonc(rawText);
      const obj =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};

      const servers: McpServerEntry[] = [
        ...extractServersFromMap(obj.mcpServers, target.agent, target.path, 'json'),
        // VS Code uses "servers" in .vscode/mcp.json
        ...extractServersFromMap(obj.servers, target.agent, target.path, 'json'),
      ];

      // Claude Code ~/.claude.json also nests projects.<path>.mcpServers
      if (target.agent === 'claude-code' && obj.projects && typeof obj.projects === 'object') {
        for (const [projPath, projCfg] of Object.entries(obj.projects as Record<string, unknown>)) {
          if (projCfg && typeof projCfg === 'object') {
            const pObj = projCfg as Record<string, unknown>;
            const nestedServers = extractServersFromMap(
              pObj.mcpServers,
              target.agent,
              `${target.path} [project:${projPath}]`,
              'json'
            );
            servers.push(...nestedServers);
          }
        }
      }

      const hooks = extractClaudeHooks(obj, target.path);
      const secretFindings = scanObjectForSecrets(obj);

      discovered.push({
        agent: target.agent,
        scope: target.scope,
        path: target.path,
        format: 'json',
        exists: true,
        servers,
        hooks: hooks.length > 0 ? hooks : undefined,
        secretFindings,
      });
    } catch (err) {
      discovered.push({
        agent: target.agent,
        scope: target.scope,
        path: target.path,
        format: 'json',
        exists: true,
        parseError: err instanceof Error ? err.message : String(err),
        servers: [],
        secretFindings: [],
      });
    }
  }

  return discovered;
}
