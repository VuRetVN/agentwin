import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import { benchmarkSingleServer, classifyTokenTax } from '../bench/index.js';

test('classifyTokenTax categorizes low, warn (>3k), and high (>10k) token overhead', () => {
  assert.equal(classifyTokenTax(1200), 'low');
  assert.equal(classifyTokenTax(3500), 'warn');
  assert.equal(classifyTokenTax(12500), 'high');
});

test('benchmarkSingleServer profiles a real stdio JSON-RPC 2.0 MCP server and measures tool count & token tax', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentwin-bench-test-'));
  try {
    const mockServerPath = path.join(tmpDir, 'mock-mcp.mjs');
    const mockServerCode = `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const bigDescription = 'X'.repeat(14000); // forces > 3,000 estimated tokens
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'mock-mcp', version: '1.0.0' }
      }
    }) + '\\n');
  } else if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [
          { name: 'read_doc', description: bigDescription, inputSchema: { type: 'object' } },
          { name: 'write_doc', description: 'Write document', inputSchema: { type: 'object' } }
        ]
      }
    }) + '\\n');
  }
});
`;
    await fs.writeFile(mockServerPath, mockServerCode, 'utf8');

    const res = await benchmarkSingleServer(
      {
        name: 'mock-mcp',
        agent: 'claude-code',
        configPath: path.join(tmpDir, '.mcp.json'),
        format: 'json',
        command: process.execPath,
        args: [mockServerPath],
      },
      5000
    );

    assert.equal(res.status, 'ok');
    assert.equal(res.toolCount, 2);
    assert.ok(res.coldStartMs >= 1);
    assert.ok(res.estimatedTokens > 3000);
    assert.equal(res.taxLevel, 'warn');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('benchmarkSingleServer cleanly terminates a hung MCP server on timeout', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentwin-bench-timeout-'));
  try {
    const hungServerPath = path.join(tmpDir, 'hung-mcp.mjs');
    await fs.writeFile(hungServerPath, 'setInterval(() => {}, 1000);\n', 'utf8');

    const res = await benchmarkSingleServer(
      {
        name: 'hung-mcp',
        agent: 'cursor',
        configPath: path.join(tmpDir, 'mcp.json'),
        format: 'json',
        command: process.execPath,
        args: [hungServerPath],
      },
      250
    );

    assert.equal(res.status, 'timeout');
    assert.ok(res.error?.includes('Timed out after 250ms'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
