import { useEffect, useState } from 'react';
import {
  loadHanziDictionary,
  glossComponents,
  breakdownFormula,
  strokeComponentIndex,
  shortDefinition,
  type HanziDictEntry,
  type ComponentGloss,
} from '../../lib/hanzi/hanziDictionary';
import { getStrokeData, type StrokeJson } from '../../lib/hanzi/strokeData';
import { loadComponentGlosses } from '../../services/writingDeck';

/** One colour per top-level component, in order. */
const COMPONENT_COLORS = ['var(--tone-1)', 'var(--tone-3)', 'var(--tone-2)', 'var(--tone-4)'];

const ETYMOLOGY_LABEL: Record<string, string> = {
  pictographic: 'Pictograph: a picture of the thing',
  ideographic: 'Ideograph: the parts combine into the idea',
  pictophonetic: 'Sound + meaning: one part hints the meaning, one the sound',
};

interface Loaded {
  char: string;
  entry: HanziDictEntry | null;
  parts: ComponentGloss[];
  strokes: StrokeJson | null;
}

/**
 * What a character is made of, from Make Me a Hanzi: components (with the
 * user's own glosses where they have them), which is the meaning part and
 * which the sound part, the radical, and the origin hint. The glyph draws
 * each component's strokes in that component's colour.
 */
export function CharacterBreakdown({ char }: { char: string }) {
  const [loaded, setData] = useState<Loaded | null>(null);
  const [errorFor, setErrorFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [dict, strokes] = await Promise.all([
          loadHanziDictionary(),
          getStrokeData(char).catch(() => null),
        ]);
        const entry = dict.get(char) ?? null;
        let parts: ComponentGloss[] = [];
        if (entry) {
          const first = glossComponents(entry, dict, () => undefined);
          const deck = await loadComponentGlosses(char, first.map((p) => p.text));
          parts = glossComponents(entry, dict, (c) => deck.get(c));
        }
        if (!cancelled) setData({ char, entry, parts, strokes });
      } catch {
        if (!cancelled) setErrorFor(char);
      }
    })();
    return () => { cancelled = true; };
  }, [char]);

  // State from a previous character counts as not loaded yet.
  const data = loaded?.char === char ? loaded : null;
  if (errorFor === char) {
    return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Character breakdown unavailable offline until the app has loaded it once.</p>;
  }
  if (!data) return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Loading breakdown…</p>;
  const { entry, parts, strokes } = data;
  if (!entry) {
    return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>No breakdown for {char}.</p>;
  }

  const formula = breakdownFormula(char, parts);
  const strokeComp = strokeComponentIndex(entry);
  const ety = entry.etymology;
  const def = shortDefinition(entry.definition);

  return (
    <div className="space-y-3 text-sm" data-testid="character-breakdown">
      <div className="flex items-start gap-3">
        {strokes && (
          <svg viewBox="0 0 1024 1024" width={84} height={84} className="shrink-0 rounded" style={{ background: 'var(--bg-inset)' }} aria-label={`${char}, strokes coloured by component`}>
            <g transform="scale(1,-1) translate(0,-900)">
              {strokes.strokes.map((d, i) => {
                const c = strokeComp[i];
                const fill = c != null && parts[c] && !parts[c].unknown
                  ? COMPONENT_COLORS[c % COMPONENT_COLORS.length]
                  : 'var(--text-secondary)';
                return <path key={i} d={d} fill={fill} />;
              })}
            </g>
          </svg>
        )}
        <div className="min-w-0">
          {formula ? (
            <div className="text-base" style={{ color: 'var(--text-primary)' }}>{formula}</div>
          ) : (
            <div className="text-base" style={{ color: 'var(--text-primary)' }}>
              {char}{def && <span style={{ color: 'var(--text-secondary)' }}> · {def}</span>}
            </div>
          )}
          <div className="text-xs mt-1" style={{ color: 'var(--text-tertiary)' }}>
            Radical {entry.radical}
            {entry.pinyin[0] && <> · {entry.pinyin.join(', ')}</>}
          </div>
        </div>
      </div>

      {parts.length > 0 && (
        <ul className="space-y-1.5">
          {parts.map((p, i) => (
            <li key={i} className="flex items-baseline gap-2">
              <span
                className="inline-block w-2.5 h-2.5 rounded-full shrink-0 self-center"
                style={{ background: p.unknown ? 'var(--text-tertiary)' : COMPONENT_COLORS[i % COMPONENT_COLORS.length] }}
              />
              <span className="text-xl leading-none" style={{ color: 'var(--text-primary)' }}>{p.unknown ? '？' : p.text}</span>
              {p.pinyin && <span style={{ color: 'var(--text-secondary)' }}>{p.pinyin}</span>}
              <span className="min-w-0" style={{ color: 'var(--text-secondary)' }}>
                {p.unknown ? 'unidentified part' : p.gloss ?? ''}
              </span>
              {p.role && (
                <span
                  className="ml-auto text-[0.65rem] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0"
                  style={{ background: 'var(--bg-inset)', color: 'var(--text-tertiary)' }}
                >
                  {p.role}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {ety && (
        <div className="text-xs space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
          <div>{ETYMOLOGY_LABEL[ety.type] ?? ety.type}</div>
          {ety.hint && <div style={{ color: 'var(--text-tertiary)' }}>“{ety.hint}”</div>}
        </div>
      )}
    </div>
  );
}
