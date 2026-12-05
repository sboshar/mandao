import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import * as repo from '../db/repo';
import type { Sentence } from '../db/schema';
import { getTokensForSentence, updateSentenceTags, getAllTags, deleteSentence, deleteAllData } from '../services/ingestion';
import { sentenceMasteryFromCards, sentenceMasteryForMode, groupCardsBySentence } from '../services/srs';
import type { ReviewMode } from '../db/schema';
import { TokenSpan } from '../components/TokenSpan';
import { PinyinDisplay } from '../components/PinyinDisplay';
import { BeijingLine } from '../components/BeijingLine';
import { useSpeechText } from '../stores/displaySettingsStore';
import { MeaningCard } from '../components/MeaningCard';
import { ClickableEnglish } from '../components/ClickableEnglish';
import { TagInput } from '../components/TagInput';
import { SentenceAudioControls } from '../components/SentenceAudioControls';
import { useNavigationStore } from '../stores/navigationStore';
import { useTutorialStore } from '../stores/tutorialStore';
import { TutorialBanner } from '../components/TutorialBanner';
import type { SentenceToken, Meaning, SrsCard } from '../db/schema';
import { getMeaningPinyin } from '../lib/meaningPinyin';
import { normalizePinyin } from '../lib/pinyinCompare';
import { TagFilterRow } from '../components/TagFilterRow';
import { SearchInput } from '../components/SearchInput';

type TokenWithMeaning = SentenceToken & { meaning: Meaning };

const SORT_DIMENSION_LABELS: Record<ReviewMode, string> = {
  'en-to-zh': 'EN→ZH',
  'zh-to-en': 'ZH→EN',
  'py-to-en-zh': 'PY→EN+ZH',
  'listen-type': 'Listen',
  'speak': 'Speak',
};

function MasteryPill({ score, dimensionLabel }: { score: number; dimensionLabel: string | null }) {
  const pct = Math.round(score * 100);
  const tier = pct === 0 ? 'new' : pct < 30 ? 'weak' : pct < 70 ? 'learning' : 'known';
  const color = pct === 0
    ? 'var(--text-tertiary)'
    : pct < 30
      ? 'var(--danger)'
      : pct < 70
        ? 'var(--accent)'
        : 'var(--success, #22c55e)';
  const tooltip = dimensionLabel
    ? `${dimensionLabel} mastery: ${pct}% (${tier})`
    : `Overall mastery: ${pct}% (${tier}) — averaged across all review modes`;
  return (
    <div className="flex flex-col items-end gap-1 shrink-0 w-14" title={tooltip}>
      <div className="flex items-baseline gap-1">
        <span className="text-xs font-semibold tabular-nums" style={{ color }}>{pct}</span>
        <span className="text-[9px] font-medium" style={{ color: 'var(--text-tertiary)' }}>%</span>
      </div>
      <div className="w-full h-1 rounded-full overflow-hidden" style={{ background: 'var(--bg-inset)' }}>
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${Math.max(pct, pct > 0 ? 4 : 0)}%`, background: color }}
        />
      </div>
      {dimensionLabel && (
        <span className="text-[9px] uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
          {dimensionLabel}
        </span>
      )}
    </div>
  );
}

export function BrowsePage() {
  const navigate = useNavigate();
  const { open } = useNavigationStore();
  const tutorialStep = useTutorialStore((s) => s.step);
  const advanceTutorial = useTutorialStore((s) => s.advance);
  const [sentences, setSentences] = useState<Sentence[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [tokens, setTokens] = useState<TokenWithMeaning[]>([]);
  const expandedChinese = sentences.find((x) => x.id === expandedId)?.chinese ?? '';
  const expandedSpeech = useSpeechText(expandedChinese, tokens);
  const expandedSpeechText = expandedChinese ? expandedSpeech : null;
  const [editingTagsId, setEditingTagsId] = useState<string | null>(null);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [filterTags, setFilterTags] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllInput, setDeleteAllInput] = useState('');
  const [cardsBySentence, setCardsBySentence] = useState<Map<string, SrsCard[]>>(new Map());
  const [sortMode, setSortMode] = useState<'newest' | 'best-known' | 'least-known'>('newest');
  const [sortDimension, setSortDimension] = useState<'overall' | ReviewMode>('overall');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    repo.getSentencesOrderByCreatedDesc().then(setSentences);
    getAllTags().then(setAllTags);
    repo.getAllSrsCards().then((cards) => setCardsBySentence(groupCardsBySentence(cards)));
  }, []);

  const masteryOf = (sentenceId: string): number => {
    const cs = cardsBySentence.get(sentenceId);
    if (!cs) return 0;
    return sortDimension === 'overall'
      ? sentenceMasteryFromCards(cs)
      : sentenceMasteryForMode(cs, sortDimension);
  };

  const huaSentence = sentences.find((s) => s.chinese === '她花了很多钱买花。');

  const handleTagsChange = async (sentenceId: string, newTags: string[]) => {
    await updateSentenceTags(sentenceId, newTags);
    setSentences((prev) =>
      prev.map((s) => (s.id === sentenceId ? { ...s, tags: newTags } : s))
    );
    getAllTags().then(setAllTags);
  };

  const filteredSentences = useMemo(() => {
    let base = filterTags.length > 0
      ? sentences.filter((s) => filterTags.some((t) => s.tags?.includes(t)))
      : sentences;
    const q = search.trim();
    if (q) {
      const qLower = q.toLowerCase();
      const qPinyin = normalizePinyin(q);
      base = base.filter((s) =>
        s.chinese.includes(q) ||
        s.english.toLowerCase().includes(qLower) ||
        normalizePinyin(s.pinyin).includes(qPinyin) ||
        normalizePinyin(s.pinyinSandhi).includes(qPinyin)
      );
    }
    if (sortMode === 'newest') return base;
    const scored = [...base];
    scored.sort((a, b) => sortMode === 'best-known'
      ? masteryOf(b.id) - masteryOf(a.id)
      : masteryOf(a.id) - masteryOf(b.id));
    return scored;
  }, [sentences, filterTags, search, sortMode, sortDimension, cardsBySentence]);

  const handleDelete = async (sentenceId: string) => {
    await deleteSentence(sentenceId);
    setSentences((prev) => {
      const remaining = prev.filter((s) => s.id !== sentenceId);
      const tagSet = new Set<string>();
      for (const s of remaining) s.tags?.forEach((t) => tagSet.add(t));
      setAllTags([...tagSet].sort());
      return remaining;
    });
    setConfirmDeleteId(null);
    if (expandedId === sentenceId) setExpandedId(null);
  };

  const handleDeleteAll = async () => {
    await deleteAllData();
    setSentences([]);
    setExpandedId(null);
    setShowDeleteAll(false);
    setDeleteAllInput('');
    setAllTags([]);
    setFilterTags([]);
  };

  const handleExpand = async (sentenceId: string) => {
    if (expandedId === sentenceId) {
      setExpandedId(null);
      return;
    }
    if (tutorialStep === 3) advanceTutorial();
    setExpandedId(sentenceId);
    const t = await getTokensForSentence(sentenceId);
    setTokens(t);
  };

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6">
      <div className="flex items-center justify-between mb-2">
        <button
          onClick={() => navigate('/')}
          className="px-3 py-1 rounded text-sm transition-colors"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          &larr; Back
        </button>
        <h1 className="text-xl font-bold">Browse</h1>
        {sentences.length > 0 ? (
          <div className="flex gap-1">
            <button
              onClick={() => {
                const next = !searchOpen;
                setSearchOpen(next);
                if (!next) setSearch('');
              }}
              aria-label="Toggle search"
              aria-pressed={searchOpen}
              className="px-2.5 py-1 rounded text-sm transition-colors flex items-center"
              style={{
                background: 'var(--bg-inset)',
                color: searchOpen || search ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
            <button
              onClick={() => setShowDeleteAll(true)}
              className="px-3 py-1 rounded text-sm transition-colors"
              style={{ background: 'var(--bg-inset)', color: 'var(--danger)' }}
            >
              Delete All
            </button>
          </div>
        ) : (
          <div className="w-20" />
        )}
      </div>

      <TutorialBanner visibleAt={3}>
        Here are your sentences. Click on <strong>"她花了很多钱买花。"</strong> to expand it
        and see the word-by-word breakdown.
      </TutorialBanner>

      <TutorialBanner visibleAt={4}>
        Now <strong>click on one of the 花 characters</strong> to open the meaning explorer.
        You'll see that 花 has two separate meaning entries. You can also click on the
        <strong> shì</strong> pinyin to see all characters that share that sound.
      </TutorialBanner>

      {sentences.length > 0 && searchOpen && (
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search Chinese, pinyin, or English"
          autoFocus
          className="mb-3"
        />
      )}

      {sentences.length > 0 && (
        <div className="mb-4 space-y-2">
          <div
            className="inline-flex p-0.5 rounded-full"
            style={{ background: 'var(--bg-inset)' }}
            role="tablist"
            aria-label="Sort sentences"
          >
            {(['newest', 'least-known', 'best-known'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setSortMode(mode)}
                role="tab"
                aria-selected={sortMode === mode}
                className="px-3 py-1 text-xs font-medium rounded-full transition-all"
                style={sortMode === mode
                  ? { background: 'var(--bg-surface)', color: 'var(--text-primary)', boxShadow: '0 1px 2px rgba(0,0,0,0.08)' }
                  : { background: 'transparent', color: 'var(--text-tertiary)' }
                }
              >
                {mode === 'newest' ? 'Newest' : mode === 'least-known' ? 'Least known' : 'Best known'}
              </button>
            ))}
          </div>

          {sortMode !== 'newest' && (
            <div className="flex flex-wrap items-center gap-1">
              {(['overall', 'en-to-zh', 'zh-to-en', 'py-to-en-zh', 'listen-type', 'speak'] as const).map((dim) => (
                <button
                  key={dim}
                  onClick={() => setSortDimension(dim)}
                  className="px-2.5 py-0.5 text-[11px] rounded-full transition-colors"
                  style={sortDimension === dim
                    ? { background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)' }
                    : { background: 'transparent', color: 'var(--text-tertiary)', border: '1px solid var(--border)' }
                  }
                >
                  {dim === 'overall' ? 'Overall' : SORT_DIMENSION_LABELS[dim]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <TagFilterRow
        allTags={allTags}
        selected={filterTags}
        onChange={setFilterTags}
        className="mb-4"
      />

      {sentences.length === 0 ? (
        <div className="text-center py-12" style={{ color: 'var(--text-tertiary)' }}>
          No sentences yet.{' '}
          <button
            onClick={() => navigate('/add')}
            style={{ color: 'var(--accent)' }}
            className="underline"
          >
            Add one
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredSentences.map((s) => {
            const isTutorialTarget = tutorialStep === 3 && huaSentence && s.id === huaSentence.id;

            return (
              <div
                key={s.id}
                className={`surface rounded-lg ${isTutorialTarget ? 'ring-2 ring-offset-2' : ''}`}
                style={isTutorialTarget ? { '--tw-ring-color': 'var(--accent)' } as React.CSSProperties : undefined}
              >
                <button
                  onClick={() => handleExpand(s.id)}
                  className="w-full text-left p-4 surface-hover transition-colors rounded-lg"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-lg">{s.chinese}</div>
                      <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                        <ClickableEnglish text={s.english} />
                      </div>
                    </div>
                    <MasteryPill
                      score={masteryOf(s.id)}
                      dimensionLabel={sortDimension === 'overall' ? null : SORT_DIMENSION_LABELS[sortDimension]}
                    />
                  </div>
                </button>

                {expandedId === s.id && (
                  <div
                    className="px-4 pb-4 pt-3 rounded-b-lg"
                    style={{
                      borderTop: '1px solid var(--border)',
                      background: 'var(--bg-surface-hover)',
                    }}
                  >
                    <div className="text-sm mb-2" style={{ color: 'var(--text-secondary)' }}>
                      <PinyinDisplay
                        pinyin={s.pinyinSandhi}
                        basePinyin={s.pinyin}
                        chinese={s.chinese}
                      />
                      <BeijingLine tokens={tokens} className="mt-1" />
                    </div>
                    <div className="flex flex-wrap gap-1">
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
                    <div className="mt-3 flex items-center justify-between">
                      <button
                        onClick={() => open({ type: 'sentence', id: s.id })}
                        className="text-sm transition-colors"
                        style={{ color: 'var(--accent)' }}
                      >
                        View sentence card &rarr;
                      </button>
                      <div className="flex items-center gap-3">
                        {confirmDeleteId === s.id ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs" style={{ color: 'var(--danger)' }}>Delete this sentence?</span>
                            <button
                              onClick={() => handleDelete(s.id)}
                              className="text-xs px-2 py-0.5 rounded transition-colors"
                              style={{ background: 'var(--danger)', color: 'white' }}
                            >
                              Yes
                            </button>
                            <button
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs px-2 py-0.5 rounded transition-colors"
                              style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteId(s.id)}
                            className="text-xs transition-colors"
                            style={{ color: 'var(--danger)' }}
                          >
                            delete
                          </button>
                        )}
                        {editingTagsId !== s.id ? (
                          <button
                            onClick={() => setEditingTagsId(s.id)}
                            className="text-xs transition-colors"
                            style={{ color: 'var(--text-tertiary)' }}
                          >
                            {s.tags && s.tags.length > 0 ? 'edit tags' : '+ tag'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {editingTagsId === s.id && (
                      <div className="mt-2">
                        <TagInput
                          tags={s.tags || []}
                          onChange={(newTags) => handleTagsChange(s.id, newTags)}
                          compact
                        />
                      </div>
                    )}
                    <div className="mt-4 pt-3 flex justify-center" style={{ borderTop: '1px solid var(--border)' }}>
                      <SentenceAudioControls sentenceId={s.id} text={expandedSpeechText ?? s.chinese} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <MeaningCard />

      {showDeleteAll && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="rounded-xl p-6 max-w-sm w-full mx-4 shadow-xl" style={{ background: 'var(--bg-surface)' }}>
            <h2 className="text-lg font-bold mb-2" style={{ color: 'var(--danger)' }}>Delete Everything</h2>
            <p className="text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>
              This will permanently delete all sentences, cards, meanings, and review history. This cannot be undone.
            </p>
            <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>
              Type <strong style={{ color: 'var(--text-primary)' }}>delete</strong> to confirm:
            </p>
            <input
              type="text"
              value={deleteAllInput}
              onChange={(e) => setDeleteAllInput(e.target.value)}
              placeholder="delete"
              className="w-full px-3 py-2 rounded-lg text-sm mb-4"
              style={{ background: 'var(--bg-inset)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => { setShowDeleteAll(false); setDeleteAllInput(''); }}
                className="px-4 py-2 rounded-lg text-sm transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteAll}
                disabled={deleteAllInput !== 'delete'}
                className="px-4 py-2 rounded-lg text-sm transition-colors"
                style={{
                  background: deleteAllInput === 'delete' ? 'var(--danger)' : 'var(--bg-inset)',
                  color: deleteAllInput === 'delete' ? 'white' : 'var(--text-tertiary)',
                  cursor: deleteAllInput === 'delete' ? 'pointer' : 'default',
                }}
              >
                Delete All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
