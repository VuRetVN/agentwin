const ESC = '\x1b[';

export function isColorEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR === '0') return false;
  if (env.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout && process.stdout.isTTY);
}

function wrap(code: string, text: string, enabled = isColorEnabled()): string {
  if (!enabled) return text;
  return `${ESC}${code}m${text}${ESC}0m`;
}

export const ansi = {
  bold: (t: string, c?: boolean) => wrap('1', t, c),
  dim: (t: string, c?: boolean) => wrap('2', t, c),
  red: (t: string, c?: boolean) => wrap('31', t, c),
  green: (t: string, c?: boolean) => wrap('32', t, c),
  yellow: (t: string, c?: boolean) => wrap('33', t, c),
  blue: (t: string, c?: boolean) => wrap('34', t, c),
  magenta: (t: string, c?: boolean) => wrap('35', t, c),
  cyan: (t: string, c?: boolean) => wrap('36', t, c),
  gray: (t: string, c?: boolean) => wrap('90', t, c),
};

// eslint-disable-next-line no-control-regex
const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

export function stripAnsi(str: string): string {
  return str.replace(ANSI_REGEX, '');
}

export function visibleLength(str: string): number {
  return stripAnsi(str).length;
}

export function padRight(str: string, width: number): string {
  const diff = width - visibleLength(str);
  return diff > 0 ? str + ' '.repeat(diff) : str;
}

export function padLeft(str: string, width: number): string {
  const diff = width - visibleLength(str);
  return diff > 0 ? ' '.repeat(diff) + str : str;
}

export function renderHealthBar(score: number, width = 24, color = isColorEnabled()): string {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const filled = Math.round((clamped / 100) * width);
  const empty = Math.max(0, width - filled);
  const barRaw = '█'.repeat(filled) + '░'.repeat(empty);
  const coloredBar =
    clamped >= 80
      ? ansi.green(barRaw, color)
      : clamped >= 55
        ? ansi.yellow(barRaw, color)
        : ansi.red(barRaw, color);
  const scoreStr =
    clamped >= 80
      ? ansi.bold(ansi.green(`${clamped}/100`, color), color)
      : clamped >= 55
        ? ansi.bold(ansi.yellow(`${clamped}/100`, color), color)
        : ansi.bold(ansi.red(`${clamped}/100`, color), color);
  return `[${coloredBar}] ${scoreStr}`;
}

export function renderBox(title: string, lines: string[], color = isColorEnabled()): string {
  const all = [title, ...lines];
  const innerWidth = Math.max(44, ...all.map((l) => visibleLength(l))) + 2;
  const top = `╭${'─'.repeat(innerWidth)}╮`;
  const sep = `├${'─'.repeat(innerWidth)}┤`;
  const bot = `╰${'─'.repeat(innerWidth)}╯`;
  const formatLine = (l: string) => `│ ${padRight(l, innerWidth - 2)} │`;
  return [
    ansi.cyan(top, color),
    `${ansi.cyan('│', color)} ${padRight(ansi.bold(title, color), innerWidth - 2)} ${ansi.cyan('│', color)}`,
    ansi.cyan(sep, color),
    ...lines.map((l) => `${ansi.cyan('│', color)} ${padRight(l, innerWidth - 2)} ${ansi.cyan('│', color)}`),
    ansi.cyan(bot, color),
  ].join('\n');
}

export function renderTable(headers: string[], rows: string[][], color = isColorEnabled()): string {
  const colWidths = headers.map((h, i) =>
    Math.max(visibleLength(h), ...rows.map((r) => visibleLength(r[i] ?? '')))
  );
  const headerLine = headers.map((h, i) => ansi.bold(padRight(h, colWidths[i]), color)).join('  ');
  const divider = colWidths.map((w) => ansi.dim('─'.repeat(w), color)).join('  ');
  const bodyLines = rows.map((r) => r.map((cell, i) => padRight(cell ?? '', colWidths[i])).join('  '));
  return [headerLine, divider, ...bodyLines].join('\n');
}
