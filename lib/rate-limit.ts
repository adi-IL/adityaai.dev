/**
 * Sliding-window rate limiter.
 *
 * When UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set, limits are
 * enforced across serverless isolates with one atomic Lua script per key.
 * Missing env or any Redis failure falls back to the per-isolate memory store.
 */

import { randomUUID } from 'node:crypto';
import { logStructured } from './observability.js';

export type RateLimitResult =
  | { ok: true; remaining: number; resetMs: number }
  | { ok: false; remaining: 0; resetMs: number; retryAfterSec: number };

export type RateLimitBackend = 'upstash' | 'memory';

type Bucket = { timestamps: number[] };
type LimitOptions = { windowMs: number; max: number };

const stores = new Map<string, Map<string, Bucket>>();
const UPSTASH_TIMEOUT_MS = 1000;

const UPSTASH_RATE_LIMIT_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local reset = now + window
  if oldest[2] then
    reset = tonumber(oldest[2]) + window
  end
  return {0, 0, reset}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, now + window}
`;

function getUpstashConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

export function getRateLimitBackend(): RateLimitBackend {
  return getUpstashConfig() ? 'upstash' : 'memory';
}

function parseUpstashResult(raw: unknown, now: number): RateLimitResult | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const allowed = Number(raw[0]);
  const remaining = Number(raw[1]);
  const resetMs = Number(raw[2]);
  if (!Number.isFinite(allowed) || !Number.isFinite(remaining) || !Number.isFinite(resetMs)) {
    return null;
  }
  if (allowed === 1) {
    return {
      ok: true,
      remaining: Math.max(0, Math.floor(remaining)),
      resetMs,
    };
  }
  if (allowed !== 0) return null;
  return {
    ok: false,
    remaining: 0,
    resetMs,
    retryAfterSec: Math.max(1, Math.ceil((resetMs - now) / 1000)),
  };
}

async function checkUpstash(
  config: { url: string; token: string },
  namespace: string,
  key: string,
  { windowMs, max }: LimitOptions,
): Promise<RateLimitResult | null> {
  const now = Date.now();
  const redisKey = `ratelimit:${namespace}:${key}`;
  const member = `${now}:${randomUUID()}`;

  try {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        'EVAL',
        UPSTASH_RATE_LIMIT_SCRIPT,
        '1',
        redisKey,
        String(now),
        String(windowMs),
        String(max),
        member,
      ]),
      signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
    });
    if (!response.ok) {
      logStructured('warn', 'rate_limit_fallback', { namespace, reason: `http_${response.status}` });
      return null;
    }
    const payload = (await response.json()) as { result?: unknown; error?: unknown };
    if (payload.error) {
      logStructured('warn', 'rate_limit_fallback', { namespace, reason: 'upstash_error' });
      return null;
    }
    const parsed = parseUpstashResult(payload.result, now);
    if (!parsed) {
      logStructured('warn', 'rate_limit_fallback', { namespace, reason: 'invalid_response' });
    }
    return parsed;
  } catch (error: unknown) {
    logStructured('warn', 'rate_limit_fallback', {
      namespace,
      reason: error instanceof Error ? error.name : 'fetch_error',
    });
    return null;
  }
}

function getStore(namespace: string): Map<string, Bucket> {
  let store = stores.get(namespace);
  if (!store) {
    store = new Map();
    stores.set(namespace, store);
  }
  return store;
}

function checkMemoryRateLimit(namespace: string, key: string, { windowMs, max }: LimitOptions): RateLimitResult {
  const now = Date.now();
  const store = getStore(namespace);
  const bucket = store.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);

  if (bucket.timestamps.length >= max) {
    const oldest = bucket.timestamps[0] ?? now;
    const resetMs = oldest + windowMs;
    store.set(key, bucket);
    return {
      ok: false,
      remaining: 0,
      resetMs,
      retryAfterSec: Math.max(1, Math.ceil((resetMs - now) / 1000)),
    };
  }

  bucket.timestamps.push(now);
  store.set(key, bucket);

  // Opportunistic cleanup for idle keys
  if (store.size > 5000) {
    for (const [k, b] of store) {
      b.timestamps = b.timestamps.filter((t) => now - t < windowMs);
      if (b.timestamps.length === 0) store.delete(k);
    }
  }

  return {
    ok: true,
    remaining: Math.max(0, max - bucket.timestamps.length),
    resetMs: now + windowMs,
  };
}

export async function checkRateLimit(
  namespace: string,
  key: string,
  opts: LimitOptions,
): Promise<RateLimitResult> {
  const config = getUpstashConfig();
  if (config) {
    const result = await checkUpstash(config, namespace, key, opts);
    if (result) return result;
  }
  return checkMemoryRateLimit(namespace, key, opts);
}

/** Route-specific defaults for public email endpoints. */
export const RATE_LIMITS = {
  subscribe: { windowMs: 60 * 60 * 1000, max: 5 }, // 5 confirm-mails / hour / IP
  'subscribe-email': { windowMs: 24 * 60 * 60 * 1000, max: 2 }, // 2 / day / address
  'virtual-coffee': { windowMs: 60 * 60 * 1000, max: 5 },
  feedback: { windowMs: 60 * 60 * 1000, max: 15 },
  'c2h-report': { windowMs: 60 * 60 * 1000, max: 15 }, // setup-report emails / hour / IP
  chat: { windowMs: 60 * 60 * 1000, max: 20 }, // lab guide chatbot (hourly)
  'chat-burst': { windowMs: 10 * 1000, max: 3 }, // burst protection against spammers (3 / 10s)
  vitals: { windowMs: 60 * 1000, max: 30 }, // Web Vitals beacons / minute / IP
} as const;

export function applyRateLimitHeaders(
  res: { setHeader?: (name: string, value: string) => void },
  result: RateLimitResult,
  max: number,
): void {
  if (!res.setHeader) return;
  res.setHeader('X-RateLimit-Limit', String(max));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetMs / 1000)));
  if (!result.ok) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
  }
}
