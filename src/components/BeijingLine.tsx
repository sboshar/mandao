import type { ReactNode } from 'react';
import { beijingVariant, type BeijingSegment, type TokenLike } from '../lib/beijing';
import { useDisplaySettingsStore } from '../stores/displaySettingsStore';

/**
 * The Beijing form of a sentence, as a small annotation card under the
 * standard pinyin: a 京 seal and label, then the sentence and its pinyin on two
 * lines, the way the main sentence is shown.
 *
 * Shown only where it differs, so most sentences show nothing. Only what is
 * NEW is highlighted (the 儿 and the r, or a replaced word), so the eye goes
 * straight to the difference rather than to whole words that are mostly the
 * same. The voice switch makes the generated voice read this form.
 */
export function BeijingLine({
  tokens,
  className = '',
}: {
  tokens: (TokenLike & { position?: number })[];
  className?: string;
}) {
  const show = useDisplaySettingsStore((s) => s.showBeijing);
  const voice = useDisplaySettingsStore((s) => s.beijingVoice);
  const setVoice = useDisplaySettingsStore((s) => s.setBeijingVoice);
  if (!show) return null;

  const ordered = [...tokens].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const segments = beijingVariant(ordered);
  if (!segments) return null;

  const pinyinSegments = segments.filter((s) => s.pinyin);

  return (
    <div
      className={`inline-block text-left rounded-lg px-3 py-2 ${className}`}
      style={{ background: 'var(--accent-subtle)', borderLeft: '2px solid var(--accent)' }}
    >
      <div className="flex items-center gap-3 mb-1">
        <div className="flex items-center gap-1.5">
          <Seal />
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.14em]"
            style={{ color: 'var(--text-tertiary)' }}
          >
            Beijing
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            // The card sits inside clickable rows (Browse); don't collapse them.
            e.stopPropagation();
            setVoice(!voice);
          }}
          className="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium transition-colors"
          style={
            voice
              ? { background: 'var(--accent)', color: 'var(--text-inverted)' }
              : { background: 'transparent', color: 'var(--text-tertiary)', border: '1px solid var(--border-strong)' }
          }
          aria-pressed={voice}
          title={voice ? 'The voice reads the Beijing form. Click for standard.' : 'Have the voice read the Beijing form'}
        >
          <SpeakerIcon />
          {voice ? 'Voice on' : 'Voice'}
        </button>
      </div>

      <div className="text-lg leading-snug tracking-wide" style={{ color: 'var(--text-primary)' }}>
        {segments.map((s, i) => (
          <span key={i}>{highlight(s, s.hanzi, '儿')}</span>
        ))}
      </div>
      <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
        {pinyinSegments.map((s, i) => (
          <span key={i}>
            {i > 0 ? ' ' : ''}
            {highlight(s, s.pinyin, 'r')}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A small red chop, the way a seal marks a source on a painting. */
function Seal() {
  return (
    <span
      className="inline-flex items-center justify-center w-4 h-4 rounded-[3px] text-[10px] leading-none font-medium"
      style={{ background: 'var(--danger)', color: 'var(--text-inverted)', transform: 'rotate(-4deg)' }}
      aria-hidden
    >
      京
    </span>
  );
}

function SpeakerIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H2v6h4l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

const NEW_STYLE = { color: 'var(--accent)', fontWeight: 600 } as const;

/**
 * Highlight only what Beijing speech adds: the trailing 儿 or r of an erhua
 * word, or the whole word where it was replaced.
 */
function highlight(seg: BeijingSegment, text: string, suffix: string): ReactNode {
  if (!seg.changed) return text;
  if (seg.kind === 'erhua' && text.endsWith(suffix)) {
    return (
      <>
        {text.slice(0, -suffix.length)}
        <span style={NEW_STYLE}>{suffix}</span>
      </>
    );
  }
  return <span style={NEW_STYLE}>{text}</span>;
}
