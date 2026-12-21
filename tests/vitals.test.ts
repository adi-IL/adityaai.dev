import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleVitals } from '../lib/handlers/vitals.ts';
import type { ApiRequest, ApiResponse } from '../lib/http.ts';

beforeEach(() => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

function mockVitalsRes() {
  let statusCode = 200;
  let ended = false;
  const headers: Record<string, string> = {};

  const res: ApiResponse = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json() {},
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    end() {
      ended = true;
    },
  };

  return { res, getStatus: () => statusCode, isEnded: () => ended, headers };
}

function vitalsReq(ip: string, body: Record<string, unknown>): ApiRequest {
  return { method: 'POST', body, headers: { 'x-real-ip': ip } };
}

describe('handleVitals', () => {
  it('accepts a beacon and logs one structured JSON line', async () => {
    const originalLog = console.log;
    const lines: string[] = [];
    console.log = (message?: unknown) => {
      lines.push(String(message));
    };

    const { res, getStatus, isEnded } = mockVitalsRes();
    try {
      await handleVitals(
        vitalsReq('203.0.113.10', {
          path: '/articles/memory-stacks-for-agents',
          lcp: 1234.5678,
          cls: 0.1234,
          inp: 88.8,
        }),
        res,
      );
    } finally {
      console.log = originalLog;
    }

    assert.equal(getStatus(), 204);
    assert.equal(isEnded(), true);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('\n'), false);

    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.event, 'web_vitals');
    assert.equal(parsed.route, '/api/vitals');
    assert.equal(typeof parsed.requestId, 'string');
    assert.equal(parsed.path, '/articles/memory-stacks-for-agents');
    assert.equal(parsed.lcp, 1234.568);
    assert.equal(parsed.cls, 0.123);
    assert.equal(parsed.inp, 88.8);
  });

  it('rate limits beacons per IP', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 30; i++) {
      const { res, getStatus } = mockVitalsRes();
      await handleVitals(vitalsReq(ip, {}), res);
      assert.equal(getStatus(), 204);
    }

    const { res, getStatus, headers } = mockVitalsRes();
    await handleVitals(vitalsReq(ip, {}), res);
    assert.equal(getStatus(), 429);
    assert.equal(headers['X-RateLimit-Remaining'], '0');
    assert.ok(Number(headers['Retry-After']) >= 1);
  });

  it('rejects non-POST requests', async () => {
    const { res, getStatus } = mockVitalsRes();
    await handleVitals({ method: 'GET', headers: {} }, res);
    assert.equal(getStatus(), 405);
  });

  it('ignores blank metric strings instead of logging 0', async () => {
    const originalLog = console.log;
    const lines: string[] = [];
    console.log = (message?: unknown) => {
      lines.push(String(message));
    };

    const { res, getStatus } = mockVitalsRes();
    try {
      await handleVitals(
        vitalsReq('203.0.113.11', { path: '/', lcp: '', cls: '   ', inp: '' }),
        res,
      );
    } finally {
      console.log = originalLog;
    }

    assert.equal(getStatus(), 204);
    assert.equal(lines.length, 0);
  });
});
