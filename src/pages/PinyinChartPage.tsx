import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  FINALS,
  FINAL_KINDS,
  INITIALS,
  PLACE_LABEL,
  TONES,
  TONE_MARK_RULE,
  finalSpellings,
  hasSpellingTrap,
  markTone,
  sayLike,
  soundParts,
  specialNotes,
  spell,
  type Place,
  type SoundPart,
  type ToneNumber,
} from '../lib/pinyinChart';
import { exampleChars, speakableChar, syllableWords, type SyllableWord } from '../lib/pinyinExamples';
import { numericStringToDiacritic } from '../services/toneSandhi';
import { speakChinese } from '../services/audio';
import * as repo from '../db/repo';
import type { Meaning } from '../db/schema';

type Selection =
  | { kind: 'tone'; tone: ToneNumber | 5 }
  | { kind: 'initial'; id: string }
  | { kind: 'final'; id: string }
  | { kind: 'syllable'; initial: string; final: string };

const TONE_NUMBERS: ToneNumber[] = [1, 2, 3, 4];

/** Chart columns with the no-initial column first, so a, yi, wu, yu lead their rows. */
const COLUMNS = [...INITIALS.filter((i) => i.id === ''), ...INITIALS.filter((i) => i.id !== '')];

/** Runs of neighbouring columns made in the same part of the mouth. */
const PLACES = COLUMNS.reduce<{ place: Place; span: number }[]>((runs, c) => {
  const last = runs[runs.length - 1];
  if (last?.place === c.place) last.span++;
  else runs.push({ place: c.place, span: 1 });
  return runs;
}, []);

/** What the cells show: pinyin as written, or marked up with what is really said. */
type View = 'spelling' | 'sound';

const toneColor = (t: ToneNumber | 5) => `var(--tone-${t})`;

/** The written final shown in a row header: iou is written iu after a consonant. */
function finalLabel(f: (typeof FINALS)[number]) {
  return f.written ? `${f.id} (${f.written})` : f.id;
}

/** A syllable as it is said: silent letters struck out, the real sound highlighted. */
function Sound({ parts }: { parts: SoundPart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.kind === 'silent' ? (
          <s key={i} style={{ color: 'var(--text-secondary)' }}>
            {p.text}
          </s>
        ) : p.kind === 'real' ? (
          <mark
            key={i}
            className="rounded-sm font-semibold"
            style={{ background: 'var(--warning-subtle)', color: 'var(--sandhi-underline)' }}
          >
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** An English hint with the matching letters in bold: "s[p]in". */
function Hint({ text }: { text: string }) {
  const [, before, match, after] = /^(.*)\[(.+)\](.*)$/.exec(text) ?? ['', text, '', ''];
  return (
    <>
      {before}
      <b style={{ color: 'var(--text-primary)' }}>{match}</b>
      {after}
    </>
  );
}

/** Your own saved words that use this syllable, in any tone. */
function wordsWithSyllable(meanings: Meaning[], syllable: string): Meaning[] {
  return meanings
    .filter((m) =>
      m.pinyinNumeric
        .toLowerCase()
        .replace(/u:|v/g, 'ü')
        .split(/\s+/)
        .some((p) => p.replace(/[1-5]$/, '') === syllable),
    )
    .slice(0, 8);
}

export function PinyinChartPage() {
  const navigate = useNavigate();
  const [tone, setTone] = useState<ToneNumber | 5>(1);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [meanings, setMeanings] = useState<Meaning[]>([]);
  const [view, setView] = useState<View>('spelling');

  useEffect(() => {
    repo.getAllMeanings().then(setMeanings).catch(() => setMeanings([]));
  }, []);

  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelection(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

  const chooseTone = (t: ToneNumber | 5) => {
    setTone(t);
    setSelection({ kind: 'tone', tone: t });
  };

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 pb-24">
      <div className="flex items-center justify-between mb-4">
        <button
          onClick={() => navigate('/')}
          className="px-3 py-1 rounded text-sm transition-colors"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          &larr; Back
        </button>
        <h1 className="text-xl font-bold">Pinyin chart</h1>
        <div className="w-16" />
      </div>

      <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>
        Tap a tone to hear how it moves, a column or row heading for how that sound is made, or a
        syllable for how it is really said and common words that use it.
      </p>

      {/* Tones */}
      <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Tones">
        {TONES.map((t) => (
          <button
            key={t.tone}
            onClick={() => chooseTone(t.tone)}
            aria-pressed={tone === t.tone}
            className="px-3 py-2 min-h-[44px] rounded-lg text-sm font-medium transition-colors"
            style={{
              background: tone === t.tone ? toneColor(t.tone) : 'var(--bg-inset)',
              color: tone === t.tone ? 'var(--text-inverted)' : toneColor(t.tone),
            }}
          >
            {markTone('ma', t.tone)} · {t.name}
          </button>
        ))}
      </div>

      {/* Spelling or sound */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3">
        <div className="flex rounded-lg p-1" role="group" aria-label="Show" style={{ background: 'var(--bg-inset)' }}>
          {(['spelling', 'sound'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className="px-4 min-h-[36px] rounded-md text-sm font-medium"
              style={{
                background: view === v ? 'var(--bg-surface)' : 'transparent',
                color: view === v ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {v === 'spelling' ? 'Spelling' : 'Sound'}
            </button>
          ))}
        </div>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {view === 'spelling' ? (
            'Dotted underline: not said the way it is spelled.'
          ) : (
            <>
              <Sound parts={[{ text: 'y', kind: 'silent' }]} /> written but silent &nbsp;·&nbsp;{' '}
              <Sound parts={[{ text: 'e', kind: 'real' }]} /> what you really say
            </>
          )}
        </p>
      </div>

      {/* Chart */}
      <div
        className="overflow-auto rounded-lg border max-h-[70vh]"
        style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}
      >
        <table className="border-separate border-spacing-0 text-sm">
          <thead>
            {/* Axis names and mouth positions. Both rows are h-7 (28px); the rows below stick 1px early so nothing shows through the seams. */}
            <tr className="h-7">
              <th
                rowSpan={3}
                scope="col"
                className="sticky top-0 left-0 z-30 px-2 pb-2 text-xs font-semibold text-left align-bottom whitespace-nowrap"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Finals ↓
              </th>
              <th
                colSpan={COLUMNS.length}
                scope="colgroup"
                className="sticky top-0 z-20 h-7 p-0 text-xs font-semibold text-left"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                {/* Sticks beside the finals column, so it stays put when scrolling sideways. */}
                <span className="sticky left-24 inline-block px-4">Initials →</span>
              </th>
            </tr>
            <tr className="h-7">
              {PLACES.map((g) => (
                <th
                  key={g.place}
                  colSpan={g.span}
                  scope="colgroup"
                  className="sticky top-[27px] z-20 h-7 px-1 py-0 text-xs font-normal whitespace-nowrap"
                  style={{
                    background: 'var(--bg-inset)',
                    color: 'var(--text-secondary)',
                    borderLeft: GROUP_BORDER,
                  }}
                >
                  {PLACE_LABEL[g.place]}
                </th>
              ))}
            </tr>
            <tr>
              {COLUMNS.map((i) => (
                <th
                  key={i.id || 'zero'}
                  scope="col"
                  className="sticky top-[55px] z-20 p-0 align-top"
                  style={{ background: 'var(--bg-inset)', borderLeft: startsPlace(i.id) ? GROUP_BORDER : undefined }}
                >
                  <button
                    onClick={() => setSelection({ kind: 'initial', id: i.id })}
                    className="w-full px-2 pt-1 pb-2 font-semibold"
                    title={i.id ? `How to say ${i.id}` : 'No initial consonant'}
                  >
                    {i.id || '∅'}
                    <span className="block text-[11px] font-normal" style={{ color: 'var(--text-secondary)' }}>
                      <Hint text={i.hint} />
                    </span>
                    {i.puff && (
                      <span className="block text-[11px] font-normal" style={{ color: 'var(--sandhi-underline)' }}>
                        + puff
                      </span>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FINAL_KINDS.map((k) => (
              <Fragment key={k.kind}>
                <tr>
                  <th
                    colSpan={COLUMNS.length + 1}
                    scope="colgroup"
                    className="p-0 text-left font-normal"
                    style={{ borderTop: '2px solid var(--border-strong)' }}
                  >
                    <span className="sticky left-0 inline-block px-2 pt-3 pb-1.5 text-sm">
                      <b>{k.title}</b>{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>· {k.text}</span>
                    </span>
                  </th>
                </tr>
                {FINALS.filter((f) => f.kind === k.kind).map((f) => (
                  <FinalRow key={f.id} final={f} view={view} tone={tone} selected={selection} onSelect={setSelection} />
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {selection && (
        <DetailSheet
          selection={selection}
          meanings={meanings}
          onClose={() => setSelection(null)}
          onSelect={setSelection}
        />
      )}
    </div>
  );
}

const GROUP_BORDER = '1px solid var(--border-strong)';

/** Whether a column is the first of its mouth position, where the divider goes. */
function startsPlace(id: string): boolean {
  const i = COLUMNS.findIndex((c) => c.id === id);
  return i === 0 || COLUMNS[i - 1].place !== COLUMNS[i].place;
}

function FinalRow({
  final: f,
  view,
  tone,
  selected,
  onSelect,
}: {
  final: (typeof FINALS)[number];
  view: View;
  tone: ToneNumber | 5;
  selected: Selection | null;
  onSelect: (s: Selection) => void;
}) {
  const borderTop = '1px solid var(--border)';
  return (
    <tr>
      <th
        className="sticky left-0 z-10 p-0 text-left"
        scope="row"
        style={{ background: 'var(--bg-inset)', borderTop }}
      >
        <button
          onClick={() => onSelect({ kind: 'final', id: f.id })}
          className="w-full px-2 py-1.5 font-semibold text-left whitespace-nowrap"
        >
          {finalLabel(f)}
          <span className="block text-[11px] font-normal" style={{ color: 'var(--text-secondary)' }}>
            {f.say}
          </span>
        </button>
      </th>
      {COLUMNS.map((i) => {
        const s = spell(i.id, f.id);
        const trap = hasSpellingTrap(i.id, f.id);
        const isSel =
          selected?.kind === 'syllable' && selected.initial === i.id && selected.final === f.id;
        return (
          <td
            key={i.id || 'zero'}
            className="p-0 text-center"
            style={{ borderTop, borderLeft: startsPlace(i.id) ? GROUP_BORDER : undefined }}
          >
            {s && (
              <button
                onClick={() => onSelect({ kind: 'syllable', initial: i.id, final: f.id })}
                className="w-full min-w-[3.25rem] px-1.5 py-1.5 rounded transition-colors"
                style={{
                  color: toneColor(tone),
                  background: isSel ? 'var(--accent-subtle)' : undefined,
                  outline: isSel ? '2px solid var(--accent)' : undefined,
                  // Mark the cells with a spelling trap so they're findable at a glance.
                  textDecoration: view === 'spelling' && trap ? 'underline dotted' : undefined,
                  textUnderlineOffset: '3px',
                }}
              >
                {view === 'sound' && trap ? <Sound parts={soundParts(i.id, f.id)} /> : markTone(s, tone)}
              </button>
            )}
          </td>
        );
      })}
    </tr>
  );
}

function DetailSheet({
  selection,
  meanings,
  onClose,
  onSelect,
}: {
  selection: Selection;
  meanings: Meaning[];
  onClose: () => void;
  onSelect: (s: Selection) => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40" style={{ background: 'rgba(0,0,0,0.25)' }} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className="fixed z-50 inset-x-0 bottom-0 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:top-4 sm:w-[28rem] max-h-[80vh] sm:max-h-none overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5"
        style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-lg)' }}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="float-right w-9 h-9 rounded-full text-lg"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          ×
        </button>
        {selection.kind === 'tone' && <ToneDetail tone={selection.tone} />}
        {selection.kind === 'initial' && <PartDetail kind="initial" id={selection.id} onSelect={onSelect} />}
        {selection.kind === 'final' && <PartDetail kind="final" id={selection.id} onSelect={onSelect} />}
        {selection.kind === 'syllable' && (
          <SyllableDetail
            key={`${selection.initial}-${selection.final}`}
            initial={selection.initial}
            final={selection.final}
            meanings={meanings}
            onSelect={onSelect}
          />
        )}
      </div>
    </>
  );
}

function ToneDetail({ tone }: { tone: ToneNumber | 5 }) {
  const t = TONES.find((x) => x.tone === tone)!;
  const examples = exampleChars('ma', tone, 1);
  const say = speakableChar('ma', tone) ?? examples[0]?.char;
  return (
    <div>
      <h2 className="text-2xl font-bold mb-1" style={{ color: toneColor(tone) }}>
        {t.name}
      </h2>
      <p className="text-sm mb-3" style={{ color: 'var(--text-tertiary)' }}>
        Pitch {t.contour.split('').join(' → ')} on a 1 (low) to 5 (high) scale
      </p>
      <ToneContour contour={t.contour} tone={tone} />
      <p className="mt-3 mb-4">{t.how}</p>
      {say && (
        <button
          onClick={() => speakChinese(say)}
          className="px-4 py-2 min-h-[44px] rounded-lg font-medium"
          style={{ background: 'var(--accent-subtle)', color: 'var(--accent)' }}
        >
          ▶ {markTone('ma', tone)} {say}
        </button>
      )}
      <h3 className="text-sm font-semibold mt-5 mb-1">Where the mark goes</h3>
      <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
        {TONE_MARK_RULE}
      </p>
    </div>
  );
}

/** A small pitch drawing: x is time, y is Chao's 1–5 pitch scale. */
function ToneContour({ contour, tone }: { contour: string; tone: ToneNumber | 5 }) {
  const levels = contour.split('').map(Number);
  const w = 160;
  const h = 70;
  const y = (lvl: number) => h - 6 - ((lvl - 1) / 4) * (h - 12);
  const pts = levels.map((lvl, i) => `${6 + (i / Math.max(1, levels.length - 1)) * (w - 12)},${y(lvl)}`);
  return (
    <svg width={w} height={h} aria-hidden="true" style={{ background: 'var(--bg-inset)', borderRadius: 8 }}>
      {[1, 2, 3, 4, 5].map((l) => (
        <line key={l} x1={0} x2={w} y1={y(l)} y2={y(l)} stroke="var(--border)" />
      ))}
      {levels.length === 1 ? (
        <circle cx={w / 2} cy={y(levels[0])} r={5} fill={toneColor(tone)} />
      ) : (
        <polyline points={pts.join(' ')} fill="none" stroke={toneColor(tone)} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function PartDetail({
  kind,
  id,
  onSelect,
}: {
  kind: 'initial' | 'final';
  id: string;
  onSelect: (s: Selection) => void;
}) {
  const part = (kind === 'initial' ? INITIALS : FINALS).find((p) => p.id === id)!;
  const syllables =
    kind === 'initial'
      ? FINALS.map((f) => ({ initial: id, final: f.id, s: spell(id, f.id) }))
      : INITIALS.map((i) => ({ initial: i.id, final: id, s: spell(i.id, id) }));
  const title = kind === 'initial' ? (id ? `Initial ${id}` : 'No initial') : `Final ${id}`;
  return (
    <div>
      <h2 className="text-2xl font-bold mb-1">{title}</h2>
      {part.written && (
        <p className="text-sm mb-1" style={{ color: 'var(--text-tertiary)' }}>
          Written {part.written} after a consonant
        </p>
      )}
      <p className="mb-2">
        Sounds like <strong>{part.sounds}</strong>
      </p>
      <p className="mb-4" style={{ color: 'var(--text-secondary)' }}>
        {part.how}
      </p>
      <h3 className="text-sm font-semibold mb-2">Syllables</h3>
      <div className="flex flex-wrap gap-1.5">
        {syllables
          .filter((x) => x.s)
          .map((x) => (
            <button
              key={x.s}
              onClick={() => onSelect({ kind: 'syllable', initial: x.initial, final: x.final })}
              className="px-2 py-1 rounded text-sm"
              style={{ background: 'var(--bg-inset)' }}
            >
              {x.s}
            </button>
          ))}
      </div>
    </div>
  );
}

/** How to say a syllable, what its spelling hides, and how the final is written elsewhere. */
function SaidLike({ initial, final, syllable }: { initial: string; final: string; syllable: string }) {
  const spellings = finalSpellings(final);
  const muted = { color: 'var(--text-secondary)' };
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 mb-4 text-sm items-baseline">
      <dt style={muted}>Say it like</dt>
      <dd className="text-base font-semibold">{sayLike(initial, final).join(' + ')}</dd>
      {hasSpellingTrap(initial, final) && (
        <>
          <dt style={muted}>Really</dt>
          <dd className="text-base">
            {syllable} → <Sound parts={soundParts(initial, final)} />
          </dd>
        </>
      )}
      {spellings && (
        <>
          <dt style={muted}>Spelled</dt>
          <dd>
            <b>{spellings.alone}</b> on its own
            {spellings.joined.map((j) => (
              <span key={j.ending} className="block">
                <b>-{j.ending}</b> after a consonant: {j.examples.join(', ')}
              </span>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
}

function SyllableDetail({
  initial,
  final,
  meanings,
  onSelect,
}: {
  initial: string;
  final: string;
  meanings: Meaning[];
  onSelect: (s: Selection) => void;
}) {
  const syllable = spell(initial, final)!;
  const ini = INITIALS.find((i) => i.id === initial)!;
  const fin = FINALS.find((f) => f.id === final)!;
  const notes = specialNotes(initial, final);

  const byTone = useMemo(
    () =>
      TONE_NUMBERS.map((t) => {
        const words = syllableWords(syllable, t, 6);
        // Play the syllable alone when a character can only be read this
        // way; otherwise the simplest compound, which TTS reads in context.
        // A lone character with several readings (啊) could come out in any
        // tone, so it is never played for a tone button.
        const compound = words.find((w) => Array.from(w.word).length > 1)?.word ?? null;
        const alone = speakableChar(syllable, t);
        return { tone: t, words, alone, say: alone ?? compound };
      }),
    [syllable],
  );
  const yours = useMemo(() => wordsWithSyllable(meanings, syllable), [meanings, syllable]);

  return (
    <div>
      <h2 className="text-3xl font-bold mb-3">{syllable}</h2>

      {/* Tones, tap to hear */}
      <div className="grid grid-cols-4 gap-2 mb-4">
        {byTone.map(({ tone, say, words }) => (
          <button
            key={tone}
            disabled={!say}
            onClick={() => say && speakChinese(say)}
            className="py-2 min-h-[52px] rounded-lg text-lg font-semibold disabled:opacity-30"
            style={{ background: 'var(--bg-inset)', color: toneColor(tone) }}
            title={say ? `Hear ${markTone(syllable, tone)}` : 'No example the voice can read in this tone'}
          >
            {markTone(syllable, tone)}
            <span className="block text-xs font-normal" style={{ color: 'var(--text-tertiary)' }}>
              {say ? `▶ ${say}` : words.length ? 'no audio' : 'unused'}
            </span>
          </button>
        ))}
      </div>

      <SaidLike initial={initial} final={final} syllable={syllable} />

      {/* Breakdown */}
      <div className="grid grid-cols-2 gap-2 mb-4 text-sm">
        <button
          onClick={() => onSelect({ kind: 'initial', id: initial })}
          className="text-left rounded-lg p-2"
          style={{ background: 'var(--bg-inset)' }}
        >
          <div style={{ color: 'var(--text-tertiary)' }}>Initial</div>
          <div className="font-semibold">{initial || '∅ none'}</div>
          <div style={{ color: 'var(--text-secondary)' }}>{ini.sounds}</div>
        </button>
        <button
          onClick={() => onSelect({ kind: 'final', id: final })}
          className="text-left rounded-lg p-2"
          style={{ background: 'var(--bg-inset)' }}
        >
          <div style={{ color: 'var(--text-tertiary)' }}>Final</div>
          <div className="font-semibold">{final}</div>
          <div style={{ color: 'var(--text-secondary)' }}>{fin.sounds}</div>
        </button>
      </div>

      {/* Special cases */}
      {notes.length > 0 && (
        <div className="mb-4 space-y-2">
          {notes.map((n) => (
            <div
              key={n.id}
              className="rounded-lg p-3 text-sm"
              style={{ background: 'var(--warning-subtle)', borderLeft: '3px solid var(--warning)' }}
            >
              <div className="font-semibold mb-0.5">{n.title}</div>
              <div style={{ color: 'var(--text-secondary)' }}>{n.text}</div>
            </div>
          ))}
        </div>
      )}

      {/* Examples: common words that contain this syllable in each tone */}
      <h3 className="text-sm font-semibold mb-2">Common words with {syllable}</h3>
      <div className="space-y-3 mb-4">
        {byTone.map(({ tone, words, alone }) =>
          words.length === 0 ? null : (
            <div key={tone} className="flex gap-2 items-start">
              <span className="w-12 shrink-0 font-semibold pt-1" style={{ color: toneColor(tone) }}>
                {markTone(syllable, tone)}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {words.map((w) => (
                  <WordChip
                    key={w.word}
                    word={w}
                    tone={tone}
                    canSpeak={Array.from(w.word).length > 1 || w.word === alone}
                  />
                ))}
              </div>
            </div>
          ),
        )}
      </div>

      {yours.length > 0 && (
        <>
          <h3 className="text-sm font-semibold mb-2">In your words</h3>
          <ul className="space-y-1 mb-4 text-sm">
            {yours.map((m) => (
              <li key={m.id}>
                <button onClick={() => speakChinese(m.headword)} className="text-left">
                  <span className="text-base">{m.headword}</span>{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {numericStringToDiacritic(m.pinyinNumeric)} · {m.englishShort}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** One example word: the syllable's character in its tone colour, tap to hear. */
function WordChip({
  word: w,
  tone,
  canSpeak,
}: {
  word: SyllableWord;
  tone: ToneNumber;
  /** False for a lone character with several readings, which TTS might read in the wrong tone. */
  canSpeak: boolean;
}) {
  const chars = Array.from(w.word);
  return (
    <button
      onClick={() => canSpeak && speakChinese(w.word)}
      className="px-2 py-1 rounded text-left"
      style={{ background: 'var(--bg-inset)', cursor: canSpeak ? undefined : 'default' }}
      title={canSpeak ? `Hear ${w.word}` : 'Not played: the voice could read this character in another tone'}
    >
      <span className="text-lg">
        {chars.map((c, i) => (
          <span key={i} style={i === w.at ? { color: toneColor(tone), fontWeight: 600 } : undefined}>
            {c}
          </span>
        ))}
      </span>{' '}
      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
        {numericStringToDiacritic(w.reading)} · {w.gloss}
      </span>
      <span className="text-[10px] ml-1" style={{ color: 'var(--text-tertiary)' }}>
        {w.level === undefined ? 'rare' : `HSK ${w.level >= 7 ? '7–9' : w.level}`}
      </span>
    </button>
  );
}
