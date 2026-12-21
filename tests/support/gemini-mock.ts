import { resetGenAIClient } from '../../lib/vertex.ts';

export type CapturedGeminiRequest = { url: string; body: unknown };

/**
 * Replace the Gemini HTTP call with a captured mock response.
 * Keeps handler tests on the real request/response serialization path.
 */
export async function withMockGemini<T>(
  response: unknown,
  run: (requests: CapturedGeminiRequest[]) => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.GEMINI_API_KEY;
  const requests: CapturedGeminiRequest[] = [];
  process.env.GEMINI_API_KEY = 'test-key';
  resetGenAIClient();
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    requests.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    return await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    resetGenAIClient();
  }
}

/** Read the serialized system prompt from a captured generateContent request. */
export function systemPromptFrom(request: CapturedGeminiRequest | undefined): string {
  const body = request?.body;
  if (!body || typeof body !== 'object' || !('systemInstruction' in body)) return '';
  const systemInstruction = body.systemInstruction;
  if (!systemInstruction || typeof systemInstruction !== 'object' || !('parts' in systemInstruction)) {
    return '';
  }
  const parts = systemInstruction.parts;
  const first = Array.isArray(parts) ? parts[0] : undefined;
  if (!first || typeof first !== 'object' || !('text' in first)) return '';
  return typeof first.text === 'string' ? first.text : '';
}
