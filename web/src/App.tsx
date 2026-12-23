import { lazy, Suspense } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LazyFallback } from './components/LazyFallback';
import { PromptDraftProvider } from './components/PromptManager/draftStore';
import { useHistoryHeadProbe } from './hooks/useHistoryHeadProbe';
import { ViewTransitionGuard } from './components/ViewTransitionGuard';
import type { AppView } from './store/atelier';
import styles from './App.module.css';
import { AppDialogs } from './app/AppDialogs';
import { ClassicShell } from './app/ClassicShell';
import { useStudio } from './app/useStudio';

const Zoetrope = lazy(() => import('./zoetrope/Shell'));

// A leaf of its own: the probe's visibility, cache and mutation subscriptions
// re-render this null component, never the app shell.
function HistoryHeadProbe({ view, q }: { view: AppView; q: string }) {
  useHistoryHeadProbe(view, q);
  return null;
}

function AppContent() {
  const studio = useStudio();
  const { view, isViewPending, debouncedQ, sidebarCollapsed } = studio;
  return (
    <div
      className={styles.app}
      {...(studio.ui === 'classic' && sidebarCollapsed ? { 'data-sidebar-collapsed': 'true' } : {})}
      {...(isViewPending ? { 'data-view-pending': 'true' } : {})}
    >
      <ViewTransitionGuard />
      <HistoryHeadProbe view={view} q={debouncedQ} />
      {studio.ui === 'classic' ? <ClassicShell studio={studio} /> : (
        <ErrorBoundary fallback={<button type="button" onClick={studio.switchUi}>Back to the old look</button>}>
          <Suspense fallback={<LazyFallback label="Loading studio" />}>
            <Zoetrope studio={studio} />
          </Suspense>
        </ErrorBoundary>
      )}
      <AppDialogs studio={studio} />
    </div>
  );
}

export default function App() {
  return <PromptDraftProvider><AppContent /></PromptDraftProvider>;
}
