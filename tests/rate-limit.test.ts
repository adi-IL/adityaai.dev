import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { checkRateLimit, getRateLimitBackend } from '../lib/rate-limit.ts';

const UPSTASH_KEYS = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'] as const;
const originalFetch = globalThis.fetch;
const originalEnv = new Map<string, string | undefined>();
for (const key of UPSTASH_KEYS) originalEnv.set(key, process.env[key]);

function clearUpstashEnv(): void {
  for (const key of UPSTASH_KEYS) delete process.env[key];
}

function setUpstashEnv(): void {
  process.env.UPSTASH_REDIS_REST_URL = 'https://example.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';
}

afterEach(() => {
  for (const key of UPSTASH_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  globalThis.fetch = originalFetch;
});

describe('checkRateLimit', () => {
  it('allows up to max requests within the window', async () => {
    clearUpstashEnv();
    const ns = `test-allow-${Date.now()}`;
    const key = '1.2.3.4';
    const opts = { windowMs: 60_000, max: 3 };

    assert.equal((await checkRateLimit(ns, key, opts)).ok, true);
    assert.equal((await checkRateLimit(ns, key, opts)).ok, true);
    assert.equal((await checkRateLimit(ns, key, opts)).ok, true);
    const blocked = await checkRateLimit(ns, key, opts);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.ok(blocked.retryAfterSec >= 1);
    }
  });

  it('tracks keys independently', async () => {
    clearUpstashEnv();
    const ns = `test-keys-${Date.now()}`;
    const opts = { windowMs: 60_000, max: 1 };
    assert.equal((await checkRateLimit(ns, 'a', opts)).ok, true);
    assert.equal((await checkRateLimit(ns, 'b', opts)).ok, true);
    assert.equal((await checkRateLimit(ns, 'a', opts)).ok, false);
  });

  it('falls back to memory when Upstash env is missing', async () => {
    clearUpstashEnv();
    const ns = `test-memory-${Date.now()}`;
    const opts = { windowMs: 60_000, max: 1 };
    assert.equal(getRateLimitBackend(), 'memory');
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, true);
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, false);
  });

  it('uses Upstash when configured and sends one atomic EVAL command', async () => {
    setUpstashEnv();
    let requestUrl = '';
    let requestInit: RequestInit | undefined;
    globalThis.fetch = async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ result: [1, 4, Date.now() + 60_000] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const ns = `test-upstash-${Date.now()}`;
    const result = await checkRateLimit(ns, '1.2.3.4', {
      windowMs: 60_000,
      max: 5,
    });

    assert.equal(result.ok, true);
    assert.equal(result.remaining, 4);
    assert.equal(requestUrl, 'https://example.upstash.io');
    assert.equal(requestInit?.method, 'POST');
    const headers = new Headers(requestInit?.headers);
    assert.equal(headers.get('authorization'), 'Bearer test-token');
    assert.equal(headers.get('content-type'), 'application/json');

    const body: unknown = JSON.parse(String(requestInit?.body));
    assert.ok(Array.isArray(body));
    assert.equal(body[0], 'EVAL');
    assert.equal(body[2], '1');
    assert.equal(body[3], `ratelimit:${ns}:1.2.3.4`);
    assert.equal(body[5], '60000');
    assert.equal(body[6], '5');
    const script = body[1];
    assert.equal(typeof script, 'string');
    if (typeof script !== 'string') return;
    assert.match(script, /ZREMRANGEBYSCORE/);
    assert.match(script, /ZADD/);
    assert.match(script, /PEXPIRE/);
  });

  it('returns a blocked result from Upstash', async () => {
    setUpstashEnv();
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ result: [0, 0, Date.now() + 30_000] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const result = await checkRateLimit(`test-upstash-blocked-${Date.now()}`, 'key', {
      windowMs: 60_000,
      max: 5,
    });

    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.retryAfterSec >= 1);
  });

  it('falls back to memory when the Upstash request fails', async () => {
    setUpstashEnv();
    globalThis.fetch = async () => {
      throw new Error('network down');
    };

    const ns = `test-upstash-failure-${Date.now()}`;
    const opts = { windowMs: 60_000, max: 1 };
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, true);
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, false);
  });

  it('falls back to memory on a non-OK Upstash response', async () => {
    setUpstashEnv();
    globalThis.fetch = async () => new Response('upstream error', { status: 500 });

    const ns = `test-upstash-http-error-${Date.now()}`;
    const opts = { windowMs: 60_000, max: 1 };
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, true);
    assert.equal((await checkRateLimit(ns, 'key', opts)).ok, false);
  });
});
