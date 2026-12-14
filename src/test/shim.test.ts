import assert from 'node:assert/strict';
import test from 'node:test';
import { processClaudePreToolUseHook, sanitizeShellCommand } from '../shim/index.js';

test('sanitizeShellCommand converts WSL /mnt/c paths, hybrid C:\\mnt\\c paths, /dev/null, and PS5.1 && operators', () => {
  const res = sanitizeShellCommand('cat /mnt/c/Users/dev/app.ts 2>/dev/null && echo ok', {
    platform: 'win32',
    shellFlavor: 'powershell5',
    rewriteAndOr: true,
  });

  assert.equal(res.changed, true);
  assert.equal(
    res.transformedCommand,
    'cat C:\\Users\\dev\\app.ts 2>$null; if ($?) { echo ok }'
  );
  assert.ok(res.changes.length >= 3);
});

test('sanitizeShellCommand repairs corrupted hybrid drive + /mnt/c paths', () => {
  const res = sanitizeShellCommand('type C:\\mnt\\c\\Projects\\demo\\README.md', {
    platform: 'win32',
    shellFlavor: 'pwsh7',
  });

  assert.equal(res.changed, true);
  assert.equal(res.transformedCommand, 'type C:\\Projects\\demo\\README.md');
});

test('processClaudePreToolUseHook transforms Bash PreToolUse JSON and passes through safe commands', () => {
  const inputPayload = JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: {
      command: 'ls /mnt/d/work/src >/dev/null',
    },
  });

  const outputRaw = processClaudePreToolUseHook(inputPayload, {
    platform: 'win32',
    shellFlavor: 'powershell5',
  });
  assert.ok(outputRaw.length > 0);
  const parsed = JSON.parse(outputRaw) as {
    hookSpecificOutput: {
      hookEventName: string;
      permissionDecision: string;
      updatedInput: { command: string };
    };
  };
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'allow');
  assert.equal(parsed.hookSpecificOutput.updatedInput.command, 'ls D:\\work\\src >$null');

  const nonBash = processClaudePreToolUseHook(
    JSON.stringify({
      tool_name: 'Read',
      tool_input: { file_path: '/mnt/c/foo.txt' },
    }),
    { platform: 'win32' }
  );
  assert.equal(nonBash, '');
});
