export type Severity = 'pass' | 'warn' | 'fail' | 'info';

export type CheckCategory =
  | 'shell'
  | 'encoding'
  | 'filesystem'
  | 'git'
  | 'mcp'
  | 'hooks'
  | 'config'
  | 'runtime'
  | 'wsl';

export type AgentKind =
  | 'codex'
  | 'claude-code'
  | 'claude-desktop'
  | 'gemini'
  | 'cursor'
  | 'windsurf'
  | 'vscode';

export interface CheckResult {
  id: string;
  category: CheckCategory;
  title: string;
  severity: Severity;
  summary: string;
  details?: string[];
  remediation?: string;
  fixable?: boolean;
}

export interface DoctorReport {
  timestamp: string;
  platform: string;
  osRelease: string;
  cwd: string;
  score: number;
  counts: {
    pass: number;
    warn: number;
    fail: number;
    info: number;
  };
  configs: DiscoveredConfig[];
  checks: CheckResult[];
}

export interface McpServerEntry {
  name: string;
  agent: AgentKind;
  configPath: string;
  format: 'json' | 'toml';
  command?: string;
  args?: string[];
  url?: string;
  envKeys?: string[];
  hasSecretEnv?: boolean;
  raw?: Record<string, unknown>;
}

export interface DiscoveredConfig {
  agent: AgentKind;
  scope: 'user' | 'project';
  path: string;
  format: 'json' | 'toml';
  exists: boolean;
  parseError?: string;
  servers: McpServerEntry[];
  hooks?: Array<{
    event: string;
    matcher?: string;
    command: string;
    configPath: string;
  }>;
  secretFindings: Array<{
    location: string;
    masked: string;
    kind: string;
  }>;
}

export interface FixAction {
  id: string;
  checkId: string;
  description: string;
  target: string;
  kind: 'file' | 'env' | 'git-config';
  preview: string;
}

export interface BackupManifestEntry {
  originalPath: string;
  backupRelPath: string;
  existedBefore: boolean;
}

export interface BackupManifest {
  id: string;
  createdAt: string;
  cwd: string;
  actions: FixAction[];
  files: BackupManifestEntry[];
}

export interface FixResult {
  dryRun: boolean;
  backupId?: string;
  backupDir?: string;
  planned: FixAction[];
  applied: FixAction[];
  skipped: Array<{ id: string; reason: string }>;
  errors: Array<{ id: string; error: string }>;
}

export interface BenchResult {
  serverName: string;
  agent: AgentKind;
  configPath: string;
  command: string;
  args: string[];
  status: 'ok' | 'timeout' | 'error' | 'skipped';
  coldStartMs: number;
  toolsListMs: number;
  totalMs: number;
  toolCount: number;
  schemaBytes: number;
  estimatedTokens: number;
  taxLevel: 'low' | 'warn' | 'high';
  error?: string;
}

export interface ShimTransformResult {
  originalCommand: string;
  transformedCommand: string;
  changed: boolean;
  changes: string[];
  warnings: string[];
}

export interface ExecOutput {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SystemProbe {
  platform: NodeJS.Platform;
  osRelease: string;
  homedir: string;
  cwd: string;
  env: Record<string, string | undefined>;
  runExec(cmd: string, args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<ExecOutput>;
  whereAll(bin: string): Promise<string[]>;
  readRegistryValue(hiveAndKey: string, valueName: string): Promise<string | null>;
  getGitConfig(key: string, scope?: 'global' | 'local' | 'effective', cwd?: string): Promise<string | null>;
  findGitBash(): Promise<string | null>;
  getCodePage(): Promise<number | null>;
  fileExists(filePath: string): Promise<boolean>;
  readFile(filePath: string): Promise<string | null>;
  isPathGitIgnored(relPath: string, cwd: string): Promise<boolean | null>;
}
