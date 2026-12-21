import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleHealth, type HealthReport } from '../lib/handlers/health.ts';
import type { ApiRequest, ApiResponse } from '../lib/http.ts';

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

beforeEach(() => {
  savedEnv = new Map();
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function mockHealthReqRes(method = 'GET') {
  const req: ApiRequest = { method, headers: {} };
  let statusCode = 200;
  let data: HealthReport | null = null;
  const headers: Record<string, string> = {};

  const res: ApiResponse = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      data = body as HealthReport;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
  };

  return { req, res, getStatus: () => statusCode, getData: () => data, headers };
}

describe('handleHealth', () => {
  it('returns 200 with component readiness and never exposes secret values', () => {
    process.env.RESEND_API_KEY = 're_health_secret_123456';
    process.env.GEMINI_API_KEY = 'AIzaHealthSecret1234567890';
    process.env.UPSTASH_REDIS_REST_URL = 'https://example.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-health-secret-token';

    const { req, res, getStatus, getData, headers } = mockHealthReqRes();
    handleHealth(req, res);

    assert.equal(getStatus(), 200);
    assert.equal(headers['Cache-Control'], 'no-store');

    const data = getData();
    assert.ok(data);
    assert.equal(data.status, 'ok');
    assert.equal(data.components.env.ok, true);
    assert.equal(data.components.env.upstash, true);
    assert.equal(data.components.rateLimit.backend, 'upstash');
    assert.equal(data.components.rateLimit.crossIsolate, true);
    assert.equal(data.components.resend.configured, true);
    assert.equal(data.components.vertex.configured, true);
    assert.equal(data.components.vertex.mode, 'api-key');

    const json = JSON.stringify(data);
    assert.equal(json.includes('re_health_secret_123456'), false);
    assert.equal(json.includes('AIzaHealthSecret1234567890'), false);
    assert.equal(json.includes('upstash-health-secret-token'), false);
  });

  it('returns 200 degraded when Upstash is absent and Vertex uses a project', () => {
    process.env.RESEND_API_KEY = 're_health_secret_123456';
    process.env.GCP_PROJECT_ID = 'example-project';
    process.env.GCP_CREDENTIALS_JSON = '{"type":"service_account","private_key":"vertex-secret-key"}';

    const { req, res, getStatus, getData } = mockHealthReqRes();
    handleHealth(req, res);

    assert.equal(getStatus(), 200);
    const data = getData();
    assert.ok(data);
    assert.equal(data.status, 'degraded');
    assert.equal(data.components.rateLimit.backend, 'memory');
    assert.equal(data.components.rateLimit.crossIsolate, false);
    assert.equal(data.components.vertex.mode, 'vertex');
    assert.equal(data.components.vertex.project, true);
    assert.equal(data.components.vertex.credentials, true);

    const json = JSON.stringify(data);
    assert.equal(json.includes('example-project'), false);
    assert.equal(json.includes('vertex-secret-key'), false);
  });

  it('returns 503 when required component config is missing', () => {
    process.env.RESEND_API_KEY = 're_health_secret_123456';

    const { req, res, getStatus, getData } = mockHealthReqRes();
    handleHealth(req, res);

    assert.equal(getStatus(), 503);
    const data = getData();
    assert.ok(data);
    assert.equal(data.status, 'unavailable');
    assert.equal(data.components.env.ok, false);
    assert.equal(data.components.resend.ok, true);
    assert.equal(data.components.vertex.ok, false);
    assert.equal(data.components.vertex.mode, 'none');
  });

  it('allows HEAD and rejects non-GET/non-HEAD methods', () => {
    process.env.RESEND_API_KEY = 're_health_secret_123456';
    process.env.GEMINI_API_KEY = 'AIzaHealthSecret1234567890';

    const headReq = mockHealthReqRes('HEAD');
    handleHealth(headReq.req, headReq.res);
    assert.equal(headReq.getStatus(), 200);

    const { req, res, getStatus } = mockHealthReqRes('POST');
    handleHealth(req, res);
    assert.equal(getStatus(), 405);
  });
});
