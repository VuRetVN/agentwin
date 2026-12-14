import { spawn, spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { discoverAllConfigs } from '../parsers/configs.js';
import type { BenchResult, McpServerEntry, SystemProbe } from '../types.js';

export function classifyTokenTax(tokens: number): 'low' | 'warn' | 'high' {
  if (tokens > 10_000) return 'high';
  if (tokens > 3_000) return 'warn';
  return 'low';
}

export function killProcessTree(pid: number, platform: NodeJS.Platform = process.platform): void {
  if (!pid || pid <= 0) return;
  try {
    if (platform === 'win32') {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        process.kill(pid, 'SIGTERM');
      }
    }
  } catch {
    // process already exited
  }
}

export interface BenchOptions {
  serverFilter?: string;
  timeoutMs?: number;
  cwd?: string;
}

export async function benchmarkSingleServer(
  server: McpServerEntry,
  timeoutMs = 10_000,
  platform: NodeJS.Platform = process.platform
): Promise<BenchResult> {
  if (!server.command) {
    return {
      serverName: server.name,
      agent: server.agent,
      configPath: server.configPath,
      command: server.url ?? '(remote)',
      args: [],
      status: 'skipped',
      coldStartMs: 0,
      toolsListMs: 0,
      totalMs: 0,
      toolCount: 0,
      schemaBytes: 0,
      estimatedTokens: 0,
      taxLevel: 'low',
      error: 'Remote HTTP/SSE MCP server (stdio benchmark skipped)',
    };
  }

  const command = server.command;
  const args = server.args ?? [];
  const rawEnv =
    server.raw && typeof server.raw.env === 'object' && server.raw.env !== null
      ? (server.raw.env as Record<string, string>)
      : {};

  return new Promise<BenchResult>((resolve) => {
    const startTime = performance.now();
    let initTime = 0;
    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';

    const needsShell =
      platform === 'win32' && /\.(cmd|bat)$/i.test(command);

    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: needsShell,
      detached: platform !== 'win32',
      env: { ...process.env, ...rawEnv },
    });

    const finish = (partial: Omit<BenchResult, 'serverName' | 'agent' | 'configPath' | 'command' | 'args'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.pid) {
        killProcessTree(child.pid, platform);
      }
      resolve({
        serverName: server.name,
        agent: server.agent,
        configPath: server.configPath,
        command,
        args,
        ...partial,
      });
    };

    const timer = setTimeout(() => {
      const elapsed = Math.round(performance.now() - startTime);
      finish({
        status: 'timeout',
        coldStartMs: initTime > 0 ? Math.round(initTime - startTime) : elapsed,
        toolsListMs: 0,
        totalMs: elapsed,
        toolCount: 0,
        schemaBytes: 0,
        estimatedTokens: 0,
        taxLevel: 'low',
        error: `Timed out after ${timeoutMs}ms${stderrBuf ? ` (${stderrBuf.trim().slice(0, 140)})` : ''}`,
      });
    }, timeoutMs);

    child.on('error', (err) => {
      const elapsed = Math.round(performance.now() - startTime);
      finish({
        status: 'error',
        coldStartMs: elapsed,
        toolsListMs: 0,
        totalMs: elapsed,
        toolCount: 0,
        schemaBytes: 0,
        estimatedTokens: 0,
        taxLevel: 'low',
        error: err.message,
      });
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 1024) {
        stderrBuf += chunk.toString('utf8');
      }
    });

    const sendRpc = (payload: Record<string, unknown>) => {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write(JSON.stringify(payload) + '\n');
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      let nlIdx: number;
      while ((nlIdx = stdoutBuf.indexOf('\n')) !== -1) {
        const line = stdoutBuf.slice(0, nlIdx).trim();
        stdoutBuf = stdoutBuf.slice(nlIdx + 1);
        if (!line) continue;

        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          // Ignore non-JSON banner lines printed by noisy MCP servers
          continue;
        }

        if (msg.id === 1) {
          initTime = performance.now();
          if (msg.error) {
            finish({
              status: 'error',
              coldStartMs: Math.round(initTime - startTime),
              toolsListMs: 0,
              totalMs: Math.round(initTime - startTime),
              toolCount: 0,
              schemaBytes: 0,
              estimatedTokens: 0,
              taxLevel: 'low',
              error: JSON.stringify(msg.error),
            });
            return;
          }
          sendRpc({
            jsonrpc: '2.0',
            method: 'notifications/initialized',
          });
          sendRpc({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list',
            params: {},
          });
        } else if (msg.id === 2) {
          const doneTime = performance.now();
          const coldStartMs = Math.max(1, Math.round((initTime || doneTime) - startTime));
          const toolsListMs = Math.max(0, Math.round(doneTime - (initTime || startTime)));
          const totalMs = Math.max(1, Math.round(doneTime - startTime));

          if (msg.error) {
            finish({
              status: 'error',
              coldStartMs,
              toolsListMs,
              totalMs,
              toolCount: 0,
              schemaBytes: 0,
              estimatedTokens: 0,
              taxLevel: 'low',
              error: JSON.stringify(msg.error),
            });
            return;
          }

          const resultObj =
            msg.result && typeof msg.result === 'object'
              ? (msg.result as Record<string, unknown>)
              : {};
          const tools = Array.isArray(resultObj.tools) ? resultObj.tools : [];
          const serializedSchemas = JSON.stringify(tools);
          const schemaBytes = Buffer.byteLength(serializedSchemas, 'utf8');
          const estimatedTokens = Math.ceil(schemaBytes / 4);

          finish({
            status: 'ok',
            coldStartMs,
            toolsListMs,
            totalMs,
            toolCount: tools.length,
            schemaBytes,
            estimatedTokens,
            taxLevel: classifyTokenTax(estimatedTokens),
          });
          return;
        }
      }
    });

    child.on('exit', (code) => {
      if (!settled) {
        const elapsed = Math.round(performance.now() - startTime);
        finish({
          status: 'error',
          coldStartMs: elapsed,
          toolsListMs: 0,
          totalMs: elapsed,
          toolCount: 0,
          schemaBytes: 0,
          estimatedTokens: 0,
          taxLevel: 'low',
          error: `Process exited prematurely with code ${code ?? 'null'}${
            stderrBuf ? `: ${stderrBuf.trim().slice(0, 140)}` : ''
          }`,
        });
      }
    });

    sendRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'agentwin-bench', version: '0.1.0' },
      },
    });
  });
}

export async function runMcpBench(
  probe: SystemProbe,
  opts: BenchOptions = {}
): Promise<BenchResult[]> {
  const cwd = opts.cwd ?? probe.cwd;
  const configs = await discoverAllConfigs(probe, cwd);
  const allServers = configs.flatMap((c) => c.servers);

  // Deduplicate identical (name + command + args) across configs so we benchmark unique server definitions
  const seen = new Set<string>();
  const targets: McpServerEntry[] = [];
  for (const srv of allServers) {
    if (opts.serverFilter && srv.name.toLowerCase() !== opts.serverFilter.toLowerCase()) {
      continue;
    }
    const sig = `${srv.name}::${srv.command ?? srv.url ?? ''}::${(srv.args ?? []).join(' ')}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    targets.push(srv);
  }

  const results: BenchResult[] = [];
  for (const target of targets) {
    const res = await benchmarkSingleServer(target, opts.timeoutMs ?? 10_000, probe.platform);
    results.push(res);
  }
  return results;
}
