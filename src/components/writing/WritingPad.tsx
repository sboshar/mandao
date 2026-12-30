import { useEffect, useRef, useState } from 'react';
import HanziWriter from 'hanzi-writer';
import { getStrokeData, NoStrokeDataError } from '../../lib/hanzi/strokeData';
import { useThemeStore } from '../../stores/themeStore';

export type PadMode = 'trace' | 'memory';

export interface PadResult {
  char: string;
  mistakes: number;
}

interface Props {
  char: string;
  mode: PadMode;
  /** Flash the right stroke after three misses, and offer a Hint button. */
  hints: boolean;
  onComplete: (result: PadResult) => void;
  /** Largest edge in CSS px; the pad shrinks to fit narrower screens. */
  maxSize?: number;
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

type Status = 'loading' | 'quiz' | 'animating' | 'done' | 'missing' | 'error';

/**
 * A Hanzi Writer quiz pad: the user draws each stroke, wrong strokes are
 * rejected, and after three misses on one stroke the correct one flashes.
 * "Show me" animates the stroke order and then restarts the quiz.
 */
export function WritingPad({ char, mode, hints, onComplete, maxSize = 320 }: Props) {
  const theme = useThemeStore((s) => s.theme);
  const wrapRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const writerRef = useRef<HanziWriter | null>(null);
  const [size, setSize] = useState(0);
  const [status, setStatus] = useState<Status>('loading');
  const [stroke, setStroke] = useState(0);
  const [totalStrokes, setTotalStrokes] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  // Keep the latest callback/mode without re-creating the writer.
  const onCompleteRef = useRef(onComplete);
  const modeRef = useRef(mode);
  const hintsRef = useRef(hints);
  useEffect(() => {
    onCompleteRef.current = onComplete;
    modeRef.current = mode;
    hintsRef.current = hints;
  });

  // Track the available width so the pad fits a phone screen.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // ResizeObserver also reports the initial size on observe().
    // A zero width means the pad is hidden while a sub-character is drawn;
    // resizing then would rebuild the writer and lose the strokes so far.
    const measure = () => {
      if (el.clientWidth === 0) return;
      setSize(Math.max(160, Math.min(maxSize, Math.floor(el.clientWidth))));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxSize]);

  const startQuiz = (writer: HanziWriter) => {
    setStatus('quiz');
    setStroke(0);
    setMistakes(0);
    writer.quiz({
      showHintAfterMisses: hintsRef.current ? 3 : false,
      highlightOnComplete: true,
      onMistake: (d) => setMistakes(d.totalMistakes),
      onCorrectStroke: (d) => {
        setStroke(d.strokeNum + 1);
        setMistakes(d.totalMistakes);
      },
      onComplete: (summary) => {
        setStatus('done');
        // The drawn strokes stay; make sure the full character shows even in
        // memory mode, so the user sees what they just wrote.
        writer.showCharacter();
        onCompleteRef.current({ char: summary.character, mistakes: summary.totalMistakes });
      },
    });
  };

  // (Re)create the writer when the character, size bucket or theme changes.
  useEffect(() => {
    const target = targetRef.current;
    if (!target || size === 0) return;
    target.innerHTML = '';
    // The writer is an external widget being rebuilt; its UI state starts over
    // with it (startQuiz resets stroke and mistake counts once data loads).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus('loading');
    let cancelled = false;

    const writer = HanziWriter.create(target, char, {
      width: size,
      height: size,
      padding: Math.round(size * 0.06),
      showOutline: modeRef.current === 'trace',
      showCharacter: false,
      strokeColor: cssVar('--text-primary', '#2e2b26'),
      outlineColor: cssVar('--bg-surface-hover', '#efeae3'),
      drawingColor: cssVar('--accent', '#8b7355'),
      highlightColor: cssVar('--tone-3', '#337ea9'),
      highlightCompleteColor: cssVar('--success', '#448361'),
      drawingWidth: Math.max(6, Math.round(size / 40)),
      strokeAnimationSpeed: 1.2,
      delayBetweenStrokes: 250,
      charDataLoader: (c, onLoad, onError) => {
        getStrokeData(c).then(
          (data) => {
            if (cancelled) return;
            setTotalStrokes(data.strokes.length);
            onLoad(data);
          },
          (err) => {
            if (cancelled) return;
            setStatus(err instanceof NoStrokeDataError ? 'missing' : 'error');
            onError(err);
          },
        );
      },
      onLoadCharDataError: () => {},
    });
    writerRef.current = writer;
    writer.getCharacterData().then(
      () => { if (!cancelled) startQuiz(writer); },
      () => {},
    );

    return () => {
      cancelled = true;
      try { writer.cancelQuiz(); } catch { /* not started */ }
      writerRef.current = null;
      target.innerHTML = '';
    };
  }, [char, size, theme]);

  // Hints are a quiz option, so turning them on or off restarts this character.
  const lastHints = useRef(hints);
  useEffect(() => {
    if (lastHints.current === hints) return;
    lastHints.current = hints;
    const w = writerRef.current;
    if (w && status === 'quiz') startQuiz(w);
  }, [hints, status]);

  // Trace ↔ memory without losing progress.
  useEffect(() => {
    const w = writerRef.current;
    if (!w || status === 'loading') return;
    if (mode === 'trace') w.showOutline();
    else w.hideOutline();
  }, [mode, status]);

  const animate = async () => {
    const w = writerRef.current;
    if (!w) return;
    w.cancelQuiz();
    setStatus('animating');
    await w.hideCharacter({ duration: 0 });
    w.animateCharacter({
      onComplete: () => {
        if (writerRef.current !== w) return;
        setTimeout(() => {
          if (writerRef.current === w) startQuiz(w);
        }, 600);
      },
    });
  };

  const restart = () => {
    const w = writerRef.current;
    if (w) startQuiz(w);
  };

  const hint = () => {
    const w = writerRef.current;
    if (w && status === 'quiz' && stroke < totalStrokes) w.highlightStroke(stroke);
  };

  const line = 'var(--border-strong)';
  const btn = 'px-3 py-2 min-h-[40px] rounded-lg text-sm font-medium transition-colors disabled:opacity-40';

  return (
    <div ref={wrapRef} className="w-full flex flex-col items-center">
      <div
        className="relative rounded-lg"
        style={{
          width: size || maxSize,
          height: size || maxSize,
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        data-testid="writing-pad"
      >
        {/* 米字格 guide lines */}
        <svg className="absolute inset-0 pointer-events-none" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1="0" y1="50" x2="100" y2="50" stroke={line} strokeWidth="0.4" strokeDasharray="2 2" />
          <line x1="50" y1="0" x2="50" y2="100" stroke={line} strokeWidth="0.4" strokeDasharray="2 2" />
          <line x1="0" y1="0" x2="100" y2="100" stroke={line} strokeWidth="0.3" strokeDasharray="1.5 2.5" />
          <line x1="100" y1="0" x2="0" y2="100" stroke={line} strokeWidth="0.3" strokeDasharray="1.5 2.5" />
        </svg>
        <div ref={targetRef} className="absolute inset-0" />
        {(status === 'loading' || status === 'missing' || status === 'error') && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 text-sm gap-2"
            style={{ color: 'var(--text-tertiary)' }}
          >
            {status === 'loading' && 'Loading strokes…'}
            {status === 'missing' && (
              <>
                <span className="text-5xl" style={{ color: 'var(--text-secondary)' }}>{char}</span>
                <span>No stroke data for this character.</span>
              </>
            )}
            {status === 'error' && (
              <>
                <span className="text-5xl" style={{ color: 'var(--text-secondary)' }}>{char}</span>
                <span>Couldn't load strokes. Connect once to download them; they're kept for offline use after that.</span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-2 text-xs h-4" style={{ color: 'var(--text-tertiary)' }}>
        {status === 'quiz' && totalStrokes > 0 && (
          <>Stroke {Math.min(stroke + 1, totalStrokes)} of {totalStrokes}{mistakes > 0 && ` · ${mistakes} mistake${mistakes === 1 ? '' : 's'}`}</>
        )}
        {status === 'animating' && 'Watch the stroke order…'}
        {status === 'done' && (mistakes === 0 ? 'Perfect!' : `Done with ${mistakes} mistake${mistakes === 1 ? '' : 's'}`)}
      </div>

      <div className="mt-2 flex gap-2 flex-wrap justify-center">
        <button
          onClick={animate}
          disabled={status === 'loading' || status === 'missing' || status === 'error' || status === 'animating'}
          className={btn}
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          ▶ Show me
        </button>
        {hints && <button
          onClick={hint}
          disabled={status !== 'quiz'}
          className={btn}
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
          title="Flash the next stroke"
        >
          Hint
        </button>}
        <button
          onClick={restart}
          disabled={status === 'loading' || status === 'missing' || status === 'error' || status === 'animating'}
          className={btn}
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          ↺ Again
        </button>
      </div>
    </div>
  );
}
