import { useState } from 'react';
import { beijingVariant, type TokenLike } from '../lib/beijing';
import { useDisplaySettingsStore } from '../stores/displaySettingsStore';

/**
 * The Beijing form of a sentence, as one quiet line under the standard pinyin.
 *
 * Shown only where it differs, so most sentences show nothing; changed words
 * are highlighted so the difference is the first thing you see. The 京 label
 * opens a one-paragraph explanation, because "why is there a second line?"
 * should be answerable without leaving the card.
 */
export function BeijingLine({
  tokens,
  className = '',
}: {
  tokens: (TokenLike & { position?: number })[];
  className?: string;
}) {
  const show = useDisplaySettingsStore((s) => s.showBeijing);
  const [explain, setExplain] = useState(false);
  if (!show) return null;

  const ordered = [...tokens].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const segments = beijingVariant(ordered);
  if (!segments) return null;

  return (
    <div className={`text-sm ${className}`} style={{ color: 'var(--text-secondary)' }}>
      <div className="inline-flex flex-wrap items-baseline justify-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={() => setExplain((v) => !v)}
          className="px-1.5 py-0.5 rounded text-xs font-medium"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-tertiary)', border: '1px solid var(--border)' }}
          title="Beijing pronunciation: what is this?"
          aria-expanded={explain}
        >
          京 Beijing
        </button>
        <span>
          {segments.map((s, i) => (
            <span key={i} style={s.changed ? { color: 'var(--accent)', fontWeight: 600 } : undefined}>
              {s.hanzi}
            </span>
          ))}
        </span>
        <span>
          {segments
            .filter((s) => s.pinyin)
            .map((s, i) => (
              <span key={i}>
                {i > 0 ? ' ' : ''}
                <span style={s.changed ? { color: 'var(--accent)', fontWeight: 600 } : undefined}>{s.pinyin}</span>
              </span>
            ))}
        </span>
      </div>
      {explain && (
        <p className="mt-1 text-xs max-w-md mx-auto text-left" style={{ color: 'var(--text-tertiary)' }}>
          How this is often said in Beijing. Northern speakers add an -r sound (儿化, erhua) to many words, such as
          一点 → 一点儿 (yìdiǎnr), and say 这儿, 那儿, 哪儿 where standard Mandarin writes 这里, 那里, 哪里. Both are
          correct: the standard form is what textbooks and southern speakers use. Only words known to keep their
          meaning are changed. You can hide this line in Settings.
        </p>
      )}
    </div>
  );
}
