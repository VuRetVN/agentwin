import assert from 'node:assert/strict';
import test from 'node:test';
import { parseToml, patchCodexMcpNpxInToml } from '../parsers/toml.js';

test('parseToml parses Codex config.toml with mcp_servers, arrays, inline tables, and quoted keys', () => {
  const src = `
# Top-level Codex config
model = "gpt-5-codex"
approval_policy = "on-request"

[mcp_servers.filesystem]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-filesystem", "C:\\\\Users\\\\dev"]
env = { NODE_ENV = "production", DEBUG = "false" }

[mcp_servers."my.custom-server"]
command = "uvx"
args = ["mcp-server-git"]
`;

  const parsed = parseToml(src);
  assert.equal(parsed.model, 'gpt-5-codex');
  const servers = parsed.mcp_servers as Record<string, Record<string, unknown>>;
  assert.equal(servers.filesystem.command, 'npx');
  assert.deepEqual(servers.filesystem.args, [
    '-y',
    '@modelcontextprotocol/server-filesystem',
    'C:\\Users\\dev',
  ]);
  assert.deepEqual(servers.filesystem.env, { NODE_ENV: 'production', DEBUG: 'false' });
  assert.equal(servers['my.custom-server'].command, 'uvx');
});

test('patchCodexMcpNpxInToml rewrites command="npx" to cmd /c while preserving comments and unrelated tables', () => {
  const original = `# Codex user settings
model = "gpt-5-codex"

# Filesystem MCP server
[mcp_servers.fs]
command = "npx" # inline comment
args = ["-y", "@modelcontextprotocol/server-filesystem", "."]

# Unrelated server that should remain untouched
[mcp_servers.python_srv]
command = "uvx"
args = ["mcp-server-fetch"]
`;

  const patched = patchCodexMcpNpxInToml(original, 'fs');
  assert.ok(patched.includes('# Codex user settings'));
  assert.ok(patched.includes('# Filesystem MCP server'));
  assert.ok(patched.includes('command = "cmd" # inline comment'));
  assert.ok(
    patched.includes('args = ["/c", "npx", "-y", "@modelcontextprotocol/server-filesystem", "."]')
  );
  assert.ok(patched.includes('command = "uvx"'));

  const reparsed = parseToml(patched);
  const fsSrv = (reparsed.mcp_servers as Record<string, Record<string, unknown>>).fs;
  assert.equal(fsSrv.command, 'cmd');
  assert.deepEqual(fsSrv.args, ['/c', 'npx', '-y', '@modelcontextprotocol/server-filesystem', '.']);
});
