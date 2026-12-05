import { create } from 'zustand';

const STORAGE_KEY = 'mandao_display_settings';

export interface DisplaySettings {
  /**
   * Show the Beijing (儿化) form under a sentence's pinyin, on sentences where
   * it differs. On by default: it only appears where there is something to
   * show, and a learner who never sees it never learns it exists.
   */
  showBeijing: boolean;
}

const DEFAULTS: DisplaySettings = { showBeijing: true };

function load(): DisplaySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<DisplaySettings>;
    return {
      showBeijing: typeof parsed.showBeijing === 'boolean' ? parsed.showBeijing : DEFAULTS.showBeijing,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

interface DisplaySettingsState extends DisplaySettings {
  setShowBeijing: (v: boolean) => void;
}

export const useDisplaySettingsStore = create<DisplaySettingsState>((set) => ({
  ...load(),
  setShowBeijing: (showBeijing) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ showBeijing }));
    set({ showBeijing });
  },
}));
