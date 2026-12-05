import { beijingSentenceText } from '../lib/beijing';
import { create } from 'zustand';

const STORAGE_KEY = 'mandao_display_settings';

export interface DisplaySettings {
  /**
   * Beijing accent: show a sentence's pinyin in its Beijing form (erhua,
   * 这儿/那儿/哪儿) and have the generated voice read it that way. One global
   * switch, toggled from the 京 button beside any sentence that has a Beijing
   * form. Off by default; recordings always play as recorded.
   */
  beijingMode: boolean;
}

const DEFAULTS: DisplaySettings = { beijingMode: false };

function load(): DisplaySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<DisplaySettings>;
    return {
      beijingMode: typeof parsed.beijingMode === 'boolean' ? parsed.beijingMode : DEFAULTS.beijingMode,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

interface DisplaySettingsState extends DisplaySettings {
  setBeijingMode: (v: boolean) => void;
}

export const useDisplaySettingsStore = create<DisplaySettingsState>((set) => ({
  ...load(),
  setBeijingMode: (beijingMode) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ beijingMode }));
    set({ beijingMode });
  },
}));

/**
 * The text the generated voice should read for a sentence: the Beijing form
 * when Beijing accent is on and the sentence has one, otherwise the
 * sentence itself. Recordings are not affected; this is only the TTS text.
 */
export function useSpeechText(chinese: string, tokens: { surfaceForm: string; pinyinSandhi: string; position?: number }[]): string {
  const on = useDisplaySettingsStore((s) => s.beijingMode);
  if (!on) return chinese;
  const ordered = [...tokens].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return beijingSentenceText(chinese, ordered) ?? chinese;
}
