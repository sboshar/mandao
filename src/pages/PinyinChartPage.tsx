import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  ERHUA,
  FINALS,
  FINAL_KINDS,
  INITIALS,
  PLACE_LABEL,
  TONES,
  TONE_MARK_RULE,
  erhuaRule,
  finalSpellings,
  hasSpellingTrap,
  markTone,
  northernSound,
  sayLike,
  soundParts,
  specialNotes,
  spell,
  type ErhuaWord,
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

const ALL_TONES = [1, 2, 3, 4, 5] as const;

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
  const [hints, setHints] = useState(false);
  const [phoneInitial, setPhoneInitial] = useState('b');

  useEffect(() => {
    repo.getAllMeanings().then(setMeanings).catch(() => setMeanings([]));
  }, []);

  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelection(null);
    window.addEventListener('keydown', onKey);
    // The page behind the sheet stays put while the sheet scrolls.
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [selection]);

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

      <p className="text-sm mb-5 text-center" style={{ color: 'var(--text-secondary)' }}>
        Tap any sound to hear it and see how it is made.
      </p>

      {/* Tone, then what the syllables show */}
      <div className="flex flex-col sm:flex-row sm:items-start gap-3 mb-5">
        <div className="sm:w-80">
          <Segments
            label="Tone"
            options={TONES.map((t) => ({ id: t.tone, text: markTone('ma', t.tone), color: toneColor(t.tone) }))}
            value={tone}
            onChange={setTone}
          />
          <button
            onClick={() => setSelection({ kind: 'tone', tone })}
            className="w-full flex justify-between items-center px-1 min-h-[40px] text-sm"
          >
            <span>{TONES.find((t) => t.tone === tone)!.name}</span>
            <span style={{ color: 'var(--text-secondary)' }}>How to say it ›</span>
          </button>
        </div>
        <div className="flex gap-2 sm:ml-auto">
          <div className="flex-1 sm:w-52">
            <Segments
              label="Show"
              options={[
                { id: 'spelling', text: 'Spelling' },
                { id: 'sound', text: 'Sound' },
              ]}
              value={view}
              onChange={setView}
            />
          </div>
          <button
            onClick={() => setHints((h) => !h)}
            aria-pressed={hints}
            className="px-4 min-h-[44px] rounded-lg text-sm font-medium"
            style={{
              background: hints ? 'var(--accent)' : 'var(--bg-inset)',
              color: hints ? 'var(--text-inverted)' : 'var(--text-secondary)',
            }}
          >
            English hints
          </button>
        </div>
      </div>
      {view === 'sound' && (
        <p className="text-xs mb-3" style={{ color: 'var(--text-secondary)' }}>
          <Sound parts={[{ text: 'y', kind: 'silent' }]} /> written but silent &nbsp;·&nbsp;{' '}
          <Sound parts={[{ text: 'e', kind: 'real' }]} /> what you really say
        </p>
      )}

      <PhoneChart
        initial={phoneInitial}
        onInitial={setPhoneInitial}
        view={view}
        hints={hints}
        tone={tone}
        onSelect={setSelection}
      />

      {/* The full grid, where there is room for its 23 columns */}
      <div
        className="hidden sm:block overflow-auto rounded-xl border max-h-[75vh]"
        style={{ borderColor: 'var(--border)', background: 'var(--bg-surface)' }}
      >
        <table className="border-separate border-spacing-0 text-sm">
          <thead>
            {/* Axis names and mouth positions. Both rows are h-7 (28px); the rows below stick 1px early so nothing shows through the seams. */}
            <tr className="h-7">
              <th
                rowSpan={hints ? 3 : 2}
                scope="col"
                className="sticky top-0 left-0 z-30 px-2 pb-2 text-xs font-semibold text-left align-bottom whitespace-nowrap"
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                  borderBottom: '1px solid var(--border-strong)',
                  borderRight: '1px solid var(--border-strong)',
                }}
              >
                Finals ↓
              </th>
              <th
                colSpan={COLUMNS.length}
                scope="colgroup"
                className="sticky top-0 z-20 h-7 p-0 text-xs font-semibold text-left"
                style={{ background: 'var(--bg-surface)', color: 'var(--text-secondary)' }}
              >
                {/* Sticks beside the finals column, so it stays put when scrolling sideways. */}
                <span className="sticky left-24 inline-block px-4">Initials →</span>
              </th>
            </tr>
            {hints && (
              <tr className="h-7">
                {PLACES.map((g) => (
                  <th
                    key={g.place}
                    colSpan={g.span}
                    scope="colgroup"
                    className="sticky top-[27px] z-20 h-7 px-1 py-0 text-xs font-normal whitespace-nowrap"
                    style={{
                      background: 'var(--bg-surface)',
                      color: 'var(--text-secondary)',
                      borderLeft: GROUP_BORDER,
                    }}
                  >
                    {PLACE_LABEL[g.place]}
                  </th>
                ))}
              </tr>
            )}
            <tr>
              {COLUMNS.map((i) => (
                <th
                  key={i.id || 'zero'}
                  scope="col"
                  className="sticky z-20 p-0 align-top"
                  style={{
                    top: hints ? 55 : 27,
                    background: 'var(--bg-surface)',
                    borderBottom: '1px solid var(--border-strong)',
                    borderLeft: hints && startsPlace(i.id) ? GROUP_BORDER : undefined,
                  }}
                >
                  <button
                    onClick={() => setSelection({ kind: 'initial', id: i.id })}
                    className="w-full px-2 pt-1 pb-2 font-semibold"
                    title={i.id ? `How to say ${i.id}` : 'No initial consonant'}
                  >
                    {i.id || '∅'}
                    {hints && (
                      <span className="block text-[11px] font-normal" style={{ color: 'var(--text-secondary)' }}>
                        <Hint text={i.hint} />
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
                    style={{ background: 'var(--bg-inset)' }}
                  >
                    <span className="sticky left-0 inline-block px-2 py-1.5 text-xs">
                      <b>{k.title}</b>{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>· {k.text}</span>
                    </span>
                  </th>
                </tr>
                {FINALS.filter((f) => f.kind === k.kind).map((f) => (
                  <FinalRow key={f.id} final={f} view={view} hints={hints} tone={tone} selected={selection} onSelect={setSelection} />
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

/** A chart syllable, as written or as really said. */
function Syllable({ initial, final, view, tone }: { initial: string; final: string; view: View; tone: ToneNumber | 5 }) {
  if (view === 'sound' && hasSpellingTrap(initial, final)) return <Sound parts={soundParts(initial, final)} />;
  return <>{markTone(spell(initial, final)!, tone)}</>;
}

/** A row of equal buttons, one of them on. */
function Segments<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; text: string; color?: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex rounded-lg p-1" role="group" aria-label={label} style={{ background: 'var(--bg-inset)' }}>
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className="flex-1 min-h-[36px] rounded-md text-sm font-medium transition-colors"
          style={{
            background: value === o.id ? 'var(--bg-surface)' : 'transparent',
            boxShadow: value === o.id ? 'var(--shadow)' : undefined,
            color: o.color ?? (value === o.id ? 'var(--text-primary)' : 'var(--text-secondary)'),
          }}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** Initials in the usual teaching order, one mouth position after another; none last. */
const PHONE_INITIALS = [...INITIALS.filter((i) => i.id !== ''), ...INITIALS.filter((i) => i.id === '')];

/**
 * The chart on a phone: pick an initial, see its syllables. The full grid needs
 * 23 columns, which on a phone means scrolling both ways and losing the headings.
 */
function PhoneChart({
  initial,
  onInitial,
  view,
  hints,
  tone,
  onSelect,
}: {
  initial: string;
  onInitial: (id: string) => void;
  view: View;
  hints: boolean;
  tone: ToneNumber | 5;
  onSelect: (s: Selection) => void;
}) {
  const ini = INITIALS.find((i) => i.id === initial)!;
  return (
    <div className="sm:hidden">
      <h2 className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
        Initials
      </h2>
      <div className="grid grid-cols-8 gap-1">
        {PHONE_INITIALS.map((i) => (
          <button
            key={i.id || 'zero'}
            onClick={() => onInitial(i.id)}
            aria-pressed={i.id === initial}
            aria-label={i.id || 'No initial'}
            className="min-h-[44px] rounded-lg font-medium"
            style={
              i.id === initial
                ? { background: 'var(--accent)', color: 'var(--text-inverted)' }
                : { background: 'var(--bg-surface)' }
            }
          >
            {i.id || '∅'}
          </button>
        ))}
      </div>

      <button
        onClick={() => onSelect({ kind: 'initial', id: initial })}
        className="w-full flex justify-between items-baseline gap-3 mt-4 px-1 min-h-[40px] text-left"
      >
        <span>
          <b className="text-lg">{initial || 'No initial'}</b>
          {initial && (
            <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              {' '}
              &nbsp;{ini.sounds}
            </span>
          )}
        </span>
        <span className="text-sm shrink-0" style={{ color: 'var(--text-secondary)' }}>
          How to say it ›
        </span>
      </button>

      {FINAL_KINDS.map((k) => {
        const finals = FINALS.filter((f) => f.kind === k.kind && spell(initial, f.id));
        if (!finals.length) return null;
        return (
          <section key={k.kind} className="mt-3 rounded-xl p-3" style={{ background: 'var(--bg-surface)' }}>
            <h3 className="text-xs px-1 mb-1" style={{ color: 'var(--text-secondary)' }}>
              <b style={{ color: 'var(--text-primary)' }}>{k.title}</b> · {k.text}
            </h3>
            <div className="grid grid-cols-4">
              {finals.map((f) => (
                <button
                  key={f.id}
                  onClick={() => onSelect({ kind: 'syllable', initial, final: f.id })}
                  className="min-h-[48px] rounded-lg active:bg-[var(--bg-inset)]"
                >
                  <Syllable initial={initial} final={f.id} view={view} tone={tone} />
                  {hints && (
                    <span className="block text-[11px] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                      {f.say}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function FinalRow({
  final: f,
  view,
  hints,
  tone,
  selected,
  onSelect,
}: {
  final: (typeof FINALS)[number];
  view: View;
  hints: boolean;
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
        style={{ background: 'var(--bg-surface)', borderTop, borderRight: '1px solid var(--border-strong)' }}
      >
        <button
          onClick={() => onSelect({ kind: 'final', id: f.id })}
          className="w-full px-2 py-1.5 font-semibold text-left whitespace-nowrap"
        >
          {finalLabel(f)}
          {hints && (
            <span className="block text-[11px] font-normal" style={{ color: 'var(--text-secondary)' }}>
              {f.say}
            </span>
          )}
        </button>
      </th>
      {COLUMNS.map((i) => {
        const s = spell(i.id, f.id);
        const isSel =
          selected?.kind === 'syllable' && selected.initial === i.id && selected.final === f.id;
        return (
          <td
            key={i.id || 'zero'}
            className="p-0 text-center"
            style={{ borderTop, borderLeft: hints && startsPlace(i.id) ? GROUP_BORDER : undefined }}
          >
            {s && (
              <button
                onClick={() => onSelect({ kind: 'syllable', initial: i.id, final: f.id })}
                className="w-full min-w-[3.25rem] px-1.5 py-2 rounded-md transition-colors hover:bg-[var(--bg-surface-hover)]"
                style={isSel ? { background: 'var(--accent)', color: 'var(--text-inverted)' } : undefined}
              >
                <Syllable initial={i.id} final={f.id} view={view} tone={tone} />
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
        className="fixed z-50 inset-x-0 bottom-0 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:top-4 sm:w-[28rem] max-h-[85dvh] sm:max-h-none overflow-y-auto overscroll-contain rounded-t-2xl sm:rounded-2xl px-5 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        style={{ background: 'var(--bg-surface)', boxShadow: 'var(--shadow-lg)' }}
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="sticky top-0 z-10 float-right w-11 h-11 rounded-full text-lg"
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
      <div className="grid grid-cols-5 gap-1.5">
        {syllables
          .filter((x) => x.s)
          .map((x) => (
            <button
              key={x.s}
              onClick={() => onSelect({ kind: 'syllable', initial: x.initial, final: x.final })}
              className="min-h-[44px] rounded-lg text-sm"
              style={{ background: 'var(--bg-inset)' }}
            >
              {x.s}
            </button>
          ))}
      </div>
      {kind === 'final' && (
        <Northern
          final={id}
          ing={id === 'ing' ? 'ee-uhng' : null}
          words={ERHUA.filter((w) => syllables.some((x) => x.s === w.syllable))}
        />
      )}
    </div>
  );
}

/** How northern speakers say a sound: the uh in -ing, and the r added to some words. */
function Northern({ final, ing, words }: { final: string; ing: string | null; words: ErhuaWord[] }) {
  if (!ing && !words.length) return null;
  return (
    <Section title="Northern pronunciation">
      {ing && (
        <p className="py-2 text-sm">
          <b>{ing}</b>
          <span className="block" style={{ color: 'var(--text-secondary)' }}>
            Many northern speakers slip a quick "uh" in before the ng, still in one syllable. The plain version is the
            standard one.
          </span>
        </p>
      )}
      {words.length > 0 && (
        <>
          <p className="py-2 text-sm">
            <b>With an added r (儿)</b>
            <span className="block" style={{ color: 'var(--text-secondary)' }}>
              Common in Beijing, in certain words only. {erhuaRule(final)}
            </span>
          </p>
          <ul>
            {words.map((w) => (
              <WordRow
                key={w.word}
                word={w.word}
                pinyin={w.pinyin}
                gloss={w.gloss}
                tag={w.said === w.pinyin ? undefined : `said ${w.said}`}
                onPlay={() => speakChinese(w.word)}
              />
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

/** One titled block of the syllable sheet. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3
        className="text-sm font-semibold pb-1.5"
        style={{ borderBottom: '1px solid var(--border-strong)' }}
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A label and its value, on the grid every row of the sheet shares. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="grid grid-cols-[6rem_1fr] gap-x-3 py-2 text-sm items-baseline"
      style={{ borderBottom: '1px solid var(--border)' }}
    >
      <dt style={{ color: 'var(--text-secondary)' }}>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A word on one line: characters, pinyin and meaning, level. Tap to hear. */
function WordRow({
  word,
  pinyin,
  gloss,
  tag,
  onPlay,
}: {
  word: ReactNode;
  pinyin: string;
  gloss: string;
  tag?: string;
  /** Null when the voice could read the character in another tone. */
  onPlay: (() => void) | null;
}) {
  return (
    <li style={{ borderBottom: '1px solid var(--border)' }}>
      <button
        onClick={() => onPlay?.()}
        className="w-full grid grid-cols-[6rem_1fr_auto] gap-x-3 py-2 min-h-[44px] items-baseline text-left text-sm"
        style={{ cursor: onPlay ? undefined : 'default' }}
        title={onPlay ? 'Hear it' : 'Not played: the voice could read this character in another tone'}
      >
        <span className="text-lg leading-tight">{word}</span>
        <span>
          {pinyin}
          <span className="block" style={{ color: 'var(--text-secondary)' }}>
            {gloss}
          </span>
        </span>
        <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {tag}
        </span>
      </button>
    </li>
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

  const tones = useMemo(() => {
    const all = ALL_TONES.map((t) => {
      // Words with the northern r have their own section.
      const words = syllableWords(syllable, t, 6)
        .filter((w) => !ERHUA.some((e) => e.word === w.word))
        .slice(0, 4);
      // Play the syllable alone when a character can only be read this
      // way; otherwise the simplest compound, which TTS reads in context.
      // A lone character with several readings (啊) could come out in any
      // tone, so it is never played for a tone button.
      const compound = words.find((w) => Array.from(w.word).length > 1)?.word ?? null;
      const alone = speakableChar(syllable, t);
      return { tone: t, words, alone, say: alone ?? compound };
    }).filter((t) => t.words.length > 0);
    // The neutral tone is worth a row for everyday words (什么, 杯子), not for
    // rare ones, unless it is the only tone the syllable has.
    const full = all.filter((t) => t.tone !== 5);
    return all.filter((t) => t.tone !== 5 || !full.length || t.words[0].level !== undefined);
  }, [syllable]);
  const yours = useMemo(() => wordsWithSyllable(meanings, syllable), [meanings, syllable]);
  const spellings = finalSpellings(final);

  return (
    <div>
      <h2 className="text-3xl font-bold">{syllable}</h2>
      {tones.length === 1 && tones[0].tone === 5 && (
        <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Only used in the neutral tone: short and light.
        </p>
      )}

      {/* Only the tones this syllable really has, tap to hear */}
      <div className="flex gap-2 mt-4">
        {tones.map(({ tone, say }) => (
          <button
            key={tone}
            disabled={!say}
            onClick={() => say && speakChinese(say)}
            className="flex-1 max-w-[7rem] py-2 min-h-[52px] rounded-lg text-lg font-semibold"
            style={{ background: 'var(--bg-inset)', color: toneColor(tone) }}
            title={say ? `Hear ${say}` : 'No example the voice can read in this tone'}
          >
            {markTone(syllable, tone)}
            <span className="block text-xs font-normal" style={{ color: 'var(--text-secondary)' }}>
              {say ? `▶ ${say}` : 'no audio'}
            </span>
          </button>
        ))}
      </div>

      <Section title="How to say it">
        <dl>
          <Fact label="Sounds like">
            <b>{sayLike(initial, final).join(' + ')}</b>
          </Fact>
          {hasSpellingTrap(initial, final) && (
            <Fact label="Really said">
              <Sound parts={soundParts(initial, final)} />
            </Fact>
          )}
          {initial && (
            <Fact label="Initial">
              <button onClick={() => onSelect({ kind: 'initial', id: initial })} className="text-left">
                <b className="underline underline-offset-2">{initial}</b> &nbsp;{ini.sounds}
              </button>
            </Fact>
          )}
          <Fact label="Final">
            <button onClick={() => onSelect({ kind: 'final', id: final })} className="text-left">
              <b className="underline underline-offset-2">{final}</b> &nbsp;{fin.sounds}
            </button>
          </Fact>
          {spellings && (
            <Fact label="On its own">
              <b>{spellings.alone}</b>
            </Fact>
          )}
          {spellings && spellings.joined.length > 0 && (
            <Fact label="After a consonant">
              {spellings.joined.map((j) => (
                <div key={j.ending}>
                  <b>-{j.ending}</b> &nbsp;{j.examples.join(', ')}
                </div>
              ))}
            </Fact>
          )}
        </dl>
      </Section>

      {notes.length > 0 && (
        <Section title="Watch out">
          <ul>
            {notes.map((n) => (
              <li key={n.id} className="py-2 text-sm" style={{ borderBottom: '1px solid var(--border)' }}>
                <b>{n.title}</b>
                <p style={{ color: 'var(--text-secondary)' }}>{n.text}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Northern
        final={final}
        ing={northernSound(initial, final)}
        words={ERHUA.filter((w) => w.syllable === syllable)}
      />

      {tones.map(({ tone, words, alone }) => (
        <Section key={tone} title={`Words with ${markTone(syllable, tone)}${tone === 5 ? ' (neutral tone)' : ''}`}>
          <ul>
            {words.map((w) => (
              <WordRow
                key={w.word}
                word={<ToneWord word={w} tone={tone} />}
                pinyin={numericStringToDiacritic(w.reading)}
                gloss={w.gloss}
                tag={w.level === undefined ? 'rare' : `HSK ${w.level >= 7 ? '7–9' : w.level}`}
                onPlay={
                  Array.from(w.word).length > 1 || w.word === alone ? () => speakChinese(w.word) : null
                }
              />
            ))}
          </ul>
        </Section>
      ))}

      {yours.length > 0 && (
        <Section title="From your saved words">
          <ul>
            {yours.map((m) => (
              <WordRow
                key={m.id}
                word={m.headword}
                pinyin={numericStringToDiacritic(m.pinyinNumeric)}
                gloss={m.englishShort}
                onPlay={() => speakChinese(m.headword)}
              />
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** An example word with the syllable's own character in its tone colour. */
function ToneWord({ word: w, tone }: { word: SyllableWord; tone: ToneNumber | 5 }) {
  return (
    <>
      {Array.from(w.word).map((c, i) => (
        <span key={i} style={i === w.at ? { color: toneColor(tone), fontWeight: 600 } : undefined}>
          {c}
        </span>
      ))}
    </>
  );
}
