export type TomlValue =
  | string
  | number
  | boolean
  | TomlValue[]
  | { [key: string]: TomlValue };

export interface TomlObject {
  [key: string]: TomlValue;
}

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inDouble && ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let depthBracket = 0;
  let depthBrace = 0;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (depthBracket === 0 && depthBrace === 0 && ch === delimiter) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function findTopLevelEquals(line: string): number {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inDouble && ch === '=') {
      return i;
    }
  }
  return -1;
}

export function parseTomlKeyPath(raw: string): string[] {
  const segments: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inDouble && ch === '.') {
      segments.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0 || segments.length > 0) {
    segments.push(current.trim());
  }
  return segments.map((s) => unquoteKey(s));
}

function unquoteKey(k: string): string {
  const t = k.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function unescapeDoubleString(s: string): string {
  return s.replace(/\\(["\\ntr])/g, (_, esc: string) => {
    switch (esc) {
      case '"':
        return '"';
      case '\\':
        return '\\';
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case 'r':
        return '\r';
      default:
        return esc;
    }
  });
}

export function parseTomlValue(rawInput: string): TomlValue {
  const raw = rawInput.trim();
  if (raw.length === 0) {
    throw new Error('Empty TOML value');
  }
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return unescapeDoubleString(raw.slice(1, -1));
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1);
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    return Number(raw);
  }
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    if (!inner) return [];
    const items = splitTopLevel(inner, ',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return items.map((item) => parseTomlValue(item));
  }
  if (raw.startsWith('{') && raw.endsWith('}')) {
    const inner = raw.slice(1, -1).trim();
    const obj: TomlObject = {};
    if (!inner) return obj;
    const entries = splitTopLevel(inner, ',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const entry of entries) {
      const eq = findTopLevelEquals(entry);
      if (eq === -1) {
        throw new Error(`Invalid inline table entry: ${entry}`);
      }
      const keyPath = parseTomlKeyPath(entry.slice(0, eq));
      const val = parseTomlValue(entry.slice(eq + 1));
      setNested(obj, keyPath, val);
    }
    return obj;
  }
  throw new Error(`Unsupported TOML value: ${raw}`);
}

function setNested(root: TomlObject, path: string[], value: TomlValue): void {
  let cursor: TomlObject = root;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    const existing = cursor[seg];
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as TomlObject;
  }
  cursor[path[path.length - 1]] = value;
}

function ensureTable(root: TomlObject, path: string[]): TomlObject {
  let cursor: TomlObject = root;
  for (const seg of path) {
    const existing = cursor[seg];
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as TomlObject;
  }
  return cursor;
}

export function parseToml(source: string): TomlObject {
  const root: TomlObject = {};
  let currentTable: TomlObject = root;
  const lines = source.split(/\r?\n/);

  let idx = 0;
  while (idx < lines.length) {
    let line = stripComment(lines[idx]).trim();
    idx++;
    if (!line) continue;

    // Handle multi-line arrays spanning multiple lines
    if (line.includes('=') && !line.startsWith('[')) {
      let openBrackets = countUnquotedChar(line, '[');
      let closeBrackets = countUnquotedChar(line, ']');
      while (openBrackets > closeBrackets && idx < lines.length) {
        const nextLine = stripComment(lines[idx]).trim();
        idx++;
        if (!nextLine) continue;
        line += ' ' + nextLine;
        openBrackets = countUnquotedChar(line, '[');
        closeBrackets = countUnquotedChar(line, ']');
      }
    }

    if (line.startsWith('[[') && line.endsWith(']]')) {
      const header = line.slice(2, -2).trim();
      const keyPath = parseTomlKeyPath(header);
      let cursor: TomlObject = root;
      for (let i = 0; i < keyPath.length - 1; i++) {
        const seg = keyPath[i];
        if (!cursor[seg] || typeof cursor[seg] !== 'object' || Array.isArray(cursor[seg])) {
          cursor[seg] = {};
        }
        cursor = cursor[seg] as TomlObject;
      }
      const last = keyPath[keyPath.length - 1];
      if (!Array.isArray(cursor[last])) {
        cursor[last] = [];
      }
      const entry: TomlObject = {};
      (cursor[last] as TomlValue[]).push(entry);
      currentTable = entry;
      continue;
    }

    if (line.startsWith('[') && line.endsWith(']')) {
      const header = line.slice(1, -1).trim();
      if (!header) {
        throw new Error('Empty TOML table header');
      }
      const keyPath = parseTomlKeyPath(header);
      currentTable = ensureTable(root, keyPath);
      continue;
    }

    const eq = findTopLevelEquals(line);
    if (eq === -1) {
      throw new Error(`Invalid TOML line: ${line}`);
    }
    const rawKey = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    const keyPath = parseTomlKeyPath(rawKey);
    const value = parseTomlValue(rawVal);
    setNested(currentTable, keyPath, value);
  }

  return root;
}

function countUnquotedChar(str: string, target: string): number {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inDouble && ch === target) count++;
  }
  return count;
}

export function formatTomlString(s: string): string {
  return (
    '"' +
    s
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t') +
    '"'
  );
}

export function formatTomlStringArray(arr: string[]): string {
  return `[${arr.map((item) => formatTomlString(item)).join(', ')}]`;
}

/**
 * Surgically updates an MCP server entry inside Codex config.toml while preserving
 * all comments, blank lines, ordering, and unrelated tables.
 */
export function patchCodexMcpNpxInToml(source: string, serverName: string): string {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);

  let sectionStart = -1;
  let sectionEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = stripComment(lines[i]).trim();
    if (trimmed.startsWith('[') && !trimmed.startsWith('[[')) {
      if (sectionStart !== -1) {
        sectionEnd = i;
        break;
      }
      if (trimmed.endsWith(']')) {
        const header = trimmed.slice(1, -1).trim();
        const keyPath = parseTomlKeyPath(header);
        if (keyPath.length === 2 && keyPath[0] === 'mcp_servers' && keyPath[1] === serverName) {
          sectionStart = i;
        }
      }
    }
  }

  if (sectionStart === -1) {
    return source;
  }

  let commandLineIdx = -1;
  let argsStartIdx = -1;
  let argsEndIdx = -1;
  let existingArgs: string[] = [];

  for (let i = sectionStart + 1; i < sectionEnd; i++) {
    const rawLine = lines[i];
    const clean = stripComment(rawLine).trim();
    if (!clean) continue;
    const eq = findTopLevelEquals(clean);
    if (eq === -1) continue;
    const key = unquoteKey(clean.slice(0, eq).trim());
    const valPart = clean.slice(eq + 1).trim();

    if (key === 'command') {
      commandLineIdx = i;
    } else if (key === 'args') {
      argsStartIdx = i;
      let combined = valPart;
      let endIdx = i;
      while (
        countUnquotedChar(combined, '[') > countUnquotedChar(combined, ']') &&
        endIdx + 1 < sectionEnd
      ) {
        endIdx++;
        combined += ' ' + stripComment(lines[endIdx]).trim();
      }
      argsEndIdx = endIdx;
      const parsed = parseTomlValue(combined);
      if (Array.isArray(parsed)) {
        existingArgs = parsed.map((v) => String(v));
      }
      i = endIdx;
    }
  }

  if (commandLineIdx === -1) {
    return source;
  }

  const cmdClean = stripComment(lines[commandLineIdx]).trim();
  const cmdEq = findTopLevelEquals(cmdClean);
  const cmdVal = parseTomlValue(cmdClean.slice(cmdEq + 1).trim());
  if (typeof cmdVal !== 'string') return source;

  const baseCmd = cmdVal.trim().toLowerCase();
  if (baseCmd !== 'npx' && baseCmd !== 'npx.cmd') {
    return source;
  }

  const indentMatch = lines[commandLineIdx].match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : '';
  const commentMatch = lines[commandLineIdx].match(/(\s+#.*)$/);
  const trailingComment = commentMatch ? commentMatch[1] : '';

  const newArgs = ['/c', 'npx', ...existingArgs];
  const updatedLines = [...lines];

  updatedLines[commandLineIdx] = `${indent}command = "cmd"${trailingComment}`;

  if (argsStartIdx !== -1 && argsEndIdx !== -1) {
    const argsIndentMatch = lines[argsStartIdx].match(/^(\s*)/);
    const argsIndent = argsIndentMatch ? argsIndentMatch[1] : indent;
    const argsCommentMatch = lines[argsEndIdx].match(/(\s+#.*)$/);
    const argsComment = argsCommentMatch ? argsCommentMatch[1] : '';
    const replacement = `${argsIndent}args = ${formatTomlStringArray(newArgs)}${argsComment}`;
    updatedLines.splice(argsStartIdx, argsEndIdx - argsStartIdx + 1, replacement);
  } else {
    updatedLines.splice(commandLineIdx + 1, 0, `${indent}args = ${formatTomlStringArray(newArgs)}`);
  }

  return updatedLines.join(eol);
}
