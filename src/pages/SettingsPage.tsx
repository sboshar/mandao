import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import {
  useAISettingsStore,
  PROVIDER_LABELS,
  MODEL_OPTIONS,
  type AIProvider,
} from '../stores/aiSettingsStore';
import { useAuthStore } from '../stores/authStore';
import { useSyncStore } from '../stores/syncStore';
import { runSync } from '../db/syncEngine';
import { useFSRSSettingsStore } from '../stores/fsrsSettingsStore';
import { generateCompletion } from '../services/aiProvider';
import { isAIConfigured, configuredModel } from '../services/aiProvider';
import { getUsage, subscribeUsage } from '../services/aiUsage';
import { downloadAnkiExport } from '../services/ankiExport';
import { importFromAnki, type ImportProgress } from '../services/ankiImport';
import { importFromApkg, downloadApkgExport, analyzeApkg, type ApkgFieldInfo } from '../services/ankiApkg';
import * as repo from '../db/repo';
import type { Deck } from '../db/schema';
import type { ReviewMix } from '../lib/anki/queue';
import { localDb } from '../db/localDb';
import {
  useAudioCacheSettingsStore,
  RECORDING_CAP_SEC_MIN,
  RECORDING_CAP_SEC_MAX,
  type AudioCacheCapMB,
} from '../stores/audioCacheSettingsStore';
import { useAudioPlaybackSettingsStore } from '../stores/audioPlaybackSettingsStore';
import type { ReviewMode } from '../db/schema';
import { getAudioCacheUsage } from '../db/localRepo';
import {
  runAudioPrefetch,
  clearAudioCache,
  shrinkAudioCacheTo,
  previewShrink,
} from '../services/audioPrefetch';
import { triggerInstall, usePlatform } from '../lib/pwaInstall';

type Section = 'account' | 'srs' | 'ai' | 'anki' | 'data';

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'srs', label: 'SRS' },
  { id: 'ai', label: 'AI' },
  { id: 'anki', label: 'Anki' },
  { id: 'data', label: 'Data' },
];

const PROVIDERS: AIProvider[] = ['gemini', 'openai', 'anthropic'];

// ────────────────────────────────────────────────────────────
// Main page
// ────────────────────────────────────────────────────────────

export function SettingsPage() {
  const navigate = useNavigate();
  const [section, setSection] = useState<Section>('account');

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Settings</h1>
        <button
          onClick={() => navigate('/')}
          className="px-3 py-1 rounded text-sm transition-colors"
          style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
        >
          &larr; Back
        </button>
      </div>

      {/* Section tabs — five tabs share the row equally, no horizontal scroll. */}
      <div
        className="flex gap-1 mb-6 p-1 rounded-lg w-full"
        style={{ background: 'var(--bg-inset)' }}
      >
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className="flex-1 min-w-0 py-1.5 px-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap"
            style={{
              background: section === s.id ? 'var(--bg-surface)' : 'transparent',
              color: section === s.id ? 'var(--text-primary)' : 'var(--text-tertiary)',
              boxShadow: section === s.id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Section content */}
      {section === 'account' && <AccountSection />}
      {section === 'srs' && <SRSSection />}
      {section === 'ai' && <AISection />}
      {section === 'anki' && <AnkiSection />}
      {section === 'data' && <DataSection />}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Shared UI
// ────────────────────────────────────────────────────────────

function SectionCard({ title, description, children }: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 rounded-lg space-y-4" style={{ border: '1px solid var(--border)' }}>
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && (
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {description}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function NumberInput({ label, value, onChange, min, max, step = 1, hint }: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{label}</label>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        min={min}
        max={max}
        step={step}
        className="w-full px-3 py-2 rounded-lg text-sm"
        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
      />
      {hint && <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>{hint}</p>}
    </div>
  );
}

const MIX_OPTIONS: [ReviewMix, string][] = [
  ['mix', 'Mix with reviews'],
  ['after-reviews', 'Show after reviews'],
  ['before-reviews', 'Show before reviews'],
];

function OrderSelect<T extends string>({ label, value, onChange, options, hint }: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
  hint?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full px-3 py-2 rounded-lg text-sm"
        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>{text}</option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>{hint}</p>}
    </div>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="relative w-11 h-6 rounded-full transition-colors shrink-0"
      style={{ background: checked ? 'var(--accent)' : 'var(--bg-inset)' }}
    >
      <span
        className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform"
        style={{
          background: 'white',
          transform: checked ? 'translateX(20px)' : 'translateX(0)',
        }}
      />
    </button>
  );
}

// ────────────────────────────────────────────────────────────
// Account
// ────────────────────────────────────────────────────────────

function AccountSection() {
  const { user, signOut } = useAuthStore();
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const syncStatus = useSyncStore((s) => s.status);
  const [confirming, setConfirming] = useState(false);
  const isSyncing = syncStatus === 'syncing';

  const handleSignOutClick = async () => {
    if (pendingCount === 0) {
      await signOut();
      return;
    }
    setConfirming(true);
  };

  // If sync clears everything, sign out automatically — the user
  // picked this button to get rid of pending changes before signing out.
  const handleTrySync = async () => {
    await runSync();
    if (useSyncStore.getState().pendingCount === 0) {
      await signOut();
    }
  };

  return (
    <div className="space-y-5">
      <SectionCard title="Profile">
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-tertiary)' }}>
              Email
            </label>
            <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
              {user?.email ?? 'Unknown'}
            </p>
          </div>
          {user?.app_metadata?.provider && (
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-tertiary)' }}>
                Sign-in method
              </label>
              <p className="text-sm capitalize" style={{ color: 'var(--text-primary)' }}>
                {user.app_metadata.provider}
              </p>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--text-tertiary)' }}>
              Member since
            </label>
            <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
              {user?.created_at ? new Date(user.created_at).toLocaleDateString() : 'Unknown'}
            </p>
          </div>
        </div>
      </SectionCard>

      <CreditsCard />

      {!confirming ? (
        <button
          onClick={handleSignOutClick}
          className="w-full py-2.5 rounded-lg text-sm font-medium transition-colors"
          style={{ background: 'var(--bg-inset)', color: 'var(--danger, #e53e3e)' }}
        >
          Sign out
        </button>
      ) : (
        <div
          className="p-4 rounded-lg space-y-3"
          style={{
            background: 'var(--bg-inset)',
            border: '1px solid var(--danger, #e53e3e)',
          }}
        >
          <div className="text-sm" style={{ color: 'var(--text-primary)' }}>
            <strong>{pendingCount}</strong> change{pendingCount === 1 ? '' : 's'} haven't synced to the
            server yet. Signing out clears local data and these changes will be lost.
          </div>
          {syncStatus === 'error' && (
            <div className="text-xs" style={{ color: 'var(--danger, #e53e3e)' }}>
              Last sync attempt failed. Try syncing again or check your connection.
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={handleTrySync}
              disabled={isSyncing}
              className="flex-1 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
            >
              {isSyncing ? 'Syncing…' : 'Try syncing now'}
            </button>
            <button
              onClick={signOut}
              className="flex-1 py-2 rounded-lg text-sm font-medium transition-colors"
              style={{ background: 'var(--bg-surface)', color: 'var(--danger, #e53e3e)', border: '1px solid var(--border)' }}
            >
              Sign out anyway
            </button>
            <button
              onClick={() => setConfirming(false)}
              className="flex-1 py-2 rounded-lg text-sm font-medium transition-colors"
              style={{ background: 'transparent', color: 'var(--text-secondary)' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CreditsCard() {
  const link = 'underline';
  return (
    <SectionCard title="Credits" description="Open data and libraries used by the writing pad.">
      <ul className="space-y-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
        <li>
          Stroke order and outlines: <a className={link} href="https://github.com/skishore/makemeahanzi" target="_blank" rel="noreferrer">Make Me a Hanzi</a>{' '}
          by Shaunak Kishore, via the <a className={link} href="https://github.com/chanind/hanzi-writer-data" target="_blank" rel="noreferrer">hanzi-writer-data</a> package.
          Derived from Arphic PL KaitiM GB and Arphic PL UKai, © 1999 Arphic Technology Co., Ltd., used under the{' '}
          <a className={link} href="/makemeahanzi/ARPHICPL.TXT" target="_blank" rel="noreferrer">Arphic Public License</a>.
        </li>
        <li>
          Character decompositions, radicals and etymologies: Make Me a Hanzi <code>dictionary.txt</code>, derived from Unihan and CJKlib, used under the{' '}
          <a className={link} href="/makemeahanzi/LGPL.txt" target="_blank" rel="noreferrer">GNU LGPL v3</a>{' '}
          (<a className={link} href="/makemeahanzi/COPYING.txt" target="_blank" rel="noreferrer">notice</a>).
        </li>
        <li>
          Drawing and stroke grading: <a className={link} href="https://hanziwriter.org" target="_blank" rel="noreferrer">Hanzi Writer</a> by David Chanin (MIT).
        </li>
        <li>
          Dictionary: <a className={link} href="https://www.mdbg.net/chinese/dictionary?page=cc-cedict" target="_blank" rel="noreferrer">CC-CEDICT</a> (CC BY-SA 4.0).
        </li>
      </ul>
    </SectionCard>
  );
}

// ────────────────────────────────────────────────────────────
// SRS (Deck limits + FSRS algorithm params)
// ────────────────────────────────────────────────────────────

function SRSSection() {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [loading, setLoading] = useState(true);
  const fsrs = useFSRSSettingsStore();
  const fsrsUpdate = useFSRSSettingsStore((s) => s.update);
  const fsrsReset = useFSRSSettingsStore((s) => s.reset);
  const [learningStepsStr, setLearningStepsStr] = useState(fsrs.learningSteps.join(', '));
  const [relearningStepsStr, setRelearningStepsStr] = useState(fsrs.relearningSteps.join(', '));
  const [stepsError, setStepsError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const deckId = await repo.ensureDefaultDeck();
      const d = await repo.getDeck(deckId);
      setDeck(d ?? null);
      setLoading(false);
    })();
  }, []);

  const updateDeckField = useCallback(async (field: keyof Deck, value: number) => {
    if (!deck) return;
    await repo.updateDeck(deck.id, { [field]: value });
    setDeck({ ...deck, [field]: value });
  }, [deck]);

  const STEP_PATTERN = /^\d+(m|h|d)$/;

  const parseSteps = (str: string): string[] | null => {
    const parts = str.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return null;
    if (parts.every((p) => STEP_PATTERN.test(p))) return parts;
    return null;
  };

  if (loading) {
    return <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Loading...</p>;
  }

  return (
    <div className="space-y-5">
      {/* Daily limits */}
      <SectionCard title="Daily Limits" description="Control how many cards you see each day.">
        <div className="grid grid-cols-2 gap-4">
          <NumberInput
            label="New cards / day"
            value={deck?.newCardsPerDay ?? 20}
            onChange={(v) => updateDeckField('newCardsPerDay', Math.max(0, v))}
            min={0}
            max={9999}
            hint="New cards introduced per day"
          />
          <NumberInput
            label="Reviews / day"
            value={deck?.reviewsPerDay ?? 200}
            onChange={(v) => updateDeckField('reviewsPerDay', Math.max(0, v))}
            min={0}
            max={9999}
            hint="Maximum reviews per day"
          />
        </div>
        <div className="flex items-start justify-between gap-4 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="flex-1">
            <div className="text-sm font-medium">New cards <u>ignore</u> review limit</div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
              Off (Anki default): new cards count against the reviews/day cap. Once the review bucket fills, no new cards appear even if the new-cards cap has room. Turn on to keep the two caps independent.
            </p>
          </div>
          <Toggle
            checked={fsrs.newCardsIgnoreReviewLimit}
            onChange={(v) => fsrsUpdate({ newCardsIgnoreReviewLimit: v })}
          />
        </div>
      </SectionCard>

      {/* FSRS parameters */}
      <SectionCard title="FSRS Algorithm" description="Tune the Free Spaced Repetition Scheduler. Changes apply to future reviews.">
        <div className="space-y-4">
          <NumberInput
            label="Desired retention"
            value={fsrs.requestRetention}
            onChange={(v) => fsrsUpdate({ requestRetention: Math.min(0.99, Math.max(0.7, v)) })}
            min={0.7}
            max={0.99}
            step={0.01}
            hint="Target recall probability (0.70 - 0.99). Higher = more frequent reviews."
          />
          <NumberInput
            label="Maximum interval (days)"
            value={fsrs.maximumInterval}
            onChange={(v) => fsrsUpdate({ maximumInterval: Math.max(1, Math.round(v)) })}
            min={1}
            max={36500}
            hint="Longest gap between reviews. Default: 36500 (~100 years)."
          />

          {/* Learning steps */}
          <div>
            <label className="block text-sm font-medium mb-1">Learning steps</label>
            <input
              type="text"
              value={learningStepsStr}
              onChange={(e) => setLearningStepsStr(e.target.value)}
              onBlur={() => {
                const steps = parseSteps(learningStepsStr);
                if (steps) { fsrsUpdate({ learningSteps: steps }); setStepsError(null); }
                else { setStepsError('Invalid format. Use values like 1m, 10m, 1h, 1d.'); setLearningStepsStr(fsrs.learningSteps.join(', ')); }
              }}
              className="w-full px-3 py-2 rounded-lg text-sm"
              style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            />
            <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              Comma-separated intervals for new cards (e.g. 1m, 10m, 1h, 1d). Default: 1m, 10m.
            </p>
          </div>

          {/* Relearning steps */}
          <div>
            <label className="block text-sm font-medium mb-1">Relearning steps</label>
            <input
              type="text"
              value={relearningStepsStr}
              onChange={(e) => setRelearningStepsStr(e.target.value)}
              onBlur={() => {
                const steps = parseSteps(relearningStepsStr);
                if (steps) { fsrsUpdate({ relearningSteps: steps }); setStepsError(null); }
                else { setStepsError('Invalid format. Use values like 1m, 10m, 1h, 1d.'); setRelearningStepsStr(fsrs.relearningSteps.join(', ')); }
              }}
              className="w-full px-3 py-2 rounded-lg text-sm"
              style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            />
            <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              Comma-separated intervals for lapsed cards. Default: 10m.
            </p>
          </div>

          {stepsError && (
            <p className="text-xs" style={{ color: 'var(--danger, #e53e3e)' }}>{stepsError}</p>
          )}

          <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
            Scheduling follows Anki with FSRS on. As in Anki, review intervals always get a little random fuzz, so cards learned together don't all come due on the same day.
          </p>

          <NumberInput
            label="Learn ahead limit (minutes)"
            value={fsrs.learnAheadMinutes}
            onChange={(v) => fsrsUpdate({ learnAheadMinutes: Math.min(1440, Math.max(0, Math.round(v))) })}
            min={0}
            max={1440}
            hint="When nothing else is left, show learning cards due within this many minutes instead of waiting. Anki default: 20."
          />
          <NumberInput
            label="Next day starts at (hour)"
            value={fsrs.nextDayStartsAt}
            onChange={(v) => fsrsUpdate({ nextDayStartsAt: Math.min(23, Math.max(0, Math.round(v))) })}
            min={0}
            max={23}
            hint="Hour (0-23) when a new review day begins, so late-night study counts toward the same day. Anki default: 4."
          />
        </div>
      </SectionCard>

      <SectionCard title="Display Order" description="The order cards are shown in, as in Anki's deck options. Cards due the same day are shuffled.">
        <div className="space-y-4">
          <OrderSelect
            label="New card gather order"
            value={fsrs.newGatherOrder}
            onChange={(v) => fsrsUpdate({ newGatherOrder: v })}
            options={[
              ['lowest-position', 'Ascending position (oldest added first)'],
              ['highest-position', 'Descending position (newest added first)'],
              ['random-notes', 'Random sentences'],
              ['random-cards', 'Random cards'],
            ]}
            hint="Which new cards are picked for today."
          />
          <OrderSelect
            label="New card sort order"
            value={fsrs.newSortOrder}
            onChange={(v) => fsrsUpdate({ newSortOrder: v })}
            options={[
              ['template', 'Card type, then order gathered'],
              ['template-then-random', 'Card type, then random'],
              ['random-note-then-template', 'Random sentence, then card type'],
              ['random-card', 'Random'],
              ['no-sort', 'Order gathered'],
            ]}
            hint="How today's new cards are ordered. Card type is the review mode."
          />
          <OrderSelect
            label="New/review order"
            value={fsrs.newMix}
            onChange={(v) => fsrsUpdate({ newMix: v })}
            options={MIX_OPTIONS}
            hint="Where new cards go relative to reviews."
          />
          <OrderSelect
            label="Interday learning/review order"
            value={fsrs.interdayLearningMix}
            onChange={(v) => fsrsUpdate({ interdayLearningMix: v })}
            options={MIX_OPTIONS}
            hint="Where learning cards with a step of a day or more go relative to reviews."
          />
          <OrderSelect
            label="Review sort order"
            value={fsrs.reviewOrder}
            onChange={(v) => fsrsUpdate({ reviewOrder: v })}
            options={[
              ['day', 'Due date, then random'],
              ['random', 'Random'],
              ['intervals-ascending', 'Ascending intervals'],
              ['intervals-descending', 'Descending intervals'],
              ['difficulty-descending', 'Hardest first (difficulty)'],
              ['difficulty-ascending', 'Easiest first (difficulty)'],
              ['retrievability-ascending', 'Ascending retrievability'],
              ['retrievability-descending', 'Descending retrievability'],
              ['relative-overdueness', 'Relative overdueness'],
              ['added', 'Order added'],
              ['reverse-added', 'Reverse order added'],
            ]}
            hint="Ties are always broken randomly, so same-day reviews come out shuffled."
          />

          <button
            onClick={fsrsReset}
            className="px-4 py-2 rounded-lg text-sm transition-colors"
            style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
          >
            Reset to defaults
          </button>
        </div>
      </SectionCard>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// AI Configuration (preserved from original)
// ────────────────────────────────────────────────────────────

function AISection() {
  const settings = useAISettingsStore();
  const update = useAISettingsStore((s) => s.update);

  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleProviderChange = (provider: AIProvider) => {
    update({ provider, model: '', endpointUrl: '', apiKey: '' });
    setTestResult(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const reply = await generateCompletion('Reply with exactly: "ok"');
      if (reply.toLowerCase().includes('ok')) {
        setTestResult({ ok: true, message: 'Connection successful!' });
      } else {
        setTestResult({ ok: true, message: `Got response: "${reply.slice(0, 80)}"` });
      }
    } catch (e: any) {
      setTestResult({ ok: false, message: e.message });
    }
    setTesting(false);
  };

  return (
    <div className="space-y-5">
      <SectionCard title="AI-Powered Analysis" description="Automatically analyze sentences instead of copy-pasting to an LLM.">
        {/* Enable toggle */}
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Enable AI analysis</p>
          <Toggle checked={settings.enabled} onChange={(v) => update({ enabled: v })} />
        </div>

        {settings.enabled && (
          <div className="space-y-4">
            {/* Provider */}
            <div>
              <label className="block text-sm font-medium mb-2">Provider</label>
              <div className="flex gap-2">
                {PROVIDERS.map((p) => (
                  <button
                    key={p}
                    onClick={() => handleProviderChange(p)}
                    className="flex-1 py-2 rounded-lg text-sm font-medium transition-colors"
                    style={{
                      background: settings.provider === p ? 'var(--accent)' : 'var(--bg-inset)',
                      color: settings.provider === p ? '#fff' : 'var(--text-secondary)',
                    }}
                  >
                    {PROVIDER_LABELS[p]}
                  </button>
                ))}
              </div>
            </div>

            {/* Gemini setup guide */}
            {settings.provider === 'gemini' && !settings.apiKey && (
              <div className="p-3 rounded-lg text-sm space-y-2" style={{ background: 'var(--bg-inset)' }}>
                <p className="font-medium" style={{ color: 'var(--text-primary)' }}>
                  Recommended: Gemini is completely free
                </p>
                <ol className="list-decimal list-inside space-y-1" style={{ color: 'var(--text-secondary)' }}>
                  <li>
                    Go to{' '}
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-medium"
                      style={{ color: 'var(--accent)' }}
                    >
                      Google AI Studio
                    </a>
                  </li>
                  <li>Click "Create API Key"</li>
                  <li>Copy the key and paste it below</li>
                </ol>
                <p style={{ color: 'var(--text-tertiary)' }}>
                  No credit card required. Free tier includes up to 500 requests/day.
                </p>
              </div>
            )}

            {/* API Key */}
            <div>
              <label className="block text-sm font-medium mb-1">API Key</label>
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={settings.apiKey}
                  onChange={(e) => { update({ apiKey: e.target.value }); setTestResult(null); }}
                  placeholder={`Paste your ${PROVIDER_LABELS[settings.provider]} API key`}
                  className="flex-1 px-3 py-2 rounded-lg text-sm"
                  style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
                <button
                  onClick={() => setShowKey(!showKey)}
                  className="px-3 py-2 rounded-lg text-sm transition-colors"
                  style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <p className="mt-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
                Your key is stored in browser local storage and sent only to the {PROVIDER_LABELS[settings.provider]} API. It never touches our servers.
              </p>
              {settings.provider === 'gemini' && settings.apiKey && (
                <p className="mt-1 text-xs p-2 rounded" style={{ background: 'var(--warning-subtle, var(--bg-inset))', color: 'var(--warning, var(--text-secondary))' }}>
                  Gemini's API sends your key as a URL parameter. This means it may appear in browser history and network logs. Use a restricted key with only the Generative Language API enabled.
                </p>
              )}
            </div>

            {/* Model */}
            <div>
              <label className="block text-sm font-medium mb-1">Model</label>
              {(() => {
                const options = MODEL_OPTIONS[settings.provider];
                const isCustom = settings.model && !options.some((o) => o.id === settings.model);
                const selectValue = isCustom ? '__custom__' : (settings.model || options[0].id);
                return (
                  <div className="space-y-2">
                    <select
                      value={selectValue}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          update({ model: '__custom__' });
                        } else {
                          update({ model: e.target.value });
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg text-sm"
                      style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                    >
                      {options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}{o.freeTier ? ` · ${o.freeTier.rpd}/day free` : ''}
                        </option>
                      ))}
                      <option value="__custom__">Custom model...</option>
                    </select>
                    {isCustom && (
                      <input
                        type="text"
                        value={settings.model === '__custom__' ? '' : settings.model}
                        onChange={(e) => update({ model: e.target.value || '__custom__' })}
                        placeholder="Enter model ID"
                        autoFocus
                        className="w-full px-3 py-2 rounded-lg text-sm"
                        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                      />
                    )}
                  </div>
                );
              })()}
            </div>

            <AIUsageLine provider={settings.provider} />

            {/* Test Connection */}
            <div className="flex items-center gap-3">
              <button
                onClick={handleTest}
                disabled={testing || !settings.apiKey}
                className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
              >
                {testing ? 'Testing...' : 'Test Connection'}
              </button>
              {testResult && (
                <span className="text-sm" style={{ color: testResult.ok ? 'var(--success)' : 'var(--danger)' }}>
                  {testResult.message}
                </span>
              )}
            </div>
          </div>
        )}
      </SectionCard>

      {/* Security info */}
      <div className="p-3 rounded-lg text-xs space-y-1" style={{ background: 'var(--bg-inset)', color: 'var(--text-tertiary)' }}>
        <p className="font-medium" style={{ color: 'var(--text-secondary)' }}>Security notes</p>
        <p>Your API key is stored in this browser only. It does not sync across devices — you'll need to re-enter it on each browser you use.</p>
        <p>Your key is sent only to your chosen provider's API endpoint and never touches our servers.</p>
        <p>For best security: use API keys with spending limits, and rotate them periodically.</p>
      </div>
    </div>
  );
}

/**
 * Requests used today and in total for the selected model, against its daily
 * cap. Counted on this device only (see aiUsage.ts), and said so, since Google
 * counts per project and another device can spend the same quota.
 */
function AIUsageLine({ provider }: { provider: AIProvider }) {
  const model = configuredModel();
  const [, bump] = useState(0);
  useEffect(() => subscribeUsage(() => bump((n) => n + 1)), []);
  if (!model) return null;

  const u = getUsage(provider, model);
  const nearCap = u.dailyCap !== null && u.today >= u.dailyCap * 0.8;
  const atCap = u.dailyCap !== null && u.today >= u.dailyCap;

  return (
    <div className="text-xs p-2 rounded space-y-0.5" style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}>
      <p>
        <span className="font-medium">Today:</span>{' '}
        <span style={{ color: atCap ? 'var(--danger)' : nearCap ? 'var(--warning, var(--text-primary))' : 'var(--text-primary)' }}>
          {u.today}
          {u.dailyCap !== null ? ` / ${u.dailyCap}` : ''} requests
        </span>
        {u.dailyCap !== null && <> · resets at midnight Pacific</>}
        {' · '}
        <span className="font-medium">Total:</span> {u.total}
      </p>
      {u.dailyCap !== null ? (
        <p style={{ color: 'var(--text-tertiary)' }}>
          {u.capLearned ? 'Daily limit as reported by Google' : 'Free-tier limit'}
          {u.perMinuteCap !== null ? `, ${u.perMinuteCap} per minute` : ''}. Counted on this device only.
        </p>
      ) : (
        <p style={{ color: 'var(--text-tertiary)' }}>No fixed daily limit for this provider. Counted on this device only.</p>
      )}
    </div>
  );
}

/**
 * Each imported sentence is one model request, so an import larger than what
 * is left of today's cap stops partway with a quota error. Say so up front.
 */
function ImportQuotaWarning({ count }: { count: number }) {
  const provider = useAISettingsStore((s) => s.provider);
  const model = configuredModel();
  if (!model || count === 0) return null;
  const u = getUsage(provider, model);
  if (u.dailyCap === null) return null;
  const left = Math.max(0, u.dailyCap - u.today);
  if (count <= left) return null;
  return (
    <p className="text-xs p-2 rounded" style={{ background: 'var(--warning-subtle, var(--bg-inset))', color: 'var(--warning, var(--text-secondary))' }}>
      Each sentence uses one request. {model} has about {left} of {u.dailyCap} left today, so this import
      will stop after roughly {left} sentence{left === 1 ? '' : 's'}. Import fewer, or switch to a model with a
      higher daily limit in AI settings.
    </p>
  );
}

// ────────────────────────────────────────────────────────────
// Data Management
// ────────────────────────────────────────────────────────────

function AnkiSection() {
  const [ankiExporting, setAnkiExporting] = useState(false);
  const [ankiExportResult, setAnkiExportResult] = useState<string | null>(null);
  const [ankiImporting, setAnkiImporting] = useState(false);
  const [ankiProgress, setAnkiProgress] = useState<ImportProgress | null>(null);
  const [ankiError, setAnkiError] = useState<string | null>(null);
  const [apkgInfo, setApkgInfo] = useState<ApkgFieldInfo | null>(null);
  const [apkgFile, setApkgFile] = useState<File | null>(null);
  const [apkgAnalyzing, setApkgAnalyzing] = useState(false);
  const [chineseField, setChineseField] = useState(0);
  const [displayField, setDisplayField] = useState(0);
  const [audioField, setAudioField] = useState<number | null>(null);
  const [audioName, setAudioName] = useState('anki');
  const [selectedNotes, setSelectedNotes] = useState<Set<number>>(new Set());
  const [existingNoteIds, setExistingNoteIds] = useState<Set<number>>(new Set());
  const lastClickedIdx = useRef<number | null>(null);
  const dragSelectMode = useRef<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const aiEnabled = isAIConfigured();

  // Reset stale drag mode if mouse released anywhere
  useEffect(() => {
    const handler = () => { dragSelectMode.current = null; };
    window.addEventListener('mouseup', handler);
    return () => window.removeEventListener('mouseup', handler);
  }, []);

  // Pre-check which Anki notes are already in the app so the picker can
  // disable them. Mirrors the runtime dedup at ankiApkg.ts (exact `chinese`
  // match) so what's dimmed here matches what import would skip.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!apkgInfo) {
        if (!cancelled) setExistingNoteIds(new Set());
        return;
      }
      const chineseOf = (n: typeof apkgInfo.notes[number]) =>
        (n.fields[chineseField] ?? '').trim();
      const keys = apkgInfo.notes.map(chineseOf).filter((k) => k.length > 0);
      const rows = await repo.getSentencesByChineseList(keys);
      if (cancelled) return;
      const matched = new Set(rows.map((r) => r.chinese));
      const existing = new Set<number>();
      for (const note of apkgInfo.notes) {
        const c = chineseOf(note);
        if (c && matched.has(c)) existing.add(note.id);
      }
      setExistingNoteIds(existing);
      setSelectedNotes((prev) => {
        if (prev.size === 0) return prev;
        let changed = false;
        const next = new Set(prev);
        for (const id of existing) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
    })();
    return () => { cancelled = true; };
  }, [apkgInfo, chineseField]);

  const handleAnkiExport = async (format: 'text' | 'apkg') => {
    setAnkiExporting(true);
    setAnkiExportResult(null);
    setAnkiError(null);
    try {
      if (format === 'apkg') {
        const count = await downloadApkgExport();
        setAnkiExportResult(`Exported ${count} sentence${count !== 1 ? 's' : ''} as .apkg file.`);
      } else {
        const count = await downloadAnkiExport();
        setAnkiExportResult(`Exported ${count} sentence${count !== 1 ? 's' : ''} to Anki text format.`);
      }
    } catch (e: any) {
      setAnkiError(e.message || 'Export failed');
    }
    setAnkiExporting(false);
  };

  const handleFileSelected = async (file: File) => {
    if (file.name.toLowerCase().endsWith('.apkg')) {
      setApkgAnalyzing(true);
      setAnkiError(null);
      try {
        const info = await analyzeApkg(file);
        setApkgInfo(info);
        setApkgFile(file);
        setChineseField(info.suggestedChineseField);
        const otherField = info.fieldNames.findIndex((_, i) => i !== info.suggestedChineseField);
        setDisplayField(otherField >= 0 ? otherField : 0);
        setAudioField(null);
        setAudioName('anki');
        setSelectedNotes(new Set(info.notes.map(n => n.id)));
      } catch (e: any) {
        setAnkiError(e.message || 'Failed to read .apkg file');
      }
      setApkgAnalyzing(false);
    } else {
      await runImport(() => importFromAnki(file, (p) => setAnkiProgress({ ...p }), abortRef.current!.signal));
    }
  };

  const startApkgImport = async () => {
    if (!apkgFile) return;
    const noteIds = new Set(selectedNotes);
    const file = apkgFile;
    const chIdx = chineseField;
    const audioIdx = audioField;
    const audioLabel = audioName;
    setApkgInfo(null);
    setApkgFile(null);
    await runImport(() => importFromApkg(
      file,
      (p) => setAnkiProgress({ ...p }),
      abortRef.current!.signal,
      chIdx,
      noteIds,
      audioIdx,
      audioLabel,
    ));
  };

  const runImport = async (importFn: () => Promise<ImportProgress>) => {
    setAnkiImporting(true);
    setAnkiError(null);
    setAnkiProgress(null);
    abortRef.current = new AbortController();
    try {
      const result = await importFn();
      setAnkiProgress(result);
    } catch (e: any) {
      setAnkiError(e.message || 'Import failed');
    }
    setAnkiImporting(false);
    abortRef.current = null;
  };

  const handleAbort = () => {
    abortRef.current?.abort();
  };

  return (
    <div className="space-y-5">
      {/* Export to Anki */}
      <SectionCard
        title="Export to Anki"
        description="Download all sentences in a format Anki can import."
      >
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => handleAnkiExport('apkg')}
            disabled={ankiExporting}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
          >
            {ankiExporting ? 'Exporting...' : 'Export as .apkg'}
          </button>
          <button
            onClick={() => handleAnkiExport('text')}
            disabled={ankiExporting}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
            style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
          >
            {ankiExporting ? 'Exporting...' : 'Export as Text'}
          </button>
          {ankiExportResult && (
            <p className="w-full mt-1 text-sm" style={{ color: 'var(--success)' }}>{ankiExportResult}</p>
          )}
          {ankiError && !ankiImporting && (
            <p className="w-full mt-1 text-sm" style={{ color: 'var(--danger)' }}>{ankiError}</p>
          )}
        </div>
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          .apkg files can be imported directly into Anki with File &gt; Import.
          Text export uses tab-separated format with FSRS scheduling data.
        </p>
      </SectionCard>

      {/* Import from Anki */}
      <SectionCard
        title="Import from Anki"
        description="Upload an .apkg or text file exported from Anki. For .apkg files, choose which field contains the Chinese sentence to import (Import field), and which field to browse by (Display as) — e.g. switch to English to find sentences by meaning. The AI will then analyze each selected sentence to generate pinyin, tokenization, and word breakdowns."
      >
        {!aiEnabled && (
          <div className="p-3 rounded-lg text-sm" style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}>
            AI must be configured to import from Anki. The AI is used to detect column mappings and
            analyze each sentence for tokenization and pinyin.
            Go to the <strong>AI</strong> tab to set up a provider.
          </div>
        )}

        {aiEnabled && !ankiImporting && !ankiProgress && !apkgInfo && (
          <div>
            <label
              className="inline-block px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer"
              style={{
                background: apkgAnalyzing ? 'var(--bg-inset)' : 'var(--accent)',
                color: apkgAnalyzing ? 'var(--text-tertiary)' : 'var(--text-inverted)',
                pointerEvents: apkgAnalyzing ? 'none' : undefined,
              }}
            >
              {apkgAnalyzing ? 'Reading file...' : 'Choose Anki File'}
              <input
                type="file"
                accept=".txt,.csv,.tsv,.apkg"
                className="hidden"
                disabled={apkgAnalyzing}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileSelected(f);
                  e.target.value = '';
                }}
              />
            </label>
            <p className="mt-2 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              Accepts .apkg, .txt, .csv, or .tsv files. In Anki, use File &gt; Export to create a file.
            </p>
          </div>
        )}

        {/* .apkg browse & select */}
        {apkgInfo && !ankiImporting && !ankiProgress && (
          <div className="space-y-4">
            {/* Primary: Import field + Audio field */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium" style={{ color: 'var(--text-tertiary)' }}>Import field (Chinese)</label>
                <select
                  value={chineseField}
                  onChange={(e) => setChineseField(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                  style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                >
                  {apkgInfo.fieldNames.map((name, idx) => (
                    <option key={idx} value={idx}>{name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" style={{ color: 'var(--text-tertiary)' }}>Audio field</label>
                <select
                  value={audioField === null ? '' : audioField}
                  onChange={(e) => setAudioField(e.target.value === '' ? null : Number(e.target.value))}
                  disabled={!apkgInfo.hasAudio}
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none disabled:opacity-50"
                  style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                >
                  <option value="">{apkgInfo.hasAudio ? 'None (skip audio)' : 'No audio in deck'}</option>
                  {apkgInfo.fieldNames.map((name, idx) => (
                    <option key={idx} value={idx}>
                      {name}{idx === apkgInfo.suggestedAudioField ? ' (detected)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Audio name (only meaningful when audio is enabled) */}
            {apkgInfo.hasAudio && audioField !== null && (
              <div className="space-y-1">
                <label className="text-xs font-medium" style={{ color: 'var(--text-tertiary)' }}>Audio name</label>
                <input
                  type="text"
                  value={audioName}
                  onChange={(e) => setAudioName(e.target.value)}
                  placeholder="anki"
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                  style={{ background: 'var(--bg-inset)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </div>
            )}

            {/* Select all / none */}
            <div className="flex items-center justify-between">
              <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {selectedNotes.size} of {apkgInfo.notes.length - existingNoteIds.size} selected
                {existingNoteIds.size > 0 && (
                  <span style={{ color: 'var(--text-tertiary)' }}>
                    {' · '}{existingNoteIds.size} already imported
                  </span>
                )}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setSelectedNotes(
                    new Set(
                      apkgInfo.notes
                        .filter((n) => !existingNoteIds.has(n.id))
                        .map((n) => n.id),
                    ),
                  )}
                  className="text-xs px-2 py-1 rounded transition-colors"
                  style={{ color: 'var(--accent)' }}
                >
                  Select all
                </button>
                <button
                  onClick={() => setSelectedNotes(new Set())}
                  className="text-xs px-2 py-1 rounded transition-colors"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Select none
                </button>
              </div>
            </div>

            {/* Secondary: Display-as (how the note list previews each note) */}
            <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-tertiary)' }}>
              <span>Display notes as</span>
              <select
                value={displayField}
                onChange={(e) => setDisplayField(Number(e.target.value))}
                className="px-2 py-1 rounded outline-none bg-transparent"
                style={{ border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
              >
                {apkgInfo.fieldNames.map((name, idx) => (
                  <option key={idx} value={idx}>{name}</option>
                ))}
              </select>
            </div>

            {/* Note list — shift-click for range, drag to paint-select */}
            <div
              className="rounded-lg overflow-y-auto select-none"
              style={{ maxHeight: 400, border: '1px solid var(--border)' }}
              onMouseLeave={() => { dragSelectMode.current = null; }}
              onMouseUp={() => { dragSelectMode.current = null; }}
            >
              {apkgInfo.notes.map((note, idx) => {
                const display = note.fields[displayField] ?? '';
                const isSelected = selectedNotes.has(note.id);
                const isExisting = existingNoteIds.has(note.id);
                const showSelected = isSelected && !isExisting;

                return (
                  <div
                    key={note.id}
                    className={`flex items-center gap-3 px-3 py-2.5 ${isExisting ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                    style={{
                      background: showSelected ? 'color-mix(in srgb, var(--accent) 8%, var(--bg-surface))' : 'transparent',
                      borderBottom: '1px solid var(--border)',
                      opacity: isExisting ? 0.45 : 1,
                    }}
                    onMouseDown={isExisting ? undefined : (e) => {
                      e.preventDefault();
                      if (e.shiftKey && lastClickedIdx.current !== null) {
                        const from = Math.min(lastClickedIdx.current, idx);
                        const to = Math.max(lastClickedIdx.current, idx);
                        setSelectedNotes(prev => {
                          const next = new Set(prev);
                          for (let j = from; j <= to; j++) {
                            const nid = apkgInfo.notes[j].id;
                            if (!existingNoteIds.has(nid)) next.add(nid);
                          }
                          return next;
                        });
                      } else {
                        // Toggle and start drag
                        const willSelect = !isSelected;
                        dragSelectMode.current = willSelect;
                        setSelectedNotes(prev => {
                          const next = new Set(prev);
                          if (willSelect) next.add(note.id);
                          else next.delete(note.id);
                          return next;
                        });
                      }
                      lastClickedIdx.current = idx;
                    }}
                    onMouseEnter={isExisting ? undefined : () => {
                      if (dragSelectMode.current === null) return;
                      setSelectedNotes(prev => {
                        const next = new Set(prev);
                        if (dragSelectMode.current) next.add(note.id);
                        else next.delete(note.id);
                        return next;
                      });
                    }}
                  >
                    <div
                      className="shrink-0 w-4 h-4 rounded border flex items-center justify-center"
                      style={{
                        borderColor: showSelected ? 'var(--accent)' : 'var(--border)',
                        background: showSelected ? 'var(--accent)' : 'transparent',
                      }}
                    >
                      {showSelected && (
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="2 6 5 9 10 3" />
                        </svg>
                      )}
                    </div>
                    <span className="text-sm flex-1 min-w-0 truncate" style={{ color: 'var(--text-primary)' }}>
                      {display || <span style={{ color: 'var(--text-tertiary)' }}>(empty)</span>}
                    </span>
                    {isExisting && (
                      <span className="text-xs shrink-0" style={{ color: 'var(--text-tertiary)' }}>
                        Already imported
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
              Click to toggle. Shift-click for range. Drag to select multiple.
            </p>

            <ImportQuotaWarning count={selectedNotes.size} />

            {/* Actions */}
            <div className="flex gap-2">
              <button
                onClick={startApkgImport}
                disabled={selectedNotes.size === 0}
                className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-40"
                style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
              >
                Import {selectedNotes.size} sentence{selectedNotes.size !== 1 ? 's' : ''}
              </button>
              <button
                onClick={() => setApkgInfo(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Progress indicator */}
        {ankiImporting && ankiProgress && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">
                Processing {ankiProgress.processed} / {ankiProgress.total}
              </span>
              <button
                onClick={handleAbort}
                className="px-3 py-1 rounded text-xs font-medium transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--danger)' }}
              >
                Stop
              </button>
            </div>

            {/* Progress bar */}
            <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-inset)' }}>
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${ankiProgress.total > 0 ? (ankiProgress.processed / ankiProgress.total) * 100 : 0}%`,
                  background: 'var(--accent)',
                }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div>
                <span className="font-medium" style={{ color: 'var(--success)' }}>{ankiProgress.imported}</span>
                <span style={{ color: 'var(--text-tertiary)' }}> imported</span>
              </div>
              <div>
                <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>{ankiProgress.skipped}</span>
                <span style={{ color: 'var(--text-tertiary)' }}> skipped</span>
              </div>
              <div>
                <span className="font-medium" style={{ color: 'var(--danger)' }}>{ankiProgress.failed}</span>
                <span style={{ color: 'var(--text-tertiary)' }}> failed</span>
              </div>
            </div>

            {ankiProgress.currentSentence && (
              <p className="text-xs truncate" style={{ color: 'var(--text-tertiary)' }}>
                {ankiProgress.currentSentence}
              </p>
            )}
          </div>
        )}

        {/* Summary after completion */}
        {!ankiImporting && ankiProgress && (
          <div className="space-y-3">
            <div className="p-3 rounded-lg" style={{ background: 'var(--bg-inset)' }}>
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                Import complete
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
                <div>
                  <div className="text-lg font-bold" style={{ color: 'var(--success)' }}>{ankiProgress.imported}</div>
                  <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>imported</div>
                </div>
                <div>
                  <div className="text-lg font-bold" style={{ color: 'var(--text-secondary)' }}>{ankiProgress.skipped}</div>
                  <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>skipped</div>
                </div>
                <div>
                  <div className="text-lg font-bold" style={{ color: 'var(--danger)' }}>{ankiProgress.failed}</div>
                  <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>failed</div>
                </div>
              </div>

              {ankiProgress.issues && ankiProgress.issues.length > 0 && (
                <details className="mt-3">
                  <summary className="text-xs cursor-pointer" style={{ color: 'var(--text-tertiary)' }}>
                    {ankiProgress.skipped + ankiProgress.failed} skipped/failed — tap to see details
                  </summary>
                  <div className="mt-2 rounded-lg overflow-y-auto" style={{ maxHeight: 250, border: '1px solid var(--border)' }}>
                    {ankiProgress.issues.map((issue, i) => (
                      <div
                        key={i}
                        className="px-3 py-2 text-xs"
                        style={{ borderBottom: '1px solid var(--border)' }}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium"
                            style={{
                              background: issue.type === 'failed'
                                ? 'color-mix(in srgb, var(--danger) 15%, var(--bg-surface))'
                                : 'color-mix(in srgb, var(--text-secondary) 10%, var(--bg-surface))',
                              color: issue.type === 'failed' ? 'var(--danger)' : 'var(--text-secondary)',
                            }}
                          >
                            {issue.type}
                          </span>
                          <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {issue.sentence}
                          </span>
                        </div>
                        <div className="mt-0.5 pl-[52px]" style={{ color: 'var(--text-tertiary)' }}>
                          {issue.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>

            <button
              onClick={() => { setAnkiProgress(null); setAnkiError(null); }}
              className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
              style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
            >
              Import Another File
            </button>
          </div>
        )}

        {ankiError && ankiImporting && (
          <p className="mt-2 text-sm" style={{ color: 'var(--danger)' }}>{ankiError}</p>
        )}
      </SectionCard>
    </div>
  );
}

function DataSection() {
  const { signOut } = useAuthStore();
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const [meanings, meaningLinks, sentences, sentenceTokens, srsCards, decks, reviewLogs] =
        await Promise.all([
          localDb.meanings.toArray(),
          localDb.meaningLinks.toArray(),
          localDb.sentences.toArray(),
          localDb.sentenceTokens.toArray(),
          localDb.srsCards.toArray(),
          localDb.decks.toArray(),
          localDb.reviewLogs.toArray(),
        ]);

      const data = {
        version: 1,
        exportedAt: new Date().toISOString(),
        meanings,
        meaningLinks,
        sentences,
        sentenceTokens,
        srsCards,
        decks,
        reviewLogs,
      };

      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mandao-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      console.error('Export failed:', e);
    }
    setExporting(false);
  };

  const handleImport = async (file: File) => {
    setImporting(true);
    setImportError(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data.version || !data.sentences) {
        throw new Error('Invalid export file format');
      }

      await localDb.transaction(
        'rw',
        [localDb.meanings, localDb.meaningLinks, localDb.sentences, localDb.sentenceTokens, localDb.srsCards, localDb.decks, localDb.reviewLogs],
        async () => {
          if (data.meanings?.length) await localDb.meanings.bulkPut(data.meanings);
          if (data.meaningLinks?.length) await localDb.meaningLinks.bulkPut(data.meaningLinks);
          if (data.sentences?.length) await localDb.sentences.bulkPut(data.sentences);
          if (data.sentenceTokens?.length) await localDb.sentenceTokens.bulkPut(data.sentenceTokens);
          if (data.srsCards?.length) await localDb.srsCards.bulkPut(data.srsCards);
          if (data.decks?.length) await localDb.decks.bulkPut(data.decks);
          if (data.reviewLogs?.length) await localDb.reviewLogs.bulkPut(data.reviewLogs);
        }
      );
    } catch (e: any) {
      setImportError(e.message || 'Import failed');
    }
    setImporting(false);
  };

  const handleDeleteAll = async () => {
    setDeleting(true);
    try {
      await repo.deleteAllUserData();
      await signOut();
    } catch (e: any) {
      console.error('Delete failed:', e);
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Export */}
      <SectionCard title="Export Data" description="Download all your data as a JSON file.">
        <button
          onClick={handleExport}
          disabled={exporting}
          className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
        >
          {exporting ? 'Exporting...' : 'Export All Data'}
        </button>
      </SectionCard>

      {/* Import */}
      <SectionCard title="Import Data" description="Restore data from a previous export. Existing data will be merged.">
        <div>
          <label
            className="inline-block px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer"
            style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
          >
            {importing ? 'Importing...' : 'Choose File'}
            <input
              type="file"
              accept=".json"
              className="hidden"
              disabled={importing}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImport(f);
                e.target.value = '';
              }}
            />
          </label>
          {importError && (
            <p className="mt-2 text-sm" style={{ color: 'var(--danger)' }}>{importError}</p>
          )}
        </div>
      </SectionCard>

      <AudioPlaybackCard />

      {/* Offline audio cache */}
      <AudioCacheCard />

      {/* Install Mandao as a PWA */}
      <InstallCard />

      {/* Delete account / data */}
      <SectionCard title="Danger Zone" description="Permanently delete all your data. This cannot be undone.">
        {!confirmDelete ? (
          <button
            onClick={() => setConfirmDelete(true)}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            style={{ background: 'var(--danger, #e53e3e)', color: '#fff' }}
          >
            Delete All Data
          </button>
        ) : (
          <div className="space-y-3">
            <p className="text-sm font-medium" style={{ color: 'var(--danger, #e53e3e)' }}>
              Are you sure? This will permanently delete all sentences, cards, and review history from both this device and the server.
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleDeleteAll}
                disabled={deleting}
                className="px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                style={{ background: 'var(--danger, #e53e3e)', color: '#fff' }}
              >
                {deleting ? 'Deleting...' : 'Yes, Delete Everything'}
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="px-4 py-2 rounded-lg text-sm transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Auto-play during review
// ────────────────────────────────────────────────────────────

const PLAYBACK_MODES: { mode: ReviewMode; label: string }[] = [
  { mode: 'listen-type', label: 'Listen mode' },
  { mode: 'zh-to-en', label: 'ZH → EN' },
  { mode: 'en-to-zh', label: 'EN → ZH' },
  { mode: 'py-to-en-zh', label: 'Pinyin' },
  { mode: 'speak', label: 'Speak' },
];

function AudioPlaybackCard() {
  const masterEnabled = useAudioPlaybackSettingsStore((s) => s.masterEnabled);
  const perMode = useAudioPlaybackSettingsStore((s) => s.perMode);
  const setMasterEnabled = useAudioPlaybackSettingsStore((s) => s.setMasterEnabled);
  const setModeEnabled = useAudioPlaybackSettingsStore((s) => s.setModeEnabled);

  return (
    <SectionCard
      title="Auto-play during review"
      description="When a card is revealed, automatically play the most-recent recording for that sentence (or the default voice for Listen mode if no recording exists)."
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Auto-play audio during review</span>
          <Toggle checked={masterEnabled} onChange={setMasterEnabled} />
        </div>

        <div
          className="space-y-2 pt-2"
          style={{
            opacity: masterEnabled ? 1 : 0.4,
            pointerEvents: masterEnabled ? 'auto' : 'none',
            borderTop: '1px solid var(--border)',
          }}
        >
          {PLAYBACK_MODES.map(({ mode, label }) => (
            <div key={mode} className="flex items-center justify-between">
              <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {label}
              </span>
              <Toggle
                checked={perMode[mode]}
                onChange={(v) => setModeEnabled(mode, v)}
              />
            </div>
          ))}
        </div>
      </div>
    </SectionCard>
  );
}

// ────────────────────────────────────────────────────────────
// Offline audio cache
// ────────────────────────────────────────────────────────────

const CAP_OPTIONS: AudioCacheCapMB[] = [100, 200, 500];

function formatMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${mb.toFixed(2)} MB`;
}

function AudioCacheCard() {
  const capMB = useAudioCacheSettingsStore((s) => s.capMB);
  const setCapMB = useAudioCacheSettingsStore((s) => s.setCapMB);
  const recordingCapSec = useAudioCacheSettingsStore((s) => s.recordingCapSec);
  const setRecordingCapSec = useAudioCacheSettingsStore((s) => s.setRecordingCapSec);
  const [usage, setUsage] = useState<{ totalBytes: number; count: number }>({
    totalBytes: 0,
    count: 0,
  });
  const [clearing, setClearing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'download' | 'clear' | null>(null);
  const [pendingCap, setPendingCap] = useState<{
    cap: AudioCacheCapMB;
    evictCount: number;
    freedBytes: number;
  } | null>(null);

  const refresh = useCallback(async () => {
    const u = await getAudioCacheUsage();
    setUsage(u);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const capBytes = capMB * 1024 * 1024;
  const pct = Math.min(100, (usage.totalBytes / capBytes) * 100);
  const overCap = usage.totalBytes > capBytes;

  const handleClear = async () => {
    setClearing(true);
    setConfirmAction(null);
    try {
      await clearAudioCache();
      await refresh();
    } catch (e) {
      console.error('Clear cache failed:', e);
    }
    setClearing(false);
  };

  const handlePrefetchNow = async () => {
    setDownloading(true);
    setConfirmAction(null);
    try {
      await runAudioPrefetch();
      await refresh();
    } finally {
      setDownloading(false);
    }
  };

  const handleCapClick = async (next: AudioCacheCapMB) => {
    if (next === capMB) return;
    const nextBytes = next * 1024 * 1024;
    // Raising the cap (or no current pressure) — apply immediately.
    if (nextBytes >= usage.totalBytes) {
      setCapMB(next);
      return;
    }
    // Lowering below current usage — preview evictions and confirm.
    const preview = await previewShrink(nextBytes);
    if (preview.evictCount === 0) {
      setCapMB(next);
      return;
    }
    setPendingCap({ cap: next, evictCount: preview.evictCount, freedBytes: preview.freedBytes });
  };

  const handleConfirmShrink = async () => {
    if (!pendingCap) return;
    const targetBytes = pendingCap.cap * 1024 * 1024;
    setCapMB(pendingCap.cap);
    setPendingCap(null);
    await shrinkAudioCacheTo(targetBytes);
    await refresh();
  };

  return (
    <SectionCard
      title="Offline Audio"
      description="Recordings stored on this device play instantly and work offline. A larger cache covers more cards without a network round-trip; a smaller one saves device space but requires re-downloading recordings when you play them."
    >
      <div className="space-y-4">
        {/* Usage bar */}
        <div>
          <div className="flex justify-between text-sm mb-1.5">
            <span style={{ color: 'var(--text-secondary)' }}>
              {formatMB(usage.totalBytes)} of {capMB} MB
            </span>
            <span style={{ color: 'var(--text-tertiary)' }}>
              {usage.count.toLocaleString()} {usage.count === 1 ? 'recording' : 'recordings'}
            </span>
          </div>
          <div
            className="w-full h-2 rounded-full overflow-hidden"
            style={{ background: 'var(--bg-inset)' }}
          >
            <div
              className="h-full transition-all"
              style={{
                width: `${pct}%`,
                background: overCap ? 'var(--danger, #e53e3e)' : 'var(--accent)',
              }}
            />
          </div>
        </div>

        {/* Cap selector */}
        <div>
          <label className="block text-sm font-medium mb-2">Storage limit</label>
          <div className="flex gap-2">
            {CAP_OPTIONS.map((opt) => (
              <button
                key={opt}
                onClick={() => handleCapClick(opt)}
                className="flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: capMB === opt ? 'var(--accent)' : 'var(--bg-inset)',
                  color: capMB === opt ? 'var(--text-inverted)' : 'var(--text-secondary)',
                }}
              >
                {opt} MB
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            When the cap is reached, the least-recently-played recordings are evicted first.
          </p>
          {pendingCap && (
            <div className="mt-3 p-3 rounded-lg space-y-2" style={{ background: 'var(--bg-inset)' }}>
              <p className="text-sm font-medium" style={{ color: 'var(--danger, #e53e3e)' }}>
                Lower to {pendingCap.cap} MB?
              </p>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {pendingCap.evictCount.toLocaleString()}{' '}
                {pendingCap.evictCount === 1 ? 'recording' : 'recordings'} ({formatMB(pendingCap.freedBytes)}) will be evicted from this device. They can be re-downloaded later.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleConfirmShrink}
                  className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                  style={{ background: 'var(--danger, #e53e3e)', color: '#fff' }}
                >
                  Lower limit
                </button>
                <button
                  onClick={() => setPendingCap(null)}
                  className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                  style={{ background: 'var(--bg-surface)', color: 'var(--text-secondary)' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Recording duration cap */}
        <NumberInput
          label="Max recording length (seconds)"
          value={recordingCapSec}
          onChange={(v) => setRecordingCapSec(v)}
          min={RECORDING_CAP_SEC_MIN}
          max={RECORDING_CAP_SEC_MAX}
          step={1}
          hint={`Recordings auto-stop at this length. Allowed range: ${RECORDING_CAP_SEC_MIN}–${RECORDING_CAP_SEC_MAX}s.`}
        />

        {/* Actions with inline confirmation */}
        {confirmAction === null && (
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setConfirmAction('download')}
              disabled={downloading}
              className="px-3 py-1.5 rounded-lg text-sm transition-colors disabled:opacity-50"
              style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
            >
              {downloading ? 'Downloading…' : 'Download missing now'}
            </button>
            <button
              onClick={() => setConfirmAction('clear')}
              disabled={clearing || usage.count === 0}
              className="px-3 py-1.5 rounded-lg text-sm transition-colors disabled:opacity-50"
              style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
            >
              {clearing ? 'Clearing…' : 'Clear cache'}
            </button>
          </div>
        )}

        {confirmAction === 'download' && (
          <div className="space-y-2">
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              This will fetch missing recordings up to your storage limit and may use significant network bandwidth.
            </p>
            <div className="flex gap-2">
              <button
                onClick={handlePrefetchNow}
                className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
              >
                Download
              </button>
              <button
                onClick={() => setConfirmAction(null)}
                className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {confirmAction === 'clear' && (
          <div className="space-y-2">
            <p className="text-sm font-medium" style={{ color: 'var(--danger, #e53e3e)' }}>
              Clear all cached audio? Recordings will be re-downloaded from the server next time you play them.
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleClear}
                className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
                style={{ background: 'var(--danger, #e53e3e)', color: '#fff' }}
              >
                Clear cache
              </button>
              <button
                onClick={() => setConfirmAction(null)}
                className="px-3 py-1.5 rounded-lg text-sm transition-colors"
                style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

// ────────────────────────────────────────────────────────────
// Install (PWA)
// ────────────────────────────────────────────────────────────

function InstallCard() {
  const platform = usePlatform();

  if (platform === 'no-install') return null;

  const installed = platform === 'installed';
  const promptable = platform === 'promptable';

  const handleInstall = async () => {
    await triggerInstall();
    // The hook re-renders via subscribeInstallState; nothing else to do.
  };

  return (
    <SectionCard
      title="Install Mandao"
      description={
        installed
          ? 'Mandao is installed on this device.'
          : platform === 'ios-safari' || platform === 'ios-other-browser'
            ? "Install Mandao to your home screen so its offline audio cache isn't auto-evicted by iOS Safari."
            : 'Install Mandao to launch it from your home screen / dock without browser chrome.'
      }
    >
      {installed && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Installed ✓
        </p>
      )}
      {promptable && (
        <button
          onClick={handleInstall}
          className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
          style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
        >
          Install Mandao
        </button>
      )}
      {platform === 'chrome-address-bar' && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Click the install icon at the right side of your address bar (a small monitor with a down-arrow).
          You can also use the Chrome menu → <strong>Cast, save, and share</strong> →{' '}
          <strong>Install Mandao…</strong>
        </p>
      )}
      {platform === 'ios-safari' && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Press the <strong>Share</strong> button (a square with an upward arrow) at the bottom of
          Safari, then <strong>Add to Home Screen</strong>.
        </p>
      )}
      {platform === 'ios-other-browser' && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          On iOS, only Safari can install web apps. Open this page in Safari, then press
          Share → <strong>Add to Home Screen</strong>.
        </p>
      )}
      {platform === 'macos-safari' && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          From Safari's menu bar, choose <strong>File</strong> →{' '}
          <strong>Add to Dock…</strong>.
        </p>
      )}
    </SectionCard>
  );
}
