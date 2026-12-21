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

/** Remove known secret values and token-shaped strings from log text. */
export function redactSecrets(input: string): string {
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

  return output.slice(0, MAX_LOG_CHARS);
}

export type LogLevel = 'info' | 'warn' | 'error';

/** Emit exactly one JSON line per event. */
export function logStructured(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...fields,
  });
  const safe = redactSecrets(line);

  if (level === 'error') console.error(safe);
  else if (level === 'warn') console.warn(safe);
  else console.log(safe);
}
