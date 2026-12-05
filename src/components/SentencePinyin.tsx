import type { ReactNode } from 'react';
import { beijingVariant, type BeijingSegment, type TokenLike } from '../lib/beijing';
import { useDisplaySettingsStore } from '../stores/displaySettingsStore';
import { PinyinDisplay } from './PinyinDisplay';

type Token = TokenLike & { position?: number };

/**
 * A sentence's pinyin with a subtle 京 toggle beside it.
 *
 * Off: the standard pinyin, exactly as before. On: the same line in its
 * Beijing form (yì diǎn → yì diǎnr), with only what Beijing speech adds
 * highlighted, and the generated voice reads it that way too (useSpeechText).
 * The toggle is one global setting, so switching it on one sentence switches
 * every sentence. It appears only on sentences that have a Beijing form.
 */
export function SentencePinyin({
  pinyin,
  basePinyin,
  chinese,
  tokens,
  className = '',
}: {
  pinyin: string;
  basePinyin?: string;
  chinese?: string;
  tokens: Token[];
  className?: string;
}) {
  const on = useDisplaySettingsStore((s) => s.beijingMode);
  const ordered = [...tokens].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const segments = beijingVariant(ordered);

  return (
    <span className="inline-flex items-baseline gap-2 flex-wrap justify-center">
      {on && segments ? (
        <span className={className}>
          {segments
            .filter((s) => s.pinyin)
            .map((s, i) => (
              <span key={i}>
                {i > 0 ? ' ' : ''}
                {highlight(s)}
              </span>
            ))}
        </span>
      ) : (
        <PinyinDisplay pinyin={pinyin} basePinyin={basePinyin} chinese={chinese} className={className} />
      )}
      {segments && <BeijingToggle />}
    </span>
  );
}

/** The 京 switch: faint when off, filled when on. */
function BeijingToggle() {
  const on = useDisplaySettingsStore((s) => s.beijingMode);
  const setOn = useDisplaySettingsStore((s) => s.setBeijingMode);
  return (
    <button
      type="button"
      onClick={(e) => {
        // Sits inside clickable rows (Browse); don't toggle them.
        e.stopPropagation();
        setOn(!on);
      }}
      className="self-center inline-flex items-center justify-center w-5 h-5 rounded text-[11px] leading-none transition-colors"
      style={
        on
          ? { background: 'var(--danger)', color: 'var(--text-inverted)' }
          : { color: 'var(--text-tertiary)', border: '1px solid var(--border-strong)' }
      }
      aria-pressed={on}
      aria-label="Beijing accent"
      title={on ? 'Beijing accent on' : 'Beijing accent'}
    >
      京
    </button>
  );
}

const NEW_STYLE = { color: 'var(--danger)', fontWeight: 600 } as const;

/** Highlight only what Beijing speech adds: the trailing r, or a replaced word. */
function highlight(seg: BeijingSegment): ReactNode {
  if (!seg.changed) return seg.pinyin;
  if (seg.kind === 'erhua' && seg.pinyin.endsWith('r')) {
    return (
      <>
        {seg.pinyin.slice(0, -1)}
        <span style={NEW_STYLE}>r</span>
      </>
    );
  }
  return <span style={NEW_STYLE}>{seg.pinyin}</span>;
}
