import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, logError, publicErrorMessage } from '../lib/errors.ts';
import { logStructured } from '../lib/observability.ts';
import { getRequestId } from '../lib/http.ts';

describe('publicErrorMessage', () => {
  it('hides raw Error messages', () => {
    assert.equal(
      publicErrorMessage(new Error('RESEND_API_KEY leaked')),
      'Something went wrong. Please try again later.',
    );
  });

  it('surfaces PublicError messages', () => {
    assert.equal(publicErrorMessage(new PublicError('Name is required')), 'Name is required');
  });
});

describe('logError', () => {
  it('emits one structured JSON line with request context and redacted secrets', () => {
    const savedKey = process.env.RESEND_API_KEY;
    const originalError = console.error;
    const lines: string[] = [];
    process.env.RESEND_API_KEY = 're_live_secret_value_123456';
    console.error = (message?: unknown) => {
      lines.push(String(message));
    };

    try {
      logError('test:scope', new Error('upstream failed with re_live_secret_value_123456'), {
        requestId: 'req-123',
        route: '/api/test',
        status: 502,
        code: 'TEST_FAILURE',
      });
    } finally {
      console.error = originalError;
      if (savedKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = savedKey;
    }

    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('\n'), false);

    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;

    assert.equal(parsed.level, 'error');
    assert.equal(parsed.event, 'request_error');
    assert.equal(parsed.requestId, 'req-123');
    assert.equal(parsed.route, '/api/test');
    assert.equal(parsed.status, 502);
    assert.equal(parsed.code, 'TEST_FAILURE');
    assert.equal(parsed.scope, 'test:scope');
    assert.equal(typeof parsed.message, 'string');
    assert.equal(String(parsed.message).includes('re_live_secret_value_123456'), false);
    assert.equal(String(parsed.message).includes('[redacted]'), true);
  });

  it('keeps long error messages and stacks as valid single-line JSON', () => {
    const savedKey = process.env.RESEND_API_KEY;
    const originalError = console.error;
    const lines: string[] = [];
    process.env.RESEND_API_KEY = 're_long_secret_value_123456';
    console.error = (message?: unknown) => {
      lines.push(String(message));
    };

    try {
      const err = new Error(`prefix re_long_secret_value_123456 ${'x'.repeat(2500)} re_tail_secret_987654`);
      err.stack = `Error: ${'y'.repeat(2500)}\n    at fn (/app/re_long_secret_value_123456.ts:1:1)\n${'    at frame (/app/file.ts:1:1)\n'.repeat(80)}`;
      logError('test:long', err, { requestId: 'req-long', route: '/api/chat', status: 500 });
    } finally {
      console.error = originalError;
      if (savedKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = savedKey;
    }

    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('\n'), false);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    assert.equal(parsed.event, 'request_error');
    assert.equal(lines[0].includes('re_long_secret_value_123456'), false);
    assert.equal(lines[0].includes('re_tail_secret_987654'), false);
    assert.equal(String(parsed.message).includes('[redacted]'), true);
  });

  it('redacts sensitive structured field keys by name', () => {
    const originalWarn = console.warn;
    const lines: string[] = [];
    console.warn = (message?: unknown) => {
      lines.push(String(message));
    };

    try {
      logStructured('warn', 'auth_debug', {
        apiKey: 'opaque-key-value',
        authorization: 'custom-auth-header',
        nested: { privateKey: 'pem-body', ok: true },
      });
    } finally {
      console.warn = originalWarn;
    }

    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('opaque-key-value'), false);
    assert.equal(lines[0].includes('custom-auth-header'), false);
    assert.equal(lines[0].includes('pem-body'), false);
    const parsed = JSON.parse(lines[0]) as {
      apiKey: string;
      authorization: string;
      nested: { privateKey: string; ok: boolean };
    };
    assert.equal(parsed.apiKey, '[redacted]');
    assert.equal(parsed.authorization, '[redacted]');
    assert.equal(parsed.nested.privateKey, '[redacted]');
    assert.equal(parsed.nested.ok, true);
  });
});

describe('getRequestId', () => {
  it('uses Vercel or inbound request ids, skips blanks, and generates one when absent', () => {
    assert.equal(getRequestId({ headers: { 'x-request-id': 'req-abc' } }), 'req-abc');
    assert.equal(getRequestId({ headers: { 'x-vercel-id': 'iad1::abc' } }), 'iad1::abc');
    assert.equal(
      getRequestId({ headers: { 'x-request-id': 'spoof', 'x-vercel-id': 'iad1::real' } }),
      'iad1::real',
    );
    assert.equal(
      getRequestId({ headers: { 'x-vercel-id': '   ', 'x-request-id': 'req-fallback' } }),
      'req-fallback',
    );
    assert.ok(getRequestId({ headers: {} }).length > 0);
  });
});
