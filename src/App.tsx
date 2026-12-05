import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router';
import { loadCedict } from './lib/cedict';
import { hydrateLocalDb, isHydrated } from './db/hydrate';
import { runSync, startSyncListeners, stopSyncListeners } from './db/syncEngine';
import { DashboardPage } from './pages/DashboardPage';
import { ReviewPage } from './pages/ReviewPage';
import { FreeReviewPage } from './pages/FreeReviewPage';
import { AddSentencePage } from './pages/AddSentencePage';
import { BrowsePage } from './pages/BrowsePage';
import { GraphPage } from './pages/GraphPage';
import { StatsPage } from './pages/StatsPage';
import { SettingsPage } from './pages/SettingsPage';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { IntroModal } from './components/IntroModal';
import { ThemeToggle } from './components/ThemeToggle';
import { SyncIndicator } from './components/SyncIndicator';
import { SyncErrorBanner } from './components/SyncErrorBanner';
import { InstallBanner } from './components/InstallBanner';
import { useTutorialStore, skipTutorialIfReturningUser } from './stores/tutorialStore';
import { useAuthStore } from './stores/authStore';
import {
  useFSRSSettingsStore,
  getFSRSSettings,
  isHydratingFSRSSettings,
} from './stores/fsrsSettingsStore';
import * as repo from './db/repo';
import './stores/themeStore';

// Lazy so its HSK word list only downloads when the chart is opened.
const PinyinChartPage = lazy(() =>
  import('./pages/PinyinChartPage').then((m) => ({ default: m.PinyinChartPage })),
);

const LoadingScreen = ({ message }: { message?: string }) => (
  <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--text-tertiary)' }}>
    {message || 'Loading...'}
  </div>
);

function App() {
  const [ready, setReady] = useState(false);
  const [hydrating, setHydrating] = useState(false);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const step = useTutorialStore((s) => s.step);
  const advance = useTutorialStore((s) => s.advance);
  const { user, loading: authLoading, needsPasswordReset, initialize, signOut } = useAuthStore();

  useEffect(() => {
    initialize();
  }, []);

  const userId = user?.id;

  // Hydration effect: runs once when userId appears and ready is false
  useEffect(() => {
    if (!userId || ready) return;
    let cancelled = false;
    (async () => {
      try {
        const hydrated = await isHydrated();
        if (!hydrated) {
          setHydrating(true);
          await hydrateLocalDb();
          if (cancelled) return;
          setHydrating(false);
        }
        await Promise.all([loadCedict(), skipTutorialIfReturningUser()]);
        if (!cancelled) setReady(true);
      } catch (e: any) {
        if (cancelled) return;
        setHydrating(false);
        setHydrationError(e.message || 'Failed to sync data');
      }
    })();
    return () => { cancelled = true; };
  }, [userId, ready]);

  // Sync listeners: active whenever the app is ready and user is logged in.
  // Separate effect so it is not torn down by the hydration effect's cleanup.
  useEffect(() => {
    if (!userId || !ready) return;
    // Best-effort: ask the browser to mark our IndexedDB as persistent so
    // cached audio survives storage pressure / iOS ITP eviction. Granted
    // heuristically; we don't gate anything on the result.
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    startSyncListeners();
    runSync();
    return () => stopSyncListeners();
  }, [userId, ready]);

  // Sign-out: clear ready so hydration re-runs on next login
  useEffect(() => {
    if (!userId && ready) setReady(false);
  }, [userId, ready]);

  // Push FSRS settings changes to the deck row so they sync. Debounced so a
  // dragged slider collapses into one outbox op instead of dozens. Skips
  // writes triggered by sync-side hydration (avoids the pull→hydrate→push
  // loop).
  useEffect(() => {
    if (!userId || !ready) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useFSRSSettingsStore.subscribe(() => {
      if (isHydratingFSRSSettings()) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        timer = null;
        try {
          const deckId = await repo.ensureDefaultDeck();
          await repo.updateDeck(deckId, { fsrsSettings: getFSRSSettings() });
        } catch (err) {
          console.error('Failed to enqueue FSRS settings update', err);
        }
      }, 500);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [userId, ready]);

  if (authLoading) return <LoadingScreen />;

  if (!user) {
    return (
      <>
        <div className="fixed top-3 right-4 z-40">
          <ThemeToggle />
        </div>
        <LoginPage />
      </>
    );
  }

  if (needsPasswordReset) {
    return (
      <>
        <div className="fixed top-3 right-4 z-40">
          <ThemeToggle />
        </div>
        <ResetPasswordPage />
      </>
    );
  }

  if (hydrationError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4" style={{ color: 'var(--text-tertiary)' }}>
        <p>Sync failed: {hydrationError}</p>
        <button
          onClick={() => { setHydrationError(null); setReady(false); }}
          className="px-4 py-2 rounded-md text-sm"
          style={{ background: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (hydrating) return <LoadingScreen message="Syncing data..." />;
  if (!ready) return <LoadingScreen />;

  return (
    <BrowserRouter>
      <div className="min-h-screen" style={{ background: 'var(--bg-base)' }}>
        <div
          className="fixed top-0 left-0 right-0 z-40 flex items-center justify-end gap-1.5 sm:gap-2 px-3 sm:px-4 py-0.5"
          style={{ background: 'var(--bg-base)' }}
        >
          <SyncIndicator />
          <Link
            to="/settings"
            className="px-2 sm:px-2.5 py-1 rounded-md text-xs transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
            title="Settings"
          >
            Settings
          </Link>
          <button
            onClick={() => setConfirmSignOut(true)}
            className="px-2 sm:px-2.5 py-1 rounded-md text-xs transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
          >
            Sign out
          </button>
          <ThemeToggle />
        </div>
        <div className="h-10" />
        <SyncErrorBanner />
        <InstallBanner />
        {step === 0 && <IntroModal onDone={advance} />}
        {confirmSignOut && (
          <SignOutConfirm
            onConfirm={() => { setConfirmSignOut(false); signOut(); }}
            onCancel={() => setConfirmSignOut(false)}
          />
        )}
        <Routes>
          <Route
            path="/"
            element={
              step === 1 ? <Navigate to="/add?tutorial=1" replace /> : <DashboardPage />
            }
          />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/review/:deckId" element={<ReviewPage />} />
          <Route path="/free-review" element={<FreeReviewPage />} />
          <Route path="/add" element={<AddSentencePage />} />
          <Route path="/browse" element={<BrowsePage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route
            path="/pinyin"
            element={
              <Suspense fallback={<LoadingScreen />}>
                <PinyinChartPage />
              </Suspense>
            }
          />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/auth/callback" element={<Navigate to="/" replace />} />
          <Route path="/reset-password" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

function SignOutConfirm({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0, 0, 0, 0.5)' }}
      onClick={onCancel}
    >
      <div
        className="surface rounded-lg p-5 max-w-xs w-full space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm" style={{ color: 'var(--text-primary)' }}>
          Sign out of Mandao?
        </p>
        <div className="flex gap-2 justify-end">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded text-sm transition-colors"
            style={{ background: 'var(--bg-inset)', color: 'var(--text-secondary)' }}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-3 py-1.5 rounded text-sm font-medium transition-colors"
            style={{ background: 'var(--accent)', color: 'var(--text-inverted)' }}
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
