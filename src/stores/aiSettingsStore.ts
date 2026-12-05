import { create } from 'zustand';

export type AIProvider = 'openai' | 'anthropic' | 'gemini';

export interface AISettings {
  enabled: boolean;
  provider: AIProvider;
  apiKey: string;
  model: string;
  /** Custom endpoint URL (optional — overrides default provider URL) */
  endpointUrl: string;
}

interface AISettingsState extends AISettings {
  update: (patch: Partial<AISettings>) => void;
  clear: () => void;
}

const STORAGE_KEY = 'mandao_ai_settings';

const DEFAULTS: AISettings = {
  enabled: false,
  provider: 'gemini',
  apiKey: '',
  model: '',
  endpointUrl: '',
};

function load(): AISettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = { ...DEFAULTS, ...JSON.parse(raw) };
    // Migrate: if user had 'mandao' selected, switch to gemini
    if (parsed.provider === 'mandao') parsed.provider = 'gemini';
    // Migrate: a shut-down model id would fail or be silently rerouted.
    if (parsed.model && RETIRED_MODELS[parsed.model]) {
      parsed.model = RETIRED_MODELS[parsed.model];
      persist(parsed);
    }
    return parsed;
  } catch {
    return DEFAULTS;
  }
}

function persist(settings: AISettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export const DEFAULT_MODELS: Record<AIProvider, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5-20251001',
  // A Lite model by default, not the strongest free one: the stronger free
  // models allow 20 requests a day, which a single Anki import exhausts.
  gemini: 'gemini-3.5-flash-lite',
};

/**
 * Model ids Google has shut down, and what to use instead.
 *
 * A shut-down id either errors or is silently routed to another model, so a
 * stored one is rewritten on load rather than left to fail or to run on a
 * model the user never chose. Replacements follow Google's deprecations page.
 */
export const RETIRED_MODELS: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-2.0-flash': 'gemini-3.6-flash',
  'gemini-2.0-flash-001': 'gemini-3.6-flash',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3.5-flash': 'gemini-3.6-flash',
  'gemini-3.7-flash': 'gemini-3.8-flash',
};

export const PROVIDER_LABELS: Record<AIProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini (free)',
};

/**
 * Google's free-tier limits for a model.
 *
 * Google does not publish these or return them in API responses; they were read
 * from AI Studio's rate-limit page on 2026-12-05 and can change. The app also
 * learns the real daily cap from a 429 response (see aiUsage.ts), which wins
 * over this table when present.
 */
export interface FreeTierLimits {
  /** Requests per minute. */
  rpm: number;
  /** Requests per day, reset at midnight Pacific time. */
  rpd: number;
}

export interface ModelOption {
  id: string;
  label: string;
  /** Present only for Gemini, the provider with a free tier. */
  freeTier?: FreeTierLimits;
}

/** Popular models per provider. First entry is the default. */
export const MODEL_OPTIONS: Record<AIProvider, ModelOption[]> = {
  gemini: [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (recommended for imports)', freeTier: { rpm: 15, rpd: 500 } },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (most capable free)', freeTier: { rpm: 5, rpd: 20 } },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', freeTier: { rpm: 5, rpd: 20 } },
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', freeTier: { rpm: 5, rpd: 20 } },
    { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (legacy)', freeTier: { rpm: 5, rpd: 20 } },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', freeTier: { rpm: 15, rpd: 500 } },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite (older accounts only)', freeTier: { rpm: 10, rpd: 20 } },
  ],
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini (cheap, fast)' },
    { id: 'gpt-4o', label: 'GPT-4o (smartest)' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    { id: 'gpt-4.1-nano', label: 'GPT-4.1 Nano (cheapest)' },
  ],
  anthropic: [
    { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (cheap, fast)' },
    { id: 'claude-sonnet-4-6-20260320', label: 'Claude Sonnet 4.6 (smartest)' },
  ],
};

export const useAISettingsStore = create<AISettingsState>(() => {
  const initial = load();

  return {
    ...initial,
    update: (patch) => {
      const prev = useAISettingsStore.getState();
      const next: AISettings = {
        enabled: patch.enabled ?? prev.enabled,
        provider: patch.provider ?? prev.provider,
        apiKey: patch.apiKey ?? prev.apiKey,
        model: patch.model ?? prev.model,
        endpointUrl: patch.endpointUrl ?? prev.endpointUrl,
      };
      persist(next);
      useAISettingsStore.setState(next);
    },
    clear: () => {
      persist(DEFAULTS);
      useAISettingsStore.setState(DEFAULTS);
    },
  };
});
