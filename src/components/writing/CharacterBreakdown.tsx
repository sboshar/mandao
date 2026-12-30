import { useEffect, useState } from 'react';
import type { Meaning } from '../../db/schema';
import { getMeaningPinyin } from '../../lib/meaningPinyin';
import { useNavigationStore } from '../../stores/navigationStore';
import * as repo from '../../db/repo';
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
import { loadComponentMeanings } from '../../services/writingDeck';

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
  rows: PartRow[];
  strokes: StrokeJson | null;
  /** The user's saved meaning for this character, if any. */
  saved: Meaning | null;
}

/** One pressable sub-character. A nested part (爫冖 in 爱) gives several. */
interface PartRow {
  /** Index of the top-level component, which decides the colour. */
  part: number;
  text: string;
  unknown: boolean;
  pinyin?: string;
  gloss?: string;
  role: ComponentGloss['role'];
}

/**
 * What a character is made of, from Make Me a Hanzi: components (with the
 * user's own glosses where they have them), which is the meaning part and
 * which the sound part, the radical, and the origin hint. The glyph draws
 * each component's strokes in that component's colour.
 *
 * Pressing a component shows that component's own breakdown in place, so
 * looking something up never interrupts the character being drawn. Mount with
 * `key={char}` so a new character starts from the top again.
 */
export function CharacterBreakdown({ char, onPractise }: {
  char: string;
  /** Queue a sub-character to be written after the current item. */
  onPractise?: (char: string) => void;
}) {
  const [path, setPath] = useState<string[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const shown = path.at(-1) ?? char;
  const parent = path.length > 1 ? path[path.length - 2] : char;

  return (
    <div className="space-y-3">
      {path.length > 0 && (
        <button
          onClick={() => setPath((p) => p.slice(0, -1))}
          className="text-sm py-1.5"
          style={{ color: 'var(--accent)' }}
        >
          &larr; Back to {parent}
        </button>
      )}
      <BreakdownView char={shown} onOpen={(c) => setPath((p) => [...p, c])} />
      {path.length > 0 && onPractise && (
        <button
          onClick={() => { onPractise(shown); setQueued((q) => [...q, shown]); }}
          disabled={queued.includes(shown)}
          className="px-3 py-2 min-h-[40px] rounded-lg text-sm font-medium disabled:opacity-60"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          {queued.includes(shown) ? `${shown} is up next` : `✍ Write ${shown} next`}
        </button>
      )}
    </div>
  );
}

function BreakdownView({ char: wanted, onOpen }: { char: string; onOpen: (char: string) => void }) {
  const openCard = useNavigationStore((s) => s.open);
  const [loaded, setData] = useState<Loaded | null>(null);
  const [errorFor, setErrorFor] = useState<string | null>(null);

  useEffect(() => {
    const char = wanted;
    let cancelled = false;
    (async () => {
      try {
        const [dict, strokes] = await Promise.all([
          loadHanziDictionary(),
          getStrokeData(char).catch(() => null),
        ]);
        const entry = dict.get(char) ?? null;
        let parts: ComponentGloss[] = [];
        let rows: PartRow[] = [];
        const own = await repo.getMeaningsByHeadword(char);
        const saved = own.find((m) => m.type === 'character') ?? own[0] ?? null;
        if (entry) {
          const first = glossComponents(entry, dict, () => undefined);
          const deck = await loadComponentMeanings(char, first.flatMap((p) => Array.from(p.text)));
          parts = glossComponents(entry, dict, (c) => deck.get(c)?.englishShort);
          rows = parts.flatMap((p, part) => Array.from(p.text).map((text) => {
            const mine = deck.get(text);
            const sub = dict.get(text);
            return {
              part,
              text,
              unknown: text === '？',
              pinyin: (mine && getMeaningPinyin(mine)) || sub?.pinyin[0],
              gloss: mine?.englishShort ?? shortDefinition(sub?.definition),
              role: p.role,
            };
          }));
        }
        if (!cancelled) setData({ char, entry, parts, rows, strokes, saved });
      } catch {
        if (!cancelled) setErrorFor(char);
      }
    })();
    return () => { cancelled = true; };
  }, [wanted]);

  if (errorFor === wanted) {
    return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Character breakdown unavailable offline until the app has loaded it once.</p>;
  }
  // Until the next character is ready the previous one stays up: collapsing to
  // a loading line shortens the page and throws the scroll position away.
  if (!loaded) return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Loading breakdown…</p>;
  const { char, entry, parts, rows, strokes, saved } = loaded;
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

      {rows.length > 0 && (
        <ul className="-mx-2">
          {rows.map((r, i) => {
            const body = (
              <>
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: r.unknown ? 'var(--text-tertiary)' : COMPONENT_COLORS[r.part % COMPONENT_COLORS.length] }}
                />
                <span className="text-xl leading-none" style={{ color: 'var(--text-primary)' }}>{r.text}</span>
                {r.pinyin && <span style={{ color: 'var(--text-secondary)' }}>{r.pinyin}</span>}
                <span className="min-w-0" style={{ color: 'var(--text-secondary)' }}>
                  {r.unknown ? 'unidentified part' : r.gloss ?? ''}
                </span>
                {r.role && (
                  <span
                    className="ml-auto text-[0.65rem] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0"
                    style={{ background: 'var(--bg-inset)', color: 'var(--text-tertiary)' }}
                  >
                    {r.role}
                  </span>
                )}
                {!r.unknown && (
                  <span aria-hidden className={r.role ? '' : 'ml-auto'} style={{ color: 'var(--text-tertiary)' }}>›</span>
                )}
              </>
            );
            const row = 'w-full flex items-center gap-2 px-2 py-2 min-h-[44px] rounded-lg text-left';
            return (
              <li key={i}>
                {r.unknown ? (
                  <div className={row}>{body}</div>
                ) : (
                  <button
                    onClick={() => onOpen(r.text)}
                    className={`${row} transition-colors surface-hover`}
                    title={`See what ${r.text} is made of`}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {ety && (
        <div className="text-xs space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
          <div>{ETYMOLOGY_LABEL[ety.type] ?? ety.type}</div>
          {ety.hint && <div style={{ color: 'var(--text-tertiary)' }}>“{ety.hint}”</div>}
        </div>
      )}

      {saved && (
        <button
          onClick={() => openCard({ type: 'meaning', id: saved.id })}
          className="text-sm py-1.5 underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          Open {char} card
        </button>
      )}
    </div>
  );
}
