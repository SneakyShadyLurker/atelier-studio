import type { Batch, DoneTile } from '@atelier/shared';
import { lazy, Suspense, ViewTransition, type ReactNode } from 'react';
import { COMPOSER_FRAME_UPDATE } from '../lib/composerMotion';
import { isFeedView, shouldShowComposer } from '../lib/viewChrome';
import type { ViewNavDirection } from '../lib/viewNav';
import Canvas from '../components/Canvas';
import Composer, { type ComposerProps } from '../components/Composer';
import { runWhenReachable } from '../lib/focus';
import Sidebar from '../components/Sidebar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { StateView } from '../components/StateView';
import { LazyFallback } from '../components/LazyFallback';
import { I } from '../components/icons/I';
import { APP_VIEW_UNSORTED, useAtelierStore } from '../store/atelier';
import styles from '../App.module.css';
import { EMPTY_COLLECTIONS, type Studio } from './useStudio';

// Enter classes for the view stage's <ViewTransition>; motion.css styles them
// through ::view-transition-new(.view-enter-*).
const VIEW_ENTER: Record<ViewNavDirection, string> = {
  deeper: 'view-enter-deeper',
  back: 'view-enter-back',
  lateral: 'view-enter-lateral',
};

const Archive = lazy(() => import('../components/Archive'));
const PromptManager = lazy(() => import('../components/PromptManager'));
const TextModels = lazy(() => import('../components/TextModels'));

// Isolates high-frequency prompt keystrokes from AppContent so typing in the
// Composer never re-renders the shell, Sidebar, Canvas, or dialogs.
function ComposerDock(props: Omit<ComposerProps, 'prompt'>) {
  const prompt = useAtelierStore((state) => state.draft.prompt);
  return <Composer {...props} prompt={prompt} />;
}

export function ClassicShell({ studio }: { studio: Studio }) {
  const {
    sidebarRef, hamburgerRef, promptsEnabled, textModelsEnabled, isViewPending, setSidebarOpen,
    setComposerExpanded, toggleSidebar, models, debouncedQ, historyQuery, onHistoryLoadMore,
    theme, toggleTheme, sidebarCollapsed, toggleSidebarCollapsed, isPhone, archivedCount,
    effectiveSidebarOpen, effectiveActiveBatchId, history, onSidebarClear, onSidebarRetry,
    selectBatch, selectView, historyError, isFeedStale, sidebarInert,
  } = studio;
  return (
    <>
      <h1 className="srOnly">Atelier</h1>
      <a
        className={styles.skipLink}
        href="#atelier-composer"
        onClick={() => {
          setComposerExpanded(true);
          runWhenReachable(() => { document.querySelector<HTMLTextAreaElement>('#atelier-composer textarea')?.focus(); });
        }}
      >Skip to composer</a>
      <Sidebar
        ref={sidebarRef}
        id="atelier-sidebar"
        dataOpen={effectiveSidebarOpen}
        inertClosed={sidebarInert}
        history={history}
        models={models}
        activeBatchId={effectiveActiveBatchId}
        historyQ={debouncedQ}
        archivedCount={archivedCount}
        promptsEnabled={promptsEnabled}
        textModelsEnabled={textModelsEnabled}
        theme={theme}
        onSwitchUi={studio.switchUi}
        switchRef={studio.focusSwitch}
        error={historyError}
        historyReadOnly={isFeedStale || isViewPending}
        hasNextPage={historyQuery.hasNextPage}
        isFetchingNextPage={historyQuery.isFetchingNextPage}
        isFetchNextPageError={historyQuery.isFetchNextPageError}
        onSelect={selectBatch}
        onSelectView={selectView}
        onClear={onSidebarClear}
        onToggleTheme={toggleTheme}
        onRetry={onSidebarRetry}
        onLoadMore={onHistoryLoadMore}
        collapsed={sidebarCollapsed}
        onCollapse={toggleSidebarCollapsed}
      />
      <button
        ref={hamburgerRef}
        type="button"
        className={styles.hamburger}
        aria-label={isPhone ? 'Open menu' : 'Expand sidebar'}
        aria-controls="atelier-sidebar"
        aria-expanded={isPhone ? effectiveSidebarOpen : false}
        tabIndex={effectiveSidebarOpen ? -1 : undefined}
        onClick={isPhone ? toggleSidebar : toggleSidebarCollapsed}
      >
        <I.menu />
      </button>
      <button
        type="button"
        className={styles.backdrop}
        data-open={effectiveSidebarOpen ? 'true' : 'false'}
        aria-hidden
        tabIndex={-1}
        onClick={() => { setSidebarOpen(false); }}
      />
      <StudioViews studio={studio} />
    </>
  );
}

// Both shells host the same view boundaries and Composer subscriptions.
interface StudioViewsProps {
  studio: Studio;
  collectionsPage?: ReactNode;
  strip?: ReactNode;
  desk?: ReactNode;
  onChoosePicture?: ((batch: Batch, tile: DoneTile) => void) | undefined;
}

export function StudioViews({ studio, collectionsPage, strip, desk, onChoosePicture }: StudioViewsProps) {
  const {
    promptLibrary, promptsEnabled, draftSettings, view, isViewPending, stageKey, stageNav,
    setComposerExpanded, composerResetKey, setComposerResetKey, canvasResetKey, modelsQuery,
    models, modelById, debouncedQ, historyQuery, archiveQuery, collectionsQuery,
    onHistoryLoadMore, onArchiveLoadMore, handleEditTile, ephemera, handleCreateCardTile,
    handleAnimateTile, handleTellStoryTile, batches, effectiveModel, effectiveModelId,
    effectiveRatio, effectiveDuration, canvasHandleRef, submitDraft, submitEnhanced,
    stopDraining, retryingPrepared, onHistoryRetry, onArchiveRetry, onPromptChange,
    onModelChange, onRatioChange, onDurationChange, onCountChange, onRetryModels,
    handleComposerTellStory, selectView, onManagedViewBack, onArchiveRestore,
    onArchivePermanentDelete, onArchivePurgeAll, onArchiveOpenTile, handleBatchAction,
    handleTileAction, handleOpenTile, modelError, historyError, archiveError, isFeedStale,
    mainInert, feedInert, handleCanvasReset,
  } = studio;
  const switchingFeed = useAtelierStore(state => isFeedView(state.view));
  // Scoped fallback for the lazy full-screen views (Archive, PromptManager):
  // a render or chunk-load error in one of them stays contained — the image
  // list and composer keep their state, and "Back to Unsorted" remounts the view
  // fresh via the viewSwap key change.
  const viewErrorFallback = (
    <StateView
      role="status"
      glyph={<I.alert width={22} height={22} />}
      title="This view hit an error"
      body="The rest of Atelier is unaffected — go back to Unsorted."
      action={{ label: 'Back to Unsorted', onClick: () => { selectView(APP_VIEW_UNSORTED); } }}
    />
  );
  const canvasErrorFallback = (
    <StateView
      role="status"
      glyph={<I.alert width={22} height={22} />}
      title="Images unavailable"
      body="The image list hit an error — reload it."
      action={{ label: 'Reload images', onClick: handleCanvasReset }}
    />
  );
  const composerErrorFallback = (
    <StateView
      role="status"
      glyph={<I.alert width={22} height={22} />}
      title="Composer unavailable"
      body="Composer hit an error — click to reload the composer area."
      action={{ label: 'Reload composer', onClick: () => { setComposerResetKey((key) => key + 1); } }}
    />
  );
  return (
    <main id="atelier-content" tabIndex={studio.ui === 'zoetrope' ? -1 : undefined} className={styles.main} inert={mainInert || undefined}>
      <Suspense fallback={<LazyFallback label="Loading view" />}>
      {strip ? (
        <div className={styles.viewSwap} data-testid="feed" data-stale={isFeedStale || undefined}
          inert={(isViewPending && !switchingFeed) || undefined}>
          <ErrorBoundary resetKeys={[canvasResetKey]} fallback={canvasErrorFallback}>
            {strip}
          </ErrorBoundary>
        </div>
      ) : (
      <>
      {/* Before any DOM node so the keyed swap enters and exits; updates
          inside the stage never animate (default="none"). */}
      <ViewTransition key={stageKey} default="none" enter={VIEW_ENTER[stageNav.direction]} exit="view-exit">
      <div
        className={styles.viewSwap}
        data-testid="feed"
        {...(isFeedStale ? { 'data-stale': 'true' } : {})}
        inert={feedInert || isViewPending || undefined}
      >
        {view.kind === 'archive' ? (
          // Keyed by the archive sub-scope: the viewSwap key is only
          // view.kind, so without this an Archive error would latch the
          // boundary across every archive scope until "Back to Unsorted".
          <ErrorBoundary key={`archive-${view.scope.kind}-${view.scope.kind === 'collection' ? view.scope.id : ''}`} fallback={viewErrorFallback}>
          <Archive
            items={archiveQuery.items}
            total={archiveQuery.total}
            isLoading={archiveQuery.isLoading}
            isError={archiveQuery.isError}
            error={archiveError}
            hasNextPage={archiveQuery.hasNextPage}
            isFetchingNextPage={archiveQuery.isFetchingNextPage}
            isFetchNextPageError={archiveQuery.isFetchNextPageError}
            onLoadMore={onArchiveLoadMore}
            onRetry={onArchiveRetry}
            onRestore={onArchiveRestore}
            onPermanentDelete={onArchivePermanentDelete}
            onPurgeAll={onArchivePurgeAll}
            onBack={onManagedViewBack}
            onOpenTile={onArchiveOpenTile}
          />
          </ErrorBoundary>
        ) : view.kind === 'collections' ? (
          <ErrorBoundary fallback={viewErrorFallback}>
            {collectionsPage}
          </ErrorBoundary>
        ) : view.kind === 'prompts' && !promptLibrary.gated ? (
          <ErrorBoundary fallback={viewErrorFallback}>
              <PromptManager onBack={onManagedViewBack} zoetrope={studio.ui === 'zoetrope'}
                {...(studio.ui === 'zoetrope' ? { studio } : {})} />
          </ErrorBoundary>
        ) : view.kind === 'text-models' ? (
          <ErrorBoundary fallback={viewErrorFallback}>
            <TextModels onBack={onManagedViewBack} zoetrope={studio.ui === 'zoetrope'} />
          </ErrorBoundary>
        ) : (
          <>
            {/*
              We use resetKeys, not key, so error recovery clears the boundary
              without forcing a full Canvas remount. Canvas virtualizer state
              and scroll position survive recovery.
            */}
            <ErrorBoundary resetKeys={[canvasResetKey]} fallback={canvasErrorFallback}>
              <Canvas
                batches={batches}
                modelById={modelById}
                collections={collectionsQuery.data?.items ?? EMPTY_COLLECTIONS}
                activeView={view}
                hasNextPage={historyQuery.hasNextPage}
                isFetchingNextPage={historyQuery.isFetchingNextPage}
                isFetchNextPageError={historyQuery.isFetchNextPageError}
                isLoading={historyQuery.isLoading}
                error={historyError}
                readOnlyActions={isFeedStale}
                onLoadMore={onHistoryLoadMore}
                onRetry={onHistoryRetry}
                onBatchAction={handleBatchAction}
                promptsEnabled={promptsEnabled}
                onTileAction={handleTileAction}
                onOpenTile={handleOpenTile}
                onChoosePicture={onChoosePicture}
                onEditTile={handleEditTile}
                onAnimateTile={handleAnimateTile}
                onTellStoryTile={handleTellStoryTile}
                onCreateCardTile={ephemera.enabled ? handleCreateCardTile : undefined}
                ref={canvasHandleRef}
                reader={studio.reader}
                q={debouncedQ}
              />
            </ErrorBoundary>
          </>
        )}
      </div>
      </ViewTransition>
      </>
      )}
      </Suspense>
      {!strip && !desk && feedInert && (
        <button
          type="button"
          className={styles.composerScrim}
          data-testid="composer-scrim"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => { setComposerExpanded(false); }}
        />
      )}
      {!strip && shouldShowComposer(view) && (
        <>
          {/*
            Match Canvas recovery: reset the boundary state without remounting
            the Composer subtree and losing local interaction state.
          */}
          <ErrorBoundary resetKeys={[composerResetKey]} fallback={composerErrorFallback}>
            {desk ?? <ViewTransition default="none" enter="composer-enter" exit="composer-exit" update={COMPOSER_FRAME_UPDATE}>
            <ComposerDock
              models={models}
              modelById={modelById}
              modelId={effectiveModelId}
              ratio={effectiveRatio}
              durationFrames={effectiveDuration}
              count={draftSettings.count}
              disabled={models.length === 0}
              modelsPending={modelsQuery.isPending}
              inFlightCap={effectiveModel?.concurrencyCapPerUser ?? 0}
              promptsEnabled={promptsEnabled}
              error={modelError}
              onPromptChange={onPromptChange}
              onModelChange={onModelChange}
              onRatioChange={onRatioChange}
              onDurationChange={onDurationChange}
              onCountChange={onCountChange}
              onSubmit={submitDraft}
              onSubmitEnhanced={submitEnhanced}
              onTellStory={handleComposerTellStory}
              onStopDraining={stopDraining}
              onRetryRoll={id => { studio.resumeQueue(undefined, id); }}
              retryingPrepared={retryingPrepared}
              onRetryModels={onRetryModels}
            />
            </ViewTransition>}
          </ErrorBoundary>
        </>
      )}
    </main>
  );
}
