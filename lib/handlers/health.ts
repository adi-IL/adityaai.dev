import type { ApiRequest, ApiResponse } from '../http.js';
import { getRateLimitBackend, type RateLimitBackend } from '../rate-limit.js';
import {
  getVertexAuthMode,
  getVertexProject,
  hasVertexCredentials,
  type VertexAuthMode,
} from '../vertex.js';

export type HealthStatus = 'ok' | 'degraded' | 'unavailable';

export type HealthReport = {
  status: HealthStatus;
  timestamp: string;
  components: {
    env: { ok: boolean; resend: boolean; vertex: boolean; upstash: boolean };
    rateLimit: { ok: boolean; backend: RateLimitBackend; crossIsolate: boolean };
    resend: { ok: boolean; configured: boolean };
    vertex: {
      ok: boolean;
      configured: boolean;
      mode: VertexAuthMode;
      project: boolean;
      credentials: boolean;
    };
  };
};

export function buildHealthReport(): HealthReport {
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
  const vertexMode = getVertexAuthMode();
  const vertexConfigured = vertexMode !== 'none';
  const upstashConfigured = Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
  );
  const backend = getRateLimitBackend();
  const ready = resendConfigured && vertexConfigured;
  const status: HealthStatus = !ready ? 'unavailable' : backend === 'upstash' ? 'ok' : 'degraded';

  return {
    status,
    timestamp: new Date().toISOString(),
    components: {
      env: {
        ok: ready,
        resend: resendConfigured,
        vertex: vertexConfigured,
        upstash: upstashConfigured,
      },
      rateLimit: {
        ok: true,
        backend,
        crossIsolate: backend === 'upstash',
      },
      resend: {
        ok: resendConfigured,
        configured: resendConfigured,
      },
      vertex: {
        ok: vertexConfigured,
        configured: vertexConfigured,
        mode: vertexMode,
        project: Boolean(getVertexProject()),
        credentials: hasVertexCredentials(),
      },
    },
  };
}

export function handleHealth(req: ApiRequest, res: ApiResponse): void {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  res.setHeader?.('Cache-Control', 'no-store');
  const report = buildHealthReport();
  res.status(report.status === 'unavailable' ? 503 : 200).json(report);
}
