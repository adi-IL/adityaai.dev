/**
 * Never leak upstream/provider error messages to clients.
 * Error logs are one structured JSON line per failure.
 */

import { logStructured, redactSecrets } from './observability.js';

export type ErrorLogContext = {
  requestId?: string;
  route?: string;
  status?: number;
  code?: string;
};

export function publicErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again later.'): string {
  // Only surface our own short, intentional validation-style messages.
  if (error && typeof error === 'object' && 'publicMessage' in error) {
    const msg = error.publicMessage;
    if (typeof msg === 'string' && msg.length > 0 && msg.length < 200) return msg;
  }
  return fallback;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? 'Unknown error';
  } catch {
    return String(error);
  }
}

export function logError(scope: string, error: unknown, context: ErrorLogContext = {}): void {
  const message = redactSecrets(errorMessage(error));
  const stack =
    error instanceof Error && error.stack ? redactSecrets(error.stack).slice(0, 4000) : undefined;

  logStructured('error', 'request_error', {
    requestId: context.requestId || 'unknown',
    route: context.route || 'unknown',
    status: context.status ?? 500,
    code: context.code || scope,
    scope,
    message,
    ...(error instanceof Error ? { errorName: error.name } : {}),
    ...(stack ? { stack } : {}),
  });
}

export class PublicError extends Error {
  publicMessage: string;
  status: number;

  constructor(publicMessage: string, status = 400) {
    super(publicMessage);
    this.publicMessage = publicMessage;
    this.status = status;
  }
}
