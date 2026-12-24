import { lazy, Suspense } from 'react';
import { flushSync } from 'react-dom';
import { scopeTitle } from '../lib/viewChrome';
import { archiveFocusAfterConfirm } from '../lib/focus';
import Lightbox from '../components/Lightbox';
import { batchSuccessor, focusSuccessor } from '../lib/focusSuccessor';
import ConfirmDialog from '../components/ConfirmDialog';
import StoryDialog from '../components/StoryDialog';
import SaveTemplateDialog from '../components/SaveTemplateDialog';
import CharacterCardDialog from '../components/CharacterCardDialog';
import Toast from '../components/Toast';
import ModerationNotice from '../components/ModerationNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { StateView } from '../components/StateView';
import { LazyFallback } from '../components/LazyFallback';
import { I } from '../components/icons/I';
import { clearAllConfirmCopy } from '../hooks/useClearAll';
import { pendingCardRequest } from '../hooks/useCharacterCardFromTile';
import { EMPTY_COLLECTIONS, type Studio } from './useStudio';

const LazyByokDialog = lazy(() =>
  import('../components/ByokDialog').then((m) => ({ default: m.ByokDialog })),
);

export function AppDialogs({ studio }: { studio: Studio }) {
  const {
    lightbox, view, closeLightbox, byokOpen, confirmOpen, setConfirmOpen, clearTarget,
    setClearTarget, setLightboxPermanentDeleteTileId, discardTailBatch, setDiscardTailBatch,
    storySource, setStorySource, cardTile, setCardTile, modelById, collectionsQuery,
    createCardFromTile, deleteBatch, deleteTile, discardTailMutate, permanentDelete, purgeArchive,
    download, emptyArchiveCount, clearAllMutate, visibleLightboxBatch, lightboxMaster,
    pendingLightboxDeleteTileId,
  } = studio;
  // The purge always applies across scopes. The visible page and its
  // count may cover only one collection, or only the pinned pictures.
  const globalTotal = collectionsQuery.data?.summary.archivedTotalCount;
  const purgeMessage = globalTotal && globalTotal >= studio.archiveQuery.total
    && !collectionsQuery.isError && !collectionsQuery.isFetching
    ? `This permanently deletes all ${globalTotal} archived ${globalTotal === 1 ? 'picture' : 'pictures'} across all scopes. You can’t undo this.`
    : 'This permanently deletes every archived picture in all scopes. You can’t undo this.';
  // The shell retains app-level containment as well as its inner body boundary.
  // A shell failure must not tear down the whole SPA, losing composer
  // draft + scroll position. Closing keeps the underlying view with all state
  // intact, so the label names that view's scope;
  // resetKeys=[lightbox.tileId] clears a latched error when the user navigates
  // to a different tile, without remounting the viewer per tile step.
  const lightboxErrorFallback = (
    <StateView
      role="status"
      glyph={<I.alert width={22} height={22} />}
      title="Image view unavailable"
      body="The viewer hit an error — the rest of Atelier is unaffected."
      action={{ label: `Back to ${scopeTitle(view, collectionsQuery.data?.items ?? EMPTY_COLLECTIONS)}`, onClick: () => { setLightboxPermanentDeleteTileId(null); closeLightbox(); } }}
    />
  );

  return (
    <>
      {lightbox && visibleLightboxBatch && (
        <ErrorBoundary resetKeys={[lightbox.masterSequenceId ?? lightbox.tileId]} fallback={lightboxErrorFallback}>
        <Lightbox
          zoetrope={studio.ui === 'zoetrope'}
          {...(studio.ui === 'zoetrope' && view.kind !== 'archive' && !lightboxMaster ? {
            onTellStory: tile => studio.handleTellStoryTile(visibleLightboxBatch, tile, true),
            onCreateCard: studio.ephemera.enabled ? tile => {
              closeLightbox();
              return studio.handleCreateCardTile(visibleLightboxBatch, tile);
            } : undefined,
          } : {})}
          batch={visibleLightboxBatch}
          modelById={modelById}
          triggerKey={lightbox.tileId}
          returnLabel={`Back to ${scopeTitle(view, collectionsQuery.data?.items ?? EMPTY_COLLECTIONS)}`}
          deleteVariant={view.kind === 'archive' ? 'permanent' : 'archive'}
          onClose={() => {
            setLightboxPermanentDeleteTileId(null);
            closeLightbox();
          }}
          onDownload={(tile) => { download.mutate({ batch: visibleLightboxBatch, tile }); }}
          onDelete={(tile) => {
            if (view.kind === 'archive') {
              setLightboxPermanentDeleteTileId(tile.id);
            } else if (visibleLightboxBatch.tiles.length <= 1) {
              // The batch leaves with its last tile, so the opener's restore
              // would land on a row about to go: pick the row's successor now,
              // close synchronously (lifting the feed's inert), then hand on.
              const row = document.querySelector(`[data-batch-id="${CSS.escape(visibleLightboxBatch.id)}"]`);
              const successor = row ? batchSuccessor(row) : null;
              flushSync(() => { closeLightbox(); });
              focusSuccessor(successor);
              deleteBatch.mutate({ batchId: visibleLightboxBatch.id });
            } else {
              deleteTile.mutate({ batchId: visibleLightboxBatch.id, tileId: tile.id });
            }
          }}
          {...(lightboxMaster ? { master: lightboxMaster } : {})}
        />
        </ErrorBoundary>
      )}
      {storySource && (
        <StoryDialog source={storySource} onClose={() => { setStorySource(null); }} />
      )}
      {cardTile && (
        <CharacterCardDialog
          initial={pendingCardRequest(cardTile.id)}
          onCancel={() => { setCardTile(null); }}
          onSubmit={(direction, kind) => {
            setCardTile(null);
            void createCardFromTile(cardTile, direction, kind);
          }}
        />
      )}
      {pendingLightboxDeleteTileId !== null && (
        <ConfirmDialog
          open
          title="Delete permanently?"
          body="This removes the image from disk. This cannot be undone."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          closeOnBackdrop={false}
          onConfirm={() => {
            const tileId = pendingLightboxDeleteTileId;
            setLightboxPermanentDeleteTileId(null);
            permanentDelete.mutate(tileId);
          }}
          onCancel={() => { setLightboxPermanentDeleteTileId(null); }}
        />
      )}
      {confirmOpen && (
        <ConfirmDialog
          open
          title={studio.ui === 'zoetrope' ? 'Empty the whole archive?' : 'Empty archive?'}
          body={studio.ui === 'zoetrope'
            ? purgeMessage
            : `This permanently deletes ${emptyArchiveCount} ${emptyArchiveCount === 1 ? 'image' : 'images'} from disk. This cannot be undone.`
          }
          confirmLabel="Delete all"
          focusOnConfirm={studio.ui === 'zoetrope' ? archiveFocusAfterConfirm : undefined}
          cancelLabel="Cancel"
          danger
          closeOnBackdrop={false}
          onConfirm={() => {
            setConfirmOpen(false);
            purgeArchive.mutate();
          }}
          onCancel={() => { setConfirmOpen(false); }}
        />
      )}
      {clearTarget && (
        <ConfirmDialog
          open
          title={clearTarget.name ? `Archive all in “${clearTarget.name}”?` : 'Archive all?'}
          body={clearTarget.name
            ? 'Finished batches move to the Archive for 30 days. Batches still being made are cancelled and their pictures deleted.'
            : clearAllConfirmCopy(clearTarget.scope)}
          confirmLabel="Archive all"
          cancelLabel="Cancel"
          onConfirm={() => {
            setClearTarget(null);
            clearAllMutate(clearTarget);
          }}
          onCancel={() => { setClearTarget(null); }}
        />
      )}
      {discardTailBatch?.sequence && (
        <ConfirmDialog
          open
          title="Discard sequence tail?"
          body="The last clip becomes standalone and the remaining sequence master is restitched."
          confirmLabel="Discard tail"
          cancelLabel="Cancel"
          danger
          closeOnBackdrop={false}
          onConfirm={() => {
            const sequenceId = discardTailBatch.sequence?.id;
            setDiscardTailBatch(null);
            if (sequenceId) discardTailMutate(sequenceId);
          }}
          onCancel={() => { setDiscardTailBatch(null); }}
        />
      )}
      {byokOpen && (
        <Suspense fallback={<LazyFallback label="Loading key manager" overlay />}>
          <LazyByokDialog />
        </Suspense>
      )}
      <SaveTemplateDialog keepSubmitFocus={studio.ui === 'zoetrope'} />
      <Toast />
      <ModerationNotice />
    </>
  );
}
