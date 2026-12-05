/**
 * Pluggable AI provider — calls AI APIs directly from the browser
 * using the user's own API key.
 *
 * All providers use simple fetch() calls (no SDKs).
 */
import { useAISettingsStore, DEFAULT_MODELS, type AIProvider } from '../stores/aiSettingsStore';
import { recordRequest, recordDailyCap, parseDailyCapFrom429 } from './aiUsage';

/** Default API endpoints per provider */
const DEFAULT_ENDPOINTS: Record<AIProvider, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
};

/** Timeout for AI requests (60 seconds). */
const REQUEST_TIMEOUT_MS = 60_000;

/** Truncate API error bodies and scrub API key patterns to avoid leaking sensitive data. */
function truncateError(body: string, maxLen = 300): string {
  const truncated = body.length > maxLen ? body.slice(0, maxLen) + '…' : body;
  return truncated.replace(/\b(sk-[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,})\b/g, '[REDACTED]');
}

function getConfig() {
  const s = useAISettingsStore.getState();
  if (!s.enabled) throw new Error('AI features are not enabled. Go to Settings to configure.');
  if (!s.apiKey) throw new Error('No API key configured. Go to Settings to add one.');
  const rawModel = (s.model && s.model !== '__custom__') ? s.model : DEFAULT_MODELS[s.provider];
  if (!/^[a-zA-Z0-9._-]+$/.test(rawModel)) {
    throw new Error('Invalid model ID. Only letters, numbers, dots, hyphens, and underscores are allowed.');
  }
  const model = rawModel;
  const endpoint = s.endpointUrl || DEFAULT_ENDPOINTS[s.provider];
  if (s.endpointUrl && !/^https:\/\//i.test(s.endpointUrl)) {
    throw new Error('Custom endpoint must use https://. Refusing to send API key over an insecure connection.');
  }
  return { provider: s.provider, apiKey: s.apiKey, model, endpoint };
}

/** Wrap a fetch call with an AbortController timeout. */
async function fetchWithTimeout(
  input: RequestInfo,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (e: any) {
    if (e.name === 'AbortError') throw new Error('Request timed out. Check your network or try again.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ── OpenAI-compatible ────────────────────────────────────────────────

async function callOpenAI(prompt: string): Promise<string> {
  const { apiKey, model, endpoint } = getConfig();

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.3,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`OpenAI API error ${res.status}: ${truncateError(body)}`);
  }

  const data = await res.json();
  return data.choices[0].message.content;
}

// ── Anthropic ────────────────────────────────────────────────────────

async function callAnthropic(prompt: string): Promise<string> {
  const { apiKey, model, endpoint } = getConfig();

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      // Required for direct browser calls — Anthropic recommends server-side
      // proxying for production apps, but this is acceptable for a personal
      // tool where the user supplies their own key.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Anthropic API error ${res.status}: ${truncateError(body)}`);
  }

  const data = await res.json();
  return data.content[0].text;
}

// ── Gemini ───────────────────────────────────────────────────────────

async function callGemini(prompt: string): Promise<string> {
  const { apiKey, model, endpoint } = getConfig();

  // NOTE: Gemini's REST API requires the key as a URL query parameter.
  // This means the key may appear in browser history, network logs, and
  // proxy/CDN logs. This is Google's documented API format and cannot be
  // avoided without a server-side proxy. Use a restricted API key with
  // only the Generative Language API enabled.
  const url = `${endpoint}/${model}:generateContent?key=${apiKey}`;

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3 },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const cap = parseDailyCapFrom429(body);
      if (cap !== null) {
        recordDailyCap('gemini', model, cap);
        throw new Error(
          `Daily limit reached for ${model}: ${cap} requests per day on the free tier. ` +
            'It resets at midnight Pacific time, or pick another model in Settings.',
        );
      }
      throw new Error(
        `Rate limit reached for ${model}. Wait a minute and try again, or pick another model in Settings.`,
      );
    }
    throw new Error(`Gemini API error ${res.status}: ${truncateError(body)}`);
  }

  const data = await res.json();
  // Newer Gemini models can return several parts, including thought parts;
  // the answer is the concatenated non-thought text, not necessarily parts[0].
  const parts: { text?: string; thought?: boolean }[] = data.candidates?.[0]?.content?.parts ?? [];
  const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  if (!text) throw new Error(`Gemini returned no text (finish reason: ${data.candidates?.[0]?.finishReason ?? 'unknown'})`);
  return text;
}

// ── Public API ───────────────────────────────────────────────────────

const PROVIDERS: Record<AIProvider, (prompt: string) => Promise<string>> = {
  openai: callOpenAI,
  anthropic: callAnthropic,
  gemini: callGemini,
};

/** Send a prompt to the configured AI provider and return the raw text response. */
export async function generateCompletion(prompt: string): Promise<string> {
  const { provider, model } = getConfig();
  // Counted before the call, so a request that errors after reaching the
  // provider is still counted, as it usually spends quota.
  recordRequest(provider, model);
  return PROVIDERS[provider](prompt);
}

/**
 * The model id generateCompletion would use right now.
 *
 * Stored alongside anything the model writes into the deck, so a note can be
 * read with its provenance rather than as settled fact. Returns '' when AI
 * isn't configured — callers treat provenance as optional.
 */
export function configuredModel(): string {
  try {
    return getConfig().model;
  } catch {
    return '';
  }
}

/** Check whether AI is configured and ready to use. */
export function isAIConfigured(): boolean {
  const s = useAISettingsStore.getState();
  return s.enabled && !!s.apiKey;
}
