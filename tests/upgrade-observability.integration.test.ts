import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import healthHandler from '../api/health.ts';
import vitalsHandler from '../api/vitals.ts';
import { checkRateLimit, getRateLimitBackend } from '../lib/rate-limit.ts';
import type { ApiResponse } from '../lib/http.ts';

const ENV_KEYS = [
  'RESEND_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GCP_PROJECT_ID',
  'GOOGLE_CLOUD_PROJECT',
  'GCLOUD_PROJECT',
  'VITE_GCP_PROJECT_ID',
  'GCP_PROJECT',
  'GCP_CREDENTIALS_JSON',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_CREDENTIALS_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
] as const;

let savedEnv = new Map<string, string | undefined>();
let originalFetch = globalThis.fetch;

beforeEach(() => {
  savedEnv = new Map();
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  globalThis.fetch = originalFetch;
});

function mockRes() {
  const state: {
    status: number;
    body: unknown;
    headers: Record<string, string>;
    ended: boolean;
  } = { status: 200, body: null, headers: {}, ended: false };

  const res: ApiResponse = {
    status(code: number) {
      state.status = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
    },
    setHeader(name: string, value: string) {
      state.headers[name] = value;
    },
    end() {
      state.ended = true;
    },
  };

  return { res, state };
}

describe('upgrade observability integration', () => {
  it('falls back to the memory limiter when Upstash fails', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upgrade-check.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-upgrade-secret';
    assert.equal(getRateLimitBackend(), 'upstash');

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('upstash unavailable');
    }) as typeof fetch;

    const key = `fallback-${Date.now()}-${Math.random()}`;
    const opts = { windowMs: 60_000, max: 2 };
    const first = await checkRateLimit('upgrade-check', key, opts);
    const second = await checkRateLimit('upgrade-check', key, opts);
    const third = await checkRateLimit('upgrade-check', key, opts);

    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(third.ok, false);
    if (third.ok) throw new Error('expected memory fallback to block the third request');
    assert.ok(third.retryAfterSec >= 1);
    assert.equal(fetchCalls, 3);
  });

  it('health returns 200 when ready and 503 when a required component is missing, without secrets', () => {
    const secrets = {
      resend: 're_upgrade_secret_123456',
      vertex: 'AIzaUpgradeSecret123456',
      upstash: 'upstash-upgrade-secret',
    };
    process.env.RESEND_API_KEY = secrets.resend;
    process.env.GEMINI_API_KEY = secrets.vertex;
    process.env.UPSTASH_REDIS_REST_URL = 'https://upgrade-check.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = secrets.upstash;

    const ready = mockRes();
    healthHandler({ method: 'GET', headers: {} }, ready.res);
    assert.equal(ready.state.status, 200);
    const readyJson = JSON.stringify(ready.state.body);
    assert.equal((ready.state.body as { status?: string }).status, 'ok');
    assert.equal(
      (ready.state.body as { components: { rateLimit: { backend: string } } }).components.rateLimit.backend,
      'upstash',
    );
    for (const secret of Object.values(secrets)) {
      assert.equal(readyJson.includes(secret), false);
    }

    delete process.env.RESEND_API_KEY;
    const missing = mockRes();
    healthHandler({ method: 'GET', headers: {} }, missing.res);
    assert.equal(missing.state.status, 503);
    const missingJson = JSON.stringify(missing.state.body);
    assert.equal((missing.state.body as { status?: string }).status, 'unavailable');
    assert.equal(
      (missing.state.body as { components: { resend: { configured: boolean } } }).components.resend.configured,
      false,
    );
    assert.equal(missingJson.includes(secrets.vertex), false);
    assert.equal(missingJson.includes(secrets.upstash), false);
  });

  it('accepts a Web Vitals beacon and rate-limits /api/vitals', async () => {
    const ip = `upgrade-vitals-${Date.now()}-${Math.random()}`;
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (message?: unknown) => {
      lines.push(String(message));
    };

    try {
      for (let i = 0; i < 30; i++) {
        const { res, state } = mockRes();
        await vitalsHandler(
          {
            method: 'POST',
            headers: { 'x-real-ip': ip },
            body: {
              path: '/articles/memory-stacks-for-agents',
              lcp: 1234.5,
              cls: 0.01,
              inp: 42,
            },
          },
          res,
        );
        assert.equal(state.status, 204);
        assert.equal(state.ended, true);
      }

      const blocked = mockRes();
      await vitalsHandler(
        {
          method: 'POST',
          headers: { 'x-real-ip': ip },
          body: { path: '/articles/memory-stacks-for-agents', lcp: 100 },
        },
        blocked.res,
      );
      assert.equal(blocked.state.status, 429);
      assert.ok(Number(blocked.state.headers['Retry-After']) >= 1);
    } finally {
      console.log = originalLog;
    }

    assert.equal(lines.length, 30);
    assert.equal(lines[0].includes('\n'), false);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.event, 'web_vitals');
    assert.equal(parsed.route, '/api/vitals');
    assert.equal(parsed.path, '/articles/memory-stacks-for-agents');
    assert.equal(parsed.lcp, 1234.5);
    assert.equal(parsed.cls, 0.01);
    assert.equal(parsed.inp, 42);
  });

  it('keeps vercel.json function includeFiles valid for the Vercel config schema', () => {
    const config = JSON.parse(
      fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'),
    ) as { functions?: Record<string, { includeFiles?: unknown }> };
    const includeFiles = config.functions?.['api/chat.ts']?.includeFiles;
    assert.equal(typeof includeFiles, 'string');
    assert.ok(String(includeFiles).length > 0 && String(includeFiles).length <= 256);
    assert.match(String(includeFiles), /src\/content\/\*\*/);
    assert.match(String(includeFiles), /articles-meta\.json/);
  });
});
