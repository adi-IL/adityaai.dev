const SECRET_ENV_KEYS = [
  'RESEND_API_KEY',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GCP_CREDENTIALS_JSON',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_CREDENTIALS_JSON',
  'SUBSCRIBE_SECRET',
] as const;

const MAX_LOG_CHARS = 2000;
const MAX_STACK_CHARS = 2000;
const SENSITIVE_KEY_RE =
  /^(?:.*[_-])?(?:api[-_]?key|authorization|auth[-_]?token|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|private[-_]?key|secret|password|passwd|credentials?)$/i;

/** Remove known secret values and token-shaped strings from log text. */
export function redactSecrets(input: string, maxChars = MAX_LOG_CHARS): string {
  let output = input;

  for (const name of SECRET_ENV_KEYS) {
    const value = process.env[name]?.trim();
    if (value && value.length >= 8) {
      output = output.split(value).join('[redacted]');
    }
  }

  output = output
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    .replace(/\bre_[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(
      /("(?:apiKey|api_key|private_key|client_secret|access_token|refresh_token)"\s*:\s*)"[^"]*"/gi,
      '$1"[redacted]"',
    )
    .replace(/([?&]token=)[^&\s]+/gi, '$1[redacted]');

  return output.length > maxChars ? `${output.slice(0, maxChars)}...` : output;
}

function sanitizeField(key: string, value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return redactSecrets(value, key === 'stack' ? MAX_STACK_CHARS : MAX_LOG_CHARS);
  }
  if (value == null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (depth >= 4) {
    return '[truncated]';
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeField(key, item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (k && SENSITIVE_KEY_RE.test(k) && v != null && typeof v !== 'boolean') {
        out[k] = '[redacted]';
      } else {
        out[k] = sanitizeField(k, v, depth + 1);
      }
    }
    return out;
  }
  return redactSecrets(String(value), MAX_LOG_CHARS);
}

export type LogLevel = 'info' | 'warn' | 'error';

/** Emit exactly one JSON line per event. */
export function logStructured(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const safeFields = sanitizeField('', fields) as Record<string, unknown>;
  delete safeFields.timestamp;
  delete safeFields.level;
  delete safeFields.event;

  const safe = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...safeFields,
  });

  if (level === 'error') console.error(safe);
  else if (level === 'warn') console.warn(safe);
  else console.log(safe);
}
