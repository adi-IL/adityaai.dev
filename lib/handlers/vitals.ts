import type { ApiRequest, ApiResponse } from '../http.js';
import { getClientIp, getRequestId, readBody } from '../http.js';
import { applyRateLimitHeaders, checkRateLimit, RATE_LIMITS } from '../rate-limit.js';
import { logStructured } from '../observability.js';

function finiteMetric(value: unknown, max: number): number | undefined {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(numeric) || numeric < 0) return undefined;
  return Math.min(Math.round(numeric * 1000) / 1000, max);
}

function cleanPath(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const path = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return path || 'unknown';
}

export async function handleVitals(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const ip = getClientIp(req);
  const limit = RATE_LIMITS.vitals;
  const rl = await checkRateLimit('vitals', ip, limit);
  applyRateLimitHeaders(res, rl, limit.max);
  if (!rl.ok) {
    res.status(429).json({ error: 'Too many requests. Please try again later.' });
    return;
  }

  const body = readBody<Record<string, unknown>>(req);
  const lcp = finiteMetric(body.lcp, 600_000);
  const cls = finiteMetric(body.cls, 100);
  const inp = finiteMetric(body.inp, 600_000);

  if (lcp !== undefined || cls !== undefined || inp !== undefined) {
    logStructured('info', 'web_vitals', {
      requestId: getRequestId(req),
      route: '/api/vitals',
      path: cleanPath(body.path),
      ...(lcp !== undefined ? { lcp } : {}),
      ...(cls !== undefined ? { cls } : {}),
      ...(inp !== undefined ? { inp } : {}),
    });
  }

  res.setHeader?.('Cache-Control', 'no-store');
  res.status(204);
  res.end?.();
}
