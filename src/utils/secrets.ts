export interface SecretPattern {
  kind: string;
  regex: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { kind: 'OpenAI Project Key', regex: /\bsk-proj-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'Anthropic API Key', regex: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'OpenAI/Secret Key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'GitHub PAT', regex: /\bghp_[A-Za-z0-9]{20,}\b/g },
  { kind: 'GitHub Fine-Grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { kind: 'GitHub OAuth Token', regex: /\bgho_[A-Za-z0-9]{20,}\b/g },
  { kind: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { kind: 'Slack Bot/User Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { kind: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'HuggingFace Token', regex: /\bhf_[A-Za-z0-9]{20,}\b/g },
  { kind: 'Perplexity API Key', regex: /\bpplx-[A-Za-z0-9]{20,}\b/g },
  { kind: 'Groq API Key', regex: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { kind: 'Bearer Token', regex: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/g },
];

export const SENSITIVE_ENV_KEY_REGEX =
  /(API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY|CREDENTIAL)/i;

export function maskSecretValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 8) {
    return '***';
  }
  const prefixMatch = trimmed.match(/^(sk-proj-|sk-ant-|github_pat_|sk-|ghp_|gho_|AIza|xox[baprs]-|AKIA|hf_|pplx-|gsk_)/);
  const prefix = prefixMatch ? prefixMatch[1] : trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  return `${prefix}...${suffix}`;
}

export function maskSecretsInText(input: string): string {
  let out = input;
  for (const { regex } of SECRET_PATTERNS) {
    const fresh = new RegExp(regex.source, regex.flags);
    out = out.replace(fresh, (match) => maskSecretValue(match));
  }
  return out;
}

export interface SecretFinding {
  location: string;
  masked: string;
  kind: string;
}

export function scanObjectForSecrets(
  value: unknown,
  pathPrefix = ''
): SecretFinding[] {
  const findings: SecretFinding[] = [];

  if (typeof value === 'string') {
    for (const { kind, regex } of SECRET_PATTERNS) {
      const fresh = new RegExp(regex.source, regex.flags);
      let m: RegExpExecArray | null;
      while ((m = fresh.exec(value)) !== null) {
        findings.push({
          location: pathPrefix || 'root',
          masked: maskSecretValue(m[0]),
          kind,
        });
      }
    }
    return findings;
  }

  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      findings.push(...scanObjectForSecrets(item, `${pathPrefix}[${idx}]`));
    });
    return findings;
  }

  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const loc = pathPrefix ? `${pathPrefix}.${k}` : k;
      if (
        typeof v === 'string' &&
        v.trim().length >= 12 &&
        !v.startsWith('${') &&
        !v.startsWith('$env:') &&
        !v.startsWith('%') &&
        SENSITIVE_ENV_KEY_REGEX.test(k)
      ) {
        const alreadyMatched = SECRET_PATTERNS.some(({ regex }) => {
          const fresh = new RegExp(regex.source, regex.flags);
          return fresh.test(v);
        });
        if (alreadyMatched) {
          findings.push(...scanObjectForSecrets(v, loc));
        } else {
          findings.push({
            location: loc,
            masked: maskSecretValue(v),
            kind: `Plaintext ${k}`,
          });
        }
      } else {
        findings.push(...scanObjectForSecrets(v, loc));
      }
    }
  }

  return findings;
}
