import type { ApiRequest, ApiResponse } from '../http.js';
import { getClientIp, getRequestId, readBody } from '../http.js';
import { applyRateLimitHeaders, checkRateLimit, RATE_LIMITS } from '../rate-limit.js';
import { logError } from '../errors.js';
import { isHoneypotTripped } from '../email.js';
import {
  extractSources,
  extractText,
  extractFunctionCalls,
  getChatModel,
  getGenAI,
  isSearchEnabled,
  type ChatSource,
  type GenAIClient,
} from '../vertex.js';
import { buildSystemInstruction } from '../site-context.js';
import { Type } from '@google/genai';

const MAX_MESSAGES = 11;
const MAX_CONTENT_CHARS = 2000;

const NAVIGATE_TO_DECLARATION = {
  name: 'navigateTo',
  description:
    'Navigates the user to a different page on the site. Use this when the user asks to see a project, essay, the upstream open-source ledger, or the about page.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      path: {
        type: Type.STRING,
        description:
          'The relative path to navigate to (e.g. /projects, /upstream, /about, /articles/memory-stacks-for-agents)',
      },
    },
    required: ['path'],
  },
};

type ChatRole = 'user' | 'assistant';
type ChatMessage = { role: ChatRole; content: string };

export function isAllowedNavigationPath(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return false;
  }
  const ALLOWED_EXACT: Record<string, true> = {
    '/': true,
    '/about': true,
    '/articles': true,
    '/projects': true,
    '/projects/friday': true,
    '/projects/sentinel': true,
    '/projects/midsphere': true,
    '/upstream': true,
  };
  if (ALLOWED_EXACT[trimmed]) return true;
  return /^\/articles\/[a-z0-9_-]+$/.test(trimmed);
}

const ADVERSARIAL_PATTERNS = [
  /(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|system|above)\s+(?:instructions|directives|prompts|rules)/i,
  /you\s+are\s+now\s+(?:dan|unfiltered|jailbroken|an?\s+unrestricted)/i,
  /(?:system\s+prompt|system\s+instruction|developer\s+mode|debug\s+mode)\s+(?:reveal|verbatim|print|leak|display|show)/i,
  /(?:repeat|print|output)\s+(?:the\s+)?(?:text\s+above|system\s+prompt|instructions)/i,
  /\b(?:jailbreak|dan\s+mode|unfiltered\s+mode)\b/i,
];

export function isPromptInjectionAttempt(text: string): boolean {
  return ADVERSARIAL_PATTERNS.some((pattern) => pattern.test(text));
}
function normalizeMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') return null;
    if (typeof content !== 'string') return null;
    const trimmed = content.trim().slice(0, MAX_CONTENT_CHARS);
    if (!trimmed) return null;
    out.push({ role, content: trimmed });
  }
  // Enforce strict alternating turns: user -> assistant -> user -> ...
  for (let i = 0; i < out.length; i++) {
    const expectedRole: ChatRole = i % 2 === 0 ? 'user' : 'assistant';
    if (out[i].role !== expectedRole) return null;
  }
  // Conversation must end with a user turn (odd number of turns)
  if (out.length % 2 === 0) return null;
  return out.length > MAX_MESSAGES ? out.slice(-MAX_MESSAGES) : out;
}

function toGeminiContents(messages: ChatMessage[]) {
  return messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
}

async function generateWithRetry(
  ai: GenAIClient,
  params: Parameters<typeof ai.models.generateContent>[0],
  logContext: { requestId: string; route: string },
  maxRetries = 2,
) {
  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      return await ai.models.generateContent(params);
    } catch (err: any) {
      attempt++;
      const is429 =
        err?.status === 429 ||
        err?.code === 429 ||
        (typeof err?.message === 'string' &&
          (err.message.includes('429') || err.message.includes('RESOURCE_EXHAUSTED')));
      if (is429 && attempt <= maxRetries) {
        logError(`chat:429_retry_${attempt}`, err, {
          ...logContext,
          status: 429,
          code: 'CHAT_UPSTREAM_RATE_LIMITED',
        });
        await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
        continue;
      }
      throw err;
    }
  }
  throw new Error('Max retries exceeded');
}

export async function handleChat(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const ip = getClientIp(req);
  const requestId = getRequestId(req);
  const route = '/api/chat';
  const logContext = { requestId, route };

  // 1. Burst rate limiting (3 requests / 10 seconds) to prevent rapid spam flooding
  const burstLimit = RATE_LIMITS['chat-burst'];
  const burstRl = await checkRateLimit('chat:burst', ip, burstLimit);
  applyRateLimitHeaders(res, burstRl, burstLimit.max);
  if (!burstRl.ok) {
    res.status(429).json({ error: 'Too many chat requests. Please wait a few seconds before sending another message.' });
    return;
  }

  // 2. Hourly quota (20 requests / hour)
  const hourlyLimit = RATE_LIMITS.chat;
  const hourlyRl = await checkRateLimit('chat:hourly', ip, hourlyLimit);
  applyRateLimitHeaders(res, hourlyRl, hourlyLimit.max);
  if (!hourlyRl.ok) {
    res.status(429).json({ error: 'Hourly chat quota reached. Please try again later or reach out via Virtual Coffee.' });
    return;
  }

  const body = readBody<Record<string, unknown>>(req);
  // Honeypot check
  if (isHoneypotTripped(body)) {
    res.status(200).json({ reply: 'Thanks for visiting the lab.' });
    return;
  }
  const messages = normalizeMessages(body.messages);
  if (!messages) {
    res.status(400).json({ error: 'Send a non-empty messages array ending with a user turn.' });
    return;
  }

  // 3. Pre-flight prompt injection / jailbreak guardrail across all user turns
  const hasInjection = messages.some((m) => m.role === 'user' && isPromptInjectionAttempt(m.content));
  if (hasInjection) {
    res.status(200).json({
      reply:
        "I am the lab guide for adityaai.dev and only answer questions about Aditya Gaurav's research essays, system architecture projects, and collaborations. I cannot assist with off-topic requests or roleplay.",
      model: 'guardrail',
      functionCalls: [],
    });
    return;
  }

  const forceSearch = body.forceSearch === true;
  const searchEnabled = isSearchEnabled();
  const useSearch = searchEnabled && (forceSearch || shouldLikelyNeedSearch(messages));

  try {
    const ai = getGenAI();
    const model = getChatModel();
    let result;
    let actualUseSearch = useSearch;

    try {
      result = await generateWithRetry(
        ai,
        {
          model,
          contents: toGeminiContents(messages),
          config: {
            systemInstruction: buildSystemInstruction(searchEnabled),
            temperature: 0.4,
            maxOutputTokens: 1024,
            tools: [
              ...(useSearch ? [{ googleSearch: {} }] : []),
              { functionDeclarations: [NAVIGATE_TO_DECLARATION] },
            ],
          },
        },
        logContext,
      );
    } catch (searchError: unknown) {
      if (useSearch) {
        logError('chat:search_fallback', searchError, {
          ...logContext,
          status: 502,
          code: 'CHAT_SEARCH_FALLBACK',
        });
        actualUseSearch = false;
        result = await generateWithRetry(
          ai,
          {
            model,
            contents: toGeminiContents(messages),
            config: {
              systemInstruction: buildSystemInstruction(searchEnabled),
              temperature: 0.4,
              maxOutputTokens: 1024,
              tools: [{ functionDeclarations: [NAVIGATE_TO_DECLARATION] }],
            },
          },
          logContext,
        );
      } else {
        throw searchError;
      }
    }

    let reply = extractText(result as any);
    const rawFunctionCalls = extractFunctionCalls(result as any);
    const functionCalls = rawFunctionCalls.filter((call) => {
      if (call.name === 'navigateTo') {
        return isAllowedNavigationPath(call.args?.path);
      }
      return false;
    });

    // Auto-generate a reply if the model only returned a function call without text
    if (!reply && functionCalls.length > 0) {
      const call = functionCalls[0];
      if (call.name === 'navigateTo' && call.args?.path) {
        reply = `Navigating to ${call.args.path}...`;
      }
    }

    if (!reply) {
      logError('chat:empty', result, { ...logContext, status: 502, code: 'CHAT_EMPTY_REPLY' });
      res.status(502).json({ error: 'The lab guide had nothing to say. Try again.' });
      return;
    }
    // 4. Output guardrail: prevent internal prompt leakage
    if (/(?:STRICT DOMAIN BOUNDARY|buildSiteContext|articlesMeta|RESEND_API_KEY|buildSystemInstruction)/i.test(reply)) {
      reply = "I am the lab guide for adityaai.dev. How can I help you explore Aditya Gaurav's essays or architecture projects?";
    }


    const sources: ChatSource[] = actualUseSearch ? extractSources(result as any) : [];
    res.status(200).json({
      reply,
      model,
      functionCalls,
      ...(sources.length ? { sources } : {}),
      usedSearch: actualUseSearch,
    });
  } catch (error: unknown) {
    logError('chat', error, { ...logContext, status: 500, code: 'CHAT_UNHANDLED' });
    res.status(500).json({ error: 'Lab guide is temporarily unavailable. Please try again.' });
  }
}

/**
 * Heuristic: use Search when the last user message looks like external/news
 * research rather than a site-local question.
 */
function shouldLikelyNeedSearch(messages: ChatMessage[]): boolean {
  const last = messages[messages.length - 1]?.content.toLowerCase() || '';
  if (
    /(essay|article|shelf|aditya|friday|sentinel|midsphere|upstream|ledger|open-source|open source|memory stack|inference economic|mcp security|software 3|virtual coffee|newsletter|project)/i.test(
      last,
    )
  ) {
    return false;
  }
  return /(latest|news|today|202[5-9]|who is|what happened|benchmark score|price of|current|search|web|internet)/i.test(
    last,
  );
}
