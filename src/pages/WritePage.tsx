import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { WritingPad, type PadMode, type PadResult } from '../components/writing/WritingPad';
import { CharacterBreakdown, type SubCharacterCue } from '../components/writing/CharacterBreakdown';
import { MeaningCard } from '../components/MeaningCard';
import { loadPracticeItems } from '../services/writingDeck';
import {
  filterPracticeItems,
  hanziOf,
  pickPracticeSet,
  type PracticeItem,
} from '../lib/hanzi/practiceSelection';
import { cachedStrokeChars, prefetchStrokeData } from '../lib/hanzi/strokeData';
import { pinyin as toPinyin } from 'pinyin-pro';
import { useNavigationStore } from '../stores/navigationStore';

const MODE_KEY = 'mandao_writing_mode';
const HINTS_KEY = 'mandao_writing_hints';
const RANDOM_COUNT = 10;
const RANDOM_SENTENCES = 3;
const LIST_PAGE = 120;

function loadMode(): PadMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'memory' ? 'memory' : 'trace';
  } catch {
    return 'trace';
  }
}

function loadHints(): boolean {
  try {
    return localStorage.getItem(HINTS_KEY) !== 'off';
  } catch {
    return true;
  }
}

type Tab = 'character' | 'word' | 'sentence';
type Items = { characters: PracticeItem[]; words: PracticeItem[]; sentences: PracticeItem[] };

const TAB_LABEL: Record<Tab, string> = { character: 'Characters', word: 'Words', sentence: 'Sentences' };

function itemsFor(items: Items, tab: Tab): PracticeItem[] {
  return tab === 'character' ? items.characters : tab === 'word' ? items.words : items.sentences;
}

/** An ad-hoc item for text the user typed or arrived with. */
function adHocItem(hz: string): PracticeItem {
  const n = Array.from(hz).length;
  return { kind: n === 1 ? 'character' : n <= 4 ? 'word' : 'sentence', text: hz, addedAt: 0 };
}

export function WritePage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const directText = params.get('text');

  const [items, setItems] = useState<Items | null>(null);
  const [freeText, setFreeText] = useState('');
  const [tab, setTab] = useState<Tab>('character');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [mode, setModeState] = useState<PadMode>(loadMode);
  const [hints, setHintsState] = useState<boolean>(loadHints);
  const setHints = (on: boolean) => {
    setHintsState(on);
    try { localStorage.setItem(HINTS_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
  };
  const [queue, setQueue] = useState<PracticeItem[] | null>(null);

  const setMode = (m: PadMode) => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode */ }
  };

  useEffect(() => {
    loadPracticeItems().then(setItems);
  }, []);

  // ?text=… (from a meaning card) starts a session straight away. Labels
  // come from the deck once it has loaded.
  const directQueue = useMemo<PracticeItem[] | null>(() => {
    const hz = directText ? hanziOf(directText).join('') : '';
    if (!hz) return null;
    const known = items && [...items.words, ...items.characters, ...items.sentences].find((it) => it.text === hz);
    return [known ?? adHocItem(hz)];
  }, [directText, items]);
  // The link wins, so "Practise writing" on a card opened mid-session works.
  const activeQueue = directQueue ?? queue;
  const [run, setRun] = useState(0);

  const exitSession = () => {
    setQueue(null);
    if (directText) setParams({}, { replace: true });
  };

  if (activeQueue) {
    return (
      <>
      <PracticeSession
        key={`${run}:${activeQueue.map((q) => q.text).join('|')}`}
        queue={activeQueue}
        mode={mode}
        setMode={setMode}
        hints={hints}
        setHints={setHints}
        onExit={exitSession}
        onAgain={() => setRun((r) => r + 1)}
      />
      <MeaningCard />
      </>
    );
  }

  const list = items ? itemsFor(items, tab) : [];
  const freeHanzi = hanziOf(freeText).join('');
  const startFree = () => {
    if (freeHanzi) setQueue([adHocItem(freeHanzi)]);
  };
  const filtered = filterPracticeItems(list, query);
  const visible = showAll ? filtered : filtered.slice(0, LIST_PAGE);
  const randomCount = tab === 'sentence' ? RANDOM_SENTENCES : RANDOM_COUNT;

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex items-center justify-between mb-1">
        <button onClick={() => navigate('/')} className="text-sm" style={{ color: 'var(--text-tertiary)' }}>
          &larr; Home
        </button>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight mb-1">Write</h1>
      <p className="text-sm mb-5" style={{ color: 'var(--text-secondary)' }}>
        Draw characters, words and sentences from your deck stroke by stroke. Wrong strokes are rejected; with hints on, the right one flashes after three misses.
      </p>

      <form
        className="flex gap-2 mb-5"
        onSubmit={(e) => { e.preventDefault(); startFree(); }}
      >
        <input
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="Type any word or sentence"
          lang="zh"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg text-sm"
          style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
        />
        <button
          type="submit"
          disabled={!freeHanzi}
          className="px-3 py-2 rounded-lg text-sm font-medium shrink-0 disabled:opacity-40"
          style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
        >
          Write
        </button>
      </form>

      <div className="flex gap-1 mb-3 flex-wrap">
        {(['character', 'word', 'sentence'] as Tab[]).map((t) => {
          const n = items ? itemsFor(items, t).length : 0;
          return (
            <button
              key={t}
              onClick={() => { setTab(t); setShowAll(false); }}
              className="px-3 py-1.5 rounded text-sm font-medium transition-colors"
              style={{
                background: tab === t ? 'var(--accent)' : 'var(--bg-inset)',
                color: tab === t ? '#fff' : 'var(--text-tertiary)',
              }}
            >
              {TAB_LABEL[t]} ({n})
            </button>
          );
        })}
      </div>

      <div className="flex gap-2 mb-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search characters, pinyin or English"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg text-sm"
          style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
        />
        <button
          onClick={() => setQueue(pickPracticeSet(filtered, randomCount))}
          disabled={filtered.length === 0}
          className="px-3 py-2 rounded-lg text-sm font-medium shrink-0 disabled:opacity-40"
          style={{ background: 'var(--accent)', color: '#fff' }}
        >
          Random {Math.min(randomCount, filtered.length) || ''}
        </button>
      </div>

      {items && <OfflineStatus characters={items.characters.map((c) => c.text)} />}

      {!items ? (
        <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Loading…</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>
          {list.length === 0 ? `No ${TAB_LABEL[tab].toLowerCase()} in your deck yet.` : 'Nothing matches.'}
        </p>
      ) : (
        <>
          <div className={tab === 'character' ? 'grid grid-cols-5 sm:grid-cols-8 gap-1.5' : tab === 'word' ? 'grid grid-cols-2 sm:grid-cols-3 gap-1.5' : 'grid grid-cols-1 gap-1.5'}>
            {visible.map((it) => tab === 'sentence' ? (
              <button
                key={it.text}
                onClick={() => setQueue([it])}
                className="p-2.5 rounded-lg text-left transition-colors surface-hover min-w-0"
                style={{ border: '1px solid var(--border)' }}
              >
                <div className="text-lg">{it.text}</div>
                {it.english && <div className="text-xs truncate" style={{ color: 'var(--text-tertiary)' }}>{it.english}</div>}
              </button>
            ) : (
              <button
                key={it.text}
                onClick={() => setQueue([it])}
                className="p-2 rounded-lg text-center transition-colors surface-hover min-w-0"
                style={{ border: '1px solid var(--border)' }}
                title={[it.pinyin, it.english].filter(Boolean).join(' · ')}
              >
                <div className={tab === 'character' ? 'text-2xl' : 'text-xl'}>{it.text}</div>
                <div className="text-[0.7rem] truncate" style={{ color: 'var(--text-tertiary)' }}>
                  {tab === 'character' ? it.pinyin ?? '' : it.english ?? it.pinyin ?? ''}
                </div>
              </button>
            ))}
          </div>
          {!showAll && filtered.length > LIST_PAGE && (
            <button onClick={() => setShowAll(true)} className="mt-3 text-sm w-full py-2" style={{ color: 'var(--text-secondary)' }}>
              Show all {filtered.length}
            </button>
          )}
        </>
      )}

      <p className="mt-8 text-xs" style={{ color: 'var(--text-tertiary)' }}>
        Stroke data and character breakdowns from{' '}
        <a href="https://github.com/skishore/makemeahanzi" target="_blank" rel="noreferrer" className="underline">Make Me a Hanzi</a>
        {' '}(Arphic Public License / LGPL), drawn with{' '}
        <a href="https://hanziwriter.org" target="_blank" rel="noreferrer" className="underline">Hanzi Writer</a>. See Settings → Account → Credits.
      </p>
    </div>
  );
}

function OfflineStatus({ characters }: { characters: string[] }) {
  const [cached, setCached] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    let cancelled = false;
    cachedStrokeChars(characters).then((s) => { if (!cancelled) setCached(s.size); });
    return () => { cancelled = true; };
  }, [characters, version]);

  if (cached === null || characters.length === 0) return null;
  const all = cached >= characters.length;

  const download = async () => {
    setNote(null);
    setProgress({ done: 0, total: characters.length - cached });
    const r = await prefetchStrokeData(characters, (done, total) => setProgress({ done, total }));
    setProgress(null);
    refresh();
    const bits: string[] = [];
    if (r.missing.length) bits.push(`${r.missing.length} have no stroke data (${r.missing.slice(0, 8).join('')}${r.missing.length > 8 ? '…' : ''})`);
    if (r.failed.length) bits.push(`${r.failed.length} failed to download; try again when online`);
    setNote(bits.length ? bits.join('; ') + '.' : null);
  };

  return (
    <div className="mb-4 text-xs flex items-center gap-2 flex-wrap" style={{ color: 'var(--text-tertiary)' }}>
      <span>
        {progress
          ? `Downloading strokes… ${progress.done}/${progress.total}`
          : `${cached} of ${characters.length} characters saved for offline`}
      </span>
      {!all && !progress && (
        <button onClick={download} className="underline" style={{ color: 'var(--text-secondary)' }}>
          Save all for offline
        </button>
      )}
      {note && <span className="w-full">{note}</span>}
    </div>
  );
}

interface CharResult extends PadResult {
  item: string;
}

function PracticeSession({ queue, mode, setMode, hints, setHints, onExit, onAgain }: {
  queue: PracticeItem[];
  mode: PadMode;
  setMode: (m: PadMode) => void;
  hints: boolean;
  setHints: (on: boolean) => void;
  onExit: () => void;
  onAgain: () => void;
}) {
  const [itemIdx, setItemIdx] = useState(0);
  const [charIdx, setCharIdx] = useState(0);
  const [doneCurrent, setDoneCurrent] = useState(false);
  const [results, setResults] = useState<CharResult[]>([]);
  const [finished, setFinished] = useState(false);

  // Sub-characters being drawn on the way: tapping 扌 in 我 puts 扌 on the pad,
  // tapping a part of that goes one deeper, and Back returns. They are asides,
  // so they stay out of the results.
  const [detour, setDetour] = useState<(SubCharacterCue & { done: boolean })[]>([]);
  const aside = detour.at(-1);
  const openPart = (part: SubCharacterCue) => {
    setDetour((d) => [...d, { ...part, done: false }]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const closePart = useCallback(() => setDetour((d) => d.slice(0, -1)), []);

  const item = queue[itemIdx];
  const chars = useMemo(() => hanziOf(item?.text ?? ''), [item]);
  const char = chars[charIdx];
  // Typed text and characters met only in sentences have no saved pinyin;
  // generate it so "From memory" still has something to go on.
  const cuePinyin = useMemo(() => item?.pinyin ?? (item ? toPinyin(item.text) : ''), [item]);
  const lastCharOfItem = charIdx >= chars.length - 1;
  const lastItem = itemIdx >= queue.length - 1;
  // What is on the pad right now, and whether it has been written.
  const shownChar = aside?.text ?? char;
  const shownDone = aside ? aside.done : doneCurrent;
  const backTo = detour.length > 1 ? detour[detour.length - 2].text : char;

  const onComplete = useCallback((r: PadResult) => {
    setDoneCurrent(true);
    setResults((prev) => [...prev, { ...r, item: item.text }]);
  }, [item]);

  const next = useCallback(() => {
    setDoneCurrent(false);
    if (!lastCharOfItem) setCharIdx((i) => i + 1);
    else if (!lastItem) { setItemIdx((i) => i + 1); setCharIdx(0); }
    else setFinished(true);
  }, [lastCharOfItem, lastItem]);

  // Enter / → moves on once the character is done.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused button (Next, or a sub-character) handles its own Enter.
      if (e.target instanceof HTMLButtonElement && e.key === 'Enter') return;
      if (useNavigationStore.getState().isOpen) return;
      if (!shownDone || (e.key !== 'Enter' && e.key !== 'ArrowRight')) return;
      if (aside) closePart();
      else next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shownDone, aside, closePart, next]);

  if (finished || !item) {
    const perfect = results.filter((r) => r.mistakes === 0).length;
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <h1 className="text-2xl font-semibold tracking-tight mb-1">Done</h1>
        <p className="text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>
          {perfect} of {results.length} character{results.length === 1 ? '' : 's'} written without a mistake.
        </p>
        <div className="flex flex-wrap gap-2 mb-6">
          {results.map((r, i) => (
            <div key={i} className="px-2.5 py-1.5 rounded-lg text-center" style={{ background: 'var(--bg-inset)' }}>
              <div className="text-2xl">{r.char}</div>
              <div className="text-[0.7rem]" style={{ color: r.mistakes === 0 ? 'var(--success)' : 'var(--warning)' }}>
                {r.mistakes === 0 ? '✓' : `${r.mistakes} miss${r.mistakes === 1 ? '' : 'es'}`}
              </div>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <button onClick={onAgain} className="flex-1 py-2.5 rounded-lg text-sm font-medium" style={{ background: 'var(--accent)', color: '#fff' }}>
            Practise again
          </button>
          <button onClick={onExit} className="flex-1 py-2.5 rounded-lg text-sm font-medium" style={{ border: '1px solid var(--border-strong)', color: 'var(--text-secondary)' }}>
            Back to list
          </button>
        </div>
      </div>
    );
  }

  const nextLabel = !lastCharOfItem ? 'Next character →' : !lastItem ? (queue[itemIdx + 1].kind === 'character' ? 'Next →' : `Next ${queue[itemIdx + 1].kind} →`) : 'Finish';

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 sm:py-8">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <button onClick={onExit} className="text-sm py-1" style={{ color: 'var(--text-tertiary)' }}>&larr; All</button>
        {queue.length > 1 && (
          <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{itemIdx + 1} / {queue.length}</span>
        )}
        <div className="flex items-center gap-2">
        <button
          onClick={() => setHints(!hints)}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium"
          style={{
            border: '1px solid var(--border-strong)',
            background: hints ? 'var(--accent-subtle)' : 'transparent',
            color: hints ? 'var(--accent)' : 'var(--text-tertiary)',
          }}
          aria-pressed={hints}
          title={hints ? 'Hints on: the right stroke flashes after three misses' : 'Hints off: no help until you ask to be shown'}
        >
          Hints {hints ? 'on' : 'off'}
        </button>
        <div className="flex rounded-lg overflow-hidden text-xs font-medium" style={{ border: '1px solid var(--border-strong)' }}>
          {(['trace', 'memory'] as PadMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className="px-2.5 py-1.5"
              style={{
                background: mode === m ? 'var(--accent)' : 'transparent',
                color: mode === m ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {m === 'trace' ? 'Trace' : 'From memory'}
            </button>
          ))}
        </div>
        </div>
      </div>

      {aside && (
        <div className="text-center mb-3">
          <div
            className="text-3xl"
            style={{ color: 'var(--accent)', visibility: mode === 'memory' && !aside.done ? 'hidden' : 'visible' }}
          >
            {aside.text}
          </div>
          {aside.pinyin && <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>{aside.pinyin}</div>}
          {aside.gloss && <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>{aside.gloss}</div>}
        </div>
      )}

      {/* The word, with the character being written highlighted */}
      <div className="text-center mb-3" hidden={!!aside}>
        <div className={chars.length > 6 ? 'text-2xl tracking-wide' : 'text-3xl tracking-wide'}>
          {chars.map((c, i) => (
            <span
              key={i}
              className="px-0.5"
              style={{
                color: i === charIdx ? 'var(--accent)' : i < charIdx ? 'var(--text-primary)' : 'var(--text-tertiary)',
                // In memory mode hide what's still to come so the word can't be copied.
                visibility: mode === 'memory' && i >= charIdx && !(i === charIdx && doneCurrent) ? 'hidden' : 'visible',
              }}
            >
              {c}
            </span>
          ))}
        </div>
        {cuePinyin && <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>{cuePinyin}</div>}
        {item.english && <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>{item.english}</div>}
      </div>

      <div className="flex flex-col md:flex-row md:items-start gap-5 md:gap-8">
        <div className="md:w-[340px] shrink-0">
          {aside && (
            <button onClick={closePart} className="text-sm py-2" style={{ color: 'var(--accent)' }}>
              &larr; Back to {mode === 'memory' && detour.length === 1 && !doneCurrent ? 'the character' : backTo}
            </button>
          )}
          {/* Pads underneath stay mounted, so going back finds the strokes drawn so far. */}
          <div hidden={!!aside}>
            <WritingPad key={`${itemIdx}-${charIdx}`} char={char} mode={mode} hints={hints} onComplete={onComplete} />
          </div>
          {detour.map((d, i) => (
            <div key={`${i}-${d.text}`} hidden={i < detour.length - 1}>
              <WritingPad
                char={d.text}
                mode={mode}
                hints={hints}
                onComplete={() => setDetour((all) => all.map((x, j) => (j === i ? { ...x, done: true } : x)))}
              />
            </div>
          ))}
          <div className="mt-3 h-11">
            {shownDone && (
              <button
                onClick={aside ? closePart : next}
                className="w-full py-2.5 rounded-lg text-sm font-medium"
                style={{ background: 'var(--accent)', color: '#fff' }}
                autoFocus
              >
                {aside ? `← Back to ${backTo}` : nextLabel}
              </button>
            )}
          </div>
        </div>
        <div className="flex-1 min-w-0 p-4 rounded-lg" style={{ border: '1px solid var(--border)' }}>
          <h3 className="text-xs font-medium uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
            What it's made of
          </h3>
          {mode === 'memory' && !shownDone ? (
            <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Shown once you've written it.</p>
          ) : (
            <CharacterBreakdown key={`${itemIdx}-${charIdx}`} char={shownChar} onOpen={openPart} />
          )}
        </div>
      </div>
    </div>
  );
}
