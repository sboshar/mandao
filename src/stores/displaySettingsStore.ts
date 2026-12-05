import { beijingSentenceText } from '../lib/beijing';
import { create } from 'zustand';

const STORAGE_KEY = 'mandao_display_settings';

export interface DisplaySettings {
  /**
   * Show the Beijing (儿化) form under a sentence's pinyin, on sentences where
   * it differs. On by default: it only appears where there is something to
   * show, and a learner who never sees it never learns it exists.
   */
  showBeijing: boolean;
  /**
   * Have the generated voice read the Beijing form where there is one. Off by
   * default: recordings are unaffected, and a learner should choose to hear a
   * regional form rather than meet it unannounced.
   */
  beijingVoice: boolean;
}

const DEFAULTS: DisplaySettings = { showBeijing: true, beijingVoice: false };

function load(): DisplaySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<DisplaySettings>;
    return {
      showBeijing: typeof parsed.showBeijing === 'boolean' ? parsed.showBeijing : DEFAULTS.showBeijing,
      beijingVoice: typeof parsed.beijingVoice === 'boolean' ? parsed.beijingVoice : DEFAULTS.beijingVoice,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

interface DisplaySettingsState extends DisplaySettings {
  setShowBeijing: (v: boolean) => void;
  setBeijingVoice: (v: boolean) => void;
}

export const useDisplaySettingsStore = create<DisplaySettingsState>((set, get) => {
  const persist = (patch: Partial<DisplaySettings>) => {
    const { showBeijing, beijingVoice } = { ...get(), ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ showBeijing, beijingVoice }));
    set(patch);
  };
  return {
    ...load(),
    setShowBeijing: (showBeijing) => persist({ showBeijing }),
    setBeijingVoice: (beijingVoice) => persist({ beijingVoice }),
  };
});

/**
 * The text the generated voice should read for a sentence: the Beijing form
 * when the voice setting is on and the sentence has one, otherwise the
 * sentence itself. Recordings are not affected; this is only the TTS text.
 */
export function useSpeechText(chinese: string, tokens: { surfaceForm: string; pinyinSandhi: string; position?: number }[]): string {
  const beijingVoice = useDisplaySettingsStore((s) => s.beijingVoice);
  if (!beijingVoice) return chinese;
  const ordered = [...tokens].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return beijingSentenceText(chinese, ordered) ?? chinese;
}
