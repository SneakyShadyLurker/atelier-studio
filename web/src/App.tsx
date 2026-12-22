import { PromptDraftProvider } from './components/PromptManager/draftStore';
import { useHistoryHeadProbe } from './hooks/useHistoryHeadProbe';
import { ViewTransitionGuard } from './components/ViewTransitionGuard';
import type { AppView } from './store/atelier';
import styles from './App.module.css';
import { AppDialogs } from './app/AppDialogs';
import { ClassicShell } from './app/ClassicShell';
import { useStudio } from './app/useStudio';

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
      {...(sidebarCollapsed ? { 'data-sidebar-collapsed': 'true' } : {})}
      {...(isViewPending ? { 'data-view-pending': 'true' } : {})}
    >
      <ViewTransitionGuard />
      <HistoryHeadProbe view={view} q={debouncedQ} />
      <ClassicShell studio={studio} />
      <AppDialogs studio={studio} />
    </div>
  );
}

export default function App() {
  return <PromptDraftProvider><AppContent /></PromptDraftProvider>;
}
