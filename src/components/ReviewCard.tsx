import { useEffect, useState, useRef } from 'react';
import type { Sentence, SentenceToken, Meaning } from '../db/schema';
import * as repo from '../db/repo';
import { getTokensForSentence, updateSentenceTags } from '../services/ingestion';
import { TokenSpan } from './TokenSpan';
import { SentencePinyin } from './SentencePinyin';
import { useSpeechText } from '../stores/displaySettingsStore';
import { PinyinDisplay } from './PinyinDisplay';
import { SentenceAudioControls } from './SentenceAudioControls';
import { SentenceUsagePanel } from './SentenceUsagePanel';
import { TagInput } from './TagInput';
import { useReviewStore } from '../stores/reviewStore';
import { ClickableEnglish } from './ClickableEnglish';
import { reviewCard, undoReview, type Grade } from '../services/srs';
import { comparePinyin, type SyllableResult } from '../lib/pinyinCompare';
import { numericStringToDiacritic } from '../services/toneSandhi';
import { stopSpeaking } from '../services/audio';
import { useAudioPlaybackSettingsStore } from '../stores/audioPlaybackSettingsStore';
import {
  isSpeechRecognitionSupported,
  stopRecognition,
} from '../services/speechRecognition';
import {
  startStreamingRecognitionWithAudio,
  playBlob,
  type StreamingWithAudioHandle,
} from '../services/audioRecording';
import { getRecordingCapMs } from '../stores/audioCacheSettingsStore';
import { compareCharacters, matchPercent, type CharResult } from '../lib/charCompare';
import { lookupPinyinForChars } from '../lib/pinyinLookup';
import { getMeaningPinyin } from '../lib/meaningPinyin';

type TokenWithMeaning = SentenceToken & { meaning: Meaning };

const SPEED_OPTIONS = [
  { label: '0.5x', value: 0.5 },
  { label: '0.75x', value: 0.75 },
  { label: '1x', value: 0.9 },
  { label: '1.25x', value: 1.25 },
] as const;

/** "in 12 minutes", "in about 2 hours", "now". */
function formatWait(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 0) return 'now';
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `in about ${hours} hour${hours === 1 ? '' : 's'}`;
}

export function ReviewCard() {
  const { currentCard, isFlipped, flip, next, prev, remaining, undoInfo, clearUndo, isFreeReview, requeueCurrent, refresh } = useReviewStore();
  const waitingUntil = useReviewStore((s) => s.waitingUntil());
  const [sentence, setSentence] = useState<Sentence | null>(null);
  const [tokens, setTokens] = useState<TokenWithMeaning[]>([]);
  // What the generated voice reads on the answer side: the Beijing form when
  // that voice setting is on. The front stays standard, since Listen mode
  // checks what you type against the standard sentence.
  const answerSpeechText = useSpeechText(sentence?.chinese ?? '', tokens);
  const [editingTags, setEditingTags] = useState(false);
  const [pendingRating, setPendingRating] = useState<number | null>(null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [pinyinInput, setPinyinInput] = useState('');
  const [pinyinResults, setPinyinResults] = useState<SyllableResult[] | null>(null);
  const pinyinInputRef = useRef<HTMLInputElement>(null);
  const [speedIndex, setSpeedIndex] = useState(2);
  const speechRate = SPEED_OPTIONS[speedIndex].value;
  const masterAutoPlay = useAudioPlaybackSettingsStore((s) => s.masterEnabled);
  const perModeAutoPlay = useAudioPlaybackSettingsStore((s) => s.perMode);

  // Speak-mode state
  const [isListening, setIsListening] = useState(false);
  const [recognizedText, setRecognizedText] = useState<string | null>(null);
  const [comparison, setComparison] = useState<CharResult[] | null>(null);
  const [expectedPinyin, setExpectedPinyin] = useState<string[]>([]);
  const [heardPinyin, setHeardPinyin] = useState<string[]>([]);
  const [speakError, setSpeakError] = useState('');
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);
  const recordingUrlRef = useRef<string | null>(null);
  const streamHandleRef = useRef<StreamingWithAudioHandle | null>(null);
  const speakSupported = isSpeechRecognitionSupported();

  const card = currentCard();

  // Waiting on a learning card (Anki's "congrats, more learning cards later"):
  // check every few seconds so it appears once it is within learn-ahead.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (waitingUntil === null) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      refresh();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [waitingUntil, refresh]);

  useEffect(() => {
    if (!card) return;
    let cancelled = false;

    async function load() {
      const s = await repo.getSentence(card!.sentenceId);
      if (cancelled || !s) return;
      setSentence(s);
      const t = await getTokensForSentence(s.id);
      if (!cancelled) setTokens(t);
    }

    setEditingTags(false);
    setRateError(null);
    setPinyinInput('');
    setPinyinResults(null);
    // Reset speak-mode state
    setIsListening(false);
    setRecognizedText(null);
    setComparison(null);
    setExpectedPinyin([]);
    setHeardPinyin([]);
    setSpeakError('');
    setRecordingBlob(null);
    if (recordingUrlRef.current) {
      URL.revokeObjectURL(recordingUrlRef.current);
      recordingUrlRef.current = null;
    }
    // Abort any in-flight mic session from the previous card
    if (streamHandleRef.current) {
      try { streamHandleRef.current.cancel(); } catch {}
      streamHandleRef.current = null;
    }
    stopRecognition();
    load();
    return () => { cancelled = true; };
  }, [card?.id]);

  // Unmount cleanup for speak-mode mic/recording
  useEffect(() => {
    return () => {
      if (streamHandleRef.current) {
        try { streamHandleRef.current.cancel(); } catch {}
        streamHandleRef.current = null;
      }
      stopRecognition();
      if (recordingUrlRef.current) {
        URL.revokeObjectURL(recordingUrlRef.current);
        recordingUrlRef.current = null;
      }
    };
  }, []);

  const isListenType = card?.reviewMode === 'listen-type';
  const isSpeak = card?.reviewMode === 'speak';
  useEffect(() => {
    if (!isListenType || !sentence || !card) return;
    if (sentence.id !== card.sentenceId) return;
    if (pinyinInputRef.current) {
      pinyinInputRef.current.focus();
    }
    return () => { stopSpeaking(); };
  }, [isListenType, sentence, card?.id, card?.sentenceId]);

  // Synchronous lock so OS key-repeat (holding 1-4 or Cmd+Z) can't fire
  // a second action before React commits the pending/undoing state flip.
  const actionLockRef = useRef(false);

  // Auto-play key passed to SentenceAudioControls. Listen-type/speak fire on
  // mount (audio is the prompt); other modes fire after flip. Speak skips
  // while recording so playback doesn't bleed into the user's mic.
  const autoPlayKey = (() => {
    if (!card || !sentence) return null;
    if (!masterAutoPlay) return null;
    if (!perModeAutoPlay[card.reviewMode]) return null;
    if (card.reviewMode === 'speak' && isListening) return null;
    if (card.reviewMode === 'listen-type' || card.reviewMode === 'speak') return card.id;
    return isFlipped ? card.id : null;
  })();

  const handleUndo = async () => {
    if (actionLockRef.current || !undoInfo || undoing || pendingRating !== null) return;
    actionLockRef.current = true;
    setUndoing(true);
    try {
      await undoReview(undoInfo);
      prev();
    } catch {
      setRateError('Could not undo. Check your connection and try again.');
    } finally {
      setUndoing(false);
      actionLockRef.current = false;
    }
  };

  const handleFlip = () => {
    clearUndo();
    flip();
  };

  const handleRate = async (rating: Grade) => {
    if (!card || actionLockRef.current) return;
    actionLockRef.current = true;
    setRateError(null);
    setPendingRating(rating);
    try {
      const result = await reviewCard(card.id, rating);
      next(result);
    } catch {
      setRateError('Could not save this review. Check your connection and try again.');
    } finally {
      setPendingRating(null);
      actionLockRef.current = false;
    }
  };

  // The handlers below close over state already in the dep array, so
  // listing them again would just force a re-attach per render with no
  // behavioral difference (hence the eslint-disable on the deps line).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

      if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        handleUndo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!card) return;

      if (!isFlipped && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        handleFlip();
        return;
      }

      if (isFlipped && !isFreeReview && e.key >= '1' && e.key <= '4') {
        e.preventDefault();
        handleRate(Number(e.key) as Grade);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, isFlipped, isFreeReview, undoInfo, undoing, pendingRating, flip, clearUndo, next, prev]);

  if (!card || !sentence) {
    let message: string;
    if (remaining() > 0) message = 'Loading...';
    else if (waitingUntil !== null) message = `Done for now. The next learning card is due ${formatWait(waitingUntil - now)}.`;
    else if (isFreeReview) message = 'All done — nothing left in this free-review session.';
    else message = 'No cards to review. Add some sentences first!';
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3" style={{ color: 'var(--text-tertiary)' }}>
        {message}
        {remaining() === 0 && undoInfo && (
          <button
            onClick={handleUndo}
            disabled={undoing}
            className="px-5 py-2.5 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
            style={{
              background: 'color-mix(in srgb, var(--accent) 12%, var(--bg-surface))',
              color: 'var(--accent)',
            }}
          >
            {undoing ? 'Undoing...' : 'Undo last rating'}
          </button>
        )}
      </div>
    );
  }

  const isEnToZh = card.reviewMode === 'en-to-zh';
  const isPyToEnZh = card.reviewMode === 'py-to-en-zh';

  const handlePinyinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinyinInput.trim() || pinyinResults) return;
    clearUndo();
    const comparison = comparePinyin(pinyinInput, sentence.pinyinSandhi);
    setPinyinResults(comparison);
    flip(); // flip to show the answer side with the diff
  };

  const handleTagsChange = async (newTags: string[]) => {
    await updateSentenceTags(sentence!.id, newTags);
    setSentence((prev) => prev ? { ...prev, tags: newTags } : prev);
  };

  const resetSpeakResult = () => {
    setRecognizedText(null);
    setExpectedPinyin([]);
    setHeardPinyin([]);
    setComparison(null);
    setSpeakError('');
    setRecordingBlob(null);
    if (recordingUrlRef.current) {
      URL.revokeObjectURL(recordingUrlRef.current);
      recordingUrlRef.current = null;
    }
  };

  const finalizeSpeakText = async (text: string) => {
    setRecognizedText(text);
    if (sentence) {
      const comp = compareCharacters(sentence.chinese, text);
      setComparison(comp);
      const expChars = comp.map((r) => r.char);
      const heardChars = comp.map((r) => r.heard || '');
      const [ep, hp] = await Promise.all([
        lookupPinyinForChars(expChars),
        lookupPinyinForChars(heardChars),
      ]);
      setExpectedPinyin(ep);
      setHeardPinyin(hp);
    }
  };

  const handleSpeakMic = async () => {
    if (isListening) {
      const handle = streamHandleRef.current;
      streamHandleRef.current = null;
      setIsListening(false);
      if (handle) {
        try {
          const result = await handle.stop();
          if (result.audio?.blob) {
            if (recordingUrlRef.current) {
              URL.revokeObjectURL(recordingUrlRef.current);
              recordingUrlRef.current = null;
            }
            const blob = result.audio.blob;
            setRecordingBlob(blob);
            recordingUrlRef.current = URL.createObjectURL(blob);
          }
          await finalizeSpeakText(result.transcript);
        } catch (e: any) {
          if (e?.message !== 'Cancelled') {
            setSpeakError(e?.message || 'Recognition failed');
          }
        }
      }
      return;
    }

    clearUndo();
    resetSpeakResult();
    try {
      const handle = await startStreamingRecognitionWithAudio({
        onInterim: (text) => setRecognizedText(text),
        maxDurationMs: getRecordingCapMs(),
        onDurationCap: () => {
          if (streamHandleRef.current) handleSpeakMic();
        },
      });
      streamHandleRef.current = handle;
      setIsListening(true);
    } catch (e: any) {
      setSpeakError(e?.message || 'Recognition failed');
    }
  };

  const handlePlayRecording = () => {
    if (recordingBlob) playBlob(recordingBlob);
  };

  const handleGotIt = () => {
    setRateError(null);
    next();
  };
  const handleAgainLater = () => {
    setRateError(null);
    requeueCurrent();
  };

  const actionBar = isFreeReview ? (
    <div className="mt-6 grid grid-cols-2 gap-2">
      <button
        onClick={handleAgainLater}
        className="py-3 min-h-[44px] rounded-lg font-medium transition-all active:scale-[0.95]"
        style={{
          background: 'color-mix(in srgb, var(--rating-again) 15%, var(--bg-surface))',
          color: 'var(--rating-again)',
        }}
        title="Send this card to the back of the queue"
      >
        Again later
      </button>
      <button
        onClick={handleGotIt}
        className="py-3 min-h-[44px] rounded-lg font-medium transition-all active:scale-[0.95]"
        style={{
          background: 'color-mix(in srgb, var(--rating-good) 15%, var(--bg-surface))',
          color: 'var(--rating-good)',
        }}
      >
        Got it
      </button>
    </div>
  ) : (
    <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-2">
      {([
        { rating: 1 as const, label: 'Again', color: 'var(--rating-again)' },
        { rating: 2 as const, label: 'Hard', color: 'var(--rating-hard)' },
        { rating: 3 as const, label: 'Good', color: 'var(--rating-good)' },
        { rating: 4 as const, label: 'Easy', color: 'var(--rating-easy)' },
      ]).map((btn) => {
        const isSelected = pendingRating === btn.rating;
        const isDisabled = pendingRating !== null || undoing;
        return (
          <button
            key={btn.rating}
            onClick={() => handleRate(btn.rating)}
            disabled={isDisabled}
            className="py-3 min-h-[44px] rounded-lg font-medium transition-all active:scale-[0.95]"
            style={{
              background: isSelected
                ? `color-mix(in srgb, ${btn.color} 50%, var(--bg-surface))`
                : `color-mix(in srgb, ${btn.color} 15%, var(--bg-surface))`,
              color: isSelected ? 'var(--text-inverted)' : btn.color,
              opacity: isDisabled && !isSelected ? 0.4 : 1,
            }}
          >
            {btn.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="max-w-2xl mx-auto">
      {/* Progress */}
      <div className="text-sm text-center mb-4" style={{ color: 'var(--text-tertiary)' }}>
        {remaining()} cards remaining
        <span className="ml-2 text-xs">
          ({card.reviewMode === 'en-to-zh' ? 'EN \u2192 ZH' : card.reviewMode === 'py-to-en-zh' ? 'PY \u2192 EN+ZH' : card.reviewMode === 'listen-type' ? 'Listen & Type' : card.reviewMode === 'speak' ? 'Speak' : 'ZH \u2192 EN'})
        </span>
      </div>

      {/* Card */}
      <div className="surface rounded-xl shadow-lg p-4 sm:p-8 min-h-[250px] sm:min-h-[300px] flex flex-col">
        {isSpeak ? (
          !speakSupported ? (
            <div className="flex-1 flex items-center justify-center text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
              Speech recognition requires Chrome. Open this app in Chrome to use the Speak review mode.
            </div>
          ) : (
            <>
              {/* Sentence / comparison */}
              <div className="flex-1 flex flex-col items-center justify-center">
                {!comparison ? (
                  <div className="text-center">
                    <div className="text-3xl tracking-wider mb-3">{sentence.chinese}</div>
                    <div className="mb-2">
                      <PinyinDisplay
                        pinyin={sentence.pinyinSandhi}
                        basePinyin={sentence.pinyin}
                        chinese={sentence.chinese}
                        className="text-base"
                      />
                    </div>
                    <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                      {sentence.english}
                    </div>
                  </div>
                ) : (
                  <div className="text-center w-full">
                    <div className="flex flex-wrap justify-center gap-1 mb-4">
                      {comparison.map((r, i) => {
                        const color = r.status === 'match' ? 'var(--success)' : 'var(--danger)';
                        const isMismatch = r.status === 'mismatch';
                        const isMissing = r.status === 'missing';
                        return (
                          <div key={i} className="flex flex-col items-center gap-0.5 min-w-[2.5rem]">
                            <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                              {expectedPinyin[i] || ''}
                            </div>
                            <div className="text-2xl" style={{ color }}>{r.char}</div>
                            {(isMismatch || isMissing) && (
                              <>
                                <div className="w-full" style={{ borderTop: '1px solid var(--border)' }} />
                                <div className="text-2xl" style={{ color: 'var(--danger)', opacity: isMissing ? 0.3 : 1 }}>
                                  {r.heard || '\u2013'}
                                </div>
                                <div className="text-xs" style={{ color: 'var(--danger)', opacity: 0.7 }}>
                                  {isMissing ? '' : heardPinyin[i] || ''}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {(() => {
                      const pct = matchPercent(comparison);
                      const passed = pct >= 80;
                      return (
                        <div className="mb-2">
                          <span
                            className="inline-block px-3 py-1 rounded-full text-sm font-medium"
                            style={{
                              background: passed
                                ? 'color-mix(in srgb, var(--success) 15%, var(--bg-surface))'
                                : 'color-mix(in srgb, var(--danger) 15%, var(--bg-surface))',
                              color: passed ? 'var(--success)' : 'var(--danger)',
                            }}
                          >
                            {pct}% match
                          </span>
                        </div>
                      );
                    })()}
                    <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                      {sentence.english}
                    </div>
                  </div>
                )}

                {speakError && (
                  <div className="mt-3 p-2 rounded text-sm text-center" style={{ background: 'var(--danger-subtle)', color: 'var(--danger)' }}>
                    {speakError}
                  </div>
                )}

                {recognizedText !== null && !comparison && (
                  <div className="text-center mt-4 text-lg" style={{ color: 'var(--text-secondary)' }}>
                    {recognizedText || '...'}
                  </div>
                )}
              </div>

              {/* Mic button */}
              <div className="flex justify-center mt-4">
                <button
                  onClick={handleSpeakMic}
                  className="w-20 h-20 rounded-full flex items-center justify-center transition-all active:scale-95"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: isListening ? 'var(--danger)' : 'var(--text-secondary)',
                    animation: isListening ? 'pulse 1.5s ease-in-out infinite' : 'none',
                    cursor: 'pointer',
                  }}
                  title={isListening ? 'Stop' : 'Start speaking'}
                >
                  {isListening ? (
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="6" y="6" width="12" height="12" rx="2" />
                    </svg>
                  ) : (
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                      <line x1="12" x2="12" y1="19" y2="22" />
                    </svg>
                  )}
                </button>
              </div>

              {/* Audio controls row */}
              <div className="flex gap-2 justify-center flex-wrap mt-4">
                <SentenceAudioControls
                  sentenceId={sentence.id}
                  text={sentence.chinese}
                  autoPlayKey={autoPlayKey}
                />
                {recordingBlob && (
                  <button
                    onClick={handlePlayRecording}
                    className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                    style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
                    title="Play your recording"
                  >
                    ▶ Your recording
                  </button>
                )}
                {comparison && (
                  <button
                    onClick={resetSpeakResult}
                    className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                    style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
                  >
                    Retry
                  </button>
                )}
              </div>

              {rateError && (
                <p className="mt-4 text-sm text-center" style={{ color: 'var(--danger)' }} role="alert">
                  {rateError}
                </p>
              )}

              {/* Rating buttons — appear once a comparison exists; user grades themselves */}
              {comparison ? (
                actionBar
              ) : (
                !isFreeReview && undoInfo && (
                  <button
                    onClick={handleUndo}
                    disabled={undoing || pendingRating !== null}
                    className="mt-4 w-full py-2 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    {undoing ? 'Undoing...' : 'Undo last card'}
                  </button>
                )
              )}

              <p className="mt-4 text-center text-xs" style={{ color: 'var(--text-tertiary)' }}>
                Speak is experimental — speech recognition isn't perfectly accurate and is often too lenient on tones.
              </p>
            </>
          )
        ) : (
        <>
        {/* Front */}
        <div className="flex-1 flex flex-col items-center justify-center">
          {isListenType ? (
            <div className="flex flex-col items-center gap-4">
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Listen and type the pinyin:
              </p>
              <div className="flex items-center gap-3">
                <SentenceAudioControls
                  sentenceId={sentence.id}
                  text={sentence.chinese}
                  rate={speechRate}
                  className="text-2xl"
                  autoPlayKey={autoPlayKey}
                  autoPlayFallbackToTts
                />
                <button
                  onClick={() => setSpeedIndex((i) => (i + 1) % SPEED_OPTIONS.length)}
                  className="px-2.5 py-1 rounded text-xs font-medium transition-colors"
                  style={{ background: 'var(--bg-inset)', color: 'var(--text-tertiary)', border: '1px solid var(--border)' }}
                  title="Change playback speed"
                >
                  {SPEED_OPTIONS[speedIndex].label}
                </button>
              </div>
            </div>
          ) : isEnToZh ? (
            <div className="text-xl text-center">
              {sentence.english}
            </div>
          ) : isPyToEnZh ? (
            <div className="text-center">
              <PinyinDisplay pinyin={sentence.pinyinSandhi} className="text-2xl" />
            </div>
          ) : (
            <div className="text-3xl text-center tracking-wider">
              {sentence.chinese}
            </div>
          )}
        </div>

        {/* Flip / Answer */}
        {!isFlipped ? (
          isListenType ? (
            <form onSubmit={handlePinyinSubmit} className="mt-6 space-y-3">
              {pinyinInput.trim() && (
                <div className="text-center text-lg tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                  {numericStringToDiacritic(pinyinInput)}
                </div>
              )}
              <input
                ref={pinyinInputRef}
                type="text"
                value={pinyinInput}
                onChange={(e) => setPinyinInput(e.target.value)}
                placeholder="Type pinyin here (e.g. ni3 hao3)"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                className="w-full px-4 py-3 rounded-lg text-center text-lg outline-none transition-colors"
                style={{
                  background: 'var(--bg-inset)',
                  border: '2px solid var(--border)',
                  color: 'var(--text-primary)',
                }}
                onFocus={(e) => { e.target.style.borderColor = 'var(--accent)'; }}
                onBlur={(e) => { e.target.style.borderColor = 'var(--border)'; }}
              />
              <button
                type="submit"
                disabled={!pinyinInput.trim()}
                className="w-full py-3 rounded-lg font-medium transition-all active:scale-[0.98] active:brightness-90 disabled:opacity-40"
                style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
              >
                Check
              </button>
              {undoInfo && (
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoing || pendingRating !== null}
                  className="w-full py-2 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {undoing ? 'Undoing...' : 'Undo last card'}
                </button>
              )}
            </form>
          ) : (
          <div className="mt-6 space-y-2">
            <button
              onClick={handleFlip}
              className="w-full py-3 rounded-lg font-medium transition-all active:scale-[0.98] active:brightness-90"
              style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
            >
              Show Answer
            </button>
            {undoInfo && (
              <button
                onClick={handleUndo}
                disabled={undoing || pendingRating !== null}
                className="w-full py-2 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
                style={{ color: 'var(--text-tertiary)' }}
              >
                {undoing ? 'Undoing...' : 'Undo last card'}
              </button>
            )}
          </div>
          )
        ) : (
          <>
            <div className="mt-6 pt-6 space-y-4" style={{ borderTop: '1px solid var(--border)' }}>
              {isListenType && pinyinResults && (
                <div className="space-y-2">
                  <div className="text-center">
                    {pinyinResults.every((r) => r.correct) ? (
                      <span className="text-lg font-semibold" style={{ color: 'var(--success)' }}>Perfect!</span>
                    ) : (
                      <span className="text-lg font-semibold" style={{ color: 'var(--danger)' }}>Not quite</span>
                    )}
                  </div>
                  <div className="text-center">
                    <span className="text-xs block mb-1" style={{ color: 'var(--text-tertiary)' }}>Your answer</span>
                    <div className="flex flex-wrap justify-center gap-1">
                      {pinyinResults.map((r, i) => (
                        <span
                          key={i}
                          className="px-2 py-1 rounded text-lg font-mono"
                          style={{
                            background: r.correct
                              ? 'color-mix(in srgb, var(--success) 15%, var(--bg-surface))'
                              : r.baseMatch
                              ? 'color-mix(in srgb, var(--warning) 15%, var(--bg-surface))'
                              : 'color-mix(in srgb, var(--danger) 15%, var(--bg-surface))',
                            color: r.correct ? 'var(--success)' : r.baseMatch ? 'var(--warning)' : 'var(--danger)',
                          }}
                          title={r.correct ? 'Correct' : r.baseMatch ? 'Right syllable, wrong tone' : 'Incorrect'}
                        >
                          {r.typed || '\u00A0?\u00A0'}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="text-center">
                    <span className="text-xs block mb-1" style={{ color: 'var(--text-tertiary)' }}>Correct</span>
                    <div className="flex flex-wrap justify-center gap-1">
                      {pinyinResults.map((r, i) => (
                        <span
                          key={i}
                          className="px-2 py-1 rounded text-lg font-mono"
                          style={{ background: 'var(--bg-inset)', color: 'var(--text-primary)' }}
                        >
                          {r.expected || '\u00A0?\u00A0'}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {(isEnToZh || isPyToEnZh) && (
                <div className="flex flex-wrap justify-center gap-1">
                  {tokens.map((t) => (
                    <TokenSpan
                      key={t.id}
                      meaningId={t.meaningId}
                      surfaceForm={t.surfaceForm}
                      pinyin={getMeaningPinyin(t.meaning)}
                      pinyinNumeric={t.meaning.pinyinNumeric}

                      showPinyin={!isPyToEnZh}
                    />
                  ))}
                </div>
              )}

              {!isEnToZh && (
                <div className="text-xl text-center">
                  <ClickableEnglish text={sentence.english} />
                </div>
              )}

              {!isPyToEnZh && (
                <div className="text-center">
                  <SentencePinyin
                    pinyin={sentence.pinyinSandhi}
                    basePinyin={sentence.pinyin}
                        chinese={sentence.chinese}
                    className="text-base"
                    tokens={tokens}
                  />
                </div>
              )}

              <div className="text-center">
                <SentenceAudioControls
                  sentenceId={sentence.id}
                  text={answerSpeechText}
                  autoPlayKey={autoPlayKey}
                />
              </div>

              {/* When you'd use this (#212). Back face only — on the front it
                  would give away the answer it is describing. */}
              <SentenceUsagePanel
                sentence={sentence}
                onUsage={(usage) => setSentence((prev) => (prev ? { ...prev, usage } : prev))}
              />

              {/* Tags */}
              <div className="flex items-center justify-center gap-1 flex-wrap">
                {sentence.tags && sentence.tags.length > 0 && !editingTags && (
                  <>
                    {sentence.tags.map((tag) => (
                      <span key={tag} className="px-1.5 py-0.5 text-xs rounded-full"
                        style={{ background: 'color-mix(in srgb, var(--accent) 15%, var(--bg-surface))', color: 'var(--accent)' }}>
                        {tag}
                      </span>
                    ))}
                  </>
                )}
                {!editingTags ? (
                  <button
                    onClick={() => setEditingTags(true)}
                    className="text-xs transition-colors"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    {sentence.tags && sentence.tags.length > 0 ? 'edit' : '+ tag'}
                  </button>
                ) : (
                  <div className="w-full max-w-xs">
                    <TagInput
                      tags={sentence.tags || []}
                      onChange={handleTagsChange}
                      compact
                    />
                  </div>
                )}
              </div>

              {!isEnToZh && !isPyToEnZh && (
                <div className="flex flex-wrap justify-center gap-1">
                  {tokens.map((t) => (
                    <TokenSpan
                      key={t.id}
                      meaningId={t.meaningId}
                      surfaceForm={t.surfaceForm}
                      pinyin={getMeaningPinyin(t.meaning)}
                      pinyinNumeric={t.meaning.pinyinNumeric}

                      showPinyin
                    />
                  ))}
                </div>
              )}
            </div>

            {rateError && (
              <p className="mt-4 text-sm text-center" style={{ color: 'var(--danger)' }} role="alert">
                {rateError}
              </p>
            )}

            {actionBar}
          </>
        )}
        </>
        )}
      </div>
    </div>
  );
}
